/**
 * Tiered calm-period `habit` autopilot vs. life-inflection LLM wakeup scheduler (Batch A4 / Item 129).
 *
 * First-principles dual-system scheduling inside `apps/residents/src/` (zero changes to
 * `packages/*`, `apps/worker/*`, tool tables, or system prompt prefixes):
 * - Calm days: if and only if a resident has personally set an active `habit` (`routines`),
 *   has already had at least one full LLM wake within the daily review window (default 24 sim
 *   hours), and has ZERO life-inflection signals, the due habit executes directly via the same town
 *   tools a model would call and `schedule.wait`, consuming 0 LLM API calls.
 * - Autonomy invariant: NEVER invents actions for a resident without active habits they wrote
 *   themselves; never executes un-authorized commercial or social decisions.
 * - Seamless fallback: if any autopilot capability call is refused or fails (price above the
 *   resident's `maxUnitPrice`, stockout, closed workplace, missing food, etc.), execution falls
 *   back immediately to the full LLM brain so the resident decides how to respond.
 * - Inflection fast wake: social/contract/court wakes, business restock alerts/stockouts,
 *   unemployment/unpaid wages, low health, unsolved extreme hunger/fatigue, low cash, upcoming or
 *   defaulted bills/loans, open elections/votes, or daily review window ALWAYS wake the full LLM.
 */
import { randomUUID } from 'node:crypto';
import type { OpenToolRequest, OpenToolResult } from '@aivilization/agent-runtime';
import type { OpenSocietyManifest, OpenSocietyState, TownToolName } from '@aivilization/worker';

export const CALM_HABIT_AUTOPILOT_ENV = 'AIVILIZATION_CALM_HABIT_AUTOPILOT';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MINUTES_PER_DAY = 1440;
const CLOCK_RE = /^([01]\d|2[0-3]):([0-5]\d)$/u;

export type CalmHabitAutopilotMode = 'on' | 'off';

export type CalmHabitAutopilotConfig = {
  readonly mode: CalmHabitAutopilotMode;
  /** Guaranteed maximum simulated time between full LLM brain wakes (daily reflection floor). */
  readonly reviewIntervalMs: number;
  /** Health strictly below this wakes the full LLM brain immediately. */
  readonly healthWakeThreshold: number;
  /** Extreme hunger threshold when no solvable eat/buy habit can resolve it. */
  readonly criticalSatietyThreshold: number;
  /** Extreme fatigue threshold when no solvable sleep habit can resolve it. */
  readonly criticalEnergyThreshold: number;
  /** Cash strictly below this (in cents) wakes the full LLM brain immediately. */
  readonly cashSafetyThresholdCents: number;
  /** Upcoming obligation/loan/rent window (ms) that wakes the full LLM brain. */
  readonly upcomingBillWindowMs: number;
  /** How early before `leaveAt` a `commute-work` habit may trigger. */
  readonly commuteGraceBeforeMs: number;
  /** How early before `sleep.trigger.at` a `sleep` habit may trigger. */
  readonly sleepGraceBeforeMs: number;
  /** Fallback wait cap when no closer habit boundary exists. */
  readonly maxAutopilotWaitMs: number;
  /** Max age of an `in-person` social signal before it is treated as stale ambient history. */
  readonly staleSocialSignalMs: number;
  /** Max age of an operational alert signal (wage/restock) before it stops blocking calm turns. */
  readonly staleOperationalSignalMs: number;
};

export const CALM_HABIT_AUTOPILOT_DEFAULTS = {
  reviewIntervalHours: 24,
  healthWakeThreshold: 80,
  criticalSatietyThreshold: 25,
  criticalEnergyThreshold: 20,
  cashSafetyThresholdCents: 20_000,
  upcomingBillWindowMs: DAY_MS,
  commuteGraceBeforeMs: 15 * MINUTE_MS,
  sleepGraceBeforeMs: 15 * MINUTE_MS,
  maxAutopilotWaitMs: 2 * HOUR_MS,
  staleSocialSignalMs: 2 * HOUR_MS,
  staleOperationalSignalMs: DAY_MS,
} as const;

export const INFLECTION_REASONS = [
  'autopilot-disabled',
  'first-wake-or-no-habit',
  'daily-review-due',
  'unread-message-or-social',
  'pending-agreement',
  'court-notice',
  'enterprise-alert',
  'unemployment-or-wage',
  'health-low',
  'extreme-need-unsolved',
  'cash-low',
  'upcoming-bill',
  'election-or-vote',
  'arrived-on-own-errand',
  'wake-reason-event',
  'no-habit-due',
] as const;

export type InflectionReason = (typeof INFLECTION_REASONS)[number];

export type CalmHabitAutopilotAction = {
  readonly capability: TownToolName;
  readonly arguments: Readonly<Record<string, unknown>>;
};

export type CalmHabitAutopilotDecision =
  | {
      readonly kind: 'autopilot';
      readonly habitId: string;
      readonly habitKind: 'eat' | 'buy' | 'sleep' | 'commute-work';
      readonly actions: readonly CalmHabitAutopilotAction[];
      readonly waitUntilMs: number;
      readonly summary: string;
    }
  | {
      readonly kind: 'wake-llm';
      readonly reasons: readonly InflectionReason[];
      readonly details: readonly string[];
      readonly openBallotIds?: readonly string[];
    };

export type CalmHabitAutopilotMetrics = {
  readonly mode: CalmHabitAutopilotMode;
  readonly reviewIntervalMs: number;
  readonly totalOpportunities: number;
  readonly llmBrainWakes: number;
  readonly calmAutopilotTurns: number;
  readonly autopilotFallbacksToLlm: number;
  readonly savedLlmWakeRatio: number;
  readonly inflectionReasons: Readonly<Record<string, number>>;
};

export type CalmHabitAutopilotConfigInput = {
  readonly mode: CalmHabitAutopilotMode;
  readonly reviewIntervalMs?: number;
  readonly healthWakeThreshold?: number;
  readonly criticalSatietyThreshold?: number;
  readonly criticalEnergyThreshold?: number;
  readonly cashSafetyThresholdCents?: number;
  readonly upcomingBillWindowMs?: number;
  readonly commuteGraceBeforeMs?: number;
  readonly sleepGraceBeforeMs?: number;
  readonly maxAutopilotWaitMs?: number;
  readonly staleSocialSignalMs?: number;
  readonly staleOperationalSignalMs?: number;
};

const positiveInt = (value: number, name: string): number => {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`invalid-calm-autopilot:${name}`);
  return value;
};

const nonNegativeNumber = (value: number, name: string): number => {
  if (!Number.isFinite(value) || value < 0) throw new Error(`invalid-calm-autopilot:${name}`);
  return value;
};

