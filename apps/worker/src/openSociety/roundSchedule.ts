import type { OpenAgentPolicy } from '@aivilization/agent-runtime';
import { isResidentPresent, outworkPhaseEtaAt, readOutworkByAgent } from '@aivilization/world';
import type { OpenSocietyState, ResidentRuntimeState } from './types';
import { nextBodyBoundary } from './interrupts/checkpoints';
import { sameInstantOrderOf } from './scheduleOrder';
import { isOwnPaceWake, residentBusyUntil } from './attention';
import { heldAtPlace, placesHeld, windowHorizon } from './scheduling/wakeWindow';
import { hasMindToWake } from './lifeCourse/legalCapacity';

/**
 * The one scheduling decision every runner shares (`run`, the daemon, a civilization's towns): who
 * acts next, or how far the clock moves first. A runner may plan while some of its own turns are
 * still running (a rolling pool) by naming them as `inFlight`: they are not due again. Without a
 * wake window the clock does not move until they have finished (`busy`): everyone who acts at an
 * instant decides on the world at that instant, and the clock moves only when nobody is running
 * and nobody is due (the barrier schedule).
 *
 * With `wake-window-v1` (`scheduling/wakeWindow.ts`) the clock may move while wakes run, to an
 * instant at most the lookahead past the start of the oldest running wake, and with `holdAtPlace`
 * a resident due at a place where an earlier wake still runs waits for it. Residents due at one instant are ordered
 * by the town's same-instant ordering port (`scheduleOrder.ts`, `schedule-order-v1`).
 *
 * With `resident-wake-grid-v1`, opportunities start only at multiples of the quantum. A resident
 * whose wake falls between grid instants is due at the next one, and when nobody is due the clock
 * moves straight to the next instant at which someone is (the ends of activities and reminders
 * passed on the way are booked by `advanceTime` at that instant). A resident gets at most one
 * opportunity per instant (a turn handed back after a provider failure does not count), so a
 * frozen clock cannot loop and no post-round cadence is needed.
 *
 * Without the policy this is the historical schedule: due from the exact wake time, the clock
 * moved to the exact next wake, and callers charge `postRoundAdvanceMs` after each round.
 */
export type ResidentRoundPlan =
  /** `actorIds`: at most `limit` of the `due` residents, longest-waiting first. */
  | { readonly kind: 'round'; readonly actorIds: readonly string[]; readonly due: number }
  | { readonly kind: 'advance'; readonly deltaMs: number }
  /**
   * Nobody else may start and turns named in flight are still running: wait for one to finish
   * (without a wake window, or when the next instant is beyond its horizon).
   */
  | { readonly kind: 'busy' }
  /** Nothing will ever wake anyone: no resident in the world, reminder or activity ahead. */
  | { readonly kind: 'idle' };

const MAX_ADVANCE_MS = 86_400_000;
const DAY_MS = 86_400_000;
/**
 * Minimum calm interval (90 simulated minutes) for unscheduled pure `free-activity` wakes in
 * life-scheduler-v1 towns when no external social/urgent interrupt arrived and the resident did
 * not set an explicit earlier `wait.until`, preventing idle residents (especially teens) from
 * spinning every 15–30 minutes.
 */
export const MIN_CALM_FREE_ACTIVITY_MS = 90 * 60_000;
const NONE: ReadonlySet<string> = new Set();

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

const isAdultForElection = (state: OpenSocietyState, actorId: string): boolean => {
  const stage = state.world.agents[actorId]?.lifeStage;
  if (stage === undefined) return true;
  return stage === 'adult' || stage === 'elderly';
};

/**
 * Earliest timestamp when an unvoted eligible election or voting proposal enters its final 24h
 * decision window for a resident working out of town.
 */
