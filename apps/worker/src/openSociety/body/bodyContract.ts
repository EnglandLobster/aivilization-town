import { residentBusyUntil } from '../attention';
import type {
  OpenSocietyEffects,
  OpenSocietyManifest,
  OpenSocietyState,
  ResidentRuntimeState,
} from '../types';
import type { ResidentBodyState } from './bodyTypes';
import type { OpenAgentBodyPolicy } from '@aivilization/agent-runtime';
import type { ActivityStage, BodyIntent, BodyStartedActivity, BodyStopReason } from './bodyTypes';
import { validateBodyIntent, type BodyIntentInput, type ValidatedBodyIntent } from './bodyIntent';
import { checkLegTerms, type BodyRefusal, type LegCheck } from './bodyTerms';
import { compileGo, type BodyStepPlan } from './bodyRoute';
import { residentActivityStage } from './activityStage';
import { digest } from '../journal';
import { applyOpenSocietyEffects } from '../state';
import { townSettlementCount } from '../townSettlements';
import { bookedCityRide, CITY_RIDE_REASON } from './cityLines';

/**
 * The one body contract other tracks call (`resident-body-v1`). Wave 1 implements the pure
 * functions here and the executor/tool adapters use them; Wave 2/T2/T3 call the same functions
 * rather than growing a second executor. Nothing here writes world facts: submitting an intent
 * only records the resident's own decision, and each step is still an ordinary capability call.
 */
export type BodyExecutionPolicy = {
  readonly body: OpenAgentBodyPolicy;
  readonly dayLengthMs?: number;
  /** The manifest's founding layout: one settlement makes implicit walking unambiguous. */
  readonly soleSettlement?: boolean;
};

export function bodyPolicyOf(manifest: OpenSocietyManifest): BodyExecutionPolicy | undefined {
  const body = manifest.policy.body;
  if (body === undefined) return undefined;
  const dayLengthMs = manifest.rhythm?.dayLengthMs;
  return {
    body,
    soleSettlement: townSettlementCount(manifest) === 1,
    ...(dayLengthMs === undefined ? {} : { dayLengthMs }),
  };
}

/**
 * Submit (or replace) the resident's one active intent. `replace` is the resident's own explicit
 * approval to drop an existing active intent; without it an active intent refuses the new one.
 */
export function submitBodyIntent(
  state: OpenSocietyState,
  actorId: string,
  input: BodyIntentInput,
  policy: BodyExecutionPolicy,
  requestId?: string,
  town?: { readonly residents?: readonly { readonly id: string; readonly displayName: string }[] },
): ValidatedBodyIntent {
  const resident = state.residents[actorId];
  if (resident === undefined) return refused('unknown-resident', { actorId });
  const current = resident.body?.intent;
  if (current?.status === 'active' && input.replace !== true)
    return refused('body-intent-active', {
      intentId: current.id,
      status: current.status,
      hint: 'Finish or cancel it first, or submit with replace: true.',
    });
  return validateBodyIntent(state, actorId, input, policy.body, policy.dayLengthMs, requestId, {
    soleSettlement: policy.soleSettlement === true,
    ...(town?.residents === undefined ? {} : { residents: town.residents }),
  });
}

/** The resident's body state after a new intent is accepted. */
export function bodyStateWithIntent(
  resident: ResidentBodyState | undefined,
  intent: BodyIntent,
): ResidentBodyState {
  return { ...(resident ?? {}), intent, lastIntentId: intent.id };
}

/** Mark the intent cancelled/exited (a terminal state), keeping the last intent for status. */
export function finishIntent(
  intent: BodyIntent,
  status: Extract<BodyIntent['status'], 'cancelled' | 'exited' | 'completed' | 'stopped'>,
  at: number,
): BodyIntent {
  const { pending: _pending, stopAfterCurrent: _stopAfter, ...rest } = intent;
  void _pending;
  void _stopAfter;
  return { ...rest, status, stage: 'idle', stageSince: at };
}