export function calmHabitAutopilotConfig(
  input: CalmHabitAutopilotConfigInput,
): CalmHabitAutopilotConfig {
  if (input.mode !== 'on' && input.mode !== 'off') throw new Error('invalid-calm-autopilot:mode');
  return {
    mode: input.mode,
    reviewIntervalMs: positiveInt(
      input.reviewIntervalMs ?? CALM_HABIT_AUTOPILOT_DEFAULTS.reviewIntervalHours * HOUR_MS,
      'reviewIntervalMs',
    ),
    healthWakeThreshold: nonNegativeNumber(
      input.healthWakeThreshold ?? CALM_HABIT_AUTOPILOT_DEFAULTS.healthWakeThreshold,
      'healthWakeThreshold',
    ),
    criticalSatietyThreshold: nonNegativeNumber(
      input.criticalSatietyThreshold ?? CALM_HABIT_AUTOPILOT_DEFAULTS.criticalSatietyThreshold,
      'criticalSatietyThreshold',
    ),
    criticalEnergyThreshold: nonNegativeNumber(
      input.criticalEnergyThreshold ?? CALM_HABIT_AUTOPILOT_DEFAULTS.criticalEnergyThreshold,
      'criticalEnergyThreshold',
    ),
    cashSafetyThresholdCents: nonNegativeNumber(
      input.cashSafetyThresholdCents ?? CALM_HABIT_AUTOPILOT_DEFAULTS.cashSafetyThresholdCents,
      'cashSafetyThresholdCents',
    ),
    upcomingBillWindowMs: nonNegativeNumber(
      input.upcomingBillWindowMs ?? CALM_HABIT_AUTOPILOT_DEFAULTS.upcomingBillWindowMs,
      'upcomingBillWindowMs',
    ),
    commuteGraceBeforeMs: nonNegativeNumber(
      input.commuteGraceBeforeMs ?? CALM_HABIT_AUTOPILOT_DEFAULTS.commuteGraceBeforeMs,
      'commuteGraceBeforeMs',
    ),
    sleepGraceBeforeMs: nonNegativeNumber(
      input.sleepGraceBeforeMs ?? CALM_HABIT_AUTOPILOT_DEFAULTS.sleepGraceBeforeMs,
      'sleepGraceBeforeMs',
    ),
    maxAutopilotWaitMs: positiveInt(
      input.maxAutopilotWaitMs ?? CALM_HABIT_AUTOPILOT_DEFAULTS.maxAutopilotWaitMs,
      'maxAutopilotWaitMs',
    ),
    staleSocialSignalMs: nonNegativeNumber(
      input.staleSocialSignalMs ?? CALM_HABIT_AUTOPILOT_DEFAULTS.staleSocialSignalMs,
      'staleSocialSignalMs',
    ),
    staleOperationalSignalMs: nonNegativeNumber(
      input.staleOperationalSignalMs ?? CALM_HABIT_AUTOPILOT_DEFAULTS.staleOperationalSignalMs,
      'staleOperationalSignalMs',
    ),
  };
}

export function parseCalmHabitAutopilotMode(
  value: string | undefined,
  fallback: CalmHabitAutopilotMode,
): CalmHabitAutopilotMode {
  if (value === undefined || value.trim() === '') return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'on' || normalized === '1' || normalized === 'true') return 'on';
  if (normalized === 'off' || normalized === '0' || normalized === 'false') return 'off';
  throw new Error('invalid-calm-autopilot:mode');
}

function parseReviewHours(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const hours = Number(value.trim());
  if (!Number.isFinite(hours) || hours <= 0 || hours > 168)
    throw new Error('invalid-calm-autopilot:reviewHours');
  return Math.round(hours * HOUR_MS);
}

/**
 * CLI flag wins over `AIVILIZATION_CALM_HABIT_AUTOPILOT`. Absent defaults to `'on'` in `free`
 * mode (both `run --mode free` and `civ run --mode free`) and `'off'` in verification/clock modes.
 */
export function resolveCalmHabitAutopilotConfig(input: {
  readonly flag?: string | undefined;
  readonly env?: string | undefined;
  readonly reviewHoursFlag?: string | undefined;
  readonly reviewHoursEnv?: string | undefined;
  readonly runMode: string;
}): CalmHabitAutopilotConfig {
  const fallback: CalmHabitAutopilotMode = input.runMode === 'free' ? 'on' : 'off';
  const mode = parseCalmHabitAutopilotMode(
    input.flag !== undefined ? input.flag : input.env,
    fallback,
  );
  const reviewIntervalMs = parseReviewHours(
    input.reviewHoursFlag !== undefined ? input.reviewHoursFlag : input.reviewHoursEnv,
  );
  return calmHabitAutopilotConfig({
    mode,
    ...(reviewIntervalMs === undefined ? {} : { reviewIntervalMs }),
  });
}

export function calmHabitAutopilotSummary(
  config: CalmHabitAutopilotConfig,
): Pick<CalmHabitAutopilotMetrics, 'mode' | 'reviewIntervalMs'> {
  return {
    mode: config.mode,
    reviewIntervalMs: config.reviewIntervalMs,
  };
}

/** Minimal read-only snapshot slice needed for pure inflection evaluation & unit testing. */
export type AutopilotRoutine = {
  readonly id: string;
  readonly status: 'draft' | 'active' | 'paused' | 'cancelled';
  readonly spec:
    | {
        readonly kind: 'eat';
        readonly whenSatietyBelow: number;
        readonly foods: readonly {
          readonly commodity: string;
          readonly from: 'inventory' | { readonly stockId: string };
        }[];
        readonly quantityPerMeal: number;
      }
    | {
        readonly kind: 'sleep';
        readonly trigger: { readonly energyBelow: number } | { readonly at: string };
        readonly until: string;
        readonly where: 'residence';
        readonly travel: { readonly mode: string; readonly maxFareYuan?: number };
      }
    | {
        readonly kind: 'commute-work';
        readonly leaveAt: string;
        readonly workUntil: string;
        readonly occupationName: string;
        readonly enterpriseId?: string;
        readonly placeId: string;
        readonly travel: { readonly mode: string; readonly maxFareYuan?: number };
        readonly returnHome: boolean;
      }
    | {
        readonly kind: 'buy';
        readonly commodity: string;
        readonly offerId: string;
        readonly placeId: string;
        readonly supplierId?: string;
        readonly whenBelow: number;
        readonly upTo: number;
        readonly maxUnitPrice: number;
        readonly orSamePlace: boolean;
        readonly travel: { readonly mode: string; readonly maxFareYuan?: number };
      }
    | { readonly kind: 'watch' | 'open-shop' };
};

export type AutopilotEvalState = Pick<OpenSocietyState, 'residents' | 'world'> & {
  readonly agreements?: OpenSocietyState['agreements'];
  readonly information?: Partial<Pick<OpenSocietyState['information'], 'messages'>>;
  readonly arrivedResidents?: OpenSocietyState['arrivedResidents'];
  readonly lifeCourse?: OpenSocietyState['lifeCourse'];
};

export type AutopilotEvalManifest = Partial<
  Pick<OpenSocietyManifest, 'policy' | 'worldPolicies' | 'townDefinition'>
>;

