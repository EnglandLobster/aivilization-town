import { isDeepStrictEqual } from 'node:util';
import {
  applyWorldEventPrecisely,
  beginProjectionDraft,
  createProjectionDraft,
  endProjectionDraft,
  isPassiveResidentTimeEvent,
  residentTimeSettledEvent,
  withProjectionDraft,
  withWritableTables,
  WorldEventBatch,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import type { SocietyEffectOrder } from './effectOrder';
import { principalReplayAuthority } from './principalCollectiveAuthority';
import { applyOpenSocietyEffects } from './state';
import type { OpenSocietyEffects, OpenSocietyState } from './types';

/**
 * `applyOpenSocietyEffects(state, { worldEvents })` for the world events of one time step, applied
 * as one batch: a step holds several events for every resident and cadence it spans.
 */
export function applyTimeStep(
  state: OpenSocietyState,
  effects: OpenSocietyEffects,
  owned?: WeakSet<object>,
) {
  const { worldEvents = [], ...others } = effects;
  if (Object.keys(others).length) throw Error('time-step-holds-only-world-events');
  let worldSequence = state.worldSequence;
  for (const event of worldEvents) {
    if (event.sequence !== worldSequence + 1) throw new Error('world-event-sequence-gap');
    worldSequence = event.sequence;
  }
  const draft = beginProjectionDraft();
  try {
    return withWritableTables(owned, () => {
      const world = new WorldEventBatch(
        state.world,
        principalReplayAuthority(state, effects),
        owned,
      )
        .apply(worldEvents)
        .done();
      return { ...state, world, worldSequence };
    });
  } finally {
    endProjectionDraft(draft);
  }
}

/** Structural equality that skips shared subtrees, as undefined-valued keys are absent in JSON. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null)
    return isDeepStrictEqual(a, b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((v, i) => same(v, b[i]));
  const x = a as Record<string, unknown>,
    y = b as Record<string, unknown>;
  const keys = Object.keys(x).filter((k) => x[k] !== undefined);
  return (
    keys.length === Object.keys(y).filter((k) => y[k] !== undefined).length &&
    keys.every((k) => same(x[k], y[k]))
  );
}

/** A recorded world event: an original non-passive event (by index) or a settlement. */
type Recorded = { readonly event: WorldEvent; readonly origin?: number };
type Input = {
  readonly state: OpenSocietyState;
  readonly effects: OpenSocietyEffects;
  readonly settled: OpenSocietyState;
  readonly simulationId: string;
  readonly id: string;
};

/**
 * Records the passive per-cadence world events of one time advance as their outcome. The
 * per-cadence computation is unchanged. Normally one ResidentTimeSettled event at the end replaces
 * them all; a remaining event that can only be replayed on the state of its own moment (a formal
 * promotion checks the score earned so far) gets the settlement up to that moment just before it.
 * The record is used only when replaying it reproduces exactly the world the per-cadence events
 * produced (`settled`); otherwise the advance keeps them. The ledgers beside the world are folded
 * from whatever is recorded, and a settlement carries the same money as the events it replaces. Recorded events are numbered contiguously
 * and the record states the sequence number the computation reached (`worldSequenceThrough`).
 */
export function compactPassiveTime(input: Input): OpenSocietyEffects {
  const events = input.effects.worldEvents ?? [];
  if (!input.state.world.residentRest || !events.some(isPassiveResidentTimeEvent))
    return input.effects;
  for (const record of [settleAtEnd, settleBeforeDependents]) {
    try {
      const recorded = record(input, events);
      if (recorded === undefined) continue;
      // Fewer recorded events than computed ones. The computed events minted IDs from their
      // sequence numbers (receipts, wage records), so the record keeps the sequence they reached.
      const compacted = {
        ...withWorldEvents(input.effects, recorded),
        worldSequenceThrough: input.settled.worldSequence,
      };
      const { world } = applyOpenSocietyEffects(input.state, compacted);
      if (same(world, input.settled.world) && !movesMoneyOverMidnight(input, recorded))
        return compacted;
    } catch {
      // Not replayable without per-cadence state; try the next form or keep the events.
    }
  }
  return input.effects;
}

const DAY_MS = 86_400_000;
/** One settlement would put the money of two days on the later one's page. */
const movesMoneyOverMidnight = (input: Input, recorded: readonly Recorded[]) =>
  Math.floor(input.state.world.clock.now / DAY_MS) !==
    Math.floor((input.settled.world.clock.now - 1) / DAY_MS) &&
  recorded.some(
    ({ event }) => event.type === 'ResidentTimeSettled' && event.payload.transactions.length > 0,
  );

function settlement(
  input: Input,
  stale: WorldProjection,
  settled: WorldProjection,
  passive: readonly WorldEvent[],
  sequence: number,
) {
  return residentTimeSettledEvent({
    stale,
    settled,
    passive,
    simulationId: input.simulationId,
    id: `${input.id}-${sequence}`,
    sequence,
    from: input.state.world.clock.now,
  });
}

function settleAtEnd(input: Input, events: readonly WorldEvent[]): Recorded[] | undefined {
  const kept = renumber(input.state, events);
  const stale = applyOpenSocietyEffects(input.state, withWorldEvents(input.effects, kept));
  const event = settlement(
    input,
    stale.world,
    input.settled.world,
    events.filter(isPassiveResidentTimeEvent),
    stale.worldSequence + 1,
  );
  return event && [...kept, { event }];
}

function settleBeforeDependents(
  input: Input,
  events: readonly WorldEvent[],
): Recorded[] | undefined {
  const recorded: Recorded[] = [];
  let pending: WorldEvent[] = [];
  // The per-cadence state, advanced one event at a time; settlements read it only at their moment.
  // `truth` is read only through `done`, so its draft may last until then (one copy per table).
  const truthBatch = (world: WorldProjection) =>
    new WorldEventBatch(world, undefined, undefined, { draftUntilDone: true });
  let truth = truthBatch(input.state.world),
    stale = input.state.world;
  // The recorded chain is one linear lineage: one draft copies each table once for all its
  // events (RFC W2a D15(f)) instead of once per event. The draft is visible only while the chain
  // applies its own events, never to `truth` or to the settlement it compares against.
  let draft = createProjectionDraft();
  // scale-engine-v3 E4: an arrival on the chain writes only its own body and journey.
  const applyStale = (event: WorldEvent) =>
    withProjectionDraft(draft, () => applyWorldEventPrecisely(stale, event));
  // An event the chain could not apply may have written part of itself into the draft's tables:
  // the chain is rebuilt from the committed world and the events recorded so far, in a new draft.
  const rebuildStale = () => {
    draft = createProjectionDraft();
    stale = input.state.world;
    for (const { event } of recorded) stale = applyStale(event);
  };
  const sequence = () => input.state.worldSequence + recorded.length + 1;
  const settle = () => {
    const settled = truth.done();
    truth = truthBatch(settled);
    const event = pending.length
      ? settlement(input, stale, settled, pending, sequence())
      : undefined;
    if (!event) return false;
    recorded.push({ event });
    stale = applyStale(event);
    pending = [];
    return true;
  };
  for (const [origin, original] of events.entries()) {
    if (isPassiveResidentTimeEvent(original)) pending.push(original);
    else {
      let next: WorldProjection;
      try {
        next = applyStale({ ...original, sequence: sequence() });
      } catch (error) {
        rebuildStale();
        if (!settle()) throw error;
        next = applyStale({ ...original, sequence: sequence() });
      }
      recorded.push({ event: { ...original, sequence: sequence() }, origin });
      stale = next;
    }
    truth.apply([original]);
  }
  return pending.length && !settle() ? undefined : recorded;
}

function renumber(state: OpenSocietyState, events: readonly WorldEvent[]): Recorded[] {
  const kept: Recorded[] = [];
  for (const [origin, e] of events.entries())
    if (!isPassiveResidentTimeEvent(e))
      kept.push({ event: { ...e, sequence: state.worldSequence + kept.length + 1 }, origin });
  return kept;
}

/** Replaces the world events and keeps every other effect at its place in the effect order. */
function withWorldEvents(
  effects: OpenSocietyEffects,
  recorded: readonly Recorded[],
): OpenSocietyEffects {
  const worldEvents = recorded.map((r) => r.event);
  if (!effects.effectOrder) return { ...effects, worldEvents };
  const position = new Map(
    recorded.flatMap((r, i) => (r.origin === undefined ? [] : [[r.origin, i] as const])),
  );
  const entries: SocietyEffectOrder['entries'][number][] = [];
  let next = 0;
  const upTo = (end: number) => {
    for (; next < end; next++) entries.push({ family: 'worldEvents', index: next });
  };
  for (const entry of effects.effectOrder.entries) {
    if (entry.family !== 'worldEvents') entries.push(entry);
    else {
      const at = position.get(entry.index);
      if (at !== undefined) upTo(at + 1);
    }
  }
  upTo(recorded.length);
  return { ...effects, worldEvents, effectOrder: { ...effects.effectOrder, entries } };
}
