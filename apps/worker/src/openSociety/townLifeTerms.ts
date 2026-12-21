import type {
  OpenAgentAttestedReviewsPolicy,
  OpenAgentBodyPolicy,
  OpenAgentCityLedgersPolicy,
  OpenAgentFollowPolicy,
  OpenAgentHouseholdPolicy,
  OpenAgentInterruptsPolicy,
  OpenAgentMoodPolicy,
  OpenAgentNearbyPolicy,
  OpenAgentReplyWakePolicy,
  OpenAgentRoutinesPolicy,
} from '@aivilization/agent-runtime';
import {
  APPOINTMENTS_POLICY_VERSION,
  REPLY_WAKE_POLICY_VERSION,
  SOCIAL_NEED_POLICY_VERSION,
  TIERED_HISTORY_POLICY_VERSION,
  type OpenAgentTieredHistoryPolicy,
  type OpenAgentAppointmentsPolicy,
  type OpenAgentSocialNeedPolicy,
} from '@aivilization/agent-runtime';
import { TOWN_BODY_TERMS } from './townBodyTerms';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * Stage 2 defaults for the resident life layer (resident-nearby-v1, resident-mood-v1,
 * city-apps-v2, attested-reviews-v1, resident-follow-v1 and household-registry-v1).
 *
 * These are repository choices, not measurements. A town definition's own values win when it has
 * them; the values a town was founded with are recorded in its manifest policy. Keeping them here
 * (not in `@aivilization/content`) leaves every v0 content table and digest byte-for-byte unchanged.
 *
 * Evidence level: `脚本` (scripted tests), like every stage 1 and 2 deliverable.
 */
export const TOWN_LIFE_TERMS = {
  /** Twelve people, eight counters and eight public posts at most per look; talk to three, 500 characters. */
  nearby: {
    version: 'resident-nearby-v1',
    maxPeople: 12,
    maxCounters: 8,
    maxPublicPosts: 8,
    maxSpeakingTo: 3,
    maxSpokenChars: 500,
  } satisfies OpenAgentNearbyPolicy,
  /** Mood and stress; efficiency in [0.75, 1.10], illness ×0.6; overwork = 10 h labour in 24 h. */
  mood: {
    version: 'resident-mood-v1',
    dimensions: ['mood', 'stress'],
    minEfficiency: 0.75,
    maxEfficiency: 1.1,
    illnessEfficiency: 0.6,
    overworkLaborMs: 10 * HOUR,
    overworkWindowMs: 24 * HOUR,
  } satisfies OpenAgentMoodPolicy,
  cityLedgers: {
    version: 'city-apps-v2',
  } satisfies OpenAgentCityLedgersPolicy,
  attestedReviews: {
    version: 'attested-reviews-v1',
  } satisfies OpenAgentAttestedReviewsPolicy,
  follow: {
    version: 'resident-follow-v1',
  } satisfies OpenAgentFollowPolicy,
  /** One valid partner at a time; own arrangement, then partner, then kin equally, then custody. */
  household: {
    version: 'household-registry-v1',
    maxPartners: 1,
    succession: ['succession', 'partner', 'kin-equal', 'custody'],
  } satisfies OpenAgentHouseholdPolicy,
} as const;

/**
 * The interrupt terms a `--life` town is founded with (see `townLifeFeatures`). They are the
 * stage 1 defaults plus two life-layer choices, so a town founded without them (including every
 * `--body` town, `TOWN_BODY_FEATURES` and `TOWN_BODY_TERMS`) keeps its manifest byte-for-byte:
 *
 * - a remote private message waits for the natural end of the recipient's sleep; emergency
 *   signals (body thresholds, illness, food-out) still wake at once;
 * - social wakes (remote private messages and face-to-face speech) are capped at six a day,
 *   below the twelve general checkpoints; overflow is queued and counted as suppressed.
 *
 * Evidence level: `脚本` (scripted tests), like every stage 1 and 2 deliverable.
 */