function nextFinalDayBallotBoundary(
  state: OpenSocietyState,
  actorId: string,
  now: number,
): number | undefined {
  if (!isAdultForElection(state, actorId)) return undefined;
  const authority = state.world.publicGovernance?.authority;
  if (authority === undefined) return undefined;
  let earliest: number | undefined;
  const consider = (at: number) => {
    if (Number.isSafeInteger(at) && at > now && (earliest === undefined || at < earliest)) {
      earliest = at;
    }
  };
  for (const seat of Object.values(authority.offices?.seats ?? {})) {
    if (seat.electionClosesAt <= now || Object.keys(seat.candidates).length === 0) continue;
    if (seat.ballots[actorId] !== undefined) continue;
    consider(seat.electionClosesAt - DAY_MS);
  }
  for (const proposal of Object.values(authority.proposals ?? {})) {
    if (proposal.status !== 'voting' || proposal.closesAt <= now) continue;
    if (proposal.votes[actorId] !== undefined) continue;
    consider(proposal.closesAt - DAY_MS);
  }
  return earliest;
}

/**
 * True when a resident is away in `outwork.phase === 'working'` and has NO urgent inflection
 * requiring them to decide whether to call `outwork_return` early.
 *
 * Inflections that still wake an away worker immediately:
 * - urgent household / family care crisis (`household-care`, `immediate`, due now)
 * - pending court case / summons (`publicCourts.cases` or `agreements.cases`)
 * - defaulted / overdue obligation or matured unpaid commercial loan
 * - unvoted eligible town election or proposal inside its final 24h window
 * - explicit illness / wage crisis wake reason
 */
export function hasUrgentOutworkInflection(
  state: OpenSocietyState,
  actorId: string,
  now: number,
): boolean {
  const resident = state.residents[actorId];
  if (resident === undefined) return false;
  const wr = (resident.wakeReason ?? '').toLowerCase();
  if (
    wr.includes('household-care') ||
    wr.includes('court') ||
    wr.includes('illness') ||
    wr.includes('wage-unpaid') ||
    wr.includes('wage-voided')
  ) {
    return true;
  }
  const pending = resident.attention?.pending ?? [];
  if (
    pending.some(
      (sig) =>
        sig.deliverAt <= now &&
        sig.budgetSuppressed !== true &&
        ((sig.type === 'household-care' && sig.urgency === 'immediate') ||
          sig.type === 'illness' ||
          sig.type === 'wage-unpaid' ||
          sig.type === 'wage-voided'),
    )
  ) {
    return true;
  }
  const agreements = state.agreements;
  const hasCourtCase =
    Object.values(state.world.publicCourts?.cases ?? {}).some(
      (c) => c.status === 'pending' && (c.filerId === actorId || c.respondentId === actorId),
    ) ||
    (agreements !== undefined &&
      agreements.openCases.some((id) => {
        const c = agreements.cases[id];
        return (
          c !== undefined &&
          c.status === 'open' &&
          (c.filerId === actorId || c.respondentId === actorId)
        );
      }));
  if (hasCourtCase) return true;
  const hasUrgentDebt =
    (agreements !== undefined &&
      agreements.openObligations.some((id) => {
        const ob = agreements.obligations[id];
        if (ob === undefined || ob.debtorId !== actorId) return false;
        return ob.status === 'defaulted' || (ob.status === 'open' && ob.dueAt <= now);
      })) ||
    Object.values(
      (state.world as { readonly w4Banking?: W4BankingLike }).w4Banking?.banks ?? {},
    ).some((bank) =>
      Object.values(bank.ledger?.loans ?? {}).some(
        (loan) => loan.borrowerId === actorId && loan.outstandingCents > 0 && loan.maturesAt <= now,
      ),
    );
  if (hasUrgentDebt) return true;
  if (isAdultForElection(state, actorId)) {
    const authority = state.world.publicGovernance?.authority;
    if (authority !== undefined) {
      const hasFinalDayElection = Object.values(authority.offices?.seats ?? {}).some(
        (seat) =>
          seat.electionClosesAt > now &&
          seat.electionClosesAt - now <= DAY_MS &&
          Object.keys(seat.candidates).length > 0 &&
          seat.ballots[actorId] === undefined,
      );
      if (hasFinalDayElection) return true;
      const hasFinalDayProposal = Object.values(authority.proposals ?? {}).some(
        (proposal) =>
          proposal.status === 'voting' &&
          proposal.closesAt > now &&
          proposal.closesAt - now <= DAY_MS &&
          proposal.votes[actorId] === undefined,
      );
      if (hasFinalDayProposal) return true;
    }
  }
  return false;
}

