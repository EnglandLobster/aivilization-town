import type { EmergencyCategory, InterruptFilterPreferences } from '@aivilization/society';
import { isEmergencyCategory } from '@aivilization/society';

export const OPEN_AGENT_POLICY_VERSION = 'open-agent-runtime-v1';
export const OPEN_AGENT_CONTEXT_VERSION = 'open-agent-context-v1';
export type OpenAgentPolicy = {
  readonly version: typeof OPEN_AGENT_POLICY_VERSION;
  readonly contextVersion: typeof OPEN_AGENT_CONTEXT_VERSION;
  readonly maxCallsPerTurn: number;
  readonly maxQueryItems: number;
  readonly contextCognition: number;
  readonly contextMemories: number;
  readonly contextMessages: number;
  readonly contextPeople: number;
  readonly maxResultChars: number;
  readonly freeActivityIntervalMs: number;
  /**
   * Simulation time charged after each round; absent v1 manifests use 1000 ms. Not charged when a
   * wake grid is set: the grid already separates a resident's opportunities.
   */
  readonly opportunityCadenceMs?: number;
  /** Absent: every direct message wakes its recipient immediately (historical behavior). */
  readonly messageWake?: OpenAgentMessageWakePolicy;
  /** Absent: an opportunity starts at the resident's exact wake time (historical behavior). */
  readonly wakeGrid?: OpenAgentWakeGridPolicy;
  /**
   * schedule-order-v1: how residents due at the same instant are ordered before the runner's slots
   * take them (and so the order their decisions commit in). Absent: longest-waiting first, ties by
   * actor id (historical behavior).
   */
  readonly scheduleOrder?: OpenAgentScheduleOrderPolicy;
  /**
   * wake-window-v1 (gen2): the clock may move while wakes run, at most `lookaheadMs` past the start
   * of the oldest one still running, and the first wakes are spread over the opening. Requires the
   * wake grid. Absent: the clock moves only when nobody is running (the barrier schedule).
   */
  readonly wakeWindow?: OpenAgentWakeWindowPolicy;
  /** Absent: context shows the first `contextCognition` entries as previews (historical behavior). */
  readonly memory?: OpenAgentMemoryPolicy;
  /** Absent: of everything addressed to a resident, only direct messages wake them. */
  readonly addressedWake?: OpenAgentAddressedWakePolicy;
  /** Absent: residents have no body executor; every action needs a live opportunity. */
  readonly body?: OpenAgentBodyPolicy;
  /** Absent: residents keep no routines; nothing runs on their behalf between opportunities. */
  readonly routines?: OpenAgentRoutinesPolicy;
  /** Absent: nothing interrupts a running activity to wake the resident early. */
  readonly interrupts?: OpenAgentInterruptsPolicy;
  /** Absent: times are raw simulated milliseconds only (historical behavior). */
  readonly readableTime?: OpenAgentReadableTimePolicy;
  /**
   * resident-nearby-v1: who is at this place, in arrival order and with totals, and what is said
   * face to face while both are there. Requires interrupts; absent: no presence or in-person talk.
   */
  readonly nearby?: OpenAgentNearbyPolicy;
  /**
   * resident-mood-v1: two private dimensions (mood, stress) and the efficiency multiplier they
   * drive, including illness. Requires interrupts; absent: the historical stochastic illness.
   */
  readonly mood?: OpenAgentMoodPolicy;
  /** city-apps-v2: the six town apps as one facade over existing commands. Absent: no facade. */
  readonly cityLedgers?: OpenAgentCityLedgersPolicy;
  /** attested-reviews-v1: one review record per (fact, author). Absent: market-street reviews only. */
  readonly attestedReviews?: OpenAgentAttestedReviewsPolicy;
  /** resident-follow-v1: following a resident's public speech by time. Absent: no following. */
  readonly follow?: OpenAgentFollowPolicy;
  /** household-registry-v1: partnerships, kin and their agreements. Absent: no household records. */
  readonly household?: OpenAgentHouseholdPolicy;
  /**
   * heterogeneous-brain-v1 (W4 Wave 0 contract): brain tiers decide only when a resident wakes and
   * which model it runs on, never what it may do. Absent: every resident wakes by the same rules
   * (historical behavior); no manifest carries it until block Ⅲ wires the policy.
   */
  readonly brainTiers?: OpenAgentBrainTiersPolicy;
  /** appointments-v1: typed meetings the other side agrees to; the body goes there. Absent: none. */
  readonly appointments?: OpenAgentAppointmentsPolicy;
  /** social-need-v1: a body state that only committed company refills. Absent: none. */
  readonly socialNeed?: OpenAgentSocialNeedPolicy;
  /** tiered-history-v1: own experiences folded by day, week and month. Absent: the raw list. */
  readonly tieredHistory?: OpenAgentTieredHistoryPolicy;
  /**
   * overhearing-v1: face-to-face words reach the others awake at the same place (front stage); a
   * whisper reaches only the named listeners (back stage). Requires nearby. Absent: words reach
   * only the named listeners.
   */
  readonly overhearing?: OpenAgentOverhearingPolicy;
  /**
   * stakes-feed-v1: the resident's objective stakes (debts, orders, employer, rivals for the same
   * thing) and the public facts about those parties since their last wake, by time. Absent: none.
   */
  readonly stakesFeed?: OpenAgentStakesFeedPolicy;
  /**
   * resident-perception-v1: bounded natural perception projection (own body, weather, who and
   * what is here, own messages, own stakes and appointments) enters context before inquiry.
   * Absent: no perception slice (historical context bytes).
   */
  readonly perception?: OpenAgentPerceptionPolicy;
  /**
   * life-scheduler-v1: ordinary events merge into regular wake windows, major events may
   * interrupt promptly, ordinary events do not wake a sleeping resident, and a free wake states
   * objective facts without prescribing a task. Absent: historical scheduler behavior.
   */
  readonly lifeScheduler?: OpenAgentLifeSchedulerPolicy;
  /**
   * resident-temperament-v1: deterministic natural-language founding tendencies derived from the
   * town seed; never a score and never a rule for behavior. Absent: no temperament slice.
   */
  readonly temperament?: OpenAgentTemperamentPolicy;
  /**
   * resident-intentions-v1: four-horizon intentions in the resident memory log, recalled only by
   * their person/place/opportunity/time cues; conflicts, shelving and abandoning are allowed.
   * Absent: no intention interface.
   */
  readonly intentions?: OpenAgentIntentionsPolicy;
  /**
   * bank-capital-distribution-v1 (W5 Wave 0 contract): a bank dividend may not exceed retained
   * earnings. A founding-time town policy, not a resident one. Absent: BC3 alone (W4 behaviour).
   */
  readonly bankDistribution?: { readonly version: typeof BANK_DISTRIBUTION_POLICY_VERSION };
  /**
   * scale-engine-v3 (W5 Wave 0 contract): the engine's execution path only, never what is
   * committed. A founding-time town policy. Absent: the town's earlier engine.
   */
  readonly scaleEngine?: { readonly version: typeof SCALE_ENGINE_V3_POLICY_VERSION };
};

