export type TownPublicService = 'education' | 'healthcare';

/** Applies an authoritative quality scalar to a positive service effect. */
export function applyServiceQuality(effect: number, quality: number): number {
  assertNonNegativeFinite(effect, 'effect');
  assertUnitInterval(quality, 'quality');
  return effect * quality;
}

function assertUnitInterval(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`${name} must be in [0, 1]`);
  }
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be non-negative finite`);
  }
}
