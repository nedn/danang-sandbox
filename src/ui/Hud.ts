import { LANDMARKS, worldToLatLon } from '../core/geo';
import { isMobile } from '../core/device';
import { SPEED_LEVELS, speedFor, type SpeedLevel } from '../core/speeds';
import type { LandmarkPreset, TravelMode, WorldDataBundle, WorldQuery } from '../core/types';
import { MINIGAME_DEFS, type MinigameHudState, type MinigameId } from '../gameplay/Minigames';
import type { PlayerState } from '../gameplay/PlayerController';
import type { CameraMode } from '../gameplay/CameraRig';
import { Minimap } from './Minimap';
import './styles.css';

export interface HudCallbacks {
  onModeSelect(mode: TravelMode): void;
  onTeleport(landmark: LandmarkPreset): void;
  onStartMinigame(id: MinigameId): void;
  onStopMinigame(): void;
  onSetTime(hours: number): void;
  onToggleAudio(): boolean;
  onTriggerDragonShow(): void;
  onCycleCamera(): CameraMode;
  onSpeedSelect(level: SpeedLevel): void;
}

const SPEAKER_ON_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f1f5f9" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="#f1f5f9"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
const SPEAKER_OFF_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f1f5f9" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="#f1f5f9"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;

const MODE_ITEMS: { mode: TravelMode; label: string; icon: string; key: string }[] = [
  { mode: 'walk', label: 'Walk', icon: '🚶', key: '1' },
  { mode: 'motorbike', label: 'Xe Máy', icon: '🛵', key: '2' },
  { mode: 'car', label: 'Car', icon: '🚗', key: '3' },
  { mode: 'boat', label: 'Boat', icon: '🚤', key: '4' },
  { mode: 'plane', label: 'Plane', icon: '✈️', key: '5' },
];

const TIME_PRESETS: { label: string; hours: number }[] = [
  { label: '05:45', hours: 5.75 },
  { label: '12:30', hours: 12.5 },
  { label: '17:30', hours: 17.5 },
  { label: '21:00', hours: 21.0 },
];

/**
 * Modern glassmorphic HUD + Loading Screen + Live OSM Minimap controller for Da Nang Sandbox.
 */
export class HudController {
  private readonly root: HTMLElement;
  private readonly callbacks: HudCallbacks;

  private readonly loadingEl: HTMLElement;
  private readonly progressFill: HTMLElement;
  private readonly loadingStatus: HTMLElement;

  private readonly speedValEl: HTMLElement;
  private readonly speedUnitEl: HTMLElement;
  private readonly streetEl: HTMLElement;
  private readonly coordsEl: HTMLElement;
  private readonly elevEl: HTMLElement;

  private readonly timeClockEl: HTMLElement;
  private readonly timeSlider: HTMLInputElement;
  private readonly timePresetButtons: HTMLButtonElement[] = [];

  private readonly modeButtons = new Map<TravelMode, HTMLButtonElement>();
  private readonly audioBtn: HTMLButtonElement;
  private readonly camBtn: HTMLButtonElement;
  private readonly minimapLabel: HTMLElement;

  private readonly fastTravelDrawer: HTMLElement;
  private readonly minigamesDrawer: HTMLElement;
  private readonly controlsModal: HTMLElement;

  private readonly activeMgBanner: HTMLElement;
  private readonly mgTitleEl: HTMLElement;
  private readonly mgNextEl: HTMLElement;
  private readonly mgProgressEl: HTMLElement;
  private readonly mgDistEl: HTMLElement;
  private readonly mgTimerEl: HTMLElement;
  private readonly mgScoreEl: HTMLElement;

  private readonly toastHost: HTMLElement;
  public readonly minimap: Minimap;

  private speedBtn: HTMLButtonElement | null = null;
  private speedMenu: HTMLElement | null = null;
  private speedLevel: SpeedLevel = 'full';
  private travelMode: TravelMode | null = null;