export const BANK_DISTRIBUTION_POLICY_VERSION = 'bank-capital-distribution-v1' as const;
export const SCALE_ENGINE_V3_POLICY_VERSION = 'scale-engine-v3' as const;
/** `body-input-v2`: the body input layer's tolerance tier (shape only, never terms). */
export const BODY_INPUT_TOLERANCE_V2 = 'body-input-v2' as const;

/**
 * `tiered-history-v1`: the context's raw list of recent experiences is cut to `recentItems` and
 * the resident's own experiences are shown folded by time: `recentDays` days one by one, weeks up
 * to `weekDays`, 30-day months up to `monthDays`; counts and the `namesPerSpan` people and places
 * named most. Mechanical counting only.
 */
export const TIERED_HISTORY_POLICY_VERSION = 'tiered-history-v1';
export type OpenAgentTieredHistoryPolicy = {
  readonly version: typeof TIERED_HISTORY_POLICY_VERSION;
  readonly recentItems: number;
  readonly recentDays: number;
  readonly weekDays: number;
  readonly monthDays: number;
  readonly namesPerSpan: number;
};

/**
 * `appointments-v1`: a resident proposes a meeting of a kind, at a place and a time, to one or a
 * few people. It stands for an invitee only when that invitee accepts it themselves; nobody's
 * silence or another's word makes it so, and an answer may be a refusal or a new time. When it
 * stands, each party's body sets off on foot at the time the walk needs, through the ordinary body
 * contract; at the start (plus `graceMs`) the town records who is there and who is not.
 */
export const APPOINTMENTS_POLICY_VERSION = 'appointments-v1';
export type OpenAgentAppointmentsPolicy = {
  readonly version: typeof APPOINTMENTS_POLICY_VERSION;
  /** The closed set of kinds a proposal may name. */
  readonly kinds: readonly string[];
  readonly maxInvitees: number;
  /** Open appointments (proposed or standing, not yet held) one resident may be party to. */
  readonly maxOpenPerResident: number;
  readonly minLeadMs: number;
  readonly maxLeadMs: number;
  readonly durationMs: number;
  /** Arriving this late still counts as attending. */
  readonly graceMs: number;
  /** The body leaves this long before the estimated walk would need to. */
  readonly departureBufferMs: number;
};
/**
 * `social-need-v1`: one body state, company, that falls with time alone and rises only with
 * committed company: two-way face-to-face talk and attended appointments. It is a fact about the
 * body shown to its owner, never a score, a ranking or advice.
 */
export const SOCIAL_NEED_POLICY_VERSION = 'social-need-v1';
export type OpenAgentSocialNeedPolicy = {
  readonly version: typeof SOCIAL_NEED_POLICY_VERSION;
  /** Points lost per simulated hour (0–100 scale). */
  readonly decayPerHour: number;
  /** Points one two-way face-to-face statement adds. */
  readonly perStatement: number;
  /** Points one attended appointment adds. */
  readonly perAppointment: number;
  /** The fold covers this many simulated hours before now, starting from 0. */
  readonly windowHours: number;
};
/**
 * `overhearing-v1` (owner-approved 2026-12-12): speech is physical. Words said face to face are also
 * heard by the others standing at the same place who are not asleep or travelling, in arrival order
 * up to a cap; a whisper is heard by its named listeners only, and the others learn only that it
 * happened. Code never passes words on: retelling is a resident's own act.
 */
export const OVERHEARING_POLICY_VERSION = 'overhearing-v1';
export type OpenAgentOverhearingPolicy = {
  readonly version: typeof OVERHEARING_POLICY_VERSION;
  /** Bystanders who hear one statement, in arrival order. */
  readonly maxOverhearers: number;
  /** Overheard statements shown in one wake's context, newest first. */
  readonly maxShown: number;
};
/** `resident-perception-v1`: bounded natural perception projection, read-only. */
export const RESIDENT_PERCEPTION_POLICY_VERSION = 'resident-perception-v1';
export type OpenAgentPerceptionPolicy = {
  readonly version: typeof RESIDENT_PERCEPTION_POLICY_VERSION;
};
/** `life-scheduler-v1`: life-like event classification, merging, sleep protection and free wakes. */
export const LIFE_SCHEDULER_POLICY_VERSION = 'life-scheduler-v1';
export type OpenAgentLifeSchedulerPolicy = {
  readonly version: typeof LIFE_SCHEDULER_POLICY_VERSION;
};
/** `resident-temperament-v1`: deterministic natural-language founding tendencies, read-only. */
export const RESIDENT_TEMPERAMENT_POLICY_VERSION = 'resident-temperament-v1';
export type OpenAgentTemperamentPolicy = {
  readonly version: typeof RESIDENT_TEMPERAMENT_POLICY_VERSION;
};
/** `resident-intentions-v1`: four-horizon intentions in the memory log, recalled by cues only. */
export const RESIDENT_INTENTIONS_POLICY_VERSION = 'resident-intentions-v1';
export type OpenAgentIntentionsPolicy = {
  readonly version: typeof RESIDENT_INTENTIONS_POLICY_VERSION;
};
/**
 * `stakes-feed-v1` (owner-approved 2026-12-12, architecture §5): the signpost layer widened from
 * "addressed to me" to "touching my stakes". A resident's stake parties are chosen by objective
 * relations only (counterparties of open debts, orders and deposits, employer and employees, other
 * sellers of a good they sell, rivals in an election or for a public job they applied to, the other
 * side of a court case, household); the feed lists the public facts about those parties since the
 * resident's last wake, newest first and capped. Nothing is scored, ranked or recommended.
 */
export const STAKES_FEED_POLICY_VERSION = 'stakes-feed-v1';
export type OpenAgentStakesFeedPolicy = {
  readonly version: typeof STAKES_FEED_POLICY_VERSION;
  /** Lines of the stakes ledger in one context, in the order the town folds them. */
  readonly maxLines: number;
  /** Feed items in one context, newest first. */
  readonly maxItems: number;
};
const finitePositive = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
/** Whether the appointments and social-need policies are well formed. */
export function validSocialPolicies(
  policy: Pick<OpenAgentPolicy, 'appointments' | 'socialNeed'>,
): boolean {
  const a = policy.appointments;
  const n = policy.socialNeed;
  return (
    (a === undefined ||
      (a.version === APPOINTMENTS_POLICY_VERSION &&
        Array.isArray(a.kinds) &&
        a.kinds.length > 0 &&
        a.kinds.every((kind) => typeof kind === 'string' && kind !== '') &&
        Number.isSafeInteger(a.maxInvitees) &&
        a.maxInvitees >= 1 &&
        Number.isSafeInteger(a.maxOpenPerResident) &&
        a.maxOpenPerResident >= 1 &&
        [a.minLeadMs, a.maxLeadMs, a.durationMs, a.graceMs, a.departureBufferMs].every(
          (value) => Number.isSafeInteger(value) && value >= 0,
        ) &&
        a.maxLeadMs > a.minLeadMs &&
        a.durationMs > 0)) &&
    (n === undefined ||
      (n.version === SOCIAL_NEED_POLICY_VERSION &&
        finitePositive(n.decayPerHour) &&
        finitePositive(n.perStatement) &&
        finitePositive(n.perAppointment) &&
        finitePositive(n.windowHours)))
  );
}

