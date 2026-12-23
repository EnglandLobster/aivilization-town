import { isAgentOnOutwork, isResidentPresent } from '@aivilization/world';
import { formatYuan } from '@aivilization/economy';
import { personallyControls } from '@aivilization/authority';
import { refusalCodeOf } from '@aivilization/sim-core';
import type { OpenAgentRoutinesPolicy } from '@aivilization/agent-runtime';
import type { OpenToolRequest, OpenToolResult } from '@aivilization/agent-runtime';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import type { ResidentExperience, ResidentRuntimeState } from '../types';
import type { ActivityStage, BodyIntent, BodyLeg } from '../body/bodyTypes';
import { residentBusyUntil } from '../attention';
import { digest } from '../journal';
import type { ResidentRoutine, RoutineSpec } from './routineTypes';
import { dailyAt, dayIndexAt, parseClockMinutes, routineDayLength } from './routineSpec';
import { bodyPolicyOf, submitBodyIntent } from '../body/bodyContract';
import { handBackHabit, isHabitExceptionReason } from './habitHandback';

/**
 * `resident-routines-v1` occurrence compiler and scheduler.
 *
 * The scheduler is deliberately decoupled from the body executor (T1): it produces a complete,
 * ordinary `BodyIntent` and commits it as a system fact (`routine.fired`). Nothing in this file
 * executes the intent, wakes the resident or writes world state.
 *
 * Wave 2 wiring: keep these `ports.commit` calls but route the compiled intent through T1's
 * `bodyContract.submitBodyIntent(state, actorId, intent, origin)`, which binds leg terms; this
 * module intentionally leaves `bound` null. The one body executor then runs it.
 */

type RoutineSchedulingPorts = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly invoke: (
    actorId: string,
    request: OpenToolRequest,
    options?: { readonly body?: true },
  ) => OpenToolResult;
  readonly commit: (
    actorId: string,
    requestId: string,
    capability: string,
    effects: OpenSocietyEffects,
    data: unknown,
  ) => unknown;
};

type RoutineOccurrenceStatus = 'future' | 'due' | 'expired';

type RoutineOccurrence = {
  readonly routine: ResidentRoutine;
  readonly key: string;
  readonly dueAt: number;
  readonly validUntil: number;
  readonly status: RoutineOccurrenceStatus;
  /** Already fired or skipped under this key; a `deferred` one may still be attempted. */
  readonly consumed: boolean;
};

type BodyIntentDraft = BodyIntent;

type OwnedFoodSource = {
  readonly commodity: string;
  readonly from: 'inventory' | { readonly stockId: string };
};

/**
 * The first written food source the resident already owns in at least `quantity` units. Only the
 * personal inventory and stocks this resident personally controls count: a routine never buys,
 * borrows or receives relief.
 */
export function ownedFoodSource(
  state: OpenSocietyState,
  actorId: string,
  spec: Extract<RoutineSpec, { kind: 'eat' }>,
): OwnedFoodSource | undefined {
  const agent = state.world.agents[actorId];
  if (
    agent === undefined ||
    isAgentOnOutwork(state.world, actorId) ||
    !isResidentPresent(state.world, actorId)
  )
    return undefined;
  for (const food of spec.foods) {
    if (food.from === 'inventory') {
      if ((agent.inventory[food.commodity] ?? 0) >= spec.quantityPerMeal)
        return { commodity: food.commodity, from: 'inventory' };
      continue;
    }
    const stock = state.world.materials?.stocks[food.from.stockId];
    if (
      stock !== undefined &&
      stock.status === 'open' &&
      personallyControls(stock, actorId) &&
      (stock.inventory[food.commodity] ?? 0) >= spec.quantityPerMeal
    )
      return { commodity: food.commodity, from: { stockId: food.from.stockId } };
  }
  return undefined;
}

function occurrenceDay(key: string): number | undefined {
  if (!/^day-\d+$/u.test(key)) return undefined;
  const day = Number(key.slice(4));
  return Number.isSafeInteger(day) ? day : undefined;
}

function consumed(routine: ResidentRoutine, key: string): boolean {
  const last = routine.lastOccurrence;
  if (last === undefined) return false;
  if (last.key === key) return last.outcome !== 'deferred';
  const lastDay = occurrenceDay(last.key);
  const day = occurrenceDay(key);
  // A later day was already recorded, so an older day's occurrence belongs to the past even if a
  // terms change made it visible again. Reviving it would overwrite the newer lastOccurrence.
  return lastDay !== undefined && day !== undefined && day < lastDay;
}

