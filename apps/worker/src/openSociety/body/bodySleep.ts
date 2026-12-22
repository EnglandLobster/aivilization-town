/**
 * Body-layer sleep: the floor under every body in a generation-2 town (the sleep side of what
 * `bodySurvival.ts` does for meals).
 *
 * A body whose energy runs out loses health (resident-vitality-v1, cause `exhaustion`); nothing
 * but sleep restores energy. A resident with a mind sleeps by habit or by choice, but a child
 * without a mind never chooses and a tired adult may not get to: live run 21 lost five children to
 * exhaustion on day 5, fed to the end and never put to bed.
 *
 * - A child without a mind sleeps at night, and whenever energy falls below `WARD_SLEEP_BELOW`,
 *   where they are (they are at home: `home` is where the opening and a birth put them). They do
 *   not start a sleep while hungry enough to be fed first (the guardian's care needs them awake)
 *   unless energy is nearly out.
 * - A resident with a mind is put to sleep only at the floor `ADULT_SLEEP_BELOW`, just above the
 *   exhaustion line, for as long as it takes to be rested enough to carry on; a choice they make
 *   (waking, going on) afterwards is theirs.
 *
 * Sleep is the ordinary `AgentSleep` command: recovery, the busy time and everything else is the
 * world's own rule. Never runs outside a generation-2 town (the runtime gates on `childhood`).
 */
import {
  isAgentOnOutwork,
  isResidentPresent,
  type WorldCommandPolicies,
} from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { dispatchOpenWorldCommand } from '../worldTools';
import { bodyEatForResident } from './bodySurvival';
import { bookedCityRide } from './cityLines';

/** A child without a mind goes to bed below this energy at any hour. */
export const WARD_SLEEP_BELOW = 50;
/** A resident with a mind is put to bed below this (the exhaustion line is 20). */
export const ADULT_SLEEP_BELOW = 25;
/**
 * Grace window after a resident with a mind actively wakes themselves (`AgentStopRest`) during
 * which the body-layer sleep safety net will not put them right back to sleep. This preserves
 * bodily autonomy so they can eat, buy urgent supplies, or handle emergencies right after waking.
 */
export const ADULT_WAKE_GRACE_MS = 30 * 60_000;
/** Energy a body rests up to: a child fully, an adult enough to carry on. */
const WARD_REST_TO = 100;
const ADULT_REST_TO = 70;
/** At night a child without a mind sleeps unless already this rested. */
const NIGHT_SLEEP_BELOW = 85;
/** A night's sleep never runs past this many hours (the guardian must be able to feed them). */
const MAX_WARD_SLEEP_HOURS = 8;

/** The energy a body is put to sleep below (undefined: never put to sleep by the body layer). */
export function sleepBelowEnergy(state: OpenSocietyState, residentId: string): number {
  return state.lifeCourse?.residents[residentId]?.brain === 'none'
    ? WARD_SLEEP_BELOW
    : ADULT_SLEEP_BELOW;
}

/** Whether the town clock is in the night phase (the first quarter of the day). */
function isNight(now: number, policies: WorldCommandPolicies): boolean {
  const day = policies.calendar?.dayLengthMs ?? 86_400_000;
  const night = policies.calendar?.phases?.find((p) => p.phase === 'night');
  const nightStart = (night?.startFraction ?? 0) * day;
  const morning = policies.calendar?.phases?.find((p) => p.phase === 'morning');
  const nightEnd = (morning?.startFraction ?? 0.25) * day;
  const into = now % day;
  return into >= nightStart && into < nightEnd;
}

export type BodySleepOutcome = 'slept';

/**
 * One body-layer sleep for a resident who needs it now; `undefined` when they do not need it, are
 * busy, away, or the town has no rest rule.
 */
export function bodySleepForResident(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly residentId: string;
  readonly requestId: string;
}):
  | {
      readonly outcome: BodySleepOutcome;
      readonly effects: OpenSocietyEffects;
      readonly seconds: number;
    }
  | undefined {
  const { state, residentId, policies } = input;
  const resident = state.residents[residentId];
  const agent = state.world.agents[residentId];
  if (resident === undefined || resident.deceased !== undefined || agent === undefined)
    return undefined;
  if (state.world.residentRest === undefined || policies.sleep === undefined) return undefined;
  const now = state.world.clock.now;
  const activity = state.world.activityTimeByAgent[residentId];
  if (
    state.world.transitByAgent?.[residentId] !== undefined ||
    isAgentOnOutwork(state.world, residentId) ||
    !isResidentPresent(state.world, residentId) ||
    (activity !== undefined && activity.availableAt > now) ||
    state.world.residentRest.activeByActor[residentId] !== undefined ||
    // A booked cross-district bus is about to leave: forced sleep must not strand the rider at
    // the stop while the ride boards (and would overlap sleep with travel).
    bookedCityRide(state.world, residentId) !== undefined ||
    agent.locationId === null
  )
    return undefined;
  const ward = state.lifeCourse?.residents[residentId]?.brain === 'none';
  // Respect an explicit wake by a resident with a mind: do not immediately force them back to sleep
  // in the same turn/window so they can eat, seek care, or handle urgent business first.
  if (
    !ward &&
    Object.values(state.world.residentRest.sessions).some(
      (s) =>
        s.actorId === residentId &&
        s.status === 'interrupted' &&
        now >= s.settledAt &&
        now - s.settledAt < ADULT_WAKE_GRACE_MS,
    )
  )
    return undefined;
  const energy = agent.physiology.energy;
  const floor = ward ? WARD_SLEEP_BELOW : ADULT_SLEEP_BELOW;
  const tired = energy < floor;
  const night = ward && isNight(now, policies) && energy < NIGHT_SLEEP_BELOW;
  if (!tired && !night) return undefined;
  // A hungry child is fed first (care needs them awake), unless they are nearly out of energy.
  const care = state.childhood?.care;
  if (ward && care !== undefined && agent.physiology.satiety < care.feedBelowSatiety && energy > 20)
    return undefined;
  const target = ward ? WARD_REST_TO : ADULT_REST_TO;
  const rate = policies.sleep.energyRecoveryPerSecond;
  if (!(rate > 0)) return undefined;
  let seconds = Math.ceil((Math.min(target, policies.sleep.maxEnergy) - energy) / rate);
  if (ward) seconds = Math.min(seconds, MAX_WARD_SLEEP_HOURS * 3600);
  if (!(seconds >= 60)) return undefined;
  const meal = bodyEatForResident({ ...input, beforeSleepMs: seconds * 1000 });
  const events = dispatchOpenWorldCommand({
    state: meal?.state ?? state,
    manifest: input.manifest,
    policies,
    actorId: residentId,
    requestId: input.requestId,
    commandType: 'AgentSleep',
    payload: { durationSeconds: seconds },
  });
  if (events.some((event) => event.type === 'ActionRejected')) return undefined;
  return {
    outcome: 'slept',
    effects: { worldEvents: [...(meal?.effects.worldEvents ?? []), ...events] },
    seconds,
  };
}