/** The intent asked to give up after the activity in hand finishes. */
export function afterCurrent(intent: BodyIntent, mode: 'cancel' | 'exit'): BodyIntent {
  return {
    ...intent,
    status: intent.status === 'completed' ? 'active' : intent.status,
    stopAfterCurrent: mode,
  };
}

/** A stop (not a cancellation): the reason and the facts on hand are kept for the hand-back. */
export function stopIntent(
  intent: BodyIntent,
  reason: BodyStopReason,
  at: number,
  facts: Readonly<Record<string, unknown>>,
  signal?: string,
): BodyIntent {
  const { pending: _pending, stopAfterCurrent: _stopAfter, ...rest } = intent;
  void _pending;
  void _stopAfter;
  return {
    ...rest,
    status: 'stopped',
    stop: { reason, leg: intent.leg, at, facts, ...(signal === undefined ? {} : { signal }) },
    stage: 'idle',
    stageSince: at,
  };
}

/** The activity or reservation this step actually started, from the post-commit world state. */
export function startedFrom(
  state: OpenSocietyState,
  actorId: string,
  pending: NonNullable<BodyIntent['pending']>,
  now: number,
): BodyStartedActivity | undefined {
  const cityRide = bookedCityRide(state.world, actorId);
  if (
    cityRide !== undefined &&
    cityRide.departureAt > now &&
    pending.request.name === 'feature.invoke'
  )
    return {
      kind: 'ride',
      command: pending.request.name,
      startedAt: cityRide.departureAt,
      until: cityRide.arrivesAt,
      fromStopId: cityRide.fromStopId,
      toStopId: cityRide.toStopId,
      bookingId: cityRide.id,
    };
  const ride = state.world.publicTransit?.rides[actorId];
  if (ride !== undefined && ride.departureAt > now && pending.request.name === 'transit.ride')
    return {
      kind: 'ride',
      command: pending.request.name,
      startedAt: ride.departureAt,
      until: ride.arrivesAt,
      fromStopId: ride.fromStopId,
      toStopId: ride.toStopId,
      bookingId: ride.id,
    };
  const journey = state.world.transitByAgent?.[actorId];
  if (journey !== undefined && journey.arrivesAt > now && pending.request.name === 'world.move')
    return {
      kind: 'move',
      command: pending.request.name,
      startedAt: journey.departedAt,
      until: journey.arrivesAt,
      toStopId: journey.toLocationId,
    };
  const restId = state.world.residentRest?.activeByActor[actorId];
  const rest = restId === undefined ? undefined : state.world.residentRest?.sessions[restId];
  if (
    rest !== undefined &&
    rest.status === 'active' &&
    rest.until > now &&
    pending.request.name === 'world.sleep'
  )
    return {
      kind: 'rest',
      command: pending.request.name,
      startedAt: rest.startedAt,
      until: rest.until,
      id: rest.id,
    };
  const studyId = state.world.residentStudy?.process.activeByActor[actorId];
  const study =
    studyId === undefined ? undefined : state.world.residentStudy?.process.sessions[studyId];
  if (
    study !== undefined &&
    study.status === 'active' &&
    study.until > now &&
    pending.request.name === 'world.study'
  )
    return {
      kind: 'study',
      command: pending.request.name,
      startedAt: study.startedAt,
      until: study.until,
      id: study.id,
    };
  const privateId = state.world.residentLabor?.process.activeByActor[actorId];
  const privateSession =
    privateId === undefined ? undefined : state.world.residentLabor?.process.sessions[privateId];
  if (
    privateSession !== undefined &&
    privateSession.status === 'active' &&
    privateSession.until > now &&
    pending.request.name === 'world.work'
  )
    return {
      kind: 'work',
      command: pending.request.name,
      startedAt: privateSession.startedAt,
      until: privateSession.until,
      id: privateSession.id,
    };
  const publicId = state.world.publicLabor?.process.activeByActor[actorId];
  const publicSession =
    publicId === undefined ? undefined : state.world.publicLabor?.process.sessions[publicId];
  if (
    publicSession !== undefined &&
    publicSession.status === 'active' &&
    publicSession.until > now &&
    pending.request.name === 'world.work'
  )
    return {
      kind: 'work',
      command: pending.request.name,
      startedAt: publicSession.startedAt,
      until: publicSession.until,
      id: publicSession.id,
    };
  const production = Object.values(state.world.materials?.productions ?? {}).find(
    (job) => job.status === 'open' && job.session?.actorId === actorId,
  );
  if (
    production !== undefined &&
    (pending.request.name.startsWith('production.') || pending.request.name === 'production.gather')
  )
    return {
      kind: 'production',
      command: pending.request.name,
      startedAt: production.session?.startedAt ?? now,
      ...(production.session?.until === undefined ? {} : { until: production.session.until }),
      id: production.id,
    };
  return undefined;
}