/**
 * The occurrence this routine is inside (or heading for) at `now`, using the same day key for every
 * day. `undefined` means the routine is not due at all yet (for example a hunger trigger that does
 * not hold), not that it is waiting for a window.
 */
export function occurrenceFor(
  state: OpenSocietyState,
  actorId: string,
  routine: ResidentRoutine,
  now: number,
  dayLengthMs: number,
): RoutineOccurrence | undefined {
  if (routine.status !== 'active') return undefined;
  const spec = routine.spec;
  const today = dayIndexAt(now, dayLengthMs);
  const dayStart = today * dayLengthMs;
  const dayEnd = dayStart + dayLengthMs;
  const createdAt = routine.createdAt ?? 0;
  const agent = state.world.agents[actorId];
  if (
    agent === undefined ||
    isAgentOnOutwork(state.world, actorId) ||
    !isResidentPresent(state.world, actorId)
  )
    return undefined;

  const make = (
    key: string,
    dueAt: number,
    validUntil: number,
    status: RoutineOccurrenceStatus,
  ): RoutineOccurrence => ({
    routine,
    key,
    dueAt,
    validUntil,
    status,
    consumed: consumed(routine, key),
  });

  if (spec.kind === 'eat') {
    if (agent.physiology.satiety >= spec.whenSatietyBelow) return undefined;
    return make(`day-${today}`, dayStart, dayEnd, 'due');
  }

  // habit-v2: once a day at most, whenever the stock line is crossed.
  if (spec.kind === 'buy') {
    if ((agent.inventory[spec.commodity] ?? 0) >= spec.whenBelow) return undefined;
    return make(`day-${today}`, dayStart, dayEnd, 'due');
  }

  if (spec.kind === 'sleep') {
    const untilMinutes = parseClockMinutes(spec.until);
    if (untilMinutes === undefined) return undefined;
    if ('at' in spec.trigger) {
      const triggerMinutes = parseClockMinutes(spec.trigger.at);
      if (triggerMinutes === undefined) return undefined;
      const windowFor = (day: number) => {
        const dueAt = dailyAt(day, dayLengthMs, triggerMinutes);
        const until = dailyAt(day, dayLengthMs, untilMinutes);
        return { dueAt, validUntil: until <= dueAt ? until + dayLengthMs : until };
      };
      const todayWindow = windowFor(today);
      if (todayWindow.dueAt < createdAt) {
        const tomorrow = windowFor(today + 1);
        return make(`day-${today + 1}`, tomorrow.dueAt, tomorrow.validUntil, 'future');
      }
      if (now < todayWindow.dueAt) {
        const yesterdayWindow = windowFor(today - 1);
        const key = `day-${today - 1}`;
        // An overnight window begun yesterday may still contain now, but only if the routine
        // already existed when that window opened.
        if (yesterdayWindow.dueAt >= createdAt && now < yesterdayWindow.validUntil)
          return make(key, yesterdayWindow.dueAt, yesterdayWindow.validUntil, 'due');
        // Its window has closed: report the missed one once, then point at today's future one.
        if (yesterdayWindow.dueAt >= createdAt && !consumed(routine, key))
          return make(key, yesterdayWindow.dueAt, yesterdayWindow.validUntil, 'expired');
        return make(`day-${today}`, todayWindow.dueAt, todayWindow.validUntil, 'future');
      }
      const key = `day-${today}`;
      return make(
        key,
        todayWindow.dueAt,
        todayWindow.validUntil,
        now < todayWindow.validUntil ? 'due' : 'expired',
      );
    }
    if (agent.physiology.energy >= spec.trigger.energyBelow) return undefined;
    const untilToday = dailyAt(today, dayLengthMs, untilMinutes);
    const validUntil = untilToday <= now ? untilToday + dayLengthMs : untilToday;
    return make(`day-${today}`, now, validUntil, 'due');
  }

  if (spec.kind === 'commute-work') {
    const leave = parseClockMinutes(spec.leaveAt);
    const until = parseClockMinutes(spec.workUntil);
    if (leave === undefined || until === undefined) return undefined;
    const windowFor = (day: number) => ({
      dueAt: dailyAt(day, dayLengthMs, leave),
      validUntil: dailyAt(day, dayLengthMs, until),
    });
    const todayWindow = windowFor(today);
    if (todayWindow.validUntil <= todayWindow.dueAt) return undefined;
    if (todayWindow.dueAt < createdAt) {
      const tomorrow = windowFor(today + 1);
      return make(`day-${today + 1}`, tomorrow.dueAt, tomorrow.validUntil, 'future');
    }
    if (now < todayWindow.dueAt) {
      const yesterdayWindow = windowFor(today - 1);
      const key = `day-${today - 1}`;
      if (yesterdayWindow.dueAt >= createdAt && now < yesterdayWindow.validUntil)
        return make(key, yesterdayWindow.dueAt, yesterdayWindow.validUntil, 'due');
      if (yesterdayWindow.dueAt >= createdAt && !consumed(routine, key))
        return make(key, yesterdayWindow.dueAt, yesterdayWindow.validUntil, 'expired');
      return make(`day-${today}`, todayWindow.dueAt, todayWindow.validUntil, 'future');
    }
    const key = `day-${today}`;
    return make(
      key,
      todayWindow.dueAt,
      todayWindow.validUntil,
      now < todayWindow.validUntil ? 'due' : 'expired',
    );
  }

  // `watch` only produces a signal (routineSignals) and `open-shop` is a reserved extension.
  return undefined;
}

