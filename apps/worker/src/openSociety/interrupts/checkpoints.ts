import { advanceElapsedPhysiology } from '@aivilization/society';
import type { WorldProjection } from '@aivilization/world';
import type { OpenAgentInterruptsPolicy } from '@aivilization/agent-runtime';
import { sortedResidentIds } from './sortedResidents';
import type { OpenSocietyState } from '../types';
import type { InterruptClock } from './interruptTypes';
import { firstThresholdInstant, type PhysiologyValues } from './thresholdInstant';
import { nextRoutineBoundary } from '../routines/routineBoundary';
import { residentActivityStage } from '../body/activityStage';
import { bodyEatThresholdOf } from '../body/bodySurvival';
import { sleepBelowEnergy } from '../body/bodySleep';
import { CRITICAL_WARD_SATIETY } from '../household/wardCare';

/** A readable-time day is read from the town calendar; this is only a fallback horizon. */
const LOOKAHEAD_PER_DAY = 24 * 60 * 60 * 1000;
/** Lead time before a governance proposal or election closes to wake unvoted residents. */
export const GOVERNANCE_VOTE_WAKE_LEAD_MS = 4 * 3_600_000;

const alignTo = (at: number, quantumMs: number | undefined): number =>
  quantumMs === undefined ? at : Math.ceil(at / quantumMs) * quantumMs;

function dayIndexOf(atMs: number, dayLengthMs: number | undefined): number | undefined {
  return dayLengthMs === undefined ? undefined : Math.floor(atMs / dayLengthMs);
}

/**
 * The first instant after `now` at which the resident's next physiological threshold would be
 * crossed. Only axes that are both above their threshold now and lower at the horizon are
 * watched; a rising or flat axis cannot cross downwards in this segment. The horizon is the end
 * of any active session, or one day for an idle resident, and the caller re-predicts at each
 * cleared boundary.
 */
function firstBodyCrossing(
  state: OpenSocietyState,
  actorId: string,
  clock: InterruptClock,
  now: number,
): number | undefined {
  const thresholds = state.interrupts?.bodyThresholds;
  const physiology = clock.physiology;
  if (thresholds === undefined || physiology === undefined) return;
  const agent = state.world.agents[actorId];
  if (agent === undefined) return;
  const session = currentSession(state.world, actorId, now);
  const lookahead = now + (clock.dayLengthMs ?? LOOKAHEAD_PER_DAY);
  const horizon = session === undefined ? lookahead : Math.min(session.end, lookahead);
  if (!(horizon > now)) return;
  const probe = (at: number): PhysiologyValues => {
    const next = advanceElapsedPhysiology({
      previous: agent.physiology,
      elapsedMs: at - now,
      decay: {
        energyPerHour: physiology.decay.energyPerHour + (session?.energyCostPerHour ?? 0),
        satietyPerHour: physiology.decay.satietyPerHour + (session?.satietyCostPerHour ?? 0),
      },
      ...(physiology.deprivation === undefined ? {} : { deprivation: physiology.deprivation }),
      ...(session?.sleep === undefined ? {} : { sleep: session.sleep }),
    }).next;
    return { satiety: next.satiety, energy: next.energy, health: next.health };
  };
  const baseThresholds = residentBodyThresholds(state, actorId, thresholds);
  let earliest = firstThresholdInstant({
    from: now,
    until: horizon,
    thresholds: baseThresholds,
    probe,
  });
  // In gen2 towns (`childhood`), also stop at body-survival / ward-care satiety boundaries so a
  // multi-hour advance pauses to feed adults or wards before starvation (and wakes guardians if
  // feeding fails). Only thresholds strictly below the current level can be crossed, so an
  // already-unfed resident never creates a 0-ms loop.
  if (state.childhood !== undefined) {
    const isWard = state.lifeCourse?.residents[actorId]?.brain === 'none';
    const extraSatiety = isWard
      ? [
          state.childhood.care.feedBelowSatiety,
          state.childhood.care.hungryBelowSatiety,
          CRITICAL_WARD_SATIETY,
        ]
      : [bodyEatThresholdOf(state, actorId)];
    const extraHealth = isWard ? [50, 25] : [];
    for (const satLine of extraSatiety) {
      if (agent.physiology.satiety < satLine) continue;
      const hit = firstThresholdInstant({
        from: now,
        until: earliest ?? horizon,
        thresholds: { satiety: satLine, energy: -1, health: -1 },
        probe,
      });
      if (hit !== undefined && (earliest === undefined || hit < earliest)) earliest = hit;
    }
    // The body layer puts a tired body to bed (`bodySleep.ts`): stop where energy falls to its line.
    const sleepLine = sleepBelowEnergy(state, actorId);
    if (agent.physiology.energy >= sleepLine) {
      const hit = firstThresholdInstant({
        from: now,
        until: earliest ?? horizon,
        thresholds: { satiety: -1, energy: sleepLine, health: -1 },
        probe,
      });
      if (hit !== undefined && (earliest === undefined || hit < earliest)) earliest = hit;
    }
    for (const hpLine of extraHealth) {
      if (agent.physiology.health < hpLine) continue;
      const hit = firstThresholdInstant({
        from: now,
        until: earliest ?? horizon,
        thresholds: { satiety: -1, energy: -1, health: hpLine },
        probe,
      });
      if (hit !== undefined && (earliest === undefined || hit < earliest)) earliest = hit;
    }
  }
  return earliest;
}