/** Whether the activity/booking named by `started` still belongs to this exact chain now. */
function applyEffectsForStarted(state: OpenSocietyState, effects: OpenSocietyEffects) {
  return applyOpenSocietyEffects(state, effects);
}

function startedStillLive(
  state: OpenSocietyState,
  actorId: string,
  started: BodyStartedActivity,
): boolean {
  if (started.kind === 'production') {
    const job = state.world.materials?.productions[started.id ?? ''];
    return (
      job !== undefined &&
      job.status === 'open' &&
      job.session?.actorId === actorId &&
      job.session.startedAt === started.startedAt
    );
  }
  if (started.kind === 'ride') {
    if (started.bookingId === undefined) return false;
    const ride = state.world.publicTransit?.rides[actorId];
    if (ride !== undefined && ride.id === started.bookingId) return true;
    if (bookedCityRide(state.world, actorId)?.id === started.bookingId) return true;
    const journey = state.world.transitByAgent?.[actorId];
    return (
      journey !== undefined &&
      (journey.reason === 'public-transit' || journey.reason === CITY_RIDE_REASON) &&
      // A bus line's ride leaves when its departure settles, so its arrival may be later.
      (journey.arrivesAt === started.until || journey.reason === CITY_RIDE_REASON) &&
      journey.fromLocationId === started.fromStopId &&
      journey.toLocationId === started.toStopId
    );
  }
  if (started.kind === 'move') {
    const journey = state.world.transitByAgent?.[actorId];
    return (
      journey !== undefined &&
      journey.reason !== 'public-transit' &&
      journey.reason !== CITY_RIDE_REASON &&
      journey.departedAt === started.startedAt &&
      journey.arrivesAt === started.until &&
      journey.toLocationId === started.toStopId
    );
  }
  if (started.kind === 'rest') {
    const id = state.world.residentRest?.activeByActor[actorId];
    const session = id === undefined ? undefined : state.world.residentRest?.sessions[id];
    return session !== undefined && session.status === 'active' && session.id === started.id;
  }
  if (started.kind === 'study') {
    const id = state.world.residentStudy?.process.activeByActor[actorId];
    const session = id === undefined ? undefined : state.world.residentStudy?.process.sessions[id];
    return session !== undefined && session.status === 'active' && session.id === started.id;
  }
  const privateId = state.world.residentLabor?.process.activeByActor[actorId];
  if (privateId !== undefined && privateId === started.id) {
    const session = state.world.residentLabor?.process.sessions[privateId];
    return session !== undefined && session.status === 'active';
  }
  const publicId = state.world.publicLabor?.process.activeByActor[actorId];
  if (publicId !== undefined && publicId === started.id) {
    const session = state.world.publicLabor?.process.sessions[publicId];
    return session !== undefined && session.status === 'active';
  }
  return false;
}

/**
 * Drop `started` provenance once the activity/booking it names no longer exists or has been
 * replaced. A direct leave/cancel followed by an independent restart (even at the same instant)
 * must not leave a stale generation that `body.stop` could later claim. The world is unchanged;
 * this only reconciles the body intent in the same commit.
 */