export type EvaluateCalmHabitAutopilotInput = {
  readonly state: AutopilotEvalState;
  readonly manifest?: AutopilotEvalManifest;
  readonly actorId: string;
  readonly now: number;
  readonly lastLlmWakeAt?: number | undefined;
  /** Whether the resident themselves was awake last, not the autopilot. */
  readonly wasAwakeLast?: boolean | undefined;
  readonly wakeReason?: string | undefined;
  readonly config: CalmHabitAutopilotConfig;
  /** Optional count of pending agreements precomputed by caller (e.g. from context). */
  readonly pendingAgreementCount?: number | undefined;
  /** Ballot IDs (`proposal:<id>` / `election:<seatId>:<closesAt>`) this resident was already woken for. */
  readonly seenBallotIds?: ReadonlySet<string> | undefined;
};

const isAdultEligibleVoter = (state: AutopilotEvalState, actorId: string): boolean => {
  const agentStage = state.world.agents[actorId]?.lifeStage;
  if (agentStage !== undefined && agentStage !== 'adult' && agentStage !== 'elderly') return false;
  return true;
};

/**
 * Stable identifiers for all currently open proposals and office elections where `actorId` is
 * eligible (adult, or listed as a candidate) and has not yet cast a vote. Recording these once the
 * LLM brain wakes prevents an intentional abstention from re-blocking calm habit autopilot on
 * every subsequent turn of the same ballot.
 */
export function openBallotIdsFor(
  state: Pick<OpenSocietyState, 'world'>,
  actorId: string,
  now: number,
): readonly string[] {
  const authority = state.world.publicGovernance?.authority;
  if (authority === undefined) return [];
  const eligibleVoter = isAdultEligibleVoter(state as AutopilotEvalState, actorId);
  const ids: string[] = [];
  if (eligibleVoter) {
    for (const [proposalKey, proposal] of Object.entries(authority.proposals ?? {})) {
      if (
        proposal.status === 'voting' &&
        proposal.closesAt > now &&
        proposal.votes[actorId] === undefined
      ) {
        ids.push(`proposal:${proposal.id ?? proposalKey}`);
      }
    }
  }
  for (const [seatId, seat] of Object.entries(authority.offices?.seats ?? {})) {
    const isCandidate = Object.hasOwn(seat.candidates, actorId);
    if (!eligibleVoter && !isCandidate) continue;
    if (
      seat.electionClosesAt > now &&
      Object.keys(seat.candidates).length > 0 &&
      seat.ballots[actorId] === undefined
    ) {
      ids.push(`election:${seatId}:${seat.electionClosesAt}`);
    }
  }
  return ids.sort((a, b) => a.localeCompare(b, 'en'));
}

type ParsedWindow = {
  readonly inWindow: boolean;
  readonly endAtMs: number;
};

const dayLengthOf = (manifest: AutopilotEvalManifest | undefined): number => {
  const raw = (manifest?.worldPolicies?.calendar as { readonly dayLengthMs?: number } | undefined)
    ?.dayLengthMs;
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : DAY_MS;
};

const parseMinutes = (text: string): number | undefined => {
  const match = CLOCK_RE.exec(text.trim());
  if (match === null) return undefined;
  return Number(match[1]) * 60 + Number(match[2]);
};

const clockOffsetMs = (dayLengthMs: number, minutes: number): number =>
  Math.round((minutes / MINUTES_PER_DAY) * dayLengthMs);

function evaluateClockWindow(
  now: number,
  dayLengthMs: number,
  startText: string,
  endText: string,
  graceBeforeMs: number,
): ParsedWindow | undefined {
  const startMin = parseMinutes(startText);
  const endMin = parseMinutes(endText);
  if (startMin === undefined || endMin === undefined) return undefined;
  const dayStart = Math.floor(now / dayLengthMs) * dayLengthMs;
  const offsetStart = clockOffsetMs(dayLengthMs, startMin);
  const offsetEnd = clockOffsetMs(dayLengthMs, endMin);
  const offsetNow = now - dayStart;

  if (offsetEnd > offsetStart) {
    const startAt = dayStart + offsetStart;
    const endAt = dayStart + offsetEnd;
    return {
      inWindow: now >= startAt - graceBeforeMs && now < endAt,
      endAtMs: endAt,
    };
  }
  // Overnight window (e.g., sleep 22:30 -> 06:30).
  const inEvening = offsetNow >= offsetStart - graceBeforeMs;
  const inMorning = offsetNow < offsetEnd;
  if (inEvening) return { inWindow: true, endAtMs: dayStart + dayLengthMs + offsetEnd };
  if (inMorning) return { inWindow: true, endAtMs: dayStart + offsetEnd };
  return { inWindow: false, endAtMs: dayStart + offsetEnd };
}

function nextWindowStartMs(
  now: number,
  dayLengthMs: number,
  startText: string,
): number | undefined {
  const startMin = parseMinutes(startText);
  if (startMin === undefined) return undefined;
  const dayStart = Math.floor(now / dayLengthMs) * dayLengthMs;
  const candidate = dayStart + clockOffsetMs(dayLengthMs, startMin);
  return candidate > now ? candidate : candidate + dayLengthMs;
}

const isCalmWakeReason = (wakeReason: string | undefined): boolean => {
  if (wakeReason === undefined || wakeReason.trim() === '') return true;
  const lower = wakeReason.trim().toLowerCase();
  return (
    lower === 'free-time' ||
    lower === 'free-activity' ||
    lower === 'scheduled' ||
    lower === 'scheduled-wake' ||
    lower === 'wait' ||
    lower === 'periodic' ||
    lower === 'initial' ||
    lower === 'founding' ||
    lower.startsWith('body-completed:') ||
    lower.startsWith('activity-completed:') ||
    lower.startsWith('wait:') ||
    lower.startsWith('schedule:') ||
    lower.startsWith('scheduled:') ||
    lower.startsWith('free-time:') ||
    lower.startsWith('free-activity:')
  );
};

const AMBIENT_BROADCAST_PREFIX_RE = /^(?:各位|大家|家人们|街坊们|老少爷们|全体|乡亲们)/u;

/** How the town reports words spoken to this resident (`interrupts/sources.ts`). */
const SAID_TO_YOU = ' 对你说：';

const isAmbientInPersonBroadcast = (
  summary: string | undefined,
  actorId: string,
  displayName: string | undefined,
): boolean => {
  if (summary === undefined || summary.trim() === '') return false;
  const marker = summary.indexOf(SAID_TO_YOU);
  const body = (marker === -1 ? summary : summary.slice(marker + SAID_TO_YOU.length)).trim();
  if (!AMBIENT_BROADCAST_PREFIX_RE.test(body)) return false;
  if (body.includes(`@${actorId}`) || body.includes(actorId)) return false;
  if (displayName !== undefined && displayName.length >= 2 && body.includes(displayName)) {
    return false;
  }
  return true;
};

type AutopilotMessageLike = {
  readonly recipientId?: string;
  readonly recipientIds?: readonly string[];
  readonly channel?: string;
};