function intentStage(leg: BodyLeg | undefined): ActivityStage {
  if (leg === undefined) return 'idle';
  switch (leg.kind) {
    case 'go':
      return 'leaving';
    case 'eat':
      return 'eating';
    case 'sleep':
      return 'sleeping';
    case 'work':
      return 'working';
    case 'fetch':
      return 'fetching';
    default:
      return 'idle';
  }
}

function routineNote(routine: ResidentRoutine): string {
  const spec = routine.spec;
  switch (spec.kind) {
    case 'eat':
      return `饱腹低于 ${spec.whenSatietyBelow} 就吃自带的食物`;
    case 'sleep':
      return '回住处睡觉';
    case 'commute-work':
      return `去 ${spec.placeId} 做${spec.occupationName}，干到 ${spec.workUntil}`;
    case 'watch':
      return `留意${spec.commodity}的价格${spec.crosses === 'below' ? '跌破' : '涨过'} ${formatYuan(spec.value)}`;
    case 'buy':
      return `买${spec.commodity}补到 ${spec.upTo} 份，单价不超过 ${formatYuan(spec.maxUnitPrice)}`;
    case 'open-shop':
      return '开店';
  }
}

/**
 * Compile one due occurrence into a body intent, or explain why it cannot run. Pure: it reads the
 * state as it is now and never changes it.
 */