function isSuppressedWorkingOutworkResident(
  state: OpenSocietyState,
  actorId: string,
  now: number,
): boolean {
  const rec = readOutworkByAgent(state.world)?.[actorId];
  if (rec === undefined || rec.phase !== 'working') return false;
  return !hasUrgentOutworkInflection(state, actorId, now);
}

/**
 * Whether the resident already had their opportunity at the current instant. A turn still marked
 * running that the caller does not name in flight was interrupted and stays due, because beginTurn
 * resumes it; a turn handed back after a provider failure does not count.
 */
function hadOpportunityNow(state: OpenSocietyState, resident: ResidentRuntimeState): boolean {
  // beginTurn names turns `turn-${ordinal}-${actorId}` with the ordinal it records here.
  const last = state.turns[`turn-${resident.lastTurnOrdinal}-${resident.actorId}`];
  return last?.startedAt === state.world.clock.now && last.status !== 'running' && !last.requeued;
}

/**
 * When a resident's next wake falls. A time they set themselves (a wait, the next free activity)
 * or the end of one thing, when their body is already at the next (a journey, a shift, a sleep a
 * habit began), is moved to the end of that: nothing can be done before. What someone else or the
 * town owes them (a message, an interrupt, a reminder) keeps its time.
 */
function wakeAtOf(state: OpenSocietyState, resident: ResidentRuntimeState): number {
  return isOwnPaceWake(resident.wakeReason)
    ? Math.max(resident.nextWakeAt, residentBusyUntil(state, resident.actorId))
    : resident.nextWakeAt;
}

/**
 * Residents who may start an opportunity now, in the town's same-instant order (longest-waiting
 * first unless the town was founded with `schedule-order-v1`). `inFlight`: residents whose turns
 * the caller is running right now; they are never due.
 */
export function dueResidents(
  state: OpenSocietyState,
  policy: OpenAgentPolicy,
  inFlight: ReadonlySet<string> = NONE,
): string[] {
  const now = state.world.clock.now;
  const grid = policy.wakeGrid;
  if (grid !== undefined && now % grid.quantumMs !== 0) return [];
  const due = Object.values(state.residents).filter(
    (resident) =>
      wakeAtOf(state, resident) <= now &&
      !inFlight.has(resident.actorId) &&
      state.world.agents[resident.actorId] !== undefined &&
      // W5 S5: a resident away from or departed from this town is never due here.
      isResidentPresent(state.world, resident.actorId) &&
      // life-course-v2: a body without a mind (an infant) has no wake; its household cares for it.
      hasMindToWake(state, resident.actorId) &&
      // Outwork quiet-away discipline: suppress routine in-town clock wakes while working outside.
      !isSuppressedWorkingOutworkResident(state, resident.actorId, now) &&
      (grid === undefined || !hadOpportunityNow(state, resident)),
  );
  return sameInstantOrderOf(policy)(due, now).map((resident) => resident.actorId);
}