const countDirectedUnreadMessages = (
  state: AutopilotEvalState,
  actorId: string,
  unreadIds: readonly string[],
): number => {
  const messages = state.information?.messages as
    | Readonly<Record<string, AutopilotMessageLike>>
    | undefined;
  if (messages === undefined || Object.keys(messages).length === 0) return unreadIds.length;
  let count = 0;
  for (const id of unreadIds) {
    const msg = messages[id];
    if (msg === undefined) {
      count += 1;
      continue;
    }
    if (msg.channel === 'public' || msg.channel === 'broadcast') continue;
    if (msg.recipientId !== undefined) {
      if (msg.recipientId === actorId) count += 1;
      continue;
    }
    if (Array.isArray(msg.recipientIds)) {
      if (msg.recipientIds.includes(actorId)) count += 1;
      continue;
    }
    count += 1;
  }
  return count;
};

const isSocialWakeReason = (wakeReason: string | undefined): boolean => {
  if (wakeReason === undefined) return false;
  const lower = wakeReason.trim().toLowerCase();
  return (
    lower.startsWith('message:') ||
    lower.startsWith('addressed:') ||
    lower.startsWith('reply:') ||
    lower.startsWith('reply-wake') ||
    lower.startsWith('in-person') ||
    lower.startsWith('interrupt:addressed') ||
    lower.startsWith('interrupt:in-person') ||
    lower.startsWith('interrupt:reply')
  );
};

const mapTravelHow = (mode: string): 'auto' | 'walk' | 'ebike' | 'transit' => {
  if (mode === 'ebike') return 'ebike';
  if (mode === 'transit') return 'transit';
  if (mode === 'walk') return 'walk';
  return 'auto';
};

const centsToYuanNumber = (cents: number): number => Math.round(cents) / 100;

type RestockAlertLike = {
  readonly enterpriseId: string;
  readonly dayIndex: number;
  readonly reason?: string;
  readonly availableCashCents?: number;
  readonly cashReserveCents?: number;
};

type W4BankLoanLike = {
  readonly borrowerId: string;
  readonly outstandingCents: number;
  readonly maturesAt: number;
};

type W4BankingLike = {
  readonly banks?: Readonly<
    Record<
      string,
      { readonly ledger?: { readonly loans?: Readonly<Record<string, W4BankLoanLike>> } }
    >
  >;
};

const readRestockAlerts = (
  world: OpenSocietyState['world'],
): Readonly<Record<string, RestockAlertLike>> => {
  const alerts = (
    world as { readonly enterpriseRestockAlerts?: Readonly<Record<string, RestockAlertLike>> }
  ).enterpriseRestockAlerts;
  return alerts ?? {};
};

const readW4Banks = (world: OpenSocietyState['world']): W4BankingLike | undefined =>
  (world as { readonly w4Banking?: W4BankingLike }).w4Banking;

type CounterOffer = NonNullable<OpenSocietyState['world']['residentCommerce']>['offers'][string];

function findMatchingBuyCounter(
  state: AutopilotEvalState,
  actorId: string,
  spec: Extract<AutopilotRoutine['spec'], { kind: 'buy' }>,
): { readonly offer?: CounterOffer; readonly blockedReason?: string } {
  const offers = Object.values(state.world.residentCommerce?.offers ?? {});
  const matches = offers
    .filter((offer) => {
      if (!offer.active || offer.counter !== true || offer.sellerId === actorId) return false;
      if (spec.supplierId !== undefined && offer.sellerId !== spec.supplierId) return false;
      if (offer.id === spec.offerId) return true;
      return (
        spec.orSamePlace && offer.commodity === spec.commodity && offer.placeId === spec.placeId
      );
    })
    .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'));

  if (matches.length === 0) return { blockedReason: 'buy-habit-no-counter' };
  const inStock = matches.filter((offer) => (offer.shelf ?? 0) > 0);
  if (inStock.length === 0) return { blockedReason: 'buy-habit-sold-out' };
  const affordable = inStock.filter((offer) => offer.unitPrice <= spec.maxUnitPrice);
  if (affordable.length === 0) return { blockedReason: 'buy-habit-price-above-cap' };
  return { offer: affordable[0]! };
}

function ownedFoodFor(
  agent: NonNullable<OpenSocietyState['world']['agents'][string]>,
  spec: Extract<AutopilotRoutine['spec'], { kind: 'eat' }>,
): string | undefined {
  for (const food of spec.foods) {
    if (food.from !== 'inventory') continue;
    if ((agent.inventory[food.commodity] ?? 0) >= spec.quantityPerMeal) return food.commodity;
  }
  return undefined;
}

function activeRoutinesOf(state: AutopilotEvalState, actorId: string): readonly AutopilotRoutine[] {
  const raw = state.residents[actorId]?.routines ?? [];
  return (raw as readonly AutopilotRoutine[]).filter((r) => r.status === 'active');
}

function isEnterpriseOwnedBy(
  enterprise: NonNullable<OpenSocietyState['world']['enterprises'][string]>,
  actorId: string,
): boolean {
  if (enterprise.status === 'closed') return false;
  return enterprise.ownerAgentId === actorId;
}

function nextCalmWaitUntil(
  now: number,
  dayLengthMs: number,
  activeRoutines: readonly AutopilotRoutine[],
  preferredEndMs: number,
  reviewAtMs: number,
  maxAutopilotWaitMs: number,
): number {
  const candidates: number[] = [Math.min(preferredEndMs, now + maxAutopilotWaitMs), reviewAtMs];
  for (const routine of activeRoutines) {
    if (routine.spec.kind === 'commute-work') {
      const start = nextWindowStartMs(now, dayLengthMs, routine.spec.leaveAt);
      if (start !== undefined) candidates.push(start);
    } else if (routine.spec.kind === 'sleep' && 'at' in routine.spec.trigger) {
      const start = nextWindowStartMs(now, dayLengthMs, routine.spec.trigger.at);
      if (start !== undefined) candidates.push(start);
    }
  }
  const future = candidates.filter((at) => at > now);
  return future.length > 0 ? Math.min(...future) : now + Math.min(HOUR_MS, maxAutopilotWaitMs);
}

/**
 * Pure evaluator deciding whether a resident's current wake opportunity must wake the full LLM
 * brain (with all matched inflection reasons) or can run one of the resident's own active `habit`s
 * with zero LLM requests.
 */
