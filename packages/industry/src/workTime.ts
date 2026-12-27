/**
 * What somebody's hand does to the time a piece of work takes: the one place that says so, for who
 * plans the work, who checks it and who tells the owner what a new hand costs. `hand` is 1 for one
 * who is practised at the trade.
 */

/** The longest shift there is. */
const FULL_SHIFT_MS = 8 * 3_600_000;

/**
 * A batch by a calibrated recipe: half as good a hand takes twice as long, but no longer than a full
 * day for what a practised hand does in one: whoever is new to a trade could else never begin.
 */
export const recipeBatchMs = (workMs: number, hand: number): number =>
  Math.max(1, Math.min(Math.round(workMs / Math.max(0.01, hand)), Math.max(FULL_SHIFT_MS, workMs)));

/** A method of somebody's own: how its time is stretched, from 1.2 for no hand at all to 0.8. */
export const methodStretch = (hand: number): number => 1.2 - 0.4 * Math.min(1, Math.max(0, hand));

/** Of the time a hand takes, the share a practised one would have needed. */
export const practisedShare = (work: 'recipe' | 'definition', hand: number): number =>
  work === 'recipe' ? Math.min(1, Math.max(0.01, hand)) : methodStretch(1) / methodStretch(hand);
