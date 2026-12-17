import { validInformationId } from '@aivilization/information';
import type {
  OpenAgentRoutinesPolicy,
  OpenAgentInterruptsPolicy,
} from '@aivilization/agent-runtime';
import { stringArg, ToolRefusal } from '../arguments';
import { digest } from '../journal';
import type { ToolExecution } from '../informationTools';
import type { OpenSocietyManifest, OpenSocietyState, ResidentRuntimeState } from '../types';
import type { ResidentAttentionState } from '../interrupts/interruptTypes';
import type { ResidentRoutine, RoutineSpec } from './routineTypes';
import { soleSettlementWithoutTransit } from '../townSettlements';
import { walkMsBetween } from '../body/bodyRoute';
import { residentIdentity } from '../residentIdentity';
import {
  buildRoutineSpec,
  clockMinutesToDayFraction,
  commuteWindowsOverlap,
  dayIndexAt,
  parseClockMinutes,
  routineDayLength,
  routineSpecExample,
  routineSpecProblems,
  sameShift,
  suppliesRoutineTerms,
} from './routineSpec';

/**
 * `resident-routines-v1` command adapter.
 *
 * A routine is a standing instruction the authenticated resident writes for themselves. Writes are
 * scoped to `state.residents[actorId].routines`; an ID that belongs to somebody else is simply not
 * in that list, so every foreign write is `not-found` (existence is never leaked). The status
 * machine is the only path to `active`, and nothing here can start an activity: an occurrence runs
 * only after `routineScheduler.dueOccurrences` selects an `active` routine.
 *
 * Household rules:
 * - A new routine is `active` at once (the resident setting it is the confirmation).
 * - A founding `draft` only becomes `active` through `routines.confirm`.
 * - `pause`/`resume`/`cancel` change future occurrences only; the body intent and the activity
 *   already running are never touched (that is `body.stop`'s separate job).
 * - Changing terms needs `expectedRevision`; the old instance of a running occurrence keeps the
 *   revision it was compiled with.
 */

const routineData = (routine: ResidentRoutine) => ({
  id: routine.id,
  revision: routine.revision,
  status: routine.status,
  kind: routine.spec.kind,
  spec: routine.spec,
  origin: routine.origin,
  ...(routine.createdAt === undefined ? {} : { createdAt: routine.createdAt }),
  ...(routine.confirmedAt === undefined ? {} : { confirmedAt: routine.confirmedAt }),
  ...(routine.lastOccurrence === undefined ? {} : { lastOccurrence: routine.lastOccurrence }),
});

const ownRoutines = (resident: ResidentRuntimeState): readonly ResidentRoutine[] =>
  resident.routines ?? [];

function requireRoutine(
  resident: ResidentRuntimeState,
  actorId: string,
  id: string,
): ResidentRoutine {
  const routine = ownRoutines(resident).find(
    (entry) => entry.id === id && entry.ownerId === actorId,
  );
  if (routine === undefined) throw new ToolRefusal('not-found');
  return routine;
}