export const HETEROGENEOUS_BRAIN_POLICY_VERSION = 'heterogeneous-brain-v1';
/** The three tiers (RFC W4 §4): A for office and organisational seats, C for quiet routines. */
export const OPEN_AGENT_BRAIN_TIERS = ['A', 'B', 'C'] as const;
export type OpenAgentBrainTier = (typeof OPEN_AGENT_BRAIN_TIERS)[number];
export type OpenAgentBrainTiersPolicy = {
  readonly version: typeof HETEROGENEOUS_BRAIN_POLICY_VERSION;
  /** The largest share of residents on tier A; overflow runs the B model with A's wake rules. */
  readonly tierAShareCapBps: number;
  /** Simulated hours a significant event keeps a resident on tier A. */
  readonly significantEventWindowHours: number;
  /** Quiet simulated days (no significant event) before a routine-keeper may drop to tier C. */
  readonly tierCQuietDays: number;
  /** AC5: after an interrupt, a tier-C resident wakes no later than tier B's interrupt latency. */
  readonly tierBInterruptLatencyMs: number;
  /** A trade at or above this share (basis points) of the resident's cash is significant. */
  readonly largeTradeShareBps: number;
  /** Health below this is a significant event (and keeps the resident off tier C). */
  readonly healthThreshold: number;
  /** Employees from which an enterprise's controller holds an organisational seat (tier A). */
  readonly organisationSeatEmployees: number;
};
/**
 * `resident-body-v1`: one executor for body intents. A body intent is written once (by the
 * resident or a routine) and then carried out as ordinary admitted
 * capability calls under the resident's own identity. The bounds below cap what one intent may
 * hold and how long it stays valid; the terms guard still decides each step.
 */
export const RESIDENT_BODY_POLICY_VERSION = 'resident-body-v1';
export type OpenAgentBodyPolicy = {
  readonly version: typeof RESIDENT_BODY_POLICY_VERSION;
  /** Legs in one intent, including the trailing return leg. */
  readonly maxLegs: number;
  /** `validUntil - createdAt`: how far ahead a submitted intent may reach. */
  readonly maxIntentLifetimeMs: number;
  /** A single walking leg longer than this must be split or travelled by transit. */
  readonly maxWalkLegMs: number;
  /**
   * Friendly input tier for newly founded towns: a leg may be written as its single-key object
   * form (`{ go: { to } }`), and a `go` leg in a one-settlement town with no public transport may
   * omit `travel` (walking is the only mode). Absent keeps the strict stage 1 shape.
   */
  readonly acceptShorthandLegs?: boolean;
  /**
   * Implicit walking for a `go` leg that omitted `travel`, only when the town has exactly one
   * settlement and no public transit. Absent: `travel` is always required.
   */
  readonly defaultWalkInSoleSettlement?: boolean;
  /**
   * `body-input-v2` (W5 Wave 0 contract): normalize the input shape (scalar travel, a recoverable
   * leg kind, an unambiguous stock reference) and report each rewrite; never fills an amount
   * consent and never relaxes a physical or time rule. Absent: the strict shape.
   */
  readonly inputTolerance?: typeof BODY_INPUT_TOLERANCE_V2;
};
/**
 * `resident-routines-v1`: standing instructions the resident sets for themselves. A routine only
 * compiles an ordinary body intent when its window falls due; it never acts on its own and never
 * chooses a counterparty, price or destination beyond what the resident wrote.
 */
export const RESIDENT_ROUTINES_POLICY_VERSION = 'resident-routines-v1';
/** `buy` is habit-v2 (gen2): a stock-line purchase within the resident's own tolerance. */
export type OpenAgentRoutineKind = 'eat' | 'sleep' | 'commute-work' | 'watch' | 'open-shop' | 'buy';
export type OpenAgentRoutinesPolicy = {
  readonly version: typeof RESIDENT_ROUTINES_POLICY_VERSION;
  /** Routines kept per resident, counting drafts, paused and cancelled ones. */
  readonly maxRoutines: number;
  readonly maxLegsPerRoutine: number;
  /** Kinds this version can run. `open-shop` is reserved and refused until a later version. */
  readonly kinds: readonly OpenAgentRoutineKind[];
  /**
   * A sleep/commute routine in a one-settlement town with no public transport may omit
   * `travelMode`; walking is the only mode there. Absent: the mode is always required.
   */
  readonly defaultWalkInSoleSettlement?: boolean;
};
/**
 * `resident-interrupts-v1`: the one hook that may wake a resident while an activity runs. Signals
 * carry an urgency; `next-checkpoint` ones are delivered at a safe point and throttled per day,
 * while `immediate` ones are not throttled (but are still deduplicated).
 */
export const RESIDENT_INTERRUPTS_POLICY_VERSION = 'resident-interrupts-v1';

/**
 * `interrupt-filter-v1` (Track C): the person's own wake exceptions and the closed emergency
 * categories. This is optional on the interrupt policy; absent keeps every signal's historical
 * delivery. The preferences are the person's facts (seeded from family relations), not a score
 * the code computes.
 */
export const INTERRUPT_FILTER_POLICY_VERSION = 'interrupt-filter-v1';
export type OpenAgentInterruptFilterPolicy = {
  readonly version: typeof INTERRUPT_FILTER_POLICY_VERSION;
  readonly preferences: readonly InterruptFilterPreferences[];
  /**
   * The explicit emergency category of a signal source (for example a body-threshold source is
   * `medical-emergency`). Absent means that source has no category and is ordinary while asleep.
   */
  readonly sourceCategories?: Readonly<Record<string, EmergencyCategory>>;
};
export type OpenAgentInterruptsPolicy = {
  readonly version: typeof RESIDENT_INTERRUPTS_POLICY_VERSION;
  /** Long activities are cut into safe points no longer than this. */
  readonly checkpointIntervalMs: number;
  /** `next-checkpoint` deliveries per resident per day; `immediate` is not counted. */
  readonly maxCheckpointWakesPerDay: number;
  /** Pending signals kept per resident; beyond this only the suppressed count grows. */
  readonly maxPendingSignals: number;
  /** Fraction of a day at which the daily reflection point falls (0..1). */
  readonly reflectionDayFraction: number;
  /** Downward crossings that raise a `body-threshold` signal. */
  readonly bodyThresholds: {
    readonly satiety: number;
    readonly energy: number;
    readonly health: number;
  };
  /**
   * A remote private message waits for the natural end of the recipient's sleep instead of
   * cutting it at the next checkpoint. Emergency signals (body thresholds, illness, hunger) are
   * never deferred. Absent keeps the historical checkpoint delivery.
   */
  readonly deferRemoteMessagesDuringSleep?: boolean;
  /**
   * Social checkpoint wakes (a remote private message or face-to-face speech) per resident per
   * day, in addition to `maxCheckpointWakesPerDay`; the effective cap is the lower of the two.
   * Absent keeps `maxCheckpointWakesPerDay` as the only cap.
   */
  readonly maxSocialWakesPerDay?: number;
  /** Track C's sleep-integrity filter; absent keeps the historical wake schedule. */
  readonly interruptFilter?: OpenAgentInterruptFilterPolicy;
  /** `reply-wake-v1`: a short wake to answer face-to-face speech; absent keeps the historical path. */
  readonly replyWake?: OpenAgentReplyWakePolicy;
};
/**
 * `reply-wake-v1` (resident-harness-v2): someone awake and present who is spoken to face to face
 * gets a reply opportunity, appended to their own conversation, under real costs:
 * - speech takes time: the listener can answer only after `speechMsPerChar` per character (at
 *   least `minSpeechMs`), aligned to the wake grid, so two people talking never freeze the clock;
 * - a reply wake's calls are charged to the listener's daily attention allowance (`dailySteps`,
 *   larger for a role holder whose office or business means being sought out; `maxSteps` is its
 *   admission reservation), and its tool guardrail is the town's `maxCallsPerTurn` like every
 *   other wake (default 40); a speaker on the listener's interrupt-filter exception list is not
 *   refused by it;
 * - beyond `pairLines` lines from one speaker within `pairWindowMs`, speech to more than
 *   `maxAddressees` listeners, or `maxPerHour` reply wakes in a simulated hour (the runner's fuse),
 *   the words wait for the listener's next ordinary wake; nothing is lost and the speaker is told.
 */