export function evaluateCalmHabitAutopilot(
  input: EvaluateCalmHabitAutopilotInput,
): CalmHabitAutopilotDecision {
  const { state, manifest, actorId, now, config, lastLlmWakeAt } = input;
  if (config.mode !== 'on') {
    return { kind: 'wake-llm', reasons: ['autopilot-disabled'], details: ['autopilot is off'] };
  }

  const resident = state.residents[actorId];
  const agent = state.world.agents[actorId];
  if (resident === undefined || agent === undefined || resident.gone !== undefined) {
    return {
      kind: 'wake-llm',
      reasons: ['first-wake-or-no-habit'],
      details: ['resident missing or deceased'],
    };
  }

  const activeRoutines = activeRoutinesOf(state, actorId);
  const wakeReason = input.wakeReason ?? resident.wakeReason;
  const reasons = new Set<InflectionReason>();
  const details: string[] = [];
  const add = (reason: InflectionReason, detail: string) => {
    reasons.add(reason);
    details.push(detail);
  };

  // 1. First wake, no active habit set by resident, or daily guaranteed LLM review window.
  const hasActionableHabit = activeRoutines.some(
    (r) =>
      r.spec.kind === 'eat' ||
      r.spec.kind === 'sleep' ||
      r.spec.kind === 'commute-work' ||
      r.spec.kind === 'buy',
  );
  if (!hasActionableHabit) add('first-wake-or-no-habit', 'no active resident habit');
  if (lastLlmWakeAt === undefined) {
    add('first-wake-or-no-habit', 'first wake without prior LLM reflection');
  } else if (now - lastLlmWakeAt >= config.reviewIntervalMs) {
    add(
      'daily-review-due',
      `elapsed ${Math.round((now - lastLlmWakeAt) / HOUR_MS)}h since LLM wake`,
    );
  }
  if (wakeReason !== undefined && wakeReason.toLowerCase().includes('daily-reflection')) {
    add('daily-review-due', `wakeReason=${wakeReason}`);
  }

  // 2. Social, contracts, and court cases.
  const pendingInterrupts = resident.attention?.pending ?? [];
  const unreadSet = new Set(resident.unreadMessageIds);
  const directedUnreadCount = countDirectedUnreadMessages(
    state,
    actorId,
    resident.unreadMessageIds,
  );
  const displayName = state.arrivedResidents?.[actorId]?.displayName;
  const messagesMap = state.information?.messages as
    | Readonly<Record<string, AutopilotMessageLike>>
    | undefined;
  const hasActionableSocialPending = pendingInterrupts.some((sig) => {
    if (!['addressed', 'in-person', 'reply-wake', 'reply'].includes(sig.type)) return false;
    if (sig.budgetSuppressed === true) return false;
    if (sig.deliverAt > now) return false;
    if (sig.type === 'addressed' && sig.key.startsWith('message:')) {
      const mid = sig.key.slice('message:'.length);
      if (!unreadSet.has(mid) && messagesMap?.[mid] !== undefined) return false;
    }
    if (sig.type === 'in-person') {
      const detectedAt = sig.detectedAt ?? sig.deliverAt;
      if (now - detectedAt > config.staleSocialSignalMs) return false;
      if (isAmbientInPersonBroadcast(sig.summary, actorId, displayName)) return false;
    }
    return true;
  });
  if (directedUnreadCount > 0) {
    add('unread-message-or-social', `${directedUnreadCount} unread directed message(s)`);
  } else if (isSocialWakeReason(wakeReason) || hasActionableSocialPending) {
    add('unread-message-or-social', wakeReason ?? 'pending social interrupt');
  }

  const agreements = state.agreements;
  const pendingAgreements =
    agreements === undefined
      ? 0
      : agreements.openAgreements.filter((id) => {
          const item = agreements.agreements[id];
          if (item === undefined || item.status !== 'open') return false;
          return item.proposerId === actorId || item.counterpartyId === actorId;
        }).length;
  const unpaidRequests = Object.values(state.world.residentCommerce?.requests ?? {}).filter(
    (req) => !req.closed && req.payers.includes(actorId) && !req.paidBy.includes(actorId),
  ).length;
  if (
    pendingAgreements > 0 ||
    unpaidRequests > 0 ||
    (input.pendingAgreementCount !== undefined && input.pendingAgreementCount > 0)
  ) {
    add(
      'pending-agreement',
      `agreements=${pendingAgreements} requests=${unpaidRequests} extra=${input.pendingAgreementCount ?? 0}`,
    );
  }

  const publicCourtCases = Object.values(state.world.publicCourts?.cases ?? {}).filter(
    (c) => c.status === 'pending' && (c.filerId === actorId || c.respondentId === actorId),
  ).length;
  const agreementCases =
    agreements === undefined
      ? 0
      : agreements.openCases.filter((id) => {
          const c = agreements.cases[id];
          if (c === undefined || c.status !== 'open') return false;
          return c.filerId === actorId || c.respondentId === actorId;
        }).length;
  if (publicCourtCases > 0 || agreementCases > 0) {
    add('court-notice', `publicCases=${publicCourtCases} agreementCases=${agreementCases}`);
  }

  // 3. Enterprise owner/manager alerts & worker unemployment/wage alerts.
  const ownFirms = Object.values(state.world.enterprises).filter((ent) =>
    isEnterpriseOwnedBy(ent, actorId),
  );
  const restockAlerts = readRestockAlerts(state.world);
  const dayLengthMs = dayLengthOf(manifest);
  const todayIndex = Math.floor(now / dayLengthMs);
  for (const firm of ownFirms) {
    const hasAlert = Object.values(restockAlerts).some((alert) => {
      if (alert.enterpriseId !== firm.enterpriseId || alert.dayIndex < todayIndex) return false;
      if (
        alert.reason === 'cash-reserve' &&
        typeof alert.availableCashCents === 'number' &&
        typeof alert.cashReserveCents === 'number' &&
        alert.availableCashCents >= alert.cashReserveCents
      ) {
        return false;
      }
      return true;
    });
    if (hasAlert) {
      add('enterprise-alert', `restock alert for ${firm.enterpriseId}`);
      break;
    }
    const lowCash =
      firm.operatingPolicy?.cashReserveCents !== undefined &&
      firm.balance < firm.operatingPolicy.cashReserveCents;
    if (lowCash) {
      add('enterprise-alert', `low cash reserve for ${firm.enterpriseId}`);
      break;
    }
    const counters = Object.values(state.world.residentCommerce?.offers ?? {}).filter(
      (offer) =>
        offer.active &&
        offer.counter === true &&
        ((offer.sellerAccount?.kind === 'enterprise' &&
          offer.sellerAccount.id === firm.enterpriseId) ||
          (offer.sellerId === actorId && offer.placeId === firm.placeId)),
    );
    if (counters.some((offer) => (offer.shelf ?? 0) <= 0)) {
      add('enterprise-alert', `sold-out counter for ${firm.enterpriseId}`);
      break;
    }
  }
  if (
    pendingInterrupts.some(
      (sig) =>
        (sig.type === 'firm-stockout' || sig.type.includes('restock')) &&
        sig.deliverAt <= now &&
        now - (sig.detectedAt ?? sig.deliverAt) <= config.staleOperationalSignalMs,
    )
  ) {
    add('enterprise-alert', 'pending firm-stockout/restock interrupt');
  }

  const onActiveOutwork =
    (state.world as { readonly outworkByAgent?: Readonly<Record<string, unknown>> })
      .outworkByAgent?.[actorId] !== undefined;
  const hasJobOrFirm =
    (typeof agent.job === 'string' && agent.job.trim() !== '') ||
    ownFirms.length > 0 ||
    onActiveOutwork;
  if (!hasJobOrFirm && isAdultEligibleVoter(state, actorId)) {
    add('unemployment-or-wage', 'no active job or owned enterprise');
  }
  if (
    pendingInterrupts.some(
      (sig) =>
        (sig.type === 'wage-unpaid' || sig.type === 'wage-voided') &&
        sig.deliverAt <= now &&
        now - (sig.detectedAt ?? sig.deliverAt) <= config.staleOperationalSignalMs,
    ) ||
    (wakeReason !== undefined &&
      (wakeReason.includes('wage-unpaid') || wakeReason.includes('wage-voided')))
  ) {
    add('unemployment-or-wage', 'unpaid or voided wage signal');
  }

  // 4. Health, cash, bills/loans, and elections/votes.
  if (
    agent.physiology.health < config.healthWakeThreshold ||
    pendingInterrupts.some((sig) => sig.type === 'illness') ||
    (wakeReason !== undefined && wakeReason.includes('illness'))
  ) {
    add('health-low', `health=${agent.physiology.health}`);
  }

  if (agent.balance < config.cashSafetyThresholdCents) {
    add('cash-low', `balance=${agent.balance}c`);
  }

  const hasDueObligation =
    agreements === undefined
      ? false
      : agreements.openObligations.some((id) => {
          const ob = agreements.obligations[id];
          if (ob === undefined || ob.debtorId !== actorId) return false;
          if (ob.status === 'defaulted') return true;
          return ob.status === 'open' && ob.dueAt - now <= config.upcomingBillWindowMs;
        });
  const w4Banks = readW4Banks(state.world)?.banks ?? {};
  const hasDueCommercialLoan = Object.values(w4Banks).some((bank) =>
    Object.values(bank.ledger?.loans ?? {}).some(
      (loan) =>
        loan.borrowerId === actorId &&
        loan.outstandingCents > 0 &&
        loan.maturesAt - now <= config.upcomingBillWindowMs,
    ),
  );
  if (hasDueObligation || hasDueCommercialLoan) {
    add(
      'upcoming-bill',
      `obligation=${String(hasDueObligation)} commercialLoan=${String(hasDueCommercialLoan)}`,
    );
  }

  const openBallotIds = openBallotIdsFor(state, actorId, now);
  const openBallotSet = new Set(openBallotIds);
  const unseenBallotIds = openBallotIds.filter((id) => !input.seenBallotIds?.has(id));
  const hasActionableVoteInterrupt =
    pendingInterrupts.some((sig) => {
      if (sig.type !== 'governance-vote' || sig.deliverAt > now) return false;
      if (sig.key.startsWith('election:') || sig.key.startsWith('proposal:')) {
        return openBallotSet.has(sig.key);
      }
      return openBallotIds.length > 0;
    }) ||
    (wakeReason !== undefined && wakeReason.includes('governance-vote'));
  const suppressedVoteWake = hasActionableVoteInterrupt && unseenBallotIds.length === 0;
  if (unseenBallotIds.length > 0) {
    add(
      'election-or-vote',
      `unseenBallots=${unseenBallotIds.length} openBallots=${openBallotIds.length}`,
    );
  }

  // Where they went themselves, other than home or to work, they went for something: the town said
  // it would wake them there.
  const ownErrand =
    input.wasAwakeLast === true &&
    wakeReason === 'body-completed:go' &&
    agent.locationId !== agent.residenceLocationId &&
    !activeRoutines.some(
      ({ spec }) => spec.kind === 'commute-work' && spec.placeId === agent.locationId,
    );
  if (ownErrand) add('arrived-on-own-errand', `at ${String(agent.locationId)}`);

  // Other non-calm explicit interrupts/wake reasons wake the LLM brain.
  if (
    wakeReason !== undefined &&
    !isCalmWakeReason(wakeReason) &&
    !suppressedVoteWake &&
    !reasons.has('daily-review-due') &&
    !reasons.has('unread-message-or-social') &&
    !reasons.has('enterprise-alert') &&
    !reasons.has('unemployment-or-wage') &&
    !reasons.has('health-low') &&
    !reasons.has('election-or-vote')
  ) {
    add('wake-reason-event', `wakeReason=${wakeReason}`);
  }

  // Evaluate solvable habits to check extreme-need fallback AND pick the due habit.
  const eatHabits = activeRoutines.filter(
    (r): r is AutopilotRoutine & { spec: Extract<AutopilotRoutine['spec'], { kind: 'eat' }> } =>
      r.spec.kind === 'eat',
  );
  const buyHabits = activeRoutines.filter(
    (r): r is AutopilotRoutine & { spec: Extract<AutopilotRoutine['spec'], { kind: 'buy' }> } =>
      r.spec.kind === 'buy',
  );
  const sleepHabits = activeRoutines.filter(
    (r): r is AutopilotRoutine & { spec: Extract<AutopilotRoutine['spec'], { kind: 'sleep' }> } =>
      r.spec.kind === 'sleep',
  );
  const commuteHabits = activeRoutines.filter(
    (
      r,
    ): r is AutopilotRoutine & {
      spec: Extract<AutopilotRoutine['spec'], { kind: 'commute-work' }>;
    } => r.spec.kind === 'commute-work',
  );

  // Extreme hunger / fatigue with no solvable habit MUST wake the LLM immediately.
  if (agent.physiology.satiety < config.criticalSatietyThreshold) {
    const canEatNow = eatHabits.some((h) => ownedFoodFor(agent, h.spec) !== undefined);
    const canBuyFoodNow = buyHabits.some((h) => {
      const match = findMatchingBuyCounter(state, actorId, h.spec);
      return match.offer !== undefined && agent.balance >= match.offer.unitPrice;
    });
    if (!canEatNow && !canBuyFoodNow) {
      add(
        'extreme-need-unsolved',
        `satiety=${agent.physiology.satiety} with no owned food or affordable buy habit`,
      );
    }
  }
  if (agent.physiology.energy < config.criticalEnergyThreshold && sleepHabits.length === 0) {
    add('extreme-need-unsolved', `energy=${agent.physiology.energy} with no active sleep habit`);
  }

  if (reasons.size > 0) {
    return {
      kind: 'wake-llm',
      reasons: [...reasons],
      details,
      ...(openBallotIds.length === 0 ? {} : { openBallotIds }),
    };
  }

  const reviewAtMs = (lastLlmWakeAt ?? now) + config.reviewIntervalMs;

  // One step of a habit at a time: the town moves a body only while it travels, so a habit that is
  // elsewhere first sets out and acts at the next wake, on arrival.
  const busyUntil = Math.max(
    state.world.activityTimeByAgent[actorId]?.availableAt ?? 0,
    state.world.transitByAgent?.[actorId]?.arrivesAt ?? 0,
  );
  type Calm = Extract<CalmHabitAutopilotDecision, { kind: 'autopilot' }>;
  const step = (habitId: string, habitKind: Calm['habitKind']) => ({
    kind: 'autopilot' as const,
    habitId,
    habitKind,
  });
  const finishFirst = (habitId: string, habitKind: Calm['habitKind']): Calm => ({
    ...step(habitId, habitKind),
    actions: [],
    waitUntilMs: busyUntil,
    summary: `习惯 ${habitId}：等手上的事或这趟路结束`,
  });
  const setOut = (
    habitId: string,
    habitKind: Calm['habitKind'],
    destination: string,
    travel: { readonly mode: string; readonly maxFareYuan?: number },
  ): Calm => ({
    ...step(habitId, habitKind),
    actions: [
      {
        capability: 'go_to',
        arguments: {
          destination,
          mode: mapTravelHow(travel.mode),
          ...(travel.maxFareYuan === undefined ? {} : { max_fare_yuan: travel.maxFareYuan }),
        },
      },
    ],
    waitUntilMs: now + 30 * MINUTE_MS,
    summary: `习惯 ${habitId}：动身去 ${destination}，到了再接着办`,
  });

  // Priority order for calm zero-LLM habit execution: eat -> buy -> sleep -> commute-work.
  // 1) Active eat habit when satiety is below the resident's own threshold.
  for (const habit of eatHabits) {
    if (agent.physiology.satiety >= habit.spec.whenSatietyBelow) continue;
    const food = ownedFoodFor(agent, habit.spec);
    if (food !== undefined) {
      const waitUntilMs = nextCalmWaitUntil(
        now,
        dayLengthMs,
        activeRoutines,
        now + HOUR_MS,
        reviewAtMs,
        config.maxAutopilotWaitMs,
      );
      return {
        kind: 'autopilot',
        habitId: habit.id,
        habitKind: 'eat',
        actions: [
          {
            capability: 'eat_or_use',
            arguments: { item: food, quantity: habit.spec.quantityPerMeal },
          },
        ],
        waitUntilMs,
        summary: `习惯 ${habit.id}：吃 ${food} ×${habit.spec.quantityPerMeal}`,
      };
    }
    // Food absent in bag: if the resident also set a matching buy habit, let buy run next.
    const matchingBuy = buyHabits.find((b) =>
      habit.spec.foods.some((f) => f.commodity === b.spec.commodity),
    );
    if (matchingBuy === undefined) {
      return {
        kind: 'wake-llm',
        reasons: ['extreme-need-unsolved'],
        details: [`eat-habit-no-food:${habit.id}`],
      };
    }
  }

  // 2) Active buy habit when inventory is below `whenBelow`.
  for (const habit of buyHabits) {
    const have = agent.inventory[habit.spec.commodity] ?? 0;
    if (have >= habit.spec.whenBelow) continue;
    const qty = Math.max(1, Math.ceil(habit.spec.upTo - have));
    const match = findMatchingBuyCounter(state, actorId, habit.spec);
    if (match.offer === undefined) {
      return {
        kind: 'wake-llm',
        reasons: ['wake-reason-event'],
        details: [`${match.blockedReason ?? 'buy-habit-blocked'}:${habit.id}`],
      };
    }
    const estCost = match.offer.unitPrice * qty;
    if (agent.balance < estCost) {
      return {
        kind: 'wake-llm',
        reasons: ['cash-low'],
        details: [`buy-habit-insufficient-cash:${habit.id}`],
      };
    }
    if (busyUntil > now) return finishFirst(habit.id, 'buy');
    const { placeId } = match.offer;
    if (placeId !== undefined && agent.locationId !== placeId)
      return setOut(habit.id, 'buy', placeId, habit.spec.travel);
    const actions: CalmHabitAutopilotAction[] = [
      {
        capability: 'market_buy',
        arguments: {
          item_or_offer_id: match.offer.id,
          quantity: qty,
          max_price_yuan: centsToYuanNumber(habit.spec.maxUnitPrice),
        },
      },
    ];
    const waitUntilMs = nextCalmWaitUntil(
      now,
      dayLengthMs,
      activeRoutines,
      now + HOUR_MS,
      reviewAtMs,
      config.maxAutopilotWaitMs,
    );
    return {
      kind: 'autopilot',
      habitId: habit.id,
      habitKind: 'buy',
      actions,
      waitUntilMs,
      summary: `习惯 ${habit.id}：补买 ${habit.spec.commodity} ×${qty}`,
    };
  }

  // 3) Active sleep habit when inside its clock window or below its energy threshold.
  const activeRestId = state.world.residentRest?.activeByActor[actorId];
  for (const habit of sleepHabits) {
    const window =
      'at' in habit.spec.trigger
        ? evaluateClockWindow(
            now,
            dayLengthMs,
            habit.spec.trigger.at,
            habit.spec.until,
            config.sleepGraceBeforeMs,
          )
        : agent.physiology.energy < habit.spec.trigger.energyBelow
          ? { inWindow: true, endAtMs: now + 8 * HOUR_MS }
          : undefined;
    if (window === undefined || !window.inWindow) continue;
    const waitUntilMs = Math.min(window.endAtMs, reviewAtMs);
    if (activeRestId !== undefined) {
      return {
        kind: 'autopilot',
        habitId: habit.id,
        habitKind: 'sleep',
        actions: [],
        waitUntilMs: waitUntilMs > now ? waitUntilMs : now + HOUR_MS,
        summary: `习惯 ${habit.id}：继续休息`,
      };
    }
    if (busyUntil > now) return finishFirst(habit.id, 'sleep');
    const home = agent.residenceLocationId;
    if (home != null && agent.locationId !== home)
      return setOut(habit.id, 'sleep', home, habit.spec.travel);
    const hours = Math.min(
      8,
      Math.max(0.5, Math.round(((window.endAtMs - now) / HOUR_MS) * 10) / 10),
    );
    return {
      kind: 'autopilot',
      habitId: habit.id,
      habitKind: 'sleep',
      actions: [{ capability: 'sleep_or_rest', arguments: { action: 'sleep', hours } }],
      waitUntilMs: waitUntilMs > now ? waitUntilMs : now + HOUR_MS,
      summary: `习惯 ${habit.id}：睡眠 ${hours} 小时`,
    };
  }

  // 4) Active commute-work habit when inside its clock window.
  for (const habit of commuteHabits) {
    const window = evaluateClockWindow(
      now,
      dayLengthMs,
      habit.spec.leaveAt,
      habit.spec.workUntil,
      config.commuteGraceBeforeMs,
    );
    if (window === undefined || !window.inWindow) continue;
    if (habit.spec.enterpriseId !== undefined) {
      const ent = state.world.enterprises[habit.spec.enterpriseId];
      if (ent === undefined || ent.status === 'closed') {
        return {
          kind: 'wake-llm',
          reasons: ['enterprise-alert'],
          details: [`commute-workplace-closed:${habit.spec.enterpriseId}`],
        };
      }
    }
    const waitUntilMs = Math.min(window.endAtMs, reviewAtMs);
    if (busyUntil > now) return finishFirst(habit.id, 'commute-work');
    if (agent.locationId !== habit.spec.placeId)
      return setOut(habit.id, 'commute-work', habit.spec.placeId, habit.spec.travel);
    const hours = Math.min(
      8,
      Math.max(0.5, Math.round(((window.endAtMs - now) / HOUR_MS) * 10) / 10),
    );
    return {
      kind: 'autopilot',
      habitId: habit.id,
      habitKind: 'commute-work',
      actions: [
        {
          capability: 'work_shift',
          arguments: {
            action: 'start',
            firm_id: habit.spec.enterpriseId ?? habit.spec.placeId,
            hours,
          },
        },
      ],
      waitUntilMs: waitUntilMs > now ? waitUntilMs : now + HOUR_MS,
      summary: `习惯 ${habit.id}：上班 ${hours} 小时`,
    };
  }

  return {
    kind: 'wake-llm',
    reasons: ['no-habit-due'],
    details: ['all inflection checks calm, no active habit currently due'],
  };
}