type CurrentSession = {
  readonly end: number;
  readonly energyCostPerHour?: number;
  readonly satietyCostPerHour?: number;
  readonly sleep?: { readonly energyPerSecond: number; readonly maximum: number };
};

/** The actual session that sets the rates right now, read only from committed world facts. */
function currentSession(
  world: WorldProjection,
  actorId: string,
  now: number,
): CurrentSession | undefined {
  const restId = world.residentRest?.activeByActor[actorId];
  const rest = restId === undefined ? undefined : world.residentRest?.sessions[restId];
  if (rest !== undefined && rest.status === 'active' && rest.until > now)
    return {
      end: rest.until,
      sleep: { energyPerSecond: rest.energyPerSecond, maximum: rest.maximum },
    };
  const laborId = world.residentLabor?.process.activeByActor[actorId];
  const labor = laborId === undefined ? undefined : world.residentLabor?.process.sessions[laborId];
  if (labor !== undefined && labor.status === 'active' && labor.until > now)
    return {
      end: labor.until,
      energyCostPerHour: labor.energyCostPerHour,
      satietyCostPerHour: labor.satietyCostPerHour,
    };
  const publicId = world.publicLabor?.process.activeByActor[actorId];
  const publicLabor =
    publicId === undefined ? undefined : world.publicLabor?.process.sessions[publicId];
  if (publicLabor !== undefined && publicLabor.status === 'active' && publicLabor.until > now)
    return {
      end: publicLabor.until,
      energyCostPerHour: publicLabor.terms.energyCostPerHour,
      satietyCostPerHour: publicLabor.terms.satietyCostPerHour,
    };
  return;
}

/**
 * The lines a resident asked to be told about: the interrupt policy's body thresholds, raised by
 * their own active food/sleep routine lines (a resident may want more warning than the minimum).
 */
export function residentBodyThresholds(
  state: OpenSocietyState,
  actorId: string,
  thresholds: { readonly satiety: number; readonly energy: number; readonly health: number },
): { readonly satiety: number; readonly energy: number; readonly health: number } {
  let satiety = thresholds.satiety;
  let energy = thresholds.energy;
  for (const routine of state.residents[actorId]?.routines ?? []) {
    if (routine.status !== 'active') continue;
    if (routine.spec.kind === 'eat') satiety = Math.max(satiety, routine.spec.whenSatietyBelow);
    if (routine.spec.kind === 'sleep' && 'energyBelow' in routine.spec.trigger)
      energy = Math.max(energy, routine.spec.trigger.energyBelow);
  }
  return { satiety, energy, health: thresholds.health };
}

/**
 * The natural end of the resident's current sleep, or `undefined` when they are not asleep now.
 * Read only from committed facts: an explicit rest session's `until`, and the legacy body activity
 * window. Both may exist for the same sleep; the later end wins, because the body is asleep until
 * the last of them ends.
 */
export function sleepEndAt(
  state: OpenSocietyState,
  actorId: string,
  now: number,
): number | undefined {
  if (residentActivityStage(state, actorId).stage !== 'sleeping') return undefined;
  const restId = state.world.residentRest?.activeByActor[actorId];
  const rest = restId === undefined ? undefined : state.world.residentRest?.sessions[restId];
  const restEnd =
    rest !== undefined && rest.status === 'active' && rest.until > now ? rest.until : undefined;
  const activityEnd = state.world.activityTimeByAgent[actorId]?.availableAt;
  const activity = activityEnd !== undefined && activityEnd > now ? activityEnd : undefined;
  const end = Math.max(restEnd ?? 0, activity ?? 0);
  return end > now ? end : undefined;
}

/**
 * `deferRemoteMessagesDuringSleep`: a remote private message waits until the recipient's sleep
 * ends naturally, aligned to the wake grid, instead of cutting the sleep at the next checkpoint.
 * Emergency sources never consult this. `undefined` when the option is off or the recipient is
 * awake, so every other town keeps the historical delivery instant.
 */
export function deferredMessageWakeAt(
  state: OpenSocietyState,
  policy: OpenAgentInterruptsPolicy | undefined,
  actorId: string,
  at: number,
  quantumMs: number | undefined,
): number | undefined {
  if (policy?.deferRemoteMessagesDuringSleep !== true) return undefined;
  const end = sleepEndAt(state, actorId, at);
  return end === undefined ? undefined : alignTo(end, quantumMs);
}

/** The next safe point at which a running activity may hand control back. With
 * `resident-interrupts-v1`:
 *
 * - waiting for a booked transit departure: now (a waiter may cancel at any instant);
 * - riding or walking: the arrival instant (a journey cannot be interrupted mid-leg), aligned;
 * - flexible rest/labour/study/timed production: `min(end, startedAt + k·interval)`, aligned;
 * - an old commit-once activity: its `availableAt`, aligned;
 * - idle: now, aligned.
 *
 * Without the policy this is `undefined`, so the scheduling and advance-time targets are
 * unchanged.
 */
