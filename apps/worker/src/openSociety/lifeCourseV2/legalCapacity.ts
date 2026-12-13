/**
 * Who may act in their own name, by the committed life-course ledger (`life-course-v2`): the
 * world's own check, not the scheduler's. Live run 4 (county-g2, 150) woke three infants and six
 * small children with no simulated mind 101 times on the full adult prompt; a 235-day-old applied
 * for public posts and stocked a counter, a 5-year-old went looking for work. The brain law
 * (`brainProfile.ts`) said they have no mind; nothing read it.
 *
 * - `none` (no mind): no wake, and no act of their own; only their body's own needs (eating,
 *   sleeping) when a habit or care runs them.
 * - `everyday` (a minor): going about, eating, sleeping, school, talking and messages, notes and
 *   habits, buying at a counter, gifts, writing.
 * - `everyday-and-work` (a minor of working stage): also working for a firm.
 * - `full` (an adult): everything. A town without the ledger, or a resident it does not hold, is
 *   treated as adult (the earlier towns behave as before).
 */
import {
  civilCapacityFor,
  residentBrainProfile,
  residentStage,
  type CivilCapacity,
} from '@aivilization/society';
import type { OpenSocietyState } from '../types';

export function legalCapacityOf(state: OpenSocietyState, actorId: string): CivilCapacity {
  const ledger = state.lifeCourse;
  if (ledger?.residents[actorId] === undefined) return 'full';
  return civilCapacityFor(residentStage(ledger, actorId), residentBrainProfile(ledger, actorId));
}

/** Whether this resident has a mind to wake: the scheduler and `beginTurn` ask this. */
export function hasMindToWake(state: OpenSocietyState, actorId: string): boolean {
  return legalCapacityOf(state, actorId) !== 'none';
}

/** What a body does for itself without a mind: its own food and rest. */
const BODY_NEEDS = new Set(['world.eat', 'world.consume', 'world.sleep', 'world.stop_rest']);

/** A minor's own everyday acts (mutating capabilities; reading is always allowed). */
const EVERYDAY = new Set([
  ...BODY_NEEDS,
  'world.move',
  'world.study',
  'world.stop_study',
  'world.apply_exam',
  'world.doctor',
  'world.give',
  'body.plan',
  'body.stop',
  'body.cancel',
  'transit.ride',
  'transit.cancel',
  'nearby.speak',
  'messages.send',
  'messages.read',
  'follow.follow',
  'follow.read',
  'follow.unfollow',
  'blocks.add',
  'blocks.remove',
  'notifications.configure',
  'cognition.update',
  'schedule.wait',
  'schedule.remind',
  'schedule.cancel',
  'schedule.configure',
  'habits.set',
  'routines.set',
  'routines.cancel',
  'routines.pause',
  'routines.resume',
  'routines.confirm',
  'routines.reflection',
  'orders.buy-now',
  'orders.pay',
  'orders.confirm',
  'orders.cancel',
  'orders.review',
  'reviews.attach',
  'files.create',
  'files.update',
  'files.delete',
]);

/** Working for a firm, for a minor of working stage. */
const WORK = new Set([
  'world.work',
  'world.stop_work',
  'world.join_enterprise',
  'world.leave_enterprise',
  'world.claim_wage',
  'production.gather',
  'production.start',
  'production.leave',
]);

/**
 * The refusal for an act this resident may not do in their own name, or undefined. `mutates` is
 * the capability's own flag: reading the world is never refused to someone awake.
 */
export function capacityRefusal(
  state: OpenSocietyState,
  actorId: string,
  name: string,
  mutates: boolean,
): { readonly reason: string; readonly data: Readonly<Record<string, unknown>> } | undefined {
  const capacity = legalCapacityOf(state, actorId);
  if (capacity === 'full') return undefined;
  const allowed =
    capacity === 'none'
      ? BODY_NEEDS.has(name)
      : !mutates || EVERYDAY.has(name) || (capacity === 'everyday-and-work' && WORK.has(name));
  if (allowed) return undefined;
  return {
    reason: 'no-legal-capacity',
    data: {
      capacity,
      capability: name,
      note:
        capacity === 'none'
          ? 'A small child does not act in their own name; their household cares for them.'
          : 'A minor does everyday things in their own name (going about, school, talking, buying at a counter, gifts); contracts, public posts, firms, selling, trade with the outside, credit and lawsuits are for adults.',
    },
  };
}