  private lastHudRefresh = 0;

  constructor(callbacks: HudCallbacks) {
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'dn-hud';
    document.body.classList.toggle('dn-mobile', isMobile);
    document.body.appendChild(this.root);

    // Loading Screen
    this.loadingEl = document.createElement('div');
    this.loadingEl.className = 'dn-loading';
    this.loadingEl.innerHTML = `
      <div class="dn-loading-title">ĐÀ NẴNG</div>
      <div class="dn-loading-sub">Real-World 3D Open Sandbox</div>
      <div class="dn-progress-track"><div class="dn-progress-fill" id="dn-progress-fill"></div></div>
      <div class="dn-loading-status" id="dn-loading-status">Initializing terrain & OpenStreetMap layers…</div>
    `;
    document.body.appendChild(this.loadingEl);
    this.progressFill = this.loadingEl.querySelector('#dn-progress-fill') as HTMLElement;
    this.loadingStatus = this.loadingEl.querySelector('#dn-loading-status') as HTMLElement;

    // Top Row
    const topRow = document.createElement('div');
    topRow.className = 'dn-top-row';
    this.root.appendChild(topRow);

    // Top-Left Cluster
    const tl = document.createElement('div');
    tl.className = 'dn-tl-cluster';
    topRow.appendChild(tl);

    const brand = document.createElement('div');
    brand.className = 'dn-glass dn-brand';
    brand.innerHTML = `
      <div>
        <div class="dn-brand-title">ĐÀ NẴNG</div>
        <div class="dn-brand-sub">Open World Sandbox</div>
      </div>
      <div class="dn-speed-badge">
        <div class="dn-speed-val" id="dn-speed-val">0</div>
        <div class="dn-speed-unit" id="dn-speed-unit">KM/H</div>
      </div>
    `;
    tl.appendChild(brand);
    this.speedValEl = brand.querySelector('#dn-speed-val') as HTMLElement;
    this.speedUnitEl = brand.querySelector('#dn-speed-unit') as HTMLElement;

    const locCard = document.createElement('div');
    locCard.className = 'dn-glass dn-location-card';
    locCard.innerHTML = `
      <div class="dn-street-name" id="dn-street">Cầu Rồng (Dragon Bridge)</div>
      <div class="dn-telemetry-row">
        <span id="dn-coords">16.0611°N, 108.2275°E</span>
        <span id="dn-elev">▲ 10m</span>
      </div>
    `;
    tl.appendChild(locCard);
    this.streetEl = locCard.querySelector('#dn-street') as HTMLElement;
    this.coordsEl = locCard.querySelector('#dn-coords') as HTMLElement;
    this.elevEl = locCard.querySelector('#dn-elev') as HTMLElement;

    const quickActions = document.createElement('div');
    quickActions.className = 'dn-quick-actions';
    const ftBtn = this.makeBtn('📍 Fast Travel', () => this.toggleDrawer('travel'));
    const mgBtn = this.makeBtn('🎮 Minigames', () => this.toggleDrawer('minigames'));
    const helpBtn = this.makeBtn('❓ Controls', () => this.toggleControlsModal());
    quickActions.append(ftBtn, mgBtn, helpBtn);
    tl.appendChild(quickActions);

    // Top-Right Cluster
    const tr = document.createElement('div');
    tr.className = 'dn-tr-cluster';
    topRow.appendChild(tr);

    const mapCard = document.createElement('div');
    mapCard.className = 'dn-glass dn-minimap-card dn-interactive';
    const mapCanvas = document.createElement('canvas');
    mapCanvas.className = 'dn-minimap-canvas';
    mapCanvas.title = 'Click to toggle City / Wide minimap';
    mapCard.appendChild(mapCanvas);
    const north = document.createElement('div');
    north.className = 'dn-minimap-north';
    north.textContent = 'N';
    this.minimapLabel = document.createElement('div');
    this.minimapLabel.className = 'dn-minimap-label';
    this.minimapLabel.textContent = 'CITY';
    mapCard.append(north, this.minimapLabel);
    tr.appendChild(mapCard);

    this.minimap = new Minimap(mapCanvas);
    this.minimap.onToggleZoom = (wide) => {
      this.minimapLabel.textContent = wide ? 'WIDE' : 'CITY';
    };

    const timePanel = document.createElement('div');
    timePanel.className = 'dn-glass dn-time-panel dn-interactive';
    timePanel.innerHTML = `
      <div class="dn-time-header">
        <span>Da Nang Time</span>
        <span class="dn-time-clock" id="dn-clock">09:30</span>
      </div>
      <div class="dn-time-presets" id="dn-time-presets"></div>
      <input type="range" min="0" max="24" step="0.05" value="9.5" class="dn-slider" id="dn-time-slider" />
    `;
    tr.appendChild(timePanel);
    this.timeClockEl = timePanel.querySelector('#dn-clock') as HTMLElement;
    this.timeSlider = timePanel.querySelector('#dn-time-slider') as HTMLInputElement;
    const presetRow = timePanel.querySelector('#dn-time-presets') as HTMLElement;

    for (const p of TIME_PRESETS) {
      const btn = document.createElement('button');
      btn.className = 'dn-time-chip';
      btn.textContent = p.label;
      btn.addEventListener('click', () => {
        this.callbacks.onSetTime(p.hours);
        this.syncTimeDisplay(p.hours);
      });
      presetRow.appendChild(btn);
      this.timePresetButtons.push(btn);
    }

    this.timeSlider.addEventListener('input', () => {
      const val = parseFloat(this.timeSlider.value);
      this.callbacks.onSetTime(val);
      this.syncTimeDisplay(val);
    });

    const trActions = document.createElement('div');
    trActions.className = 'dn-tr-actions';
    this.audioBtn = document.createElement('button');
    this.audioBtn.className = 'dn-btn dn-audio-btn';
    this.audioBtn.innerHTML = SPEAKER_ON_SVG;
    this.audioBtn.title = 'Mute / Unmute Audio';
    this.audioBtn.setAttribute('aria-label', 'Mute audio');
    this.audioBtn.addEventListener('click', () => {
      const muted = this.callbacks.onToggleAudio();
      this.audioBtn.innerHTML = muted ? SPEAKER_OFF_SVG : SPEAKER_ON_SVG;
      this.audioBtn.title = muted ? 'Unmute Audio' : 'Mute Audio';
      this.audioBtn.setAttribute('aria-label', muted ? 'Unmute audio' : 'Mute audio');
    });

    const fireBtn = this.makeBtn('🔥 Dragon Fire', () => {
      this.callbacks.onTriggerDragonShow();
      this.showToast('🔥 Dragon Bridge Fire & Water Show Activated!', 'info');
    });
    fireBtn.classList.add('dn-btn-fire');
    trActions.append(this.audioBtn, fireBtn);
    tr.appendChild(trActions);

    // Center-Top Active Minigame Banner + Toasts
    const centerTop = document.createElement('div');
    centerTop.className = 'dn-center-top';
    this.root.appendChild(centerTop);

    this.activeMgBanner = document.createElement('div');
    this.activeMgBanner.className = 'dn-glass dn-minigame-banner';
    this.activeMgBanner.style.display = 'none';
    this.activeMgBanner.innerHTML = `
      <div>
        <div class="dn-mg-title" id="dn-mg-title"></div>
        <div class="dn-mg-sub" id="dn-mg-next"></div>
      </div>
      <div class="dn-mg-stat"><div id="dn-mg-progress">0/5</div><span>STOP</span></div>
      <div class="dn-mg-stat"><div id="dn-mg-dist">0m</div><span>DIST</span></div>
      <div class="dn-mg-stat"><div id="dn-mg-timer">00:00</div><span>TIME</span></div>
      <div class="dn-mg-stat"><div id="dn-mg-score">0</div><span>PTS</span></div>
      <button class="dn-close-btn dn-interactive" id="dn-mg-stop" title="Stop minigame">✕</button>
    `;
    centerTop.appendChild(this.activeMgBanner);
    this.mgTitleEl = this.activeMgBanner.querySelector('#dn-mg-title') as HTMLElement;
    this.mgNextEl = this.activeMgBanner.querySelector('#dn-mg-next') as HTMLElement;
    this.mgProgressEl = this.activeMgBanner.querySelector('#dn-mg-progress') as HTMLElement;
    this.mgDistEl = this.activeMgBanner.querySelector('#dn-mg-dist') as HTMLElement;
    this.mgTimerEl = this.activeMgBanner.querySelector('#dn-mg-timer') as HTMLElement;
    this.mgScoreEl = this.activeMgBanner.querySelector('#dn-mg-score') as HTMLElement;
    this.activeMgBanner.querySelector('#dn-mg-stop')?.addEventListener('click', () => {
      this.callbacks.onStopMinigame();
    });

    this.toastHost = document.createElement('div');
    centerTop.appendChild(this.toastHost);

    // Collapsible Drawers
    this.fastTravelDrawer = this.buildFastTravelDrawer();
    this.minigamesDrawer = this.buildMinigamesDrawer();
    this.root.append(this.fastTravelDrawer, this.minigamesDrawer);

    // Controls Modal
    this.controlsModal = this.buildControlsModal();
    this.root.appendChild(this.controlsModal);

    // Bottom Row: 5-Mode Switcher + Camera Toggle
    const bottomRow = document.createElement('div');
    bottomRow.className = 'dn-bottom-row';
    this.root.appendChild(bottomRow);

    const modeBar = document.createElement('div');
    modeBar.className = 'dn-glass dn-mode-bar dn-interactive';
    for (const item of MODE_ITEMS) {
      const btn = document.createElement('button');
      btn.className = 'dn-mode-pill';
      btn.innerHTML = `<span class="dn-key-hint">${item.key}</span><span>${item.icon}</span><span>${item.label}</span>`;
      btn.addEventListener('click', () => this.callbacks.onModeSelect(item.mode));
      modeBar.appendChild(btn);
      this.modeButtons.set(item.mode, btn);
    }
    bottomRow.appendChild(modeBar);

    this.camBtn = this.makeBtn('🎥 Chase (V)', () => {
      const next = this.callbacks.onCycleCamera();
      this.syncCameraMode(next);
    });
    this.camBtn.classList.add('dn-cam-pill');
    bottomRow.appendChild(this.camBtn);
    if (isMobile) this.buildSpeedMenu(bottomRow);

    window.addEventListener('keydown', this.handleGlobalKey);
  }