export function reconcileStartedEffects(
  state: OpenSocietyState,
  effects: OpenSocietyEffects,
  afterOverride?: OpenSocietyState,
): OpenSocietyEffects {
  if (state.body === undefined) return effects;
  const after = afterOverride ?? applyEffectsForStarted(state, effects);
  const updates: ResidentRuntimeState[] = [];
  for (const resident of Object.values(after.residents)) {
    const intent = resident.body?.intent;
    const started = intent?.started;
    if (intent === undefined || started === undefined) continue;
    const journey = after.world.transitByAgent?.[resident.actorId];
    if (
      started.kind === 'ride' &&
      started.boarded !== true &&
      after.world.publicTransit?.rides[resident.actorId] === undefined &&
      bookedCityRide(after.world, resident.actorId) === undefined &&
      journey !== undefined &&
      (journey.reason === 'public-transit' || journey.reason === CITY_RIDE_REASON) &&
      journey.fromLocationId === started.fromStopId &&
      journey.toLocationId === started.toStopId &&
      (journey.arrivesAt === started.until || journey.reason === CITY_RIDE_REASON)
    ) {
      updates.push({
        ...resident,
        body: {
          ...resident.body,
          intent: {
            ...intent,
            started: {
              ...started,
              boarded: true,
              startedAt: journey.departedAt,
              until: journey.arrivesAt,
            },
          },
        },
      });
      continue;
    }
    if (startedStillLive(after, resident.actorId, started)) continue;
    const { started: _started, ...rest } = intent;
    void _started;
    updates.push({ ...resident, body: { ...resident.body, intent: rest } });
  }
  if (updates.length === 0) return effects;
  return {
    ...effects,
    residents: [
      ...(effects.residents ?? []).filter(
        (resident) => !updates.some((entry) => entry.actorId === resident.actorId),
      ),
      ...updates,
    ],
  };
}

/** When the chain can next act: the end of the activity in hand, bounded by its expiry. */
function nextBodyActionAt(
  state: OpenSocietyState,
  actorId: string,
  intent: BodyIntent,
): number | undefined {
  if (intent.status !== 'active') return undefined;
  const now = state.world.clock.now;
  return Math.min(Math.max(now, residentBusyUntil(state, actorId)), intent.validUntil);
}

type NextStep =
  | { readonly ok: true; readonly done: true }
  | { readonly ok: true; readonly plan: BodyStepPlan }
  | BodyRefusal;

const stepStage = (leg: BodyIntent['legs'][number]): ActivityStage => {
  switch (leg.kind) {
    case 'go':
      return 'walking';
    case 'fetch':
    case 'stash':
      return 'fetching';
    case 'sell-outside':
    case 'buy-outside':
    case 'buy-counter':
      return 'trading';
    case 'deliver':
      return 'delivering';
    case 'eat':
      return 'eating';
    case 'sleep':
      return 'sleeping';
    case 'work':
      return 'working';
    case 'study':
      return 'studying';
    case 'gather':
    case 'produce':
      return 'producing';
    default:
      return 'leaving';
  }
};

/**
 * What to do next, and what world command carries it, checked against the bound terms now. This
 * is the only place a committing step's arguments and mechanical versions are produced.
 */
