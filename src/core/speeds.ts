import type { TravelMode } from './types';

/** Normal and boosted top speeds in m/s; the plane cannot fly slower than `min` */
export const MODE_SPEEDS: Record<TravelMode, { min: number; top: number; boost: number }> = {
  walk: { min: 0, top: 5.6, boost: 11.5 },
  motorbike: { min: 0, top: 21, boost: 26.5 },
  car: { min: 0, top: 33.5, boost: 41 },
  boat: { min: 0, top: 18, boost: 24 },
  plane: { min: 28, top: 70, boost: 92 },
};

export type SpeedLevel = 'stop' | 'slow' | 'half' | 'cruise' | 'full' | 'boost';

export const SPEED_LEVELS: { id: SpeedLevel; label: string }[] = [
  { id: 'boost', label: 'Boost' },
  { id: 'full', label: 'Full' },
  { id: 'cruise', label: '75%' },
  { id: 'half', label: '50%' },
  { id: 'slow', label: '25%' },
  { id: 'stop', label: 'Stop' },
];

const FRACTION: Record<SpeedLevel, number> = { stop: 0, slow: 0.25, half: 0.5, cruise: 0.75, full: 1, boost: 1 };

/** Target speed in m/s. In the air the levels span minimum to top speed. */
export function speedFor(mode: TravelMode, level: SpeedLevel): number {
  const s = MODE_SPEEDS[mode];
  return level === 'boost' ? s.boost : s.min + (s.top - s.min) * FRACTION[level];
}