  public setLoadingProgress(progress01: number, statusText: string): void {
    const pct = Math.max(2, Math.min(100, Math.round(progress01 * 100)));
    this.progressFill.style.width = `${pct}%`;
    this.loadingStatus.textContent = statusText;
  }

  public hideLoadingScreen(): void {
    this.progressFill.style.width = '100%';
    this.loadingEl.classList.add('hidden');
  }

  public setMapData(data: WorldDataBundle, world?: WorldQuery): void {
    this.minimap.setMapData(data, world);
  }

  /** Auto-run speed picker (touch devices only) */
  private buildSpeedMenu(parent: HTMLElement): void {
    const wrap = document.createElement('div');
    wrap.className = 'dn-speed-control dn-interactive';
    this.speedMenu = document.createElement('div');
    this.speedMenu.className = 'dn-glass dn-speed-menu';
    this.speedBtn = this.makeBtn('', () => this.toggleSpeedMenu());
    this.speedBtn.setAttribute('aria-haspopup', 'true');
    wrap.append(this.speedMenu, this.speedBtn);
    parent.appendChild(wrap);
    document.addEventListener('pointerdown', this.handleOutsideSpeedMenu);
  }

  private toggleSpeedMenu(force?: boolean): void {
    const open = this.speedMenu?.classList.toggle('open', force) ?? false;
    this.speedBtn?.setAttribute('aria-expanded', String(open));
  }