export const REPLY_WAKE_POLICY_VERSION = 'reply-wake-v1';
export type OpenAgentReplyWakePolicy = {
  readonly version: typeof REPLY_WAKE_POLICY_VERSION;
  readonly maxSteps: number;
  readonly speechMsPerChar: number;
  readonly minSpeechMs: number;
  readonly dailySteps: { readonly ordinary: number; readonly duty: number };
  readonly pairLines: number;
  readonly pairWindowMs: number;
  readonly maxAddressees: number;
  readonly maxPerHour: number;
};
const positiveInteger = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
/** Whether a reply-wake policy is well formed. */
export function validReplyWakePolicy(policy: OpenAgentReplyWakePolicy): boolean {
  return (
    policy.version === REPLY_WAKE_POLICY_VERSION &&
    positiveInteger(policy.maxSteps) &&
    policy.maxSteps <= 10 &&
    typeof policy.speechMsPerChar === 'number' &&
    Number.isFinite(policy.speechMsPerChar) &&
    policy.speechMsPerChar >= 0 &&
    positiveInteger(policy.minSpeechMs) &&
    positiveInteger(policy.dailySteps?.ordinary) &&
    positiveInteger(policy.dailySteps?.duty) &&
    policy.dailySteps.duty >= policy.dailySteps.ordinary &&
    positiveInteger(policy.pairLines) &&
    positiveInteger(policy.pairWindowMs) &&
    positiveInteger(policy.maxAddressees) &&
    positiveInteger(policy.maxPerHour)
  );
}
/**
 * `resident-readable-time-v1`: a town with a calendar also shows `Day N · HH:MM` beside simulated
 * milliseconds. It carries no rates of its own; the calendar's `dayLengthMs` is the only source.
 */
export const RESIDENT_READABLE_TIME_POLICY_VERSION = 'resident-readable-time-v1';
export type OpenAgentReadableTimePolicy = {
  readonly version: typeof RESIDENT_READABLE_TIME_POLICY_VERSION;
};
/**
 * `resident-nearby-v1`: a pure derivation over committed facts (location, journeys, activity
 * sessions, counters, public posts). It adds no world event and stores only how long a resident has
 * been at a place. Counts cap one look at a place; the totals are reported beside them.
 */
export const RESIDENT_NEARBY_POLICY_VERSION = 'resident-nearby-v1';
export type OpenAgentNearbyPolicy = {
  readonly version: typeof RESIDENT_NEARBY_POLICY_VERSION;
  /** Residents shown at this place, newest arrival last; the total present is reported too. */
  readonly maxPeople: number;
  /** Cash counters shown here, with their total. */
  readonly maxCounters: number;
  /** Public posts shown here, with their total. */
  readonly maxPublicPosts: number;
  /** People one face-to-face statement may address; all must be at the same place. */
  readonly maxSpeakingTo: number;
  /** Characters allowed in one face-to-face statement. */
  readonly maxSpokenChars: number;
};
/**
 * `resident-mood-v1`: two private dimensions (mood, stress; energy stays the body's). The zero
 * point is neutral; the efficiency multiplier is clamped to the window and illness scales it
 * further. Overwork is measured over a rolling window, never from wall time.
 */
export const RESIDENT_MOOD_POLICY_VERSION = 'resident-mood-v1';
/**
 * `resident-mood-v3`: the same terms plus the resident's social situation (debt, household,
 * isolation, relative income, setbacks); chosen at founding by a definition's `gen2.mood` clause.
 */
export const RESIDENT_MOOD_V3_POLICY_VERSION = 'resident-mood-v3';
export type OpenAgentMoodDimension = 'mood' | 'stress';
export type OpenAgentMoodPolicy = {
  readonly version: typeof RESIDENT_MOOD_POLICY_VERSION | typeof RESIDENT_MOOD_V3_POLICY_VERSION;
  /** The dimensions carried by this version, in display order. */
  readonly dimensions: readonly OpenAgentMoodDimension[];
  /** Lowest efficiency multiplier a mood/stress state may produce. */
  readonly minEfficiency: number;
  /** Highest efficiency multiplier a good mood may produce. */
  readonly maxEfficiency: number;
  /** Extra multiplier while ill (applied after the clamp). */
  readonly illnessEfficiency: number;
  /** Labour inside `overworkWindowMs` above this many milliseconds counts as overwork. */
  readonly overworkLaborMs: number;
  readonly overworkWindowMs: number;
};
/** `city-apps-v2`: the six town apps (market, reviews, work, life, bank, government/registries). */
export const CITY_LEDGERS_POLICY_VERSION = 'city-apps-v2';
export type OpenAgentCityLedgersPolicy = {
  readonly version: typeof CITY_LEDGERS_POLICY_VERSION;
};
/**
 * `attested-reviews-v1`: one public review per (fact, author), carrying a verified fact reference.
 * Stars are optional and author-supplied; only per-band counts are shown.
 */
export const ATTESTED_REVIEWS_POLICY_VERSION = 'attested-reviews-v1';
export type OpenAgentAttestedReviewsPolicy = {
  readonly version: typeof ATTESTED_REVIEWS_POLICY_VERSION;
};
/** `resident-follow-v1`: follow a resident's public speech by time; no weighting or ranking. */
export const RESIDENT_FOLLOW_POLICY_VERSION = 'resident-follow-v1';
export type OpenAgentFollowPolicy = {
  readonly version: typeof RESIDENT_FOLLOW_POLICY_VERSION;
};
/**
 * `household-registry-v1`: a registered partnership is a mutual agreement (one proposal, the
 * other's acceptance of that exact revision; either side may end it alone). The succession order
 * is applied at death over what the deceased's own arrangement did not cover.
 */
