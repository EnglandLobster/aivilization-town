/**
 * `craft-mastery-v1`: mastery inside a certificate tier (RFC W2b §4 D12).
 *
 * A resident's mastery moves in `[floor, 1]` per occupation; a certificate tier never falls, a
 * well-practised month may raise mastery to 1, and a month under the maintenance minimum multiplies
 * the amount above the floor by a definition's monthly retention rate. A resident may always read
 * their own reading, floor and projected next decline day.
 *
 * This reading is the value later passed to K's existing `AttributeLawSetting.mastery`; it can only
 * lower output below the W2a nominal value, never above it. Types and structural validators only.
 */

export const CRAFT_MASTERY_VERSION = 'craft-mastery-v1' as const;
export type CraftMasteryVersion = typeof CRAFT_MASTERY_VERSION;

/** One resident's reading for one occupation. */
export type MasteryReading = {
  readonly version: typeof CRAFT_MASTERY_VERSION;
  readonly residentId: string;
  readonly occupation: string;
  readonly tier: string;
  readonly mastery: number;
  readonly floor: number;
  /** The day a month without enough practice would first lower this reading; absent at the floor. */
  readonly projectedNextDeclineAt?: number;
};

/** The monthly law parameters. Retention is a monthly factor in integer basis points. */
export type CraftMasteryTerms = {
  readonly version: typeof CRAFT_MASTERY_VERSION;
  readonly maintenanceHoursPerMonth: number;
  readonly monthlyRetentionBps: number;
  readonly monthlyGainBps: number;
  /** The floor each tier keeps; a tier's floor never exceeds its nominal value of 1. */
  readonly floorByTier: Readonly<Record<string, number>>;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isUnit = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;

/** Throws `invalid-mastery-reading:<detail>`. */
export function assertMasteryReading(reading: MasteryReading): void {
  if (!isRecord(reading)) throw new Error('invalid-mastery-reading:shape');
  if (reading.version !== CRAFT_MASTERY_VERSION) throw new Error('invalid-mastery-reading:version');
  if (!isName(reading.residentId) || !isName(reading.occupation) || !isName(reading.tier))
    throw new Error('invalid-mastery-reading:identity');
  if (!isUnit(reading.mastery) || !isUnit(reading.floor))
    throw new Error('invalid-mastery-reading:range');
  if (reading.mastery < reading.floor) throw new Error('invalid-mastery-reading:below-floor');
  if (
    reading.projectedNextDeclineAt !== undefined &&
    (typeof reading.projectedNextDeclineAt !== 'number' ||
      !Number.isSafeInteger(reading.projectedNextDeclineAt) ||
      reading.projectedNextDeclineAt < 0)
  )
    throw new Error('invalid-mastery-reading:decline');
}

/** Throws `invalid-craft-mastery-terms:<detail>`. */
export function assertCraftMasteryTerms(terms: CraftMasteryTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-craft-mastery-terms:shape');
  if (terms.version !== CRAFT_MASTERY_VERSION)
    throw new Error('invalid-craft-mastery-terms:version');
  if (
    typeof terms.maintenanceHoursPerMonth !== 'number' ||
    !Number.isFinite(terms.maintenanceHoursPerMonth) ||
    terms.maintenanceHoursPerMonth < 0
  )
    throw new Error('invalid-craft-mastery-terms:maintenance');
  if (!isBps(terms.monthlyRetentionBps)) throw new Error('invalid-craft-mastery-terms:retention');
  if (!isBps(terms.monthlyGainBps)) throw new Error('invalid-craft-mastery-terms:gain');
  if (!isRecord(terms.floorByTier)) throw new Error('invalid-craft-mastery-terms:floors');
  for (const [tier, floor] of Object.entries(terms.floorByTier)) {
    if (tier.trim() === '') throw new Error(`invalid-craft-mastery-terms:tier:${tier}`);
    if (!isUnit(floor)) throw new Error(`invalid-craft-mastery-terms:floor:${tier}`);
  }
}
