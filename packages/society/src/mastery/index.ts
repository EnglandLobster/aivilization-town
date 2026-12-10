/**
 * `craft-mastery-v1` monthly law (RFC W2b §4 D12, §9 invariant 12).
 *
 * A certificate tier never falls. Inside a tier the reading lives in `[floor, 1]`: a month with
 * the maintenance minimum keeps it and may raise it toward 1, a month below the minimum multiplies
 * the amount above the floor by the integer-basis-point retention rate. The resident may always
 * read the value, its floor and the day a month without practice would first lower it.
 */
import {
  CRAFT_MASTERY_VERSION,
  assertCraftMasteryTerms,
  type CraftMasteryTerms,
  type MasteryReading,
} from '../mastery';

export const masteryKey = (residentId: string, occupation: string): string =>
  `${residentId}/${occupation}`;

export type MasteryLedger = {
  readonly readings: Readonly<Record<string, MasteryReading>>;
  readonly practiceHours: Readonly<Record<string, number>>;
};

export const emptyMasteryLedger = (): MasteryLedger => ({ readings: {}, practiceHours: {} });

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

const round6 = (value: number): number => Math.round(value * 1_000_000) / 1_000_000;

const bps = (value: number): number => value / 10_000;

/** The floor a tier keeps; a tier the definition does not name keeps its current floor. */
export function floorForTier(terms: CraftMasteryTerms, tier: string, fallback: number): number {
  return terms.floorByTier[tier] ?? fallback;
}

/** One month in which nothing was practised: the reading falls toward, never below, its floor. */
export function decayMasteryOneMonth(
  reading: MasteryReading,
  terms: CraftMasteryTerms,
): MasteryReading {
  assertCraftMasteryTerms(terms);
  const aboveFloor = Math.max(0, reading.mastery - reading.floor);
  const mastery = round6(reading.floor + aboveFloor * bps(terms.monthlyRetentionBps));
  return normalizedReading({ ...reading, mastery });
}

/** Keep the reading inside `[floor, 1]`, drop a stale projection at the floor and set a fresh one. */
export function normalizedReading(reading: MasteryReading, now?: number): MasteryReading {
  const mastery = round6(clamp01(Math.max(reading.mastery, reading.floor)));
  const at = now ?? reading.projectedNextDeclineAt;
  const atFloor = mastery <= reading.floor;
  return {
    version: CRAFT_MASTERY_VERSION,
    residentId: reading.residentId,
    occupation: reading.occupation,
    tier: reading.tier,
    mastery,
    floor: reading.floor,
    ...(atFloor || at === undefined ? {} : { projectedNextDeclineAt: at }),
  };
}

/** A month with enough practice: no decline, and surplus practice raises the reading to 1. */
export function practiseMasteryOneMonth(
  reading: MasteryReading,
  terms: CraftMasteryTerms,
  hours: number,
): MasteryReading {
  assertCraftMasteryTerms(terms);
  const maintained = hours >= terms.maintenanceHoursPerMonth;
  if (!maintained) return decayMasteryOneMonth(reading, terms);
  const mastery = round6(clamp01(reading.mastery + bps(terms.monthlyGainBps)));
  return normalizedReading({ ...reading, mastery });
}

/** Settle one month for every reading; practice hours are read from the committed ledger. */
export function settleMasteryMonth(input: {
  readonly ledger: MasteryLedger;
  readonly terms: CraftMasteryTerms;
  readonly at: number;
  readonly nextPeriodAt: number;
}): MasteryLedger {
  assertCraftMasteryTerms(input.terms);
  const readings: Record<string, MasteryReading> = {};
  for (const key of Object.keys(input.ledger.readings).sort()) {
    const reading = input.ledger.readings[key];
    if (reading === undefined) continue;
    const settled = practiseMasteryOneMonth(
      reading,
      input.terms,
      input.ledger.practiceHours[key] ?? 0,
    );
    readings[key] = normalizedReading(settled, input.nextPeriodAt);
  }
  return { readings, practiceHours: {} };
}

/** A tier advance keeps the reading and clamps it to at least the new tier's floor. */
export function advanceMasteryTier(
  reading: MasteryReading,
  terms: CraftMasteryTerms,
  toTier: string,
  at: number,
): MasteryReading {
  const floor = floorForTier(terms, toTier, reading.floor);
  const mastery = round6(clamp01(Math.max(reading.mastery, floor)));
  return normalizedReading(
    { ...reading, tier: toTier, floor, mastery },
    reading.projectedNextDeclineAt ?? at,
  );
}

/** The reading a law evaluation reads; a missing reading is the tier's nominal 1. */
export function masteryForLaw(
  ledger: MasteryLedger,
  residentId: string,
  occupation: string,
): number {
  return ledger.readings[masteryKey(residentId, occupation)]?.mastery ?? 1;
}

/** One resident's own reading at a given instant, with the projected decline day refreshed. */
export function ownMasteryReading(
  ledger: MasteryLedger,
  residentId: string,
  occupation: string,
  now: number,
  daysPerMonth = 30,
): MasteryReading | undefined {
  const reading = ledger.readings[masteryKey(residentId, occupation)];
  if (reading === undefined) return undefined;
  if (reading.mastery <= reading.floor) return normalizedReading(reading);
  return normalizedReading(reading, now + daysPerMonth * 24 * 60 * 60 * 1_000);
}

/** A reading is valid when it stays inside its tier and reports a floor it never crosses. */
export function masteryReadingIsBounded(reading: MasteryReading): boolean {
  return (
    Number.isFinite(reading.mastery) &&
    Number.isFinite(reading.floor) &&
    reading.mastery >= reading.floor - 1e-9 &&
    reading.mastery <= 1 + 1e-9 &&
    reading.floor >= 0 &&
    reading.floor <= 1
  );
}
