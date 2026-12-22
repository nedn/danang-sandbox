import type { CameraRig } from './CameraRig';
import type { PlayerController } from './PlayerController';

/** Drag distance in CSS pixels for full steering lock */
const FULL_LOCK = 80;
const DEAD_ZONE = 6;

const shape = (d: number): number => {
  const v = Math.min(1, Math.max(0, Math.abs(d) - DEAD_ZONE) / (FULL_LOCK - DEAD_ZONE));
  return Math.sign(d) * Math.pow(v, 1.25);
};

/**
 * Mobile gestures. One finger: drag sideways to steer, and up/down to climb/descend in the plane.
 * Two fingers: drag to look around, pinch to zoom.
 */
export class TouchControls {
  private readonly touches = new Map<number, { x: number; y: number }>();
  private steerId: number | null = null;
  private originX = 0;
  private originY = 0;
  private readonly stick: HTMLElement;
  private readonly knob: HTMLElement;

  constructor(
    private readonly surface: HTMLElement,
    private readonly player: PlayerController,
    private readonly cameraRig: CameraRig,
    private readonly onFirstTouch: () => void
  ) {
    surface.style.touchAction = 'none';
    this.stick = document.createElement('div');
    this.stick.className = 'dn-stick';
    this.knob = document.createElement('div');
    this.knob.className = 'dn-stick-knob';
    this.stick.appendChild(this.knob);
    document.body.appendChild(this.stick);

    surface.addEventListener('pointerdown', this.down);
    window.addEventListener('pointermove', this.move);
    window.addEventListener('pointerup', this.up);
    window.addEventListener('pointercancel', this.up);
    window.addEventListener('blur', this.reset);
  }

  private readonly down = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') return;
    this.onFirstTouch();
    this.cameraRig.clearManualCamera();
    this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.touches.size === 1) {
      this.steerId = e.pointerId;
      this.originX = e.clientX;
      this.originY = e.clientY;
      this.stick.style.left = `${e.clientX}px`;
      this.stick.style.top = `${e.clientY}px`;
      this.stick.classList.toggle('flight', this.player.getMode() === 'plane');
      this.stick.classList.add('on');
      this.knob.style.transform = '';
    } else {
      this.release(); // second finger down: switch from steering to camera
    }
  };

  private readonly move = (e: PointerEvent): void => {
    const t = this.touches.get(e.pointerId);
    if (!t) return;
    if (e.pointerId === this.steerId) {
      let dx = e.clientX - this.originX;
      const dy = e.clientY - this.originY;
      // Past full lock the origin trails the finger, so reversing direction responds at once
      if (Math.abs(dx) > FULL_LOCK) {
        this.originX = e.clientX - Math.sign(dx) * FULL_LOCK;
        dx = Math.sign(dx) * FULL_LOCK;
      }
      const flying = this.player.getMode() === 'plane';
      this.player.setTouchInput(shape(dx), flying ? -shape(dy) : 0);
      const ky = flying ? Math.max(-FULL_LOCK, Math.min(FULL_LOCK, dy)) : 0;
      this.knob.style.transform = `translate(${dx * 0.55}px, ${ky * 0.55}px)`;
    } else if (this.touches.size >= 2) {
      const pts = [...this.touches.entries()].slice(0, 2);
      const other = pts.find(([id]) => id !== e.pointerId)?.[1];
      if (other && pts.some(([id]) => id === e.pointerId)) {
        const before = Math.hypot(t.x - other.x, t.y - other.y);
        const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        // Each finger reports separately, so each contributes half of the shared drag
        this.cameraRig.orbitBy((e.clientX - t.x) * 0.5, (e.clientY - t.y) * 0.5);
        if (after > 20) this.cameraRig.zoomBy(before / after);
      }
    }
    t.x = e.clientX;
    t.y = e.clientY;
  };

  private readonly up = (e: PointerEvent): void => {
    if (!this.touches.delete(e.pointerId)) return;
    if (e.pointerId === this.steerId) this.release();
  };

  private release(): void {
    this.steerId = null;
    this.player.setTouchInput(0, 0);
    this.stick.classList.remove('on');
  }

  private readonly reset = (): void => {
    this.touches.clear();
    this.release();
  };

  dispose(): void {
    this.surface.removeEventListener('pointerdown', this.down);
    window.removeEventListener('pointermove', this.move);
    window.removeEventListener('pointerup', this.up);
    window.removeEventListener('pointercancel', this.up);
    window.removeEventListener('blur', this.reset);
    this.stick.remove();
  }
}