export function nextBodyStep(
  state: OpenSocietyState,
  actorId: string,
  intent: BodyIntent,
  policy: BodyExecutionPolicy,
): NextStep {
  const now = state.world.clock.now;
  const legIndex = intent.leg;
  const leg = intent.legs[legIndex];
  if (leg === undefined) return { ok: true, done: true };
  const bound = intent.bound[legIndex] ?? null;
  const policyBits = { maxWalkLegMs: policy.body.maxWalkLegMs };
  if (leg.kind === 'go') {
    const compiled = compileGo(state, actorId, legIndex, leg, bound, intent.step, policyBits);
    if (!compiled.ok) return compiled;
    if ('plan' in compiled && compiled.plan) {
      const guard = checkLegTerms(state, actorId, leg, bound, now, intent.validUntil, policyBits);
      return guard.ok
        ? { ok: true, plan: { ...compiled.plan } }
        : { ok: false, reason: guard.reason, facts: guard.facts };
    }
    return { ok: true, done: true };
  }
  if (intent.step > 0) return { ok: true, done: true };
  const guard: LegCheck = checkLegTerms(
    state,
    actorId,
    leg,
    bound,
    now,
    intent.validUntil,
    policyBits,
  );
  if (!guard.ok) return guard;
  const request = requestFor(state, actorId, intent, leg, guard.fill, now);
  if (!request.ok) return request;
  return {
    ok: true,
    plan: {
      leg: legIndex,
      step: 0,
      name: request.name,
      arguments: request.arguments,
      completesLeg: true,
      stage: stepStage(leg),
    },
  };
}

type BuiltRequest =
  | {
      readonly ok: true;
      readonly name: string;
      readonly arguments: Readonly<Record<string, unknown>>;
    }
  | BodyRefusal;
const missing = (reason: string, facts: Record<string, unknown>): BodyRefusal => ({
  ok: false,
  reason: reason as BodyRefusal['reason'],
  facts,
});
const secondsUntil = (until: number, now: number): number =>
  Math.max(1, Math.round((until - now) / 1000));