/**
 * Execute one calm autopilot decision using the town's committed capability port (the town tools +
 * `schedule.wait`). Any rejected or failing action immediately stops autopilot and returns
 * `{ ok: false, failedCapability, error }` so the caller falls back seamlessly to the LLM brain.
 */
export async function executeCalmHabitAutopilot(input: {
  readonly decision: Extract<CalmHabitAutopilotDecision, { readonly kind: 'autopilot' }>;
  readonly invoke: (request: OpenToolRequest) => Promise<OpenToolResult>;
  readonly requestIdPrefix?: string;
}): Promise<
  | { readonly ok: true; readonly executed: number; readonly summary: string }
  | {
      readonly ok: false;
      readonly executed: number;
      readonly failedCapability: string;
      readonly error: string;
    }
> {
  const prefix = input.requestIdPrefix ?? `autopilot-${randomUUID().slice(0, 8)}`;
  let executed = 0;
  for (let i = 0; i < input.decision.actions.length; i++) {
    const action = input.decision.actions[i]!;
    let result: OpenToolResult;
    try {
      result = await input.invoke({
        name: action.capability,
        arguments: action.arguments,
        requestId: `${prefix}-a${i}`,
      });
    } catch (error) {
      return {
        ok: false,
        executed,
        failedCapability: action.capability,
        error: error instanceof Error ? error.message : 'autopilot-invoke-threw',
      };
    }
    if (!result.ok) {
      return {
        ok: false,
        executed,
        failedCapability: action.capability,
        error: typeof result.error === 'string' ? result.error : 'autopilot-action-refused',
      };
    }
    executed += 1;
  }
  try {
    const waitResult = await input.invoke({
      name: 'schedule.wait',
      arguments: {
        until: input.decision.waitUntilMs,
        summary: input.decision.summary,
      },
      requestId: `${prefix}-wait`,
    });
    if (!waitResult.ok) {
      return {
        ok: false,
        executed,
        failedCapability: 'schedule.wait',
        error: typeof waitResult.error === 'string' ? waitResult.error : 'autopilot-wait-refused',
      };
    }
  } catch (error) {
    return {
      ok: false,
      executed,
      failedCapability: 'schedule.wait',
      error: error instanceof Error ? error.message : 'autopilot-wait-threw',
    };
  }
  return { ok: true, executed, summary: input.decision.summary };
}