export function compileOccurrence(
  state: OpenSocietyState,
  actorId: string,
  routine: ResidentRoutine,
  occurrenceKey: string,
  validUntil: number,
): BodyIntentDraft | { readonly skipped: string } {
  // The authorized window to start/stop work and the bounded time to get home are separate: a full
  // shift may end at `validUntil` and the return leg still has its own deadline.
  const commuteReturnWindowMs = 2 * 60 * 60_000;
  // The iron rule lives at the compiler too: a draft, paused or cancelled routine never runs.
  if (routine.status !== 'active') return { skipped: 'routine-not-active' };
  const spec = routine.spec;
  const now = state.world.clock.now;
  const legs: BodyLeg[] = [];
  if (spec.kind === 'eat') {
    const food = ownedFoodSource(state, actorId, spec);
    if (food === undefined) return { skipped: 'food-out' };
    if (food.from !== 'inventory')
      legs.push({
        kind: 'fetch',
        stockId: food.from.stockId,
        commodity: food.commodity,
        quantity: spec.quantityPerMeal,
      });
    legs.push({ kind: 'eat', commodity: food.commodity, quantity: spec.quantityPerMeal });
  } else if (spec.kind === 'sleep') {
    const residence = state.world.agents[actorId]?.residenceLocationId;
    if (residence === undefined || residence === null) return { skipped: 'no-residence' };
    legs.push({ kind: 'go', to: residence, travel: spec.travel });
    legs.push({ kind: 'sleep', until: validUntil });
  } else if (spec.kind === 'commute-work') {
    legs.push({ kind: 'go', to: spec.placeId, travel: spec.travel });
    legs.push({
      kind: 'work',
      occupationName: spec.occupationName,
      ...(spec.enterpriseId === undefined ? {} : { enterpriseId: spec.enterpriseId }),
      until: validUntil,
    });
    if (spec.returnHome) {
      const residence = state.world.agents[actorId]?.residenceLocationId;
      if (residence === undefined || residence === null) return { skipped: 'no-residence' };
      legs.push({ kind: 'go', to: residence, travel: spec.travel });
    }
  } else if (spec.kind === 'buy') {
    const held = state.world.agents[actorId]?.inventory[spec.commodity] ?? 0;
    const quantity = spec.upTo - held;
    if (!(quantity > 0)) return { skipped: 'stock-already-up' };
    const offer = state.world.residentCommerce?.offers[spec.offerId];
    legs.push({ kind: 'go', to: spec.placeId, travel: spec.travel });
    legs.push({
      kind: 'buy-counter',
      offerId: spec.offerId,
      offerRevision: offer?.revision ?? 0,
      quantity,
      maxTotal: spec.maxUnitPrice * quantity,
      maxUnitPrice: spec.maxUnitPrice,
      orSamePlace: spec.orSamePlace,
      ...(spec.supplierId === undefined ? {} : { supplierId: spec.supplierId }),
    });
  } else if (spec.kind === 'watch') {
    return { skipped: 'signal-only' };
  } else {
    return { skipped: 'routine-kind-not-enabled' };
  }
  const maxLegs = Math.min(
    state.body?.maxLegs ?? Number.MAX_SAFE_INTEGER,
    state.routines?.maxLegsPerRoutine ?? Number.MAX_SAFE_INTEGER,
  );
  if (legs.length > maxLegs) return { skipped: 'routine-too-many-legs' };
  const id = `routine-${digest([actorId, routine.id, routine.revision, occurrenceKey]).slice(0, 24)}`;
  const intentValidUntil =
    spec.kind === 'commute-work'
      ? Math.min(
          validUntil + commuteReturnWindowMs,
          now + (state.body?.maxIntentLifetimeMs ?? commuteReturnWindowMs),
        )
      : validUntil;
  return {
    version: 'resident-body-v1',
    id,
    origin: {
      kind: 'routine',
      routineId: routine.id,
      routineRevision: routine.revision,
      occurrence: occurrenceKey,
    },
    note: routineNote(routine),
    createdAt: now,
    createdRevision: state.revision,
    validUntil: intentValidUntil,
    legs,
    bound: legs.map(() => null),
    leg: 0,
    step: 0,
    status: 'active',
    stage: intentStage(legs[0]),
    stageSince: now,
  };
}

function occurrenceRequestId(
  actorId: string,
  routine: ResidentRoutine,
  key: string,
  outcome: string,
  at: number,
): string {
  // The effects carry `at` (and the routine revision); distinct facts for the same occurrence
  // outcome must not share one idempotency key or the journal rejects the retry as a conflict.
  return `routine-${digest([actorId, routine.id, routine.revision, key, outcome, at]).slice(0, 32)}`;
}

function withOccurrence(
  routine: ResidentRoutine,
  occurrence: RoutineOccurrence,
  outcome: 'deferred' | 'skipped' | 'fired',
  at: number,
  reason?: string,
  intentId?: string,
): ResidentRoutine {
  return {
    ...routine,
    lastOccurrence: {
      key: occurrence.key,
      outcome,
      ...(intentId === undefined ? {} : { intentId }),
      ...(reason === undefined ? {} : { reason }),
      at,
    },
  };
}

function skippedExperience(
  actorId: string,
  routine: ResidentRoutine,
  occurrence: RoutineOccurrence,
  reason: string,
  at: number,
): ResidentExperience {
  return {
    id: `experience-routine-${routine.id}-${occurrence.key}`,
    ownerId: actorId,
    at,
    kind: 'observation',
    summary: `A routine of yours (${routine.spec.kind}) did not run for its ${occurrence.key} occurrence: ${reason}.`,
    sourceIds: [routine.id],
    people: [],
    provenance: 'firsthand',
    occurredAt: at,
  };
}

/** A resident who went somewhere is awake there within this time; after it no habit waits. */
const ARRIVAL_MS = 3_600_000;

/**
 * Whoever set out for a place themselves does there what they came for first: no habit takes the
 * body away between their arrival and the wake it brings.
 */