export function nextCheckpointAt(
  state: OpenSocietyState,
  actorId: string,
  now: number,
  clock?: InterruptClock,
): number | undefined {
  const policy = state.interrupts;
  if (policy === undefined) return;
  const quantum = clock?.wakeGridQuantumMs;
  const align = (at: number) => alignTo(at, quantum);
  // A booked ride that has not departed yet: its holder may cancel, so any instant is safe.
  const ride = state.world.publicTransit?.rides[actorId];
  if (ride !== undefined && ride.departureAt > now) return align(now);
  // A journey in progress cannot be interrupted: the next safe point is arrival.
  const journey = state.world.transitByAgent?.[actorId];
  if (journey !== undefined && journey.arrivesAt > now) return align(journey.arrivesAt);
  const activity = state.world.activityTimeByAgent[actorId];
  if (activity === undefined || activity.availableAt <= now) return align(now);
  if (activity.settlementTiming === 'effects-at-commit') return align(activity.availableAt);
  const interval = policy.checkpointIntervalMs;
  const elapsed = Math.max(0, now - activity.startedAt);
  const steps = Math.floor(elapsed / interval) + 1;
  const checkpoint = activity.startedAt + steps * interval;
  return align(Math.min(activity.availableAt, checkpoint));
}

/**
 * The next instant at which time must stop for a resident: a pending signal's delivery point, the
 * daily reflection point, or a predicted body-threshold crossing. `planResidentRound` and
 * `advanceTime` both consult it so neither moves the clock past a hand-back point. Without the
 * interrupt policy it returns `undefined` (byte-identical historical scheduling).
 */
export function nextBodyBoundary(
  state: OpenSocietyState,
  actorId?: string,
  clock?: InterruptClock,
): number | undefined {
  if (state.interrupts === undefined) return;
  const effective = clock ?? {};
  const now = state.world.clock.now;
  const quantum = effective.wakeGridQuantumMs;
  const residents = actorId === undefined ? sortedResidentIds(state.residents) : [actorId];
  let next = Infinity;
  const consider = (at: number | undefined, align = true) => {
    if (at === undefined || !Number.isSafeInteger(at)) return;
    const point = align ? alignTo(at, quantum) : at;
    if (point > now && point < next) next = point;
  };
  for (const id of residents) {
    if (state.world.agents[id] === undefined) continue;
    for (const signal of state.residents[id]?.attention?.pending ?? [])
      consider(signal.deliverAt, false);
    consider(nextReflectionAt(state, id, now, effective));
    consider(firstBodyCrossing(state, id, effective, now));
    // resident-routines-v1: a written sleep/commute boundary is also a point time must stop at,
    // so a long advance cannot skip the occurrence the routine asked for.
    consider(nextRoutineBoundary(state, id, effective.dayLengthMs));
  }
  // Open governance proposal or election pre-deadline wake boundary (when a vote or election with
  // candidates is active): stop before closing so unvoted residents get their notice in time.
  const authority = state.world.publicGovernance?.authority;
  if (authority !== undefined) {
    for (const proposal of Object.values(authority.proposals)) {
      if (proposal.status !== 'voting' || proposal.closesAt <= now) continue;
      consider(proposal.closesAt - GOVERNANCE_VOTE_WAKE_LEAD_MS);
    }
    for (const seat of Object.values(authority.offices?.seats ?? {})) {
      if (seat.electionClosesAt <= now || Object.keys(seat.candidates).length === 0) continue;
      consider(seat.electionClosesAt - GOVERNANCE_VOTE_WAKE_LEAD_MS);
    }
  }
  return next === Infinity ? undefined : next;
}

/** The next daily reflection instant after `now` (today's if still ahead, else tomorrow's). */
function nextReflectionAt(
  state: OpenSocietyState,
  actorId: string,
  now: number,
  clock: InterruptClock,
): number | undefined {
  const policy = state.interrupts;
  const dayLength = clock.dayLengthMs;
  if (policy === undefined || dayLength === undefined) return;
  const attention = state.residents[actorId]?.attention;
  const fraction = attention?.reflection.dayFraction ?? policy.reflectionDayFraction;
  const day = Math.floor(now / dayLength);
  const offset = Math.min(dayLength - 1, Math.round(fraction * dayLength));
  const today = day * dayLength + offset;
  if (today > now) return today;
  const lastDay = attention?.reflection.lastDay;
  if (lastDay === undefined || lastDay < day) {
    // The point has passed and was not taken yet: it is due now, so no future boundary applies.
    return;
  }
  return (day + 1) * dayLength + offset;
}

/** Exported for the interrupt context and tests: the day index an instant falls in. */
export function townDayIndex(atMs: number, dayLengthMs: number | undefined): number | undefined {
  return dayIndexOf(atMs, dayLengthMs);
}