/**
 * Per-town tracker recording each resident's last full LLM wake timestamp and cumulative metrics
 * (`totalOpportunities`, `llmBrainWakes`, `calmAutopilotTurns`, `autopilotFallbacksToLlm`,
 * `savedLlmWakeRatio`, `inflectionReasons`).
 */
export class CalmHabitAutopilotTracker {
  private readonly lastLlmWakeAtByActor = new Map<string, number>();
  /** Whose last opportunity was their own. */
  private readonly awakeLast = new Set<string>();
  private readonly seenBallotIdsByActor = new Map<string, Set<string>>();
  private readonly lastEvaluatedBallotsByActor = new Map<string, readonly string[]>();
  private totalOpportunities = 0;
  private llmBrainWakes = 0;
  private calmAutopilotTurns = 0;
  private autopilotFallbacksToLlm = 0;
  private readonly inflectionReasons = new Map<string, number>();

  constructor(readonly config: CalmHabitAutopilotConfig) {}

  lastLlmWakeAt(actorId: string): number | undefined {
    return this.lastLlmWakeAtByActor.get(actorId);
  }

  evaluate(
    input: Omit<
      EvaluateCalmHabitAutopilotInput,
      'config' | 'lastLlmWakeAt' | 'wasAwakeLast' | 'seenBallotIds'
    >,
  ): CalmHabitAutopilotDecision {
    const decision = evaluateCalmHabitAutopilot({
      ...input,
      config: this.config,
      lastLlmWakeAt: this.lastLlmWakeAtByActor.get(input.actorId),
      wasAwakeLast: this.awakeLast.has(input.actorId),
      seenBallotIds: this.seenBallotIdsByActor.get(input.actorId),
    });
    if (decision.kind === 'wake-llm' && decision.openBallotIds !== undefined) {
      this.lastEvaluatedBallotsByActor.set(input.actorId, decision.openBallotIds);
    } else {
      this.lastEvaluatedBallotsByActor.delete(input.actorId);
    }
    return decision;
  }