function expectedRevision(
  args: Readonly<Record<string, unknown>>,
  required: boolean,
): number | undefined {
  const value = args.expectedRevision;
  if (value === undefined) {
    if (required) throw new ToolRefusal('routine-revision-required');
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new ToolRefusal('invalid-number:expectedRevision');
  return value;
}

function assertRevision(routine: ResidentRoutine, expected: number): void {
  if (routine.revision !== expected)
    throw new ToolRefusal('routine-revision-conflict', {
      expectedRevision: expected,
      revision: routine.revision,
    });
}

function assertKindEnabled(policy: OpenAgentRoutinesPolicy, kind: string): void {
  if (!policy.kinds.includes(kind as RoutineSpec['kind']))
    throw new ToolRefusal('routine-kind-not-enabled', { kind, enabled: policy.kinds });
}

function assertSpec(spec: RoutineSpec, policy: OpenAgentRoutinesPolicy): void {
  assertKindEnabled(policy, spec.kind);
  const problems = routineSpecProblems(spec, policy);
  if (problems.length)
    throw new ToolRefusal('routine-spec-incomplete', {
      missing: problems,
      example: routineSpecExample(spec.kind),
    });
}

/** A same-day `commute-work` window may not overlap another live one of the same resident. */
function assertNoOverlap(
  routines: readonly ResidentRoutine[],
  spec: RoutineSpec,
  exceptId: string | undefined,
): void {
  if (spec.kind !== 'commute-work') return;
  for (const other of routines) {
    // A draft (an opening's working hours not yet confirmed) never runs, so it clashes with nothing.
    if (other.id === exceptId || other.status === 'cancelled' || other.status === 'draft') continue;
    if (other.spec.kind !== 'commute-work') continue;
    if (commuteWindowsOverlap(spec, other.spec))
      throw new ToolRefusal('routine-overlap', {
        routineId: other.id,
        other: { leaveAt: other.spec.leaveAt, workUntil: other.spec.workUntil },
      });
  }
}

/**
 * habit-v2: a buy habit keeps a good in stock from a counter: the one `offerId` names or, without
 * one, the counter of that good the resident would walk to (here first, then the cheapest within
 * their price, then the newest). Its good and place are that counter's, and its price tolerance
 * may not exceed the definition's cap over today's price (`gen2.habits`). A resident names a good,
 * not a counter's internal id (live run 2: every buy habit set from the habit tool was refused).
 */
function resolveSupplierId(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  raw: string,
): string | undefined {
  const wanted = raw.trim();
  if (wanted === '') return undefined;
  if (state.residents[wanted] !== undefined) return wanted;
  const ids = Object.keys(state.residents).sort((a, b) => a.localeCompare(b, 'en'));
  const matched = ids.filter((id) => residentIdentity(state, manifest, id)?.displayName === wanted);
  if (matched.length > 1)
    throw new ToolRefusal('habit-supplier-ambiguous', {
      supplierId: raw,
      matches: matched,
    });
  return matched[0];
}

function habitBuyArguments(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  args: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const terms = state.habitTerms;
  if (terms === undefined) throw new ToolRefusal('routine-kind-not-enabled', { kind: 'buy' });
  let supplierId: string | undefined;
  if (args.supplierId !== undefined) {
    if (terms.version !== 'habit-v3')
      throw new ToolRefusal('habit-supplier-needs-v3', { supplierId: args.supplierId });
    if (typeof args.supplierId !== 'string') throw new ToolRefusal('invalid-string:supplierId');
    supplierId = resolveSupplierId(state, manifest, args.supplierId);
    if (supplierId === undefined)
      throw new ToolRefusal('habit-supplier-unknown', { supplierId: args.supplierId });
  }
  const offers = state.world.residentCommerce?.offers ?? {};
  const offerId = args.offerId;
  const offer =
    typeof offerId === 'string'
      ? offers[offerId]
      : typeof args.commodity === 'string'
        ? counterFor(
            state,
            actorId,
            args.commodity,
            args.maxUnitPrice,
            args.placeId,
            supplierId,
            // habit-v3 writes a conditional tolerance: the resident may set a limit below the
            // current price and let the body stop and hand back on the next occurrence.
            terms.version === 'habit-v3',
          )
        : undefined;
  if (offer === undefined || offer.counter !== true || offer.placeId === undefined)
    throw new ToolRefusal('habit-buy-needs-a-counter', {
      ...(typeof offerId === 'string' ? { offerId } : {}),
      ...(typeof args.commodity === 'string' ? { commodity: args.commodity } : {}),
      ...(supplierId === undefined ? {} : { supplierId }),
      withinWalkMinutes: terms.maxNearbyWalkMinutes,
      note: 'A buy habit uses a counter within this walk of where you are, or the place you name (placeId).',
    });
  if (supplierId !== undefined && offer.sellerId !== supplierId)
    throw new ToolRefusal('habit-supplier-mismatch', {
      offerId: offer.id,
      sellerId: offer.sellerId,
      supplierId,
    });
  const cap = offer.unitPrice * (1 + terms.maxPriceRisePercent / 100);
  if (typeof args.maxUnitPrice === 'number' && args.maxUnitPrice > cap + 1e-9)
    throw new ToolRefusal('habit-tolerance-above-cap', {
      unitPrice: offer.unitPrice,
      maxPriceRisePercent: terms.maxPriceRisePercent,
      highestAllowed: Math.floor(cap),
    });
  return {
    ...args,
    offerId: offer.id,
    commodity: offer.commodity,
    placeId: offer.placeId,
    ...(supplierId === undefined ? {} : { supplierId }),
  };
}

/** The active counter of a good a buy habit would use, by the order `habitBuyArguments` gives. */
function counterFor(
  state: OpenSocietyState,
  actorId: string,
  commodity: string,
  maxUnitPrice: unknown,
  placeId: unknown,
  supplierId?: string,
  allowAboveMaxPrice = false,
) {
  const here = state.world.agents[actorId]?.locationId;
  const within = (price: number) => typeof maxUnitPrice !== 'number' || price <= maxUnitPrice;
  // habit-v2's "nearby": a habit buys where the resident goes, within the definition's walk
  // (`maxNearbyWalkMinutes`; wiring audit P2-1: the term was never read). A counter named by its
  // place is the resident's own choice and is not limited.
  const nearbyMs = (state.habitTerms?.maxNearbyWalkMinutes ?? Infinity) * 60_000;
  const near = (place: string) => {
    if (typeof placeId === 'string' || place === here) return true;
    const walk = walkMsBetween(state.world, here, place);
    return walk === undefined || walk <= nearbyMs;
  };
  return Object.values(state.world.residentCommerce?.offers ?? {})
    .filter(
      (o) =>
        o.active &&
        o.counter === true &&
        o.commodity === commodity &&
        o.placeId !== undefined &&
        o.sellerId !== actorId &&
        (supplierId === undefined || o.sellerId === supplierId) &&
        (allowAboveMaxPrice || within(o.unitPrice)) &&
        (typeof placeId !== 'string' || o.placeId === placeId) &&
        near(o.placeId),
    )
    .sort(
      (a, b) =>
        Number(b.placeId === here) - Number(a.placeId === here) ||
        Number(within(b.unitPrice)) - Number(within(a.unitPrice)) ||
        a.unitPrice - b.unitPrice ||
        b.at - a.at ||
        a.id.localeCompare(b.id, 'en'),
    )[0];
}

function buildSpecFromArgs(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  given: Readonly<Record<string, unknown>>,
  kind: string,
): RoutineSpec {
  let args = given;
  // A one-settlement town with no public transport has one way to get there: walking. A town
  // that did not opt in, or has more than one settlement, still requires the resident's choice.
  const defaultsWalk =
    state.routines?.defaultWalkInSoleSettlement === true &&
    (kind === 'sleep' || kind === 'commute-work' || kind === 'buy') &&
    args.travelMode === undefined &&
    soleSettlementWithoutTransit(manifest, state.world);
  if (kind === 'buy') args = habitBuyArguments(state, manifest, actorId, args);
  const built = buildRoutineSpec(kind, defaultsWalk ? { ...args, travelMode: 'walk' } : args);
  if (built.spec === undefined)
    throw new ToolRefusal('routine-spec-incomplete', {
      missing: built.problems,
      example: routineSpecExample(kind),
    });
  return built.spec;
}

/** Validate a routine specification with the rules `routines.set` uses (no state change). */
export function validateRoutineSpec(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  kind: string,
  args: Readonly<Record<string, unknown>>,
): RoutineSpec {
  const policy = state.routines;
  if (policy === undefined) throw new ToolRefusal('routines-not-enabled');
  const spec = buildSpecFromArgs(state, manifest, actorId, args, kind);
  assertSpec(spec, policy);
  return spec;
}

function save(
  resident: ResidentRuntimeState,
  routines: readonly ResidentRoutine[],
): ToolExecution['effects'] {
  return { residents: [{ ...resident, routines }] };
}

function attentionFor(
  resident: ResidentRuntimeState,
  policy: OpenAgentInterruptsPolicy,
  now: number,
  dayLengthMs: number,
): ResidentAttentionState {
  return (
    resident.attention ?? {
      pending: [],
      suppressed: 0,
      deliveredToday: { day: dayIndexAt(now, dayLengthMs), count: 0 },
      delivered: [],
      reflection: { dayFraction: policy.reflectionDayFraction },
    }
  );
}

export function executeRoutineTool(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  requestId: string,
): ToolExecution {
  void requestId;
  const policy = state.routines;
  if (policy === undefined) throw new ToolRefusal('routines-not-enabled');
  const resident = state.residents[actorId];
  if (resident === undefined) throw new ToolRefusal('not-found');
  const at = state.world.clock.now;
  const routines = ownRoutines(resident);
  const dayLengthMs = routineDayLength(manifest);

  if (name === 'routines.list') {
    return {
      data: {
        routines: routines.map(routineData),
        count: routines.length,
        maxRoutines: policy.maxRoutines,
        kinds: policy.kinds,
        listWith: 'routines.list',
      },
      effects: {},
    };
  }

  if (name === 'routines.reflection') {
    const interrupts = state.interrupts;
    if (interrupts === undefined) throw new ToolRefusal('interrupts-not-enabled');
    const clock = stringArg(args, 'at');
    const minutes = parseClockMinutes(clock);
    if (minutes === undefined)
      throw new ToolRefusal('invalid-clock-time', { value: clock, format: 'HH:MM' });
    const attention = attentionFor(resident, interrupts, at, dayLengthMs);
    const dayFraction = clockMinutesToDayFraction(minutes);
    const next: ResidentAttentionState = {
      ...attention,
      reflection: {
        ...attention.reflection,
        dayFraction,
      },
    };
    return {
      data: {
        at: clock,
        dayFraction,
        previous: attention.reflection.dayFraction,
        note: 'The daily reflection signal is delivered by the interrupt hook at this day-clock time.',
      },
      effects: {
        residents: [{ ...resident, attention: next }],
      },
    };
  }

  if (name === 'routines.set') {
    const id = stringArg(args, 'id');
    const kindArg = args.kind === undefined ? undefined : stringArg(args, 'kind');
    if (kindArg !== undefined) assertKindEnabled(policy, kindArg);
    if (id !== '') {
      if (!validInformationId(id)) throw new ToolRefusal('invalid-routine-id');
      const existing = requireRoutine(resident, actorId, id);
      if (existing.status === 'cancelled') throw new ToolRefusal('routine-cancelled');
      if (existing.status === 'draft') throw new ToolRefusal('routine-not-confirmed');
      const expected = expectedRevision(args, true)!;
      assertRevision(existing, expected);
      const kind = kindArg ?? existing.spec.kind;
      // habit-v3: changing an existing buy habit keeps the written terms the change did not name
      // (including the supplier), so a resident who only raises the price cap after an exception
      // does not have to write the threshold, quantity or supplier again. Changing the good,
      // supplier or place re-selects the counter from the named terms instead of keeping the old
      // counter ID, which belonged to the old choice. Legacy habit-v2 manifests keep the old
      // replace-the-whole-spec edit behavior.
      const mergeBuy =
        state.habitTerms?.version === 'habit-v3' && kind === 'buy' && existing.spec.kind === 'buy';
      let changesCounter = true;
      if (mergeBuy && existing.spec.kind === 'buy') {
        const same = existing.spec;
        const supplierChanged = (() => {
          if (args.supplierId === undefined) return false;
          if (typeof args.supplierId !== 'string') return true;
          return resolveSupplierId(state, manifest, args.supplierId) !== same.supplierId;
        })();
        changesCounter =
          (args.commodity !== undefined && args.commodity !== same.commodity) ||
          (args.placeId !== undefined && args.placeId !== same.placeId) ||
          (args.offerId !== undefined && args.offerId !== same.offerId) ||
          supplierChanged;
      }
      const withTerms = mergeBuy
        ? {
            ...(existing.spec.supplierId === undefined || args.supplierId !== undefined
              ? {}
              : { supplierId: existing.spec.supplierId }),
            commodity: existing.spec.commodity,
            ...(changesCounter ? {} : { offerId: existing.spec.offerId }),
            ...(changesCounter ? {} : { placeId: existing.spec.placeId }),
            whenBelow: existing.spec.whenBelow,
            upTo: existing.spec.upTo,
            maxUnitPrice: existing.spec.maxUnitPrice,
            orSamePlace: existing.spec.orSamePlace,
            ...args,
          }
        : args;
      const spec =
        kindArg !== undefined || suppliesRoutineTerms(args)
          ? buildSpecFromArgs(state, manifest, actorId, withTerms, kind)
          : existing.spec;
      assertSpec(spec, policy);
      assertNoOverlap(routines, spec, existing.id);
      const next: ResidentRoutine = {
        ...existing,
        revision: existing.revision + 1,
        spec,
      };
      return {
        data: { routine: routineData(next), changed: 'terms' },
        effects: {
          residents: [
            {
              ...resident,
              routines: routines.map((entry) => (entry.id === next.id ? next : entry)),
            },
          ],
        },
      };
    }
    if (kindArg === undefined)
      throw new ToolRefusal('routine-spec-incomplete', {
        missing: ['kind'],
        example: routineSpecExample('sleep'),
      });
    const spec = buildSpecFromArgs(state, manifest, actorId, args, kindArg);
    assertSpec(spec, policy);
    // The same shift as one already kept is that habit, not a clash with it: the resident (or the
    // manager whose shift they accept) asks for what already runs. Live run 4: of 69 routine-overlap
    // refusals, 49 accepted a shift and 39 of those had the same place and hours; one resident tried
    // nine times.
    const kept = routines.find(
      (routine) => routine.status === 'active' && sameShift(routine.spec, spec),
    );
    if (kept !== undefined)
      return {
        data: {
          routine: routineData(kept),
          already: 'same-shift',
          note: 'You already keep this shift; nothing was added and it runs as before.',
        },
        effects: {},
      };
    const live = routines.filter((routine) => routine.status !== 'cancelled').length;
    // habit-v2: the definition's cap on habits a resident keeps, when it is the tighter one.
    if (state.habitTerms !== undefined && live >= state.habitTerms.maxHabits)
      throw new ToolRefusal('habit-limit', { maxHabits: state.habitTerms.maxHabits });
    if (routines.length >= policy.maxRoutines)
      throw new ToolRefusal('routine-limit', { maxRoutines: policy.maxRoutines });
    assertNoOverlap(routines, spec, undefined);
    const generated = `routine-${digest([actorId, at, state.revision, routines.length, kindArg]).slice(0, 16)}`;
    const routineId = generated;
    if (!validInformationId(routineId)) throw new ToolRefusal('invalid-routine-id');
    if (routines.some((entry) => entry.id === routineId))
      throw new ToolRefusal('routine-id-unavailable');
    const next: ResidentRoutine = {
      id: routineId,
      ownerId: actorId,
      revision: 1,
      spec,
      status: 'active',
      origin: 'resident',
      createdAt: at,
    };
    return {
      data: { routine: routineData(next) },
      effects: save(resident, [...routines, next]),
    };
  }

  if (name === 'routines.confirm') {
    const id = stringArg(args, 'id');
    if (id === '')
      throw new ToolRefusal('routine-spec-incomplete', {
        missing: ['id'],
        example: { id: 'routine-id', expectedRevision: 1 },
      });
    if (!validInformationId(id)) throw new ToolRefusal('invalid-routine-id');
    const existing = requireRoutine(resident, actorId, id);
    if (existing.status !== 'draft') throw new ToolRefusal('routine-not-draft');
    const expected = expectedRevision(args, true)!;
    assertRevision(existing, expected);
    const spec =
      args.kind !== undefined || suppliesRoutineTerms(args)
        ? buildSpecFromArgs(
            state,
            manifest,
            actorId,
            args,
            args.kind === undefined ? existing.spec.kind : stringArg(args, 'kind'),
          )
        : existing.spec;
    assertSpec(spec, policy);
    const kept = routines.find(
      (routine) => routine.status === 'active' && sameShift(routine.spec, spec),
    );
    if (kept !== undefined)
      return {
        data: {
          routine: routineData(kept),
          already: 'same-shift',
          note: 'You already keep this shift; nothing was added and it runs as before.',
        },
        effects: {},
      };
    assertNoOverlap(routines, spec, existing.id);
    const next: ResidentRoutine = {
      ...existing,
      revision: existing.revision + 1,
      spec,
      status: 'active',
      confirmedAt: at,
    };
    return {
      data: { routine: routineData(next) },
      effects: {
        residents: [
          {
            ...resident,
            routines: routines.map((entry) => (entry.id === next.id ? next : entry)),
          },
        ],
      },
    };
  }

  const id = stringArg(args, 'id');
  if (id === '')
    throw new ToolRefusal('routine-spec-incomplete', {
      missing: ['id'],
      example: { id: 'routine-id' },
    });
  if (!validInformationId(id)) throw new ToolRefusal('invalid-routine-id');
  const existing = requireRoutine(resident, actorId, id);
  const expected = expectedRevision(args, false);
  if (expected !== undefined) assertRevision(existing, expected);

  if (name === 'routines.pause') {
    if (existing.status === 'cancelled') throw new ToolRefusal('routine-cancelled');
    if (existing.status !== 'active') throw new ToolRefusal('routine-not-active');
    const next: ResidentRoutine = {
      ...existing,
      revision: existing.revision + 1,
      status: 'paused',
    };
    return {
      data: {
        routine: routineData(next),
        note: 'Pausing affects future occurrences only; the intent and activity already running are untouched.',
      },
      effects: {
        residents: [
          {
            ...resident,
            routines: routines.map((entry) => (entry.id === next.id ? next : entry)),
          },
        ],
      },
    };
  }
  if (name === 'routines.resume') {
    if (existing.status === 'cancelled') throw new ToolRefusal('routine-cancelled');
    if (existing.status === 'draft') throw new ToolRefusal('routine-not-confirmed');
    if (existing.status !== 'paused') throw new ToolRefusal('routine-not-paused');
    const next: ResidentRoutine = {
      ...existing,
      revision: existing.revision + 1,
      status: 'active',
    };
    return {
      data: { routine: routineData(next) },
      effects: {
        residents: [
          {
            ...resident,
            routines: routines.map((entry) => (entry.id === next.id ? next : entry)),
          },
        ],
      },
    };
  }
  if (name === 'routines.cancel') {
    if (existing.status === 'cancelled') throw new ToolRefusal('routine-already-cancelled');
    const next: ResidentRoutine = {
      ...existing,
      revision: existing.revision + 1,
      status: 'cancelled',
    };
    return {
      data: {
        routine: routineData(next),
        note: 'Cancelling is final and affects future occurrences only; the intent and activity already running are untouched.',
      },
      effects: {
        residents: [
          {
            ...resident,
            routines: routines.map((entry) => (entry.id === next.id ? next : entry)),
          },
        ],
      },
    };
  }
  throw new ToolRefusal(`unknown-routine-command:${name}`);
}