  private readonly handleOutsideSpeedMenu = (e: PointerEvent): void => {
    if (!(e.target as Element).closest?.('.dn-speed-control')) this.toggleSpeedMenu(false);
  };

  private selectSpeed(level: SpeedLevel): void {
    this.speedLevel = level;
    this.callbacks.onSpeedSelect(level);
    this.renderSpeedMenu();
    this.toggleSpeedMenu(false);
  }

  private renderSpeedMenu(): void {
    if (!this.speedMenu || !this.speedBtn || !this.travelMode) return;
    const mode = this.travelMode;
    const kmh = (level: SpeedLevel) => Math.round(speedFor(mode, level) * 3.6);
    this.speedMenu.replaceChildren(
      // A plane cannot stop in mid-air
      ...SPEED_LEVELS.filter((l) => mode !== 'plane' || l.id !== 'stop').map(({ id, label }) => {
        const b = document.createElement('button');
        b.className = 'dn-speed-item';
        b.classList.toggle('active', id === this.speedLevel);
        b.innerHTML = `<span>${label}</span><span>${kmh(id)} km/h</span>`;
        b.addEventListener('click', () => this.selectSpeed(id));
        return b;
      })
    );
    this.speedBtn.textContent = this.speedLevel === 'stop' ? '⏸ Stopped' : `⚡ ${kmh(this.speedLevel)} km/h`;
  }