export const HOUSEHOLD_REGISTRY_POLICY_VERSION = 'household-registry-v1';
export type OpenAgentHouseholdSuccessionStep = 'succession' | 'partner' | 'kin-equal' | 'custody';
export type OpenAgentHouseholdPolicy = {
  readonly version: typeof HOUSEHOLD_REGISTRY_POLICY_VERSION;
  /** Simultaneously registered partners one resident may have. */
  readonly maxPartners: number;
  /** Succession order; each step appears once and `custody` ends it. */
  readonly succession: readonly OpenAgentHouseholdSuccessionStep[];
};
const MOOD_DIMENSIONS: readonly OpenAgentMoodDimension[] = ['mood', 'stress'];
const HOUSEHOLD_SUCCESSIONS: readonly OpenAgentHouseholdSuccessionStep[] = [
  'succession',
  'partner',
  'kin-equal',
  'custody',
];
/**
 * How a resident's own notebook (their cognition entries) reaches a fresh opportunity. Context
 * carries their self page, a few goals, index lines (key, kind, first line, time) of other pages
 * and the lines of their notes about the people this opportunity involves; full pages and the
 * experience archive are read on demand. Every count and length is fixed, so context does not grow
 * with how much a resident has written or lived. Code selects and cuts literal text only; it never
 * writes, summarizes or ranks a resident's memory.
 */
export type OpenAgentMemoryPolicy = {
  readonly version: 'resident-memory-v1';
  /** Characters of the newest self page shown. */
  readonly selfChars: number;
  /** Newest active goals shown, and characters of each. */
  readonly goals: number;
  readonly goalChars: number;
  /** Index lines of the remaining pages, and characters of a page's first line in each. */
  readonly indexLines: number;
  readonly titleChars: number;
  /** People this opportunity involves, and index lines of the resident's notes about each. */
  readonly people: number;
  readonly notesPerPerson: number;
  /** Experiences one `memory.search` call reads at most, newest first; a cursor continues. */
  readonly searchScan: number;
};
export const RESIDENT_MEMORY_POLICY: OpenAgentMemoryPolicy = {
  version: 'resident-memory-v1',
  selfChars: 1_500,
  goals: 5,
  goalChars: 200,
  indexLines: 20,
  titleChars: 80,
  people: 6,
  notesPerPerson: 3,
  searchScan: 1_000,
};
/**
 * A committed event addressed to specific residents that asks for their response (an invitation,
 * a proposal awaiting consent, the next step of an order, a payment request...)
 * wakes them like a direct message, under the same `messageWake` pacing, which it requires. An
 * event whose audience is a group, collective or the public wakes nobody, and neither does one
 * that personally addresses more than `maxAddressees` residents: they see it at their next wake.
 */
export type OpenAgentAddressedWakePolicy = {
  readonly version: 'resident-addressed-wake-v1';
  readonly maxAddressees: number;
};
export const RESIDENT_ADDRESSED_WAKE_POLICY: OpenAgentAddressedWakePolicy = {
  version: 'resident-addressed-wake-v1',
  maxAddressees: 8,
};
/**
 * Opportunities start only at multiples of `quantumMs` of simulated time. A wake that falls
 * between two grid instants (end of an activity, a reminder, a wait, a paced message) is served at
 * the next one, so residents whose wakes are minutes apart decide together on the world at the
 * same instant and can run in parallel. Each resident gets at most one opportunity per instant.
 * The quantum must divide a day so grid instants stay aligned with day boundaries.
 */
export type OpenAgentWakeGridPolicy = {
  readonly version: 'resident-wake-grid-v1';
  readonly quantumMs: number;
};
/**
 * Five simulated minutes: a third of the current free-activity interval (15 min) and a sixth of
 * message pacing (30 min), so those wakes already land on the grid; what moves is the end of an
 * activity, a journey, a reminder or a chosen wait, by at most five minutes (2.5 on average).
 */
export const RESIDENT_WAKE_GRID_POLICY: OpenAgentWakeGridPolicy = {
  version: 'resident-wake-grid-v1',
  quantumMs: 300_000,
};
export const SCHEDULE_ORDER_POLICY_VERSION = 'schedule-order-v1';
/** The same-instant orderings a town can be founded with (an experiment's E5 arms). */
export const SCHEDULE_ORDERS = ['seeded-shuffle', 'reversed'] as const;
export type ScheduleOrder = (typeof SCHEDULE_ORDERS)[number];
/**
 * A founding-time choice of the same-instant ordering (experiment substrate, E5). `seeded-shuffle`
 * orders the residents due at one instant by a hash of the seed, the instant and the actor id, so
 * no id is permanently first and the same journal replays the same order; `reversed` keeps
 * longest-waiting first but breaks ties by descending actor id (a control for the id order).
 */
export type OpenAgentScheduleOrderPolicy = {
  readonly version: typeof SCHEDULE_ORDER_POLICY_VERSION;
  readonly order: ScheduleOrder;
  readonly seed: string;
};
/**
 * `wake-window-v1`: conservative asynchronous time with a lookahead window. Every commit is
 * stamped with the world clock when it is made and checked against the world as it is then; the
 * clock may move on while wakes run, but never more than `lookaheadMs` past the start of the
 * oldest wake still running, so a decision takes effect at most that long after the resident woke.
 * `holdAtPlace`: no lookahead at one place either (talk face to face has no delay): a resident due
 * there waits while a wake that started there earlier is still running. `openingSpreadMs`: each
 * resident's first wake falls on a grid instant within this long after the opening, by the
 * town's seed.
 */
export const WAKE_WINDOW_POLICY_VERSION = 'wake-window-v1' as const;
export type OpenAgentWakeWindowPolicy = {
  readonly version: typeof WAKE_WINDOW_POLICY_VERSION;
  readonly lookaheadMs: number;
  readonly holdAtPlace: boolean;
  readonly openingSpreadMs: number;
};
/**
 * Attention pacing for direct messages. People notice messages when they finish what they are
 * doing and do not answer every message the instant it arrives; residents can still choose a
 * nearer `schedule wait` themselves when they want a reply sooner.
 */