function justArrived(
  state: OpenSocietyState,
  resident: ResidentRuntimeState,
  now: number,
): boolean {
  const intent = resident.body?.intent;
  if (intent?.status !== 'completed' || intent.origin.kind !== 'resident') return false;
  if (intent.legs.at(-1)?.kind !== 'go' || now - intent.stageSince >= ARRIVAL_MS) return false;
  const last =
    resident.lastFinishedTurnId === undefined
      ? undefined
      : state.turns[resident.lastFinishedTurnId];
  return last === undefined || last.startedAt < intent.stageSince;
}

function isBusy(state: OpenSocietyState, resident: ResidentRuntimeState, now: number): boolean {
  if (resident.body?.intent?.status === 'active') return true;
  if (residentBusyUntil(state, resident.actorId) > now) return true;
  if (justArrived(state, resident, now)) return true;
  const turn = resident.activeTurnId === undefined ? undefined : state.turns[resident.activeTurnId];
  return turn?.status === 'running';
}

/**
 * The journal applies the commit to the runtime's state; inside this synchronous pass only the
 * changed resident records matter for later residents, so mirror just those.
 */
function mirrored(state: OpenSocietyState, effects: OpenSocietyEffects): OpenSocietyState {
  if (!effects.residents?.length) return state;
  return {
    ...state,
    residents: {
      ...state.residents,
      ...Object.fromEntries(effects.residents.map((resident) => [resident.actorId, resident])),
    },
  };
}

/** One occurrence per resident per call; at most one body intent can be active at a time. */
function pickOccurrence(
  state: OpenSocietyState,
  actorId: string,
  policy: OpenAgentRoutinesPolicy,
  now: number,
  dayLengthMs: number,
): RoutineOccurrence | undefined {
  const resident = state.residents[actorId];
  if (resident === undefined) return undefined;
  const options: RoutineOccurrence[] = [];
  for (const routine of resident.routines ?? []) {
    if (routine.status !== 'active') continue;
    if (!policy.kinds.includes(routine.spec.kind)) continue;
    if (routine.spec.kind === 'watch' || routine.spec.kind === 'open-shop') continue;
    const occurrence = occurrenceFor(state, actorId, routine, now, dayLengthMs);
    if (occurrence === undefined || occurrence.status === 'future' || occurrence.consumed) continue;
    options.push(occurrence);
  }
  return options.sort(
    (a, b) =>
      (a.status === 'due' ? 0 : 1) - (b.status === 'due' ? 0 : 1) ||
      a.dueAt - b.dueAt ||
      a.routine.id.localeCompare(b.routine.id, 'en'),
  )[0];
}

/**
 * Fire every due, active routine occurrence. Nothing runs for a `draft`, `paused` or `cancelled`
 * routine; a resident with a live intent or opportunity is recorded `deferred` without a wake.
 */