  public syncMode(mode: TravelMode): void {
    // Each vehicle starts at its own normal top speed
    if (mode !== this.travelMode) {
      this.travelMode = mode;
      this.selectSpeed('full');
    }
    for (const [m, btn] of this.modeButtons.entries()) {
      btn.classList.toggle('active', m === mode);
    }
  }

  public syncCameraMode(mode: CameraMode): void {
    const label = mode === 'chase' ? 'Chase' : mode === 'cinematic' ? 'Cinematic' : 'Orbit';
    this.camBtn.textContent = isMobile ? `🎥 ${label}` : `🎥 ${label} (V)`;
  }

  public syncTimeDisplay(hours: number): void {
    const normalized = ((hours % 24) + 24) % 24;
    const h = Math.floor(normalized);
    const m = Math.floor((normalized - h) * 60);
    this.timeClockEl.textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    if (document.activeElement !== this.timeSlider) {
      this.timeSlider.value = normalized.toFixed(2);
    }
    TIME_PRESETS.forEach((p, idx) => {
      const active = Math.abs(normalized - p.hours) < 0.35;
      this.timePresetButtons[idx].classList.toggle('active', active);
    });
  }

  public showToast(message: string, kind: 'info' | 'success' | 'warn' = 'info'): void {
    const el = document.createElement('div');
    el.className = `dn-toast ${kind}`;
    el.textContent = message;
    this.toastHost.innerHTML = '';
    this.toastHost.appendChild(el);
    window.setTimeout(() => {
      if (el.parentElement === this.toastHost) {
        el.remove();
      }
    }, 3400);
  }

