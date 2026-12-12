import type { OpenAgentWakeWindowPolicy } from '@aivilization/agent-runtime';
import { createSeededRandom } from '@aivilization/sim-core';
import { isAttentionWake } from '../attention';
import type { OpenSocietyState, ResidentTurn } from '../types';

/**
 * `wake-window-v1`: the scheduling context's rules for moving time while wakes run (conservative
 * asynchronous time with a lookahead window, SOCIETY_ARCHITECTURE §调度).
 *
 * The world keeps one clock, the frontier, and one single-writer ledger. A running wake lags it:
 * the resident decided on the world as it was when they woke, and each of their calls commits at
 * the clock of the moment it is made, checked against the world as it is then (a refusal is an
 * ordinary answer). Nothing is ever stamped later than the clock, so no read can see a record
 * from after its own instant: every read is "as of the reader's local time" by construction. The
 * window bounds the lag: the clock moves only to instants at most `lookaheadMs` past the start of
 * the oldest wake still running (`horizon`). A decision therefore takes effect at most L after
 * the resident woke; for anyone whose channel from them takes at least L (a walk between places,
 * a letter delivered later) this is the barrier schedule exactly, and for remote channels without
 * delay (messages, posts) it adds at most L of the writer's own thinking time.
 *
 * With `holdAtPlace` there is no lookahead at one place either, as talk face to face has no delay:
 * a resident due at a place where a wake that started earlier is still running waits for it
 * (`heldAtPlace`); wakes due at the same instant at one place run together as under the barrier.
 * Without it, talk at a place follows the same rule as every other channel: a word takes effect at
 * most L after its speaker woke, and everyone reads the place as it is when they read it.
 *
 * Replay is untouched: the journal holds effects in commit order, whatever ran when.
 */

/** The latest instant the clock may move to while `inFlight` wakes run; undefined when none run. */
export function windowHorizon(
  state: OpenSocietyState,
  window: OpenAgentWakeWindowPolicy,
  inFlight: ReadonlySet<string>,
): number | undefined {
  let oldest: number | undefined;
  for (const actorId of inFlight) {
    const startedAt = runningTurn(state, actorId)?.startedAt ?? state.world.clock.now;
    if (oldest === undefined || startedAt < oldest) oldest = startedAt;
  }
  return oldest === undefined ? undefined : oldest + window.lookaheadMs;
}

/**
 * Places where a wake that started before now is still running: a resident due there now waits
 * for it (no lookahead at one place).
 */
export function placesHeld(state: OpenSocietyState, inFlight: ReadonlySet<string>): Set<string> {
  const now = state.world.clock.now;
  const held = new Set<string>();
  for (const actorId of inFlight) {
    const startedAt = runningTurn(state, actorId)?.startedAt;
    const place = state.world.agents[actorId]?.locationId;
    if (startedAt !== undefined && startedAt < now && place !== undefined && place !== null)
      held.add(place);
  }
  return held;
}

export function heldAtPlace(state: OpenSocietyState, actorId: string, held: ReadonlySet<string>) {
  const place = state.world.agents[actorId]?.locationId;
  return place !== undefined && place !== null && held.has(place);
}

/**
 * A resident's first wake in a town with an opening spread: a grid instant in
 * `[opening, opening + openingSpreadMs)`, drawn from the town's seed and the resident's ID, so the
 * town does not start with everyone awake at one instant. The same manifest gives the same times.
 */
export function openingWakeAt(input: {
  readonly opening: number;
  readonly seed: string;
  readonly actorId: string;
  readonly window: OpenAgentWakeWindowPolicy;
  readonly quantumMs: number;
}): number {
  const slots = input.window.openingSpreadMs / input.quantumMs;
  if (slots < 1) return input.opening;
  const draw = createSeededRandom(`${input.seed}:opening-wake:${input.actorId}`).nextFloat();
  return input.opening + Math.floor(draw * slots) * input.quantumMs;
}

/**
 * How the model gateway ranks a wake's first request (`model-gateway-v1`): a wake someone else
 * caused (a message, an addressed request, an interrupt or a reply wake) before one the resident
 * scheduled for themselves.
 */
export function wakeClassOf(
  turn: Pick<ResidentTurn, 'reason' | 'replyWake'>,
): 'reply' | 'scheduled' {
  return turn.replyWake !== undefined || isAttentionWake(turn.reason) ? 'reply' : 'scheduled';
}

/** The turn of a resident the runner names in flight (running, or waiting until it ends). */
function runningTurn(state: OpenSocietyState, actorId: string): ResidentTurn | undefined {
  const id = state.residents[actorId]?.activeTurnId;
  return id === undefined ? undefined : state.turns[id];
}