function requestFor(
  state: OpenSocietyState,
  actorId: string,
  intent: BodyIntent,
  leg: BodyIntent['legs'][number],
  fill: Readonly<Record<string, number | string>>,
  now: number,
): BuiltRequest {
  switch (leg.kind) {
    case 'go':
      return missing('route-unavailable', { to: leg.to });
    case 'fetch':
      return {
        ok: true,
        name: 'stocks.withdraw',
        arguments: {
          id: leg.stockId ?? fill.stockId,
          expectedRevision: fill.expectedRevision,
          items: { [leg.commodity]: leg.quantity },
        },
      };
    case 'stash':
      return {
        ok: true,
        name: 'stocks.deposit',
        arguments: {
          ...(leg.stockId === undefined ? {} : { id: leg.stockId }),
          ...(fill.expectedRevision === undefined
            ? {}
            : { expectedRevision: fill.expectedRevision }),
          items: { [leg.commodity]: leg.quantity },
        },
      };
    case 'sell-outside':
      return {
        ok: true,
        name: 'world.trade',
        arguments: {
          commodityName: leg.commodity,
          quantity: leg.quantity,
          side: 'sell',
          minCurrencyOut: leg.minCurrencyOut,
        },
      };
    case 'buy-outside':
      return {
        ok: true,
        name: 'world.trade',
        arguments: {
          commodityName: leg.commodity,
          quantity: leg.quantity,
          side: 'buy',
          maxCurrencyIn: leg.maxCurrencyIn,
        },
      };
    case 'buy-counter':
      return {
        ok: true,
        name: 'orders.buy-now',
        arguments: {
          // Mechanical order ID, stable for this leg so a retry reuses the same record.
          id: `order-${digest([intent.id, intent.createdRevision, intent.leg, 'buy-counter']).slice(0, 16)}`,
          // habit-v2: a tolerant leg buys from the counter its guard found (fill), else its own.
          offerId: typeof fill.offerId === 'string' ? fill.offerId : leg.offerId,
          offerRevision: fill.offerRevision,
          quantity: leg.quantity,
        },
      };
    case 'deliver':
      return {
        ok: true,
        name: 'orders.deliver',
        arguments: {
          id: leg.orderId,
          expectedRevision: fill.expectedRevision,
          content: intent.note.length ? intent.note : 'Delivered in person.',
        },
      };
    case 'give':
      return {
        ok: true,
        name: 'world.give',
        arguments: {
          commodityName: leg.commodity,
          quantity: leg.quantity,
          targetAgentId: leg.to,
          ...(intent.note.length ? { note: intent.note } : {}),
        },
      };
    case 'eat':
      return {
        ok: true,
        name: 'world.eat',
        arguments: { commodityName: leg.commodity, quantity: leg.quantity },
      };
    case 'sleep': {
      const until =
        typeof intent.bound[intent.leg]?.exact.until === 'number'
          ? (intent.bound[intent.leg]!.exact.until as number)
          : now;
      return {
        ok: true,
        name: 'world.sleep',
        arguments: { durationSeconds: secondsUntil(until, now) },
      };
    }
    case 'work': {
      const until = intent.bound[intent.leg]?.exact.until;
      const deadline = typeof until === 'number' ? until : now;
      return {
        ok: true,
        name: 'world.work',
        arguments: {
          occupationName: leg.occupationName,
          laborSeconds: secondsUntil(deadline, now),
          ...(leg.enterpriseId === undefined ? {} : { enterpriseId: leg.enterpriseId }),
        },
      };
    }
    case 'study': {
      const until = intent.bound[intent.leg]?.exact.until;
      const deadline = typeof until === 'number' ? until : now;
      return {
        ok: true,
        name: 'world.study',
        arguments: { durationSeconds: secondsUntil(deadline, now) },
      };
    }
    case 'gather': {
      const materials = state.world.materials;
      const source = materials?.extraction?.sources[leg.sourceId];
      if (!materials || !source) return missing('state-drifted', { sourceId: leg.sourceId });
      // The resident wrote the labour time, not a unit count: reserve the units that time can
      // actually earn, never more than the source has left (between 1 and 100 per command).
      const perUnit = Math.max(1, source.workMs);
      const quantity = Math.max(
        1,
        Math.min(100, source.remaining, Math.floor((leg.forSeconds * 1000) / perUnit) || 1),
      );
      return {
        ok: true,
        name: 'production.gather',
        arguments: {
          sourceId: leg.sourceId,
          quantity,
          forSeconds: leg.forSeconds,
          ...(leg.stockId === undefined ? {} : { stockId: leg.stockId }),
          ...(fill.expectedRevision === undefined
            ? {}
            : { expectedRevision: fill.expectedRevision }),
          ...(fill.sourceRevision === undefined ? {} : { sourceRevision: fill.sourceRevision }),
        },
      };
    }
    case 'produce':
      return {
        ok: true,
        name: 'production.start',
        arguments: {
          id: leg.productionId,
          expectedRevision: fill.expectedRevision,
          until: fill.until,
        },
      };
  }
}

/** What Wave 2 context shows about the body; absent without a policy or an intent. */
export function bodyContext(state: OpenSocietyState, actorId: string) {
  if (state.body === undefined) return undefined;
  const resident = state.residents[actorId];
  const intent = resident?.body?.intent;
  if (resident === undefined) return undefined;
  const view = residentActivityStage(state, actorId);
  const nextAt = intent === undefined ? undefined : nextBodyActionAt(state, actorId, intent);
  return {
    intent:
      intent === undefined
        ? null
        : {
            id: intent.id,
            origin: intent.origin,
            note: intent.note,
            status: intent.status,
            validUntil: intent.validUntil,
            leg: intent.leg,
            step: intent.step,
            legs: intent.legs.length,
            ...(intent.pending === undefined ? {} : { pending: intent.pending.request.name }),
            ...(intent.stop === undefined ? {} : { stop: intent.stop }),
            ...(intent.stopAfterCurrent === undefined
              ? {}
              : { stopAfterCurrent: intent.stopAfterCurrent }),
          },
    stage: view,
    ...(nextAt === undefined ? {} : { nextAt }),
    planWith: 'town body plan',
    stopWith: 'town body stop',
    cancelWith: 'town body cancel',
  };
}

function refused(reason: string, facts: Record<string, unknown>): ValidatedBodyIntent {
  return { ok: false, reason, facts, data: facts };
}