  public update(
    nowMs: number,
    player: PlayerState,
    world: WorldQuery,
    minigame: MinigameHudState
  ): void {
    // Minimap updates smoothly every frame
    this.minimap.update(player.position.x, player.position.z, player.heading, minigame);

    // Throttle DOM text updates to ~15Hz for crisp zero-jank performance
    if (nowMs - this.lastHudRefresh < 66) return;
    this.lastHudRefresh = nowMs;

    this.speedValEl.textContent = `${Math.round(player.speedKmh)}`;
    this.speedUnitEl.textContent = player.mode === 'plane' ? 'KM/H · AIR' : player.mode === 'boat' ? 'KM/H · SEA' : 'KM/H';

    const roadName = world.getNearestRoadName(player.position.x, player.position.z);
    this.streetEl.textContent = roadName || (player.inWater ? 'Han River / East Sea' : 'Da Nang City');

    const [lat, lon] = worldToLatLon(player.position.x, player.position.z);
    this.coordsEl.textContent = `${lat.toFixed(4)}°N, ${lon.toFixed(4)}°E`;
    this.elevEl.textContent = `▲ ${Math.round(Math.max(0, player.altitude))}m`;

    this.syncTimeDisplay(world.getTimeOfDay());

    // Active minigame banner
    if (minigame.activeId && minigame.status === 'playing') {
      this.activeMgBanner.style.display = 'flex';
      this.mgTitleEl.textContent = `${minigame.icon} ${minigame.title}`;
      this.mgNextEl.textContent = minigame.nextLabel;
      this.mgProgressEl.textContent = `${minigame.currentIndex + 1}/${minigame.total}`;
      this.mgDistEl.textContent = `${minigame.distanceMeters}m`;
      const mins = Math.floor(minigame.timeRemaining / 60);
      const secs = Math.floor(minigame.timeRemaining % 60);
      this.mgTimerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      this.mgScoreEl.textContent = minigame.score.toLocaleString();
    } else {
      this.activeMgBanner.style.display = 'none';
    }
  }

  private toggleDrawer(which: 'travel' | 'minigames'): void {
    if (which === 'travel') {
      const opening = !this.fastTravelDrawer.classList.contains('open');
      this.fastTravelDrawer.classList.toggle('open', opening);
      this.minigamesDrawer.classList.remove('open');
    } else {
      const opening = !this.minigamesDrawer.classList.contains('open');
      this.minigamesDrawer.classList.toggle('open', opening);
      this.fastTravelDrawer.classList.remove('open');
    }
  }

  private closeDrawers(): void {
    this.fastTravelDrawer.classList.remove('open');
    this.minigamesDrawer.classList.remove('open');
  }

  private toggleControlsModal(force?: boolean): void {
    const open = force ?? !this.controlsModal.classList.contains('open');
    this.controlsModal.classList.toggle('open', open);
  }

  private buildFastTravelDrawer(): HTMLElement {
    const drawer = document.createElement('div');
    drawer.className = 'dn-glass dn-drawer dn-interactive';
    drawer.innerHTML = `
      <div class="dn-drawer-header">
        <span>📍 Fast Travel — Da Nang</span>
        <button class="dn-close-btn">✕</button>
      </div>
    `;
    drawer.querySelector('.dn-close-btn')?.addEventListener('click', () => this.closeDrawers());

    const modeIcons: Record<TravelMode, string> = {
      walk: '🚶', motorbike: '🛵', car: '🚗', boat: '🚤', plane: '✈️',
    };

    for (const lm of LANDMARKS) {
      const btn = document.createElement('button');
      btn.className = 'dn-drawer-item';
      btn.innerHTML = `
        <div class="dn-item-top">
          <span>${lm.name}</span>
          <span class="dn-badge">${modeIcons[lm.defaultMode]} ${lm.defaultMode}</span>
        </div>
        <div class="dn-item-vi">${lm.viName}</div>
        <div class="dn-item-desc">${lm.description}</div>
      `;
      btn.addEventListener('click', () => {
        this.callbacks.onTeleport(lm);
        this.closeDrawers();
        this.showToast(`📍 ${lm.name} — ${lm.viName}`, 'info');
      });
      drawer.appendChild(btn);
    }
    return drawer;
  }

