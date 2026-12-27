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
  refusal,
  type PlainRefusalCode,
  type RefusalReason,
  type StatedRefusal,
} from '@aivilization/sim-core';
import { isAgentOnOutwork, outworkAway, parseEnterprisePartyId } from '@aivilization/world';
import {
  civilCapacityFor,
  residentAgeDays,
  residentBrainProfile,
  residentStage,
  type CivilCapacity,
} from '@aivilization/society';
import type { AgreementLeg } from '@aivilization/agreements';
import { familyOf } from '../household/family';
import { presentAtPlace } from '../nearby/nearbyIndex';
import type { OpenSocietyState } from '../types';
import { residentMoneyArguments } from '../units/residentMoney';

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
 * The job and shift of an employment agreement this call makes or accepts (template employ;
 * an accepted agreement whose terms are only a job and its shift), else undefined.
 */
function employmentTerms(
  state: OpenSocietyState,
  name: string,
  args: Readonly<Record<string, unknown>>,
):
  | {
      readonly leaveAt: unknown;
      readonly workUntil: unknown;
      readonly occupation: unknown;
      readonly placeId: unknown;
    }
  | undefined {
  if (name === 'agreements.propose' && args.template === 'employ') {
    const values = (args.values ?? {}) as Readonly<Record<string, unknown>>;
    return {
      leaveAt: values.leaveAt,
      workUntil: values.workUntil,
      occupation: values.occupation,
      placeId: values.place,
    };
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
    placeId: shift.spec.placeId,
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
    // Whatever the job is called, it is done where the heavy trade is.
    const trade = Object.values(state.world.enterprises).find(
      (firm) => firm.status !== 'closed' && firm.placeId === args.placeId,
    )?.occupationName;
    if (args.placeId !== undefined && heavy(trade)) return { occupation: trade };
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

/** The hours a minor may work in a day, where they have worked them today; undefined: they may go on. */
export function lightWorkDone(state: OpenSocietyState, actorId: string): number | undefined {
  const work = state.childhood?.work;
  return work !== undefined &&
    (ageDaysOf(state, actorId) ?? 0) < work.lightWorkUntilAgeDays &&
    workedTodaySeconds(state, actorId) >= work.lightWorkMaxHoursPerDay * 3_600
    ? work.lightWorkMaxHoursPerDay
    : undefined;
}

/** The most a minor works in a day. */
export const lightWorkHours = (state: OpenSocietyState): number =>
  state.childhood?.work.lightWorkMaxHoursPerDay ?? 8;

const lightWorkOnly = (state: OpenSocietyState): RefusalReason =>
  refusal('light-work-only', {
    maxHoursPerDay: state.childhood?.work.lightWorkMaxHoursPerDay ?? 0,
    heavy: state.childhood?.work.heavyOccupations ?? [],
  });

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
  'nearby.speak',
  'messages.send',
  'groups.open',
  'groups.add',
  'groups.say',
  'groups.leave',
  'blocks.add',
  'blocks.remove',
  'schedule.wait',
  'schedule.remind',
  'habits.set',
  'routines.set',
  'routines.cancel',
  'routines.pause',
  'routines.resume',
  'routines.confirm',
  'orders.buy-now',
  'orders.pay',
  'orders.confirm',
  'orders.cancel',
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

/**
 * A minor pays with the money in their hand: to the person before them, or at the firm they stand
 * in, and less than the town calls a large payment (`largePaymentThreshold`).
 */
function isPocketMoney(
  state: OpenSocietyState,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  largeCents: number | undefined,
): boolean {
  const { targetId } = args;
  if (name !== 'payments.transfer' || typeof targetId !== 'string') return false;
  if (args.asEnterpriseId !== undefined || largeCents === undefined) return false;
  const cents = residentMoneyArguments(name, args).amount;
  const here = state.world.agents[actorId]?.locationId;
  if (typeof cents !== 'number' || !(cents < largeCents) || typeof here !== 'string') return false;
  const firmId = parseEnterprisePartyId(targetId);
  return (
    presentAtPlace(state, actorId, here) &&
    (firmId === undefined
      ? presentAtPlace(state, targetId, here)
      : state.world.enterprises[firmId]?.placeId === here)
  );
}

/** Children swap contacts with whoever they meet. */
const isEverydayFeature = (name: string, args: Readonly<Record<string, unknown>>): boolean =>
  name === 'feature.invoke' &&
  (args.operation === 'contacts.exchange' ||
    args.operation === 'industry.stop' ||
    // A child cooks at home; for a firm it would be work.
    (args.operation === 'industry.make' &&
      (args.payload as { readonly enterpriseId?: unknown } | undefined)?.enterpriseId ===
        undefined));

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
  /** What counts as a large payment for them, where the town says. */
  largeCents?: number,
):
  | { readonly reason: RefusalReason; readonly data: Readonly<Record<string, unknown>> }
  | undefined {
  const capacity = legalCapacityOf(state, actorId);
  if (capacity === 'full') return undefined;
  // Being employed is an agreement (template employ): a minor of working age may make or accept
  // one whose only terms are the job and its shift, within light work; declining anything is theirs.
  if (name === 'agreements.respond' && args.answer === 'decline') return undefined;
  const job = employmentTerms(state, name, args);
  if (job !== undefined && capacity === 'everyday-and-work') {
    const light = lightWorkRefusal(state, actorId, 'habits.set', {
      kind: 'commute-work',
      leaveAt: job.leaveAt,
      workUntil: job.workUntil,
      occupationName: job.occupation,
      placeId: job.placeId,
    });
    return light === undefined
      ? undefined
      : {
          reason: lightWorkOnly(state),
          data: {
            ...light,
          },
        };
  }
  const commute =
    ((name === 'habits.set' || name === 'routines.set') && args.kind === 'commute-work') ||
    (name === 'routines.confirm' &&
      (state.residents[actorId]?.routines ?? []).some(
        (routine) => routine.id === args.id && routine.spec.kind === 'commute-work',
      ));
  if (capacity === 'everyday' && commute) return { reason: refusal('too-young-to-work'), data: {} };
  if (capacity === 'everyday-and-work' && (WORK.has(name) || commute)) {
    const light = lightWorkRefusal(state, actorId, name, args);
    if (light !== undefined)
      return {
        reason: lightWorkOnly(state),
        data: {
          ...light,
        },
      };
  }
  const allowed =
    capacity === 'none'
      ? BODY_NEEDS.has(name)
      : !mutates ||
        EVERYDAY.has(name) ||
        isOwnParcelPickup(name, args) ||
        isEverydayFeature(name, args) ||
        isPocketMoney(state, actorId, name, args, largeCents) ||
        (capacity === 'everyday-and-work' && (WORK.has(name) || isLightDeliveryGig(name, args)));
  if (allowed) return undefined;
  if (capacity === 'everyday' && (job !== undefined || isPaidWork(actorId, name, args)))
    return { reason: refusal('too-young-to-work'), data: {} };
  if (name === 'payments.transfer' && args.asEnterpriseId === undefined && capacity !== 'none')
    return {
      reason: refusal('minor-pays-in-hand', { belowCents: largeCents ?? 0 }),
      data: {},
    };
  return {
    reason: refusal('no-legal-capacity'),
    data: {
      note:
        capacity === 'none'
          ? '小孩子不自己办事，由家里照料。'
          : '未成年人可以自己出门、上学、说话、在柜台买东西、送礼、当面付一笔小钱（不到一天的工钱）；大额付款、签约、公职、开店、卖东西、对外贸易、借贷和打官司要成年人来办。',
    },
  };
}

/** Whether this would have them work for pay: for a firm, or for whoever asked for one thing. */
function isPaidWork(
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
): boolean {
  if (name === 'agreements.propose') return args.template === 'paid_task' && args.side !== 'pay';
  const legs = Array.isArray(args.legs) ? (args.legs as readonly AgreementLeg[]) : [];
  return (
    WORK.has(name) ||
    legs.some((leg) => leg.kind === 'employ' || (leg.kind === 'deed' && leg.from === actorId))
  );
}

/** Town tools that are an adult's altogether; what the others do is judged act by act. */
const ADULT_TOOLS: ReadonlySet<string> = new Set([
  'port_trade',
  'manage_enterprise',
  'set_shop_policy',
  'build_on_land',
  'manage_property',
  'market_sell',
  'bank_account',
  'vote',
  'civic_governance',
  'court_case',
  'leave_town',
]);
/** Town tools that need the caller's body in town. */
const IN_TOWN_TOOLS: ReadonlySet<string> = new Set([
  'go_to',
  'eat_or_use',
  'cook_or_craft',
  'sleep_or_rest',
  'health_or_study',
  'market_buy',
  'market_sell',
  'port_trade',
  'manage_enterprise',
  'build_on_land',
  'manage_property',
  'bank_account',
]);

/** What this resident may not do at all now, whatever the arguments: said before anything else. */
export function toolCapacityRefusal(
  state: OpenSocietyState,
  actorId: string,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): PlainRefusalCode | StatedRefusal<'outwork-away'> | undefined {
  const inTown =
    IN_TOWN_TOOLS.has(tool) ||
    args.swap_contacts === true ||
    (tool === 'job_employment' && args.action === 'post_job') ||
    (tool === 'transfer_pay' && args.commodity !== undefined);
  if (inTown && isAgentOnOutwork(state.world, actorId)) return outworkAway(state.world, actorId);
  const adults = ADULT_TOOLS.has(tool) || args.as_enterprise_id !== undefined;
  if (!adults || legalCapacityOf(state, actorId) === 'full') return undefined;
  return tool === 'vote' ? refusal('too-young-to-vote') : refusal('no-legal-capacity');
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
 * Paid work these legs would have a child of the signer's family do, whoever signs for them: it is
 * the child's work all the same, and falls under the rule for theirs. What a family has its own
 * child do at home is no hire. An agreement says who does the work in its words alone.
 */
export function workOfAMinorRefusal(
  state: OpenSocietyState,
  text: string,
  legs: readonly AgreementLeg[],
  nameOf: (id: string) => string,
): StatedRefusal<'agreement:work-of-a-minor'> | undefined {
  for (const leg of legs) {
    if (leg.kind !== 'deed' || (leg.priceCents ?? 0) === 0) continue;
    const words = `${text}\n${leg.text}`;
    for (const { id } of familyOf(state, leg.from)) {
      const capacity = legalCapacityOf(state, id);
      const name = nameOf(id);
      // By the whole name, or as people call them.
      const isNamed = words.includes(name) || (name.length > 2 && words.includes(name.slice(1)));
      if (capacity === 'full' || !isNamed) continue;
      if (familyOf(state, leg.to).some((one) => one.id === id)) continue;
      return refusal('agreement:work-of-a-minor', {
        personId: id,
        name,
        mayBeHired: capacity === 'everyday-and-work',
      });
    }
  }
  return undefined;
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