export type OpenAgentMessageWakePolicy = {
  readonly version: 'resident-message-pacing-v1';
  /** A message-triggered wake is never sooner than this after the start of the last opportunity. */
  readonly minIntervalMs: number;
  /** Messages do not interrupt an ongoing activity or journey; they wait until it ends. */
  readonly deferDuringActivity: boolean;
};
export const RESIDENT_MESSAGE_PACING_POLICY: OpenAgentMessageWakePolicy = {
  version: 'resident-message-pacing-v1',
  minIntervalMs: 1_800_000,
  deferDuringActivity: true,
};
export const DEFAULT_OPEN_AGENT_POLICY: OpenAgentPolicy = {
  version: OPEN_AGENT_POLICY_VERSION,
  contextVersion: OPEN_AGENT_CONTEXT_VERSION,
  maxCallsPerTurn: 40,
  maxQueryItems: 30,
  contextCognition: 8,
  contextMemories: 6,
  contextMessages: 6,
  contextPeople: 12,
  maxResultChars: 24_000,
  freeActivityIntervalMs: 3_600_000,
  opportunityCadenceMs: 1000,
};
const isIntegerIn = (value: unknown, min: number, max: number): boolean =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
/** Structural check of `heterogeneous-brain-v1` (the terms validator owns the definition side). */
function validBrainTiers(tiers: OpenAgentBrainTiersPolicy): boolean {
  return (
    tiers !== null &&
    typeof tiers === 'object' &&
    tiers.version === HETEROGENEOUS_BRAIN_POLICY_VERSION &&
    isIntegerIn(tiers.tierAShareCapBps, 1, 10_000) &&
    isIntegerIn(tiers.significantEventWindowHours, 1, 24 * 365) &&
    isIntegerIn(tiers.tierCQuietDays, 1, 365) &&
    isIntegerIn(tiers.tierBInterruptLatencyMs, 1, 86_400_000) &&
    isIntegerIn(tiers.largeTradeShareBps, 1, 10_000) &&
    typeof tiers.healthThreshold === 'number' &&
    tiers.healthThreshold >= 0 &&
    isIntegerIn(tiers.organisationSeatEmployees, 1, 1_000_000)
  );
}
export function assertOpenAgentPolicy(policy: OpenAgentPolicy): void {
  if (
    (policy.body !== undefined && policy.interrupts === undefined) ||
    (policy.routines !== undefined && policy.body === undefined) ||
    (policy.nearby !== undefined && policy.interrupts === undefined) ||
    (policy.mood !== undefined && policy.interrupts === undefined) ||
    (policy.interrupts !== undefined &&
      (policy.messageWake === undefined || policy.wakeGrid === undefined)) ||
    // heterogeneous-brain-v1 rides on the interrupt hook (interrupt-filter-v1): a promotion is an
    // interrupt-class wake, so tiers without interrupts are refused.
    (policy.brainTiers !== undefined &&
      (policy.interrupts === undefined || !validBrainTiers(policy.brainTiers)))
  )
    throw new Error('invalid-open-agent-policy');
  if (
    policy.version !== OPEN_AGENT_POLICY_VERSION ||
    policy.contextVersion !== OPEN_AGENT_CONTEXT_VERSION ||
    [
      policy.maxCallsPerTurn,
      policy.maxQueryItems,
      policy.contextCognition,
      policy.contextMemories,
      policy.contextMessages,
      policy.contextPeople,
      policy.maxResultChars,
      policy.freeActivityIntervalMs,
      policy.opportunityCadenceMs ?? 1000,
    ].some((value) => typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) ||
    (policy.messageWake !== undefined &&
      (policy.messageWake.version !== 'resident-message-pacing-v1' ||
        !Number.isSafeInteger(policy.messageWake.minIntervalMs) ||
        policy.messageWake.minIntervalMs < 0 ||
        policy.messageWake.minIntervalMs > 86_400_000 ||
        typeof policy.messageWake.deferDuringActivity !== 'boolean')) ||
    (policy.wakeGrid !== undefined &&
      (policy.wakeGrid.version !== 'resident-wake-grid-v1' ||
        !Number.isSafeInteger(policy.wakeGrid.quantumMs) ||
        policy.wakeGrid.quantumMs < 1000 ||
        86_400_000 % policy.wakeGrid.quantumMs !== 0)) ||
    (policy.scheduleOrder !== undefined &&
      (policy.scheduleOrder.version !== SCHEDULE_ORDER_POLICY_VERSION ||
        !(SCHEDULE_ORDERS as readonly string[]).includes(policy.scheduleOrder.order) ||
        typeof policy.scheduleOrder.seed !== 'string' ||
        policy.scheduleOrder.seed.length === 0 ||
        policy.scheduleOrder.seed.length > 200)) ||
    (policy.wakeWindow !== undefined &&
      (policy.wakeWindow.version !== WAKE_WINDOW_POLICY_VERSION ||
        policy.wakeGrid === undefined ||
        !isIntegerIn(policy.wakeWindow.lookaheadMs, policy.wakeGrid.quantumMs, 86_400_000) ||
        policy.wakeWindow.lookaheadMs % policy.wakeGrid.quantumMs !== 0 ||
        typeof policy.wakeWindow.holdAtPlace !== 'boolean' ||
        !isIntegerIn(policy.wakeWindow.openingSpreadMs, 0, 86_400_000) ||
        policy.wakeWindow.openingSpreadMs % policy.wakeGrid.quantumMs !== 0)) ||
    (policy.memory !== undefined &&
      (policy.memory.version !== 'resident-memory-v1' ||
        [
          policy.memory.selfChars,
          policy.memory.goals,
          policy.memory.goalChars,
          policy.memory.indexLines,
          policy.memory.titleChars,
          policy.memory.people,
          policy.memory.notesPerPerson,
          policy.memory.searchScan,
        ].some((value) => !Number.isSafeInteger(value) || value < 1 || value > 100_000))) ||
    (policy.addressedWake !== undefined &&
      (policy.addressedWake.version !== 'resident-addressed-wake-v1' ||
        policy.messageWake === undefined ||
        !Number.isSafeInteger(policy.addressedWake.maxAddressees) ||
        policy.addressedWake.maxAddressees < 1 ||
        policy.addressedWake.maxAddressees > 1000)) ||
    (policy.body !== undefined &&
      (policy.body.version !== RESIDENT_BODY_POLICY_VERSION ||
        !Number.isSafeInteger(policy.body.maxLegs) ||
        policy.body.maxLegs < 1 ||
        policy.body.maxLegs > 32 ||
        !Number.isSafeInteger(policy.body.maxIntentLifetimeMs) ||
        policy.body.maxIntentLifetimeMs < 1 ||
        !Number.isSafeInteger(policy.body.maxWalkLegMs) ||
        policy.body.maxWalkLegMs < 1 ||
        (policy.body.acceptShorthandLegs !== undefined &&
          typeof policy.body.acceptShorthandLegs !== 'boolean') ||
        (policy.body.defaultWalkInSoleSettlement !== undefined &&
          typeof policy.body.defaultWalkInSoleSettlement !== 'boolean') ||
        (policy.body.inputTolerance !== undefined &&
          policy.body.inputTolerance !== BODY_INPUT_TOLERANCE_V2))) ||
    (policy.bankDistribution !== undefined &&
      policy.bankDistribution.version !== BANK_DISTRIBUTION_POLICY_VERSION) ||
    (policy.scaleEngine !== undefined &&
      policy.scaleEngine.version !== SCALE_ENGINE_V3_POLICY_VERSION) ||
    (policy.routines !== undefined &&
      (policy.routines.version !== RESIDENT_ROUTINES_POLICY_VERSION ||
        !Number.isSafeInteger(policy.routines.maxRoutines) ||
        policy.routines.maxRoutines < 1 ||
        policy.routines.maxRoutines > 64 ||
        !Number.isSafeInteger(policy.routines.maxLegsPerRoutine) ||
        policy.routines.maxLegsPerRoutine < 1 ||
        policy.routines.maxLegsPerRoutine > 32 ||
        (policy.routines.defaultWalkInSoleSettlement !== undefined &&
          typeof policy.routines.defaultWalkInSoleSettlement !== 'boolean') ||
        !Array.isArray(policy.routines.kinds) ||
        policy.routines.kinds.length < 1 ||
        policy.routines.kinds.some(
          (kind) =>
            kind !== 'eat' &&
            kind !== 'sleep' &&
            kind !== 'commute-work' &&
            kind !== 'watch' &&
            kind !== 'open-shop' &&
            kind !== 'buy',
        ))) ||
    (policy.interrupts !== undefined &&
      (policy.interrupts.version !== RESIDENT_INTERRUPTS_POLICY_VERSION ||
        !Number.isSafeInteger(policy.interrupts.checkpointIntervalMs) ||
        policy.interrupts.checkpointIntervalMs < 1 ||
        policy.interrupts.checkpointIntervalMs > 86_400_000 ||
        !Number.isSafeInteger(policy.interrupts.maxCheckpointWakesPerDay) ||
        policy.interrupts.maxCheckpointWakesPerDay < 0 ||
        policy.interrupts.maxCheckpointWakesPerDay > 96 ||
        !Number.isSafeInteger(policy.interrupts.maxPendingSignals) ||
        policy.interrupts.maxPendingSignals < 1 ||
        policy.interrupts.maxPendingSignals > 1000 ||
        !Number.isFinite(policy.interrupts.reflectionDayFraction) ||
        policy.interrupts.reflectionDayFraction < 0 ||
        policy.interrupts.reflectionDayFraction > 1 ||
        [
          policy.interrupts.bodyThresholds.satiety,
          policy.interrupts.bodyThresholds.energy,
          policy.interrupts.bodyThresholds.health,
        ].some((value) => !Number.isFinite(value) || value < 0) ||
        (policy.interrupts.deferRemoteMessagesDuringSleep !== undefined &&
          typeof policy.interrupts.deferRemoteMessagesDuringSleep !== 'boolean') ||
        (policy.interrupts.maxSocialWakesPerDay !== undefined &&
          (!Number.isSafeInteger(policy.interrupts.maxSocialWakesPerDay) ||
            policy.interrupts.maxSocialWakesPerDay < 0)) ||
        (policy.interrupts.replyWake !== undefined &&
          (!validReplyWakePolicy(policy.interrupts.replyWake) || policy.nearby === undefined)) ||
        (policy.interrupts.interruptFilter !== undefined &&
          (policy.interrupts.interruptFilter.version !== INTERRUPT_FILTER_POLICY_VERSION ||
            !Array.isArray(policy.interrupts.interruptFilter.preferences) ||
            policy.interrupts.interruptFilter.preferences.some(
              (preference: {
                readonly version: string;
                readonly residentId: string;
                readonly exceptionIds: readonly string[];
                readonly emergencyCategories: readonly string[];
              }) =>
                preference.version !== INTERRUPT_FILTER_POLICY_VERSION ||
                typeof preference.residentId !== 'string' ||
                !Array.isArray(preference.exceptionIds) ||
                !Array.isArray(preference.emergencyCategories) ||
                preference.emergencyCategories.some((category) => !isEmergencyCategory(category)),
            ) ||
            Object.values(policy.interrupts.interruptFilter.sourceCategories ?? {}).some(
              (category) => !isEmergencyCategory(category),
            ))))) ||
    (policy.readableTime !== undefined &&
      policy.readableTime.version !== RESIDENT_READABLE_TIME_POLICY_VERSION) ||
    (policy.nearby !== undefined &&
      (policy.nearby.version !== RESIDENT_NEARBY_POLICY_VERSION ||
        ![
          policy.nearby.maxPeople,
          policy.nearby.maxCounters,
          policy.nearby.maxPublicPosts,
          policy.nearby.maxSpeakingTo,
          policy.nearby.maxSpokenChars,
        ].every((value) => Number.isSafeInteger(value) && value >= 1 && value <= 100_000))) ||
    (policy.mood !== undefined &&
      ((policy.mood.version !== RESIDENT_MOOD_POLICY_VERSION &&
        policy.mood.version !== RESIDENT_MOOD_V3_POLICY_VERSION) ||
        !Array.isArray(policy.mood.dimensions) ||
        policy.mood.dimensions.length !== MOOD_DIMENSIONS.length ||
        !MOOD_DIMENSIONS.every((dimension) => policy.mood!.dimensions.includes(dimension)) ||
        !Number.isFinite(policy.mood.minEfficiency) ||
        policy.mood.minEfficiency <= 0 ||
        policy.mood.minEfficiency > 1 ||
        !Number.isFinite(policy.mood.maxEfficiency) ||
        policy.mood.maxEfficiency < 1 ||
        policy.mood.maxEfficiency > 10 ||
        !Number.isFinite(policy.mood.illnessEfficiency) ||
        policy.mood.illnessEfficiency <= 0 ||
        policy.mood.illnessEfficiency > 1 ||
        !Number.isSafeInteger(policy.mood.overworkLaborMs) ||
        policy.mood.overworkLaborMs < 0 ||
        policy.mood.overworkLaborMs > 86_400_000 ||
        !Number.isSafeInteger(policy.mood.overworkWindowMs) ||
        policy.mood.overworkWindowMs < 1 ||
        policy.mood.overworkWindowMs > 86_400_000 ||
        policy.mood.overworkLaborMs > policy.mood.overworkWindowMs)) ||
    (policy.cityLedgers !== undefined &&
      policy.cityLedgers.version !== CITY_LEDGERS_POLICY_VERSION) ||
    (policy.attestedReviews !== undefined &&
      policy.attestedReviews.version !== ATTESTED_REVIEWS_POLICY_VERSION) ||
    (policy.follow !== undefined && policy.follow.version !== RESIDENT_FOLLOW_POLICY_VERSION) ||
    (policy.household !== undefined &&
      (policy.household.version !== HOUSEHOLD_REGISTRY_POLICY_VERSION ||
        !Number.isSafeInteger(policy.household.maxPartners) ||
        policy.household.maxPartners < 1 ||
        policy.household.maxPartners > 16 ||
        !Array.isArray(policy.household.succession) ||
        policy.household.succession.length !== HOUSEHOLD_SUCCESSIONS.length ||
        new Set(policy.household.succession).size !== HOUSEHOLD_SUCCESSIONS.length ||
        !HOUSEHOLD_SUCCESSIONS.every((step) => policy.household!.succession.includes(step)) ||
        policy.household.succession.at(-1) !== 'custody')) ||
    !validSocialPolicies(policy) ||
    (policy.tieredHistory !== undefined &&
      (policy.tieredHistory.version !== TIERED_HISTORY_POLICY_VERSION ||
        ![
          policy.tieredHistory.recentItems,
          policy.tieredHistory.recentDays,
          policy.tieredHistory.weekDays,
          policy.tieredHistory.monthDays,
          policy.tieredHistory.namesPerSpan,
        ].every((value) => Number.isSafeInteger(value) && value >= 1 && value <= 400) ||
        policy.tieredHistory.weekDays < policy.tieredHistory.recentDays ||
        policy.tieredHistory.monthDays < policy.tieredHistory.weekDays)) ||
    // An appointment is kept by the body; company is folded from face-to-face talk.
    (policy.appointments !== undefined && policy.body === undefined) ||
    (policy.socialNeed !== undefined && policy.nearby === undefined) ||
    // Overhearing is a property of face-to-face talk.
    (policy.overhearing !== undefined &&
      (policy.nearby === undefined ||
        policy.overhearing.version !== OVERHEARING_POLICY_VERSION ||
        ![policy.overhearing.maxOverhearers, policy.overhearing.maxShown].every(
          (value) => Number.isSafeInteger(value) && value >= 1 && value <= 100,
        ))) ||
    (policy.stakesFeed !== undefined &&
      (policy.stakesFeed.version !== STAKES_FEED_POLICY_VERSION ||
        ![policy.stakesFeed.maxLines, policy.stakesFeed.maxItems].every(
          (value) => Number.isSafeInteger(value) && value >= 1 && value <= 100,
        ))) ||
    (policy.perception !== undefined &&
      policy.perception.version !== RESIDENT_PERCEPTION_POLICY_VERSION) ||
    (policy.lifeScheduler !== undefined &&
      policy.lifeScheduler.version !== LIFE_SCHEDULER_POLICY_VERSION) ||
    (policy.temperament !== undefined &&
      policy.temperament.version !== RESIDENT_TEMPERAMENT_POLICY_VERSION) ||
    (policy.intentions !== undefined &&
      policy.intentions.version !== RESIDENT_INTENTIONS_POLICY_VERSION)
  )
    throw new Error('invalid-open-agent-policy');
}
export type OpenToolProperty = {
  readonly type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  /**
   * A string-typed, resident-facing time that also accepts a raw simulated-millisecond number from
   * typed callers (body intents' `validUntil`). The provider schema keeps `type: 'string'`; the
   * runtime validator accepts either so command-line and numeric callers stay compatible.
   */
  readonly acceptsNumber?: true;
  readonly description?: string;
  readonly enum?: readonly string[];
  readonly minimum?: number;
  readonly maximum?: number;
  readonly maxLength?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly items?: { readonly type: 'string' } | { readonly type: 'object' };
};
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
export type OpenToolDefinition = {
  readonly name: string;
  readonly description: string;
  readonly category: string;
  readonly mutates: boolean;
  readonly inputSchema: {
    readonly type: 'object';
    readonly properties: Readonly<Record<string, OpenToolProperty>>;
    readonly required: readonly string[];
    readonly additionalProperties: false;
  };
};
export type OpenToolResult = {
  readonly ok: boolean;
  readonly tool?: string;
  readonly data?: unknown;
  readonly effects?: readonly string[];
  readonly error?: string;
  readonly message?: string;
  readonly next?: string;
  readonly candidates?: readonly unknown[];
  readonly revision: number;
  readonly simulationTime: number;
};
export type OpenToolRequest = {
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
  readonly requestId: string;
  /**
   * The complete menu lines the resident model was actually sent before this call (idempotent
   * harness delivery proof, not model-written arguments). Used for price/term consent; absent for
   * direct town callers.
   */
  readonly seenLines?: readonly string[];
};
/**
 * A required array without `minItems` may be left out by a caller: it means `[]`. Every adapter
 * (the `town` CLI, the native agent's function tools) fills them in with this before validating,
 * so the same call is accepted whichever way it arrives.
 */