  private buildMinigamesDrawer(): HTMLElement {
    const drawer = document.createElement('div');
    drawer.className = 'dn-glass dn-drawer dn-interactive';
    drawer.innerHTML = `
      <div class="dn-drawer-header">
        <span>🎮 Da Nang Challenges</span>
        <button class="dn-close-btn">✕</button>
      </div>
    `;
    drawer.querySelector('.dn-close-btn')?.addEventListener('click', () => this.closeDrawers());

    for (const mg of MINIGAME_DEFS) {
      const btn = document.createElement('button');
      btn.className = 'dn-drawer-item';
      btn.innerHTML = `
        <div class="dn-item-top">
          <span>${mg.icon} ${mg.title}</span>
          <span class="dn-badge">${mg.waypoints.length} stops</span>
        </div>
        <div class="dn-item-vi">${mg.subtitle} · ${Math.round(mg.timeLimit / 60)} min</div>
        <div class="dn-item-desc">${mg.description}</div>
      `;
      btn.addEventListener('click', () => {
        this.callbacks.onStartMinigame(mg.id);
        this.closeDrawers();
      });
      drawer.appendChild(btn);
    }
    return drawer;
  }

  private buildControlsModal(): HTMLElement {
    const backdrop = document.createElement('div');
    backdrop.className = 'dn-modal-backdrop';
    backdrop.innerHTML = `
      <div class="dn-glass dn-modal">
        <div class="dn-drawer-header">
          <span>❓ Controls & Shortcuts</span>
          <button class="dn-close-btn">✕</button>
        </div>
        <div class="dn-controls-grid">${isMobile ? `
          <span class="dn-kbd">Always moving</span><span>You run, drive, sail or fly forward automatically</span>
          <span class="dn-kbd">Drag left / right</span><span>Steer; lift your finger to go straight</span>
          <span class="dn-kbd">Drag up / down</span><span>Climb / descend (Plane)</span>
          <span class="dn-kbd">⚡ button</span><span>Choose your speed, or stop</span>
          <span class="dn-kbd">Two-finger drag</span><span>Look around</span>
          <span class="dn-kbd">Pinch</span><span>Zoom camera</span>
          <span class="dn-kbd">Tap minimap</span><span>Toggle City / Wide map view</span>` : `
          <span class="dn-kbd">W A S D / Arrows</span><span>Move / Drive / Sail / Steer</span>
          <span class="dn-kbd">1 – 5</span><span>Switch Walk / Xe Máy / Car / Boat / Plane</span>
          <span class="dn-kbd">Shift</span><span>Sprint / Turbo Boost</span>
          <span class="dn-kbd">Space</span><span>Jump / Handbrake / Climb (Plane)</span>
          <span class="dn-kbd">C / Q / Ctrl</span><span>Descend (Plane)</span>
          <span class="dn-kbd">Drag Mouse</span><span>Orbit camera around player</span>
          <span class="dn-kbd">Scroll Wheel</span><span>Zoom camera in / out</span>
          <span class="dn-kbd">V</span><span>Cycle Chase / Cinematic / Orbit camera</span>
          <span class="dn-kbd">Click Minimap</span><span>Toggle City / Wide map view</span>`}
        </div>
      </div>
    `;
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) this.toggleControlsModal(false);
    });
    backdrop.querySelector('.dn-close-btn')?.addEventListener('click', () => this.toggleControlsModal(false));
    return backdrop;
  }

  private makeBtn(label: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = 'dn-btn';
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
  }

  private readonly handleGlobalKey = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.code === 'Escape') {
      this.closeDrawers();
      this.toggleControlsModal(false);
    } else if (e.key === '?' || e.code === 'KeyH') {
      this.toggleControlsModal();
    }
  };

  public dispose(): void {
    window.removeEventListener('keydown', this.handleGlobalKey);
    document.removeEventListener('pointerdown', this.handleOutsideSpeedMenu);
    this.minimap.dispose();
    this.root.remove();
    this.loadingEl.remove();
  }
}