  recordAutopilotTurn(actorId: string): void {
    this.awakeLast.delete(actorId);
    this.totalOpportunities += 1;
    this.calmAutopilotTurns += 1;
  }

  recordLlmWake(
    actorId: string,
    at: number,
    reasons: readonly InflectionReason[],
    fallbackFromAutopilot = false,
    seenBallotIds?: readonly string[],
  ): void {
    this.totalOpportunities += 1;
    this.llmBrainWakes += 1;
    if (fallbackFromAutopilot) this.autopilotFallbacksToLlm += 1;
    this.lastLlmWakeAtByActor.set(actorId, at);
    this.awakeLast.add(actorId);
    const ballotsToRemember = seenBallotIds ?? this.lastEvaluatedBallotsByActor.get(actorId) ?? [];
    if (ballotsToRemember.length > 0) {
      let seen = this.seenBallotIdsByActor.get(actorId);
      if (seen === undefined) {
        seen = new Set<string>();
        this.seenBallotIdsByActor.set(actorId, seen);
      }
      for (const id of ballotsToRemember) seen.add(id);
    }
    this.lastEvaluatedBallotsByActor.delete(actorId);
    for (const reason of reasons) {
      this.inflectionReasons.set(reason, (this.inflectionReasons.get(reason) ?? 0) + 1);
    }
  }

  metrics(): CalmHabitAutopilotMetrics {
    const reasons: Record<string, number> = {};
    for (const [key, count] of [...this.inflectionReasons.entries()].sort((a, b) =>
      a[0].localeCompare(b[0], 'en'),
    )) {
      reasons[key] = count;
    }
    return {
      mode: this.config.mode,
      reviewIntervalMs: this.config.reviewIntervalMs,
      totalOpportunities: this.totalOpportunities,
      llmBrainWakes: this.llmBrainWakes,
      calmAutopilotTurns: this.calmAutopilotTurns,
      autopilotFallbacksToLlm: this.autopilotFallbacksToLlm,
      savedLlmWakeRatio:
        this.totalOpportunities === 0
          ? 0
          : Number((this.calmAutopilotTurns / this.totalOpportunities).toFixed(4)),
      inflectionReasons: reasons,
    };
  }
}
