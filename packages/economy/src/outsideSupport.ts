import type { OutsideWeaningTerms } from './outsidePort';

/**
 * Weaning a town off the extra help of the outside, good by good. Help is taken back a step when the
 * town has supplied itself for some rounds in a row, and given back a step as soon as somebody goes
 * without. Only the extra buying is ever taken back; common trade stays.
 */

/** What became of one good in the town on one day. */
export type SupplyDay = {
  /** Made here, or come from another town. */
  readonly supplied: number;
  /** Bought by people and firms of the town, or sent to another town. */
  readonly taken: number;
  readonly imported: number;
  /** Somebody could not get it, or whoever makes it could not go on. */
  readonly failed: boolean;
};

/**
 * One round of a good: some of what there was is taken, and a new batch is there after it. That the
 * maker could pay for the next batch is what the new batch shows.
 */
export type SupplyRound = Omit<SupplyDay, 'failed'> & { readonly days: number };

export type GoodSupport = {
  /** How much of the extra help is left: 1 is all of it. */
  readonly share: number;
  /** Rounds in a row the town supplied itself. */
  readonly goodRounds: number;
  readonly round: SupplyRound;
  /** What the town needed a day in the round before. */
  readonly need?: number;
};

const NEW_ROUND: SupplyRound = { days: 0, supplied: 0, taken: 0, imported: 0 };
export const FULL_SUPPORT: GoodSupport = { share: 1, goodRounds: 0, round: NEW_ROUND };

const tidy = (value: number): number => Math.round(value * 1e6) / 1e6;

export function reviewSupport(
  before: GoodSupport,
  day: SupplyDay,
  terms: OutsideWeaningTerms,
): GoodSupport {
  const giveBack = tidy(Math.min(1, before.share + terms.step));
  if (day.failed) return { ...before, share: giveBack, goodRounds: 0, round: NEW_ROUND };
  const round: SupplyRound = {
    days: before.round.days + 1,
    supplied: tidy(before.round.supplied + day.supplied),
    taken: tidy(before.round.taken + day.taken),
    imported: tidy(before.round.imported + day.imported),
  };
  if (!(day.supplied > 0 && before.round.taken > 0)) return { ...before, round };
  const need = tidy((round.taken + round.imported) / round.days);
  const next = { need, round: NEW_ROUND };
  // The outside is back in the place the help had left to the town.
  if (round.taken < terms.ownShare * (round.taken + round.imported))
    return { ...next, share: giveBack, goodRounds: 0 };
  const good =
    round.taken >= terms.takenShare * round.supplied &&
    before.need !== undefined &&
    need >= terms.needHeld * before.need;
  if (!good) return { ...next, share: before.share, goodRounds: 0 };
  return before.goodRounds + 1 < terms.rounds
    ? { ...next, share: before.share, goodRounds: before.goodRounds + 1 }
    : { ...next, share: tidy(Math.max(0, before.share - terms.step)), goodRounds: 0 };
}