export function fireDueRoutines(ports: RoutineSchedulingPorts): void {
  const policy = ports.state.routines;
  if (policy === undefined) return;
  const dayLengthMs = routineDayLength(ports.manifest);
  let working = ports.state;
  const now = working.world.clock.now;
  const ids = Object.keys(working.residents).sort((a, b) => a.localeCompare(b, 'en'));
  for (const actorId of ids) {
    const resident = working.residents[actorId];
    if (resident === undefined || resident.gone !== undefined) continue;
    if (!isResidentPresent(working.world, actorId)) continue;
    const routines = resident.routines;
    if (routines === undefined || routines.length === 0) continue;
    const occurrence = pickOccurrence(working, actorId, policy, now, dayLengthMs);
    if (occurrence === undefined) continue;
    const routine = occurrence.routine;

    if (occurrence.status === 'expired') {
      const next = routines.map((entry) =>
        entry.id === routine.id
          ? withOccurrence(entry, occurrence, 'skipped', now, 'window-passed')
          : entry,
      );
      const effects: OpenSocietyEffects = {
        residents: [{ ...resident, routines: next }],
        experiences: [skippedExperience(actorId, routine, occurrence, 'window-passed', now)],
      };
      ports.commit(
        actorId,
        occurrenceRequestId(actorId, routine, occurrence.key, 'skipped', now),
        'routine.skipped',
        effects,
        { routineId: routine.id, occurrence: occurrence.key, reason: 'window-passed' },
      );
      working = mirrored(working, effects);
      continue;
    }

    if (isBusy(working, resident, now)) {
      if (routine.lastOccurrence?.key === occurrence.key) continue;
      const next = routines.map((entry) =>
        entry.id === routine.id
          ? withOccurrence(entry, occurrence, 'deferred', now, 'busy')
          : entry,
      );
      const effects: OpenSocietyEffects = { residents: [{ ...resident, routines: next }] };
      ports.commit(
        actorId,
        occurrenceRequestId(actorId, routine, occurrence.key, 'deferred', now),
        'routine.deferred',
        effects,
        { routineId: routine.id, occurrence: occurrence.key, reason: 'busy' },
      );
      working = mirrored(working, effects);
      continue;
    }

    const compiled = compileOccurrence(
      working,
      actorId,
      routine,
      occurrence.key,
      occurrence.validUntil,
    );
    const handbackOnException = (
      base: ResidentRuntimeState,
      reason: string,
      facts: Readonly<Record<string, unknown>>,
    ): ResidentRuntimeState => {
      const policy = working.interrupts;
      if (
        working.habitTerms === undefined ||
        routine.spec.kind !== 'buy' ||
        policy === undefined ||
        !isHabitExceptionReason(reason)
      )
        return base;
      return handBackHabit(base, policy, ports.manifest, {
        routineId: routine.id,
        occurrence: occurrence.key,
        reason,
        at: now,
        good: routine.spec.commodity,
        ...(routine.spec.supplierId === undefined ? {} : { supplierId: routine.spec.supplierId }),
        facts,
      });
    };
    if ('skipped' in compiled) {
      const reason = compiled.skipped;
      const next = routines.map((entry) =>
        entry.id === routine.id ? withOccurrence(entry, occurrence, 'skipped', now, reason) : entry,
      );
      const residentNext = handbackOnException({ ...resident, routines: next }, reason, {});
      const effects: OpenSocietyEffects = {
        residents: [residentNext],
        experiences: [skippedExperience(actorId, routine, occurrence, reason, now)],
      };
      ports.commit(
        actorId,
        occurrenceRequestId(actorId, routine, occurrence.key, `skipped-${reason}`, now),
        'routine.skipped',
        effects,
        { routineId: routine.id, occurrence: occurrence.key, reason },
      );
      working = mirrored(working, effects);
      continue;
    }

    const nextRoutines = routines.map((entry) =>
      entry.id === routine.id
        ? withOccurrence(entry, occurrence, 'fired', now, undefined, compiled.id)
        : entry,
    );
    // Wave 2: bind the compiled legs through T1's one body contract, exactly as a resident's own
    // intent is bound. A refusal is a skipped occurrence, never an unbound intent.
    const bodyPolicy = bodyPolicyOf(ports.manifest);
    if (bodyPolicy === undefined) continue;
    const submitted = submitBodyIntent(
      working,
      actorId,
      {
        id: compiled.id,
        note: compiled.note,
        validUntil: compiled.validUntil,
        legs: compiled.legs,
        origin: compiled.origin,
      },
      bodyPolicy,
      `${compiled.id}-intent`,
    );
    if (!submitted.ok) {
      const reason = refusalCodeOf(submitted.reason);
      const skipped = routines.map((entry) =>
        entry.id === routine.id ? withOccurrence(entry, occurrence, 'skipped', now, reason) : entry,
      );
      const residentNext = handbackOnException(
        { ...resident, routines: skipped },
        reason,
        submitted.facts,
      );
      const effects: OpenSocietyEffects = {
        residents: [residentNext],
        experiences: [skippedExperience(actorId, routine, occurrence, reason, now)],
      };
      ports.commit(
        actorId,
        occurrenceRequestId(actorId, routine, occurrence.key, `skipped-${reason}`, now),
        'routine.skipped',
        effects,
        { routineId: routine.id, occurrence: occurrence.key, reason },
      );
      working = mirrored(working, effects);
      continue;
    }
    const body = resident.body ?? {};
    const effects: OpenSocietyEffects = {
      residents: [
        { ...resident, routines: nextRoutines, body: { ...body, intent: submitted.intent } },
      ],
    };
    ports.commit(actorId, `${compiled.id}-fired`, 'routine.fired', effects, {
      routineId: routine.id,
      occurrence: occurrence.key,
      intentId: submitted.intent.id,
    });
    working = mirrored(working, effects);
  }
}
