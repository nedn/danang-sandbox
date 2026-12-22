export type QualityLevel = 'low' | 'medium' | 'high';

export interface QualitySettings {
  level: QualityLevel;
  pixelRatioCap: number;
  msaa: number;
  shadowSize: number;
  cascades: 2 | 3;
  ao: boolean;
  reflections: boolean;
  reflectionScale: number;
  skySize: number;
  cloudSteps: number;
  nearTrees: number;
  anisotropy: number;
}

const PRESETS: Record<QualityLevel, QualitySettings> = {
  low: { level: 'low', pixelRatioCap: 1, msaa: 2, shadowSize: 1024, cascades: 2, ao: false, reflections: false, reflectionScale: 0.25, skySize: 768, cloudSteps: 24, nearTrees: 14, anisotropy: 2 },
  medium: { level: 'medium', pixelRatioCap: 1.5, msaa: 2, shadowSize: 1536, cascades: 3, ao: true, reflections: true, reflectionScale: 0.35, skySize: 1024, cloudSteps: 32, nearTrees: 36, anisotropy: 4 },
  high: { level: 'high', pixelRatioCap: 2, msaa: 4, shadowSize: 2048, cascades: 3, ao: true, reflections: true, reflectionScale: 0.5, skySize: 1536, cloudSteps: 44, nearTrees: 70, anisotropy: 8 },
};

/** Picks a starting tier from `?quality=`, else from device class. Resolution then adapts at runtime. */
export function detectQuality(): QualitySettings {
  const forced = new URLSearchParams(window.location.search).get('quality') as QualityLevel | null;
  if (forced && forced in PRESETS) return PRESETS[forced];
  const nav = navigator as Navigator & { deviceMemory?: number };
  const touch = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const cores = nav.hardwareConcurrency || 4;
  const mem = nav.deviceMemory ?? (touch ? 4 : 8);
  if (cores <= 4 || mem <= 2) return PRESETS.low;
  if (touch || cores <= 6 || mem <= 4) return PRESETS.medium;
  return PRESETS.high;
}

export const quality: QualitySettings = detectQuality();
