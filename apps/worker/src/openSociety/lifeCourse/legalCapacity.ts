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
  residentAgeDays,
  residentBrainProfile,
  residentStage,
  type CivilCapacity,
} from '@aivilization/society';
import type { AgreementLeg } from '@aivilization/agreements';
import type { OpenSocietyState } from '../types';

/** The resident's age in days by the ledger, or undefined when the town keeps none for them. */
export function ageDaysOf(state: OpenSocietyState, actorId: string): number | undefined {
  const ledger = state.lifeCourse;
  if (ledger?.residents[actorId] === undefined) return undefined;
  return residentAgeDays(ledger, actorId, state.world.clock.now);
}

export function legalCapacityOf(state: OpenSocietyState, actorId: string): CivilCapacity {
  const ledger = state.lifeCourse;
  if (ledger?.residents[actorId] === undefined) return 'full';
  const capacity = civilCapacityFor(
    residentStage(ledger, actorId),
    residentBrainProfile(ledger, actorId),
  );
  // childhood-v1: the working age is the definition's (16 here), not the stage's.
  const work = state.childhood?.work;
  if (work === undefined || capacity === 'none' || capacity === 'full') return capacity;
  return (ageDaysOf(state, actorId) ?? 0) >= work.minAgeDays ? 'everyday-and-work' : 'everyday';
}

/**
 * Seconds of labour credited to this resident since the current town day began (the mood
 * policy's labour record, which every county-g2 town keeps); 0 in a town without it.
 */
export function workedTodaySeconds(state: OpenSocietyState, actorId: string): number {
  const dayMs = state.interruptClock?.dayLengthMs ?? 86_400_000;
  const now = state.world.clock.now;
  const dayStart = Math.floor(now / dayMs) * dayMs;
  const buckets = state.world.moodByAgent?.[actorId]?.laborBuckets ?? [];
  return (
    buckets
      .filter((bucket) => bucket.at > dayStart && bucket.at <= now)
      .reduce((sum, bucket) => sum + bucket.laborMs, 0) / 1_000
  );
}

/**
 * The job and shift of an employment agreement this call makes or accepts (template employ or
 * apply-job; an accepted agreement whose terms are only a job and its shift), else undefined.
 */
function employmentTerms(
  state: OpenSocietyState,
  name: string,
  args: Readonly<Record<string, unknown>>,
):
  | { readonly leaveAt: unknown; readonly workUntil: unknown; readonly occupation: unknown }
  | undefined {
  if (
    name === 'agreements.propose' &&
    (args.template === 'apply-job' || args.template === 'employ')
  ) {
    const values = (args.values ?? {}) as Readonly<Record<string, unknown>>;
    return { leaveAt: values.leaveAt, workUntil: values.workUntil, occupation: values.occupation };
  }
  if (name !== 'agreements.respond' || args.answer !== 'accept') return undefined;
  // The legs of the agreement accepted: the one its ref names, or (`acceptRefusal`) one proposed.
  const legs = Array.isArray(args.legs)
    ? (args.legs as readonly AgreementLeg[])
    : typeof args.ref === 'string'
      ? state.agreements?.agreements[args.ref]?.legs
      : undefined;
  if (legs === undefined) return undefined;
  if (!legs.every((leg) => leg.kind === 'employ' || leg.kind === 'habit')) return undefined;
  // A job with its shift, or a shift alone (the employer's 排班): light work for a minor who works.
  const shift = legs.find((leg) => leg.kind === 'habit');
  if (shift?.kind !== 'habit' || shift.spec.kind !== 'commute-work') return undefined;
  return {
    leaveAt: shift.spec.leaveAt,
    workUntil: shift.spec.workUntil,
    occupation: shift.spec.occupationName,
  };
}

/** childhood-v1: a minor of working age may do light work only (hours a day and trade). */
function lightWorkRefusal(
  state: OpenSocietyState,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> | undefined {
  const work = state.childhood?.work;
  if (work === undefined || (ageDaysOf(state, actorId) ?? 0) >= work.lightWorkUntilAgeDays)
    return undefined;
  const heavy = (occupation: unknown) =>
    typeof occupation === 'string' && work.heavyOccupations.includes(occupation);
  const maxSeconds = work.lightWorkMaxHoursPerDay * 3_600;
  if (name === 'world.work') {
    if (heavy(args.occupationName)) return { occupation: args.occupationName };
    // A day's cap, not a session's: what they already worked today counts (the labour the world
    // credited to them since this town day began).
    const worked = workedTodaySeconds(state, actorId);
    if (typeof args.laborSeconds === 'number' && worked + args.laborSeconds > maxSeconds)
      return {
        maxHoursPerDay: work.lightWorkMaxHoursPerDay,
        workedTodayHours: Math.round((worked / 3_600) * 10) / 10,
      };
  }
  if ((name === 'habits.set' || name === 'routines.set') && args.kind === 'commute-work') {
    if (heavy(args.occupationName)) return { occupation: args.occupationName };
    const minutes = (clock: unknown) => {
      const m = typeof clock === 'string' ? /^(\d{1,2}):(\d{2})$/u.exec(clock.trim()) : null;
      return m === null ? undefined : Number(m[1]) * 60 + Number(m[2]);
    };
    const from = minutes(args.leaveAt);
    const to = minutes(args.workUntil);
    if (from !== undefined && to !== undefined && to - from > work.lightWorkMaxHoursPerDay * 60)
      return { maxHours: work.lightWorkMaxHoursPerDay };
  }
  if (name === 'world.apply_job' && heavy(args.occupationName))
    return { occupation: args.occupationName };
  if (name === 'world.join_enterprise' && typeof args.enterpriseId === 'string')
    if (heavy(state.world.enterprises[args.enterpriseId]?.occupationName))
      return { occupation: state.world.enterprises[args.enterpriseId]?.occupationName };
  return undefined;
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
  'world.apply_job',
  'world.join_enterprise',
  'world.leave_enterprise',
  'world.claim_wage',
  'production.gather',
  'production.start',
  'production.leave',
]);