export const TOWN_LIFE_INTERRUPTS: OpenAgentInterruptsPolicy = {
  ...TOWN_BODY_TERMS.interrupts,
  deferRemoteMessagesDuringSleep: true,
  maxSocialWakesPerDay: 6,
};

/**
 * The body/routine terms a `--life` town is founded with: the stage 1 defaults plus the friendly
 * input tier. Only a town whose manifest records these fields accepts the single-key leg form or
 * fills in walking for a leg in its one settlement; a plain `--body` town keeps the strict shapes.
 * Evidence level: `脚本`.
 */
export const TOWN_LIFE_BODY: OpenAgentBodyPolicy = {
  ...TOWN_BODY_TERMS.body,
  acceptShorthandLegs: true,
  defaultWalkInSoleSettlement: true,
};

export const TOWN_LIFE_ROUTINES: OpenAgentRoutinesPolicy = {
  ...TOWN_BODY_TERMS.routines,
  defaultWalkInSoleSettlement: true,
};

/**
 * `reply-wake-v1` terms a `--reply-wake` town is founded with (resident-harness-v2): speech takes
 * 0.6 s a character (at least a minute) before the listener can answer; 12 reply-wake steps a day,
 * 36 for a role holder (maxSteps is the ledger admission reservation; the wake's own step guardrail
 * is the town policy maxCallsPerTurn, default 40, shared with adult and child wakes); at most 4
 * lines from one speaker in an hour, speech to at most 2 listeners and 4 reply wakes an hour wake
 * anyone, the rest waits for the next ordinary wake. Evidence level: `脚本`.
 */
export const TOWN_REPLY_WAKE: OpenAgentReplyWakePolicy = {
  version: REPLY_WAKE_POLICY_VERSION,
  maxSteps: 3,
  speechMsPerChar: 600,
  minSpeechMs: 60_000,
  dailySteps: { ordinary: 12, duty: 36 },
  pairLines: 4,
  pairWindowMs: 3_600_000,
  maxAddressees: 2,
  maxPerHour: 4,
};

/**
 * `appointments-v1` terms an `--appointments` town is founded with: four kinds (business, an
 * interview, a chat, an errand together); up to 3 invitees and 6 open appointments a person; at
 * least 30 minutes and at most 7 days ahead; an hour long; 15 minutes late still counts; the body
 * leaves 10 minutes before the estimated walk. Repository choices, not measurements. Evidence
 * level: `脚本`.
 */
export const TOWN_APPOINTMENTS: OpenAgentAppointmentsPolicy = {
  version: APPOINTMENTS_POLICY_VERSION,
  kinds: ['business', 'interview', 'chat', 'errand'],
  maxInvitees: 3,
  maxOpenPerResident: 6,
  minLeadMs: 30 * MINUTE,
  maxLeadMs: 7 * 24 * HOUR,
  durationMs: HOUR,
  graceMs: 15 * MINUTE,
  departureBufferMs: 10 * MINUTE,
};

/**
 * `social-need-v1` terms a `--social-need` town is founded with: company falls 2 points an hour
 * alone (a full 100 lasts about two days), a two-way face-to-face statement adds 8, an attended
 * appointment 25; the fold covers the last 72 hours. Repository choices, not measurements; they
 * appear in no prompt. Evidence level: `脚本`.
 */
export const TOWN_SOCIAL_NEED: OpenAgentSocialNeedPolicy = {
  version: SOCIAL_NEED_POLICY_VERSION,
  decayPerHour: 2,
  perStatement: 8,
  perAppointment: 25,
  windowHours: 72,
};

/**
 * `tiered-history-v1` terms a `--tiered-history` town is founded with: five raw recent experiences;
 * the last 3 days one by one, weeks to 28 days, 30-day months to 120 days; 5 names a span.
 * Repository choices for small-model contexts. Evidence level: `脚本`.
 */
export const TOWN_TIERED_HISTORY: OpenAgentTieredHistoryPolicy = {
  version: TIERED_HISTORY_POLICY_VERSION,
  recentItems: 5,
  recentDays: 3,
  weekDays: 28,
  monthDays: 120,
  namesPerSpan: 5,
};