export function planResidentRound(
  state: OpenSocietyState,
  policy: OpenAgentPolicy,
  limit: number,
  inFlight: ReadonlySet<string> = NONE,
): ResidentRoundPlan {
  const window = policy.wakeWindow;
  let due = dueResidents(state, policy, inFlight);
  if (window?.holdAtPlace === true && inFlight.size > 0 && due.length > 0) {
    const held = placesHeld(state, inFlight);
    if (held.size > 0) due = due.filter((actorId) => !heldAtPlace(state, actorId, held));
  }
  if (due.length > 0) return { kind: 'round', actorIds: due.slice(0, limit), due: due.length };
  // The clock barrier: without a window, time never moves under a running turn.
  if (inFlight.size > 0 && window === undefined) return { kind: 'busy' };
  const now = state.world.clock.now;
  const quantum = policy.wakeGrid?.quantumMs;
  const align = (at: number) => (quantum === undefined ? at : Math.ceil(at / quantum) * quantum);
  let next = Infinity;
  const consider = (at: number) => {
    if (Number.isSafeInteger(at) && at > now && at < next) next = at;
  };
  for (const resident of Object.values(state.residents)) {
    if (state.world.agents[resident.actorId] === undefined) continue;
    if (!isResidentPresent(state.world, resident.actorId)) continue;
    if (!hasMindToWake(state, resident.actorId)) continue;
    const owRec = readOutworkByAgent(state.world)?.[resident.actorId];
    if (owRec?.phase === 'working' && !hasUrgentOutworkInflection(state, resident.actorId, now)) {
      const owEta = outworkPhaseEtaAt(owRec);
      if (owEta !== undefined) consider(align(owEta));
      const ballotAt = nextFinalDayBallotBoundary(state, resident.actorId, now);
      if (ballotAt !== undefined) consider(align(ballotAt));
      continue;
    }
    // On the grid, someone who already acted at this instant is next due at a later one.
    consider(
      quantum === undefined
        ? wakeAtOf(state, resident)
        : align(
            Math.max(wakeAtOf(state, resident), hadOpportunityNow(state, resident) ? now + 1 : now),
          ),
    );
    // Stage 1: a pending interrupt's delivery checkpoint or a predicted body-threshold crossing.
    const bodyBoundary = nextBodyBoundary(
      state,
      resident.actorId,
      state.interruptClock ??
        (policy.wakeGrid === undefined ? {} : { wakeGridQuantumMs: policy.wakeGrid.quantumMs }),
    );
    if (bodyBoundary !== undefined) consider(bodyBoundary);
  }
  for (const reminder of Object.values(state.reminders))
    if (!reminder.done) consider(align(reminder.at));
  for (const activity of Object.values(state.world.activityTimeByAgent))
    consider(align(activity.availableAt));
  if (window !== undefined && inFlight.size > 0) {
    // Running wakes keep the town from going idle, and the clock moves only within the window.
    const horizon = windowHorizon(state, window, inFlight)!;
    return next === Infinity || next > horizon
      ? { kind: 'busy' }
      : { kind: 'advance', deltaMs: next - now };
  }
  return next === Infinity
    ? { kind: 'idle' }
    : { kind: 'advance', deltaMs: Math.min(MAX_ADVANCE_MS, next - now) };
}

/** Simulated time charged after each round: only in towns without a wake grid (historical). */
export function postRoundAdvanceMs(policy: OpenAgentPolicy): number | undefined {
  return policy.wakeGrid === undefined
    ? Math.min(policy.opportunityCadenceMs ?? 1000, MAX_ADVANCE_MS)
    : undefined;
}

// The scheduling context's runner side: how the gateway ranks a wake and the window's horizon.
export { wakeClassOf, windowHorizon } from './scheduling/wakeWindow';

// heterogeneous-brain-v1: the runner's side of the tiers (RFC W4 §4 AC3). The resident runner
// reaches `brainTier/` only through these re-exports: it routes a wake's model and reads the
// operator ledger. Nothing here is visible to a resident.
export {
  brainRoutingId,
  modelForAssignment,
  parseBrainTierRouting,
  uniformBrainTierRouting,
} from './brainTier/routing';
export { readBrainLedger, parseBrainLedger } from './brainTier/ledger';
export { auditBrainLedger, type BrainLedgerAudit } from './brainTier/recompute';
export { migrantBrainTier } from './brainTier/tier';
export {
  BRAIN_TIER_LEDGER_FILE,
  BRAIN_TIER_LEDGER_VERSION,
  type BrainLedgerLine,
  type BrainTier,
  type BrainTierAssignment,
  type BrainTierRouting,
} from './brainTier/contracts';