export function withOmittedArrays(
  definition: OpenToolDefinition,
  args: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const filled: Record<string, unknown> = { ...args };
  for (const name of definition.inputSchema.required) {
    const property = definition.inputSchema.properties[name];
    if (property?.type === 'array' && (property.minItems ?? 0) === 0 && filled[name] === undefined)
      filled[name] = [];
  }
  return filled;
}
/** Reject unknown keys: runtime authority fields are never accepted from model payloads. */
export function validateOpenToolArguments(
  definition: OpenToolDefinition,
  value: unknown,
): string | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return 'arguments-must-be-object';
  const record = value as Record<string, unknown>;
  for (const required of definition.inputSchema.required)
    if (!Object.hasOwn(record, required)) return `missing-argument:${required}`;
  for (const [key, item] of Object.entries(record)) {
    const property = definition.inputSchema.properties[key];
    if (property === undefined) return `unknown-argument:${key}`;
    const type = property.type;
    if (type === 'array') {
      const objectItems = property.items?.type === 'object';
      if (
        !Array.isArray(item) ||
        item.length > 100 ||
        item.some((entry: unknown) =>
          objectItems ? !isPlainObject(entry) : typeof entry !== 'string',
        )
      )
        return `invalid-array:${key}`;
      if (item.length < (property.minItems ?? 0)) return `array-too-short:${key}`;
      if (item.length > (property.maxItems ?? 100)) return `array-too-long:${key}`;
    } else if (type === 'object') {
      if (item === null || typeof item !== 'object' || Array.isArray(item))
        return `invalid-object:${key}`;
    } else if (type === 'number' || type === 'integer') {
      if (
        typeof item !== 'number' ||
        !Number.isFinite(item) ||
        (type === 'integer' && !Number.isSafeInteger(item)) ||
        (property.minimum !== undefined && item < property.minimum) ||
        (property.maximum !== undefined && item > property.maximum)
      )
        return `invalid-number:${key}`;
    } else if (typeof item !== type) {
      // A readable-time string property may also receive raw milliseconds from typed callers.
      if (
        !(
          type === 'string' &&
          property.acceptsNumber === true &&
          typeof item === 'number' &&
          Number.isFinite(item)
        )
      )
        return `invalid-${type}:${key}`;
    }
    if (
      typeof item === 'string' &&
      (item.length > (property.maxLength ?? 8000) ||
        (property.enum !== undefined && !property.enum.includes(item)))
    )
      return `invalid-string:${key}`;
  }
  return undefined;
}

/** A provider owns exploration; the runtime owns identity, persistence, budgets and world effects. */
export type OpenAgentDriver = {
  readonly id: string;
  run(input: {
    readonly actorId: string;
    readonly turnId: string;
    readonly context: unknown;
    readonly signal: AbortSignal;
    readonly invoke: (request: OpenToolRequest) => Promise<OpenToolResult>;
  }): Promise<{
    readonly status: 'completed' | 'provider-error';
    readonly sessionId?: string;
    readonly summary: string;
    readonly usage?: unknown;
    /**
     * With `provider-error`: the provider refused access itself (a wrong key, no credit, a
     * missing model or setting), so no request can succeed until someone fixes it. The text is the
     * provider's answer. A runner stops instead of waiting and retrying. A refusal of what one
     * resident sent is not this: a resident driver reports it apart (`requestRejected` in
     * `apps/residents`), and the runner does not stop on it.
     */
    readonly rejected?: string;
  }>;
};