/** Picking up one's own parcel or online order is an everyday act (matching `orders.buy-now`). */
function isOwnParcelPickup(name: string, args: Readonly<Record<string, unknown>>): boolean {
  if (name === 'parcels.collect') return args.gigDeliver !== true;
  if (name === 'world.online_trade') return args.action === 'pickup';
  return false;
}

/** Local errand delivery gigs are light work allowed for working-stage minors (16–17), not <16. */
function isLightDeliveryGig(name: string, args: Readonly<Record<string, unknown>>): boolean {
  if (name === 'parcels.collect') return args.gigDeliver === true;
  if (name === 'world.online_trade')
    return args.action === 'gig_deliver' || args.action === 'complete_delivery';
  return false;
}

/**
 * The refusal for an act this resident may not do in their own name, or undefined. `mutates` is
 * the capability's own flag: reading the world is never refused to someone awake.
 */
export function capacityRefusal(
  state: OpenSocietyState,
  actorId: string,
  name: string,
  mutates: boolean,
  args: Readonly<Record<string, unknown>> = {},
): { readonly reason: string; readonly data: Readonly<Record<string, unknown>> } | undefined {
  const capacity = legalCapacityOf(state, actorId);
  if (capacity === 'full') return undefined;
  // Being employed is an agreement (employ, apply-job): a minor of working age may make or accept
  // one whose only terms are the job and its shift, within light work; declining anything is theirs.
  if (name === 'agreements.respond' && args.answer === 'decline') return undefined;
  const job = employmentTerms(state, name, args);
  if (job !== undefined && capacity === 'everyday-and-work') {
    const light = lightWorkRefusal(state, actorId, 'habits.set', {
      kind: 'commute-work',
      leaveAt: job.leaveAt,
      workUntil: job.workUntil,
      occupationName: job.occupation,
    });
    return light === undefined
      ? undefined
      : {
          reason: 'light-work-only',
          data: {
            ...light,
            note: `Under 18 only light work: at most ${state.childhood?.work.lightWorkMaxHoursPerDay} hours a day, and not ${state.childhood?.work.heavyOccupations.join(', ')}.`,
          },
        };
  }
  const commute =
    ((name === 'habits.set' || name === 'routines.set') && args.kind === 'commute-work') ||
    (name === 'routines.confirm' &&
      (state.residents[actorId]?.routines ?? []).some(
        (routine) => routine.id === args.id && routine.spec.kind === 'commute-work',
      ));
  if (capacity === 'everyday' && commute)
    return {
      reason: 'no-legal-capacity',
      data: { capacity, capability: name, note: 'Nobody is employed below the working age.' },
    };
  if (capacity === 'everyday-and-work' && (WORK.has(name) || commute)) {
    const light = lightWorkRefusal(state, actorId, name, args);
    if (light !== undefined)
      return {
        reason: 'light-work-only',
        data: {
          ...light,
          note: `Under 18 only light work: at most ${state.childhood?.work.lightWorkMaxHoursPerDay} hours a day, and not ${state.childhood?.work.heavyOccupations.join(', ')}.`,
        },
      };
  }
  const allowed =
    capacity === 'none'
      ? BODY_NEEDS.has(name)
      : !mutates ||
        EVERYDAY.has(name) ||
        isOwnParcelPickup(name, args) ||
        (capacity === 'everyday-and-work' && (WORK.has(name) || isLightDeliveryGig(name, args)));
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

/**
 * Why this resident could not accept an agreement with these legs, or undefined: the very check
 * their `respond accept` meets, asked before it is offered (the proposer is refused on the spot,
 * and a minor's pending answers leave out what they cannot sign; live run 7: adults offered
 * contracts to minors, one accepted 16 times and was refused 16 times).
 */
export function acceptRefusal(
  state: OpenSocietyState,
  actorId: string,
  legs: readonly AgreementLeg[],
): ReturnType<typeof capacityRefusal> {
  return capacityRefusal(state, actorId, 'agreements.respond', true, { answer: 'accept', legs });
}

/**
 * childhood-v1: a child's mind (`brain: 'light'`) wakes on a small dossier; the wake step guardrail
 * is the town policy maxCallsPerTurn shared with adults and reply wakes. Undefined for everyone else.
 */
export function lightMindOf(
  state: OpenSocietyState,
  actorId: string,
):
  | {
      readonly profile: 'light';
      readonly dossierTokens: number;
      readonly wakeTokens: number;
      readonly maxSteps: number;
    }
  | undefined {
  const terms = state.childhood?.lightMind;
  if (terms === undefined || state.lifeCourse?.residents[actorId]?.brain !== 'light')
    return undefined;
  return { profile: 'light', ...terms };
}
