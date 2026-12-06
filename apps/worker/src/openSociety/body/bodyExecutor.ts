import type { OpenToolRequest, OpenToolResult } from '@aivilization/agent-runtime';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import type { BodyIntent, BodyStartedActivity, BodyStopReason } from './bodyTypes';
import {
  bodyPolicyOf,
  bodyStateWithIntent,
  finishIntent,
  nextBodyStep,
  stopIntent,
  type BodyExecutionPolicy,
} from './bodyContract';
import { residentActivityStage } from './activityStage';
import { residentBusyUntil, isAttentionWake } from '../attention';
import { ToolRefusal } from '../arguments';
import { digest } from '../journal';

/**
 * The runtime services a body executor needs. It is the same ordinary `invoke` a resident uses,
 * marked `{ body: true }` (an own call without a live opportunity); body commits use the same
 * system-commit path as action-plan progress.
 */
export type BodyExecutionPorts = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly invoke: (
    actorId: string,
    request: OpenToolRequest,
    options?: { readonly body?: true },
  ) => OpenToolResult;
  /** A result already in the journal for this request, without invoking it again. */
  readonly receipt: (actorId: string, requestId: string) => OpenToolResult | undefined;
  readonly commit: (
    actorId: string,
    requestId: string,
    capability: string,
    effects: OpenSocietyEffects,
    data: unknown,
  ) => unknown;
};

/**
 * Carry out due body intents for every idle resident, in ID order. The chain is roll-forward:
 * the compiled step is persisted as `pending` before it is invoked, so a crash after `prepared`
 * or after `invoke` replays the exact same request instead of recomputing arguments from a state
 * that already contains the step's effect. Every step is an ordinary resident capability call.
 */
export function runDueBody(ports: BodyExecutionPorts): void {
  if (ports.state.body === undefined) return;
  const policy = bodyPolicyOf(ports.manifest);
  if (policy === undefined) return;
  const ids = Object.keys(ports.state.residents).sort((a, b) => a.localeCompare(b, 'en'));
  for (const actorId of ids) runOne(ports, actorId, policy);
}

function runOne(ports: BodyExecutionPorts, actorId: string, policy: BodyExecutionPolicy): void {
  const limit = policy.body.maxLegs * 4 + 4;
  for (let guard = 0; guard <= limit; guard++) {
    const state = ports.state;
    const resident = state.residents[actorId];
    const intent = resident?.body?.intent;
    if (resident === undefined || intent === undefined || intent.status !== 'active') return;
    const now = state.world.clock.now;
    const live =
      resident.activeTurnId === undefined ? undefined : state.turns[resident.activeTurnId];
    if (intent.pending !== undefined) {
      const pending = intent.pending;
      const receipt = ports.receipt(actorId, pending.request.requestId);
      if (receipt !== undefined) {
        // The step already committed; only its progress is missing. Busy state must not delay this
        // receipt, because that is what leaves a prepared step unacknowledged until an activity ends.
        if (!applyOutcome(ports, actorId, intent, pending, receipt, now)) return;
        continue;
      }
      // The step was prepared but never invoked. Re-check its deadline and terms against the live
      // state before running it; an expired or drifted pending step is handed back, never executed.
      if (now >= intent.validUntil) {
        const stopped = stopIntent(intent, 'expired', now, {
          validUntil: intent.validUntil,
          pending: pending.request.name,
          requestId: pending.request.requestId,
        });
        commitFinal(ports, actorId, stopped, pending.request.requestId, 'stopped', 'expired', now);
        return;
      }
      const checked = nextBodyStep(state, actorId, intent, policy);
      if (!checked.ok) {
        const stopped = stopIntent(intent, checked.reason, now, checked.facts);
        commitFinal(
          ports,
          actorId,
          stopped,
          pending.request.requestId,
          'stopped',
          checked.reason,
          now,
        );
        return;
      }
      if ('done' in checked || !sameRequest(checked.plan, pending)) {
        const reason = 'terms-changed' as const;
        const stopped = stopIntent(intent, reason, now, {
          step: pending.request.name,
          pending: pending.request.arguments,
          recomputed: 'done' in checked ? null : checked.plan.arguments,
        });
        commitFinal(ports, actorId, stopped, pending.request.requestId, 'stopped', reason, now);
        return;
      }
      if (live !== undefined && live.status === 'running') return;
      if (residentBusyUntil(state, actorId) > now) return;
      let result: OpenToolResult;
      try {
        result = invokeBody(ports, actorId, pending);
      } catch (error) {
        if (!(error instanceof ToolRefusal)) throw error;
        result = {
          ok: false,
          error: error.reason,
          revision: state.revision,
          simulationTime: now,
          ...(error.data === undefined ? {} : { data: error.data }),
        };
      }
      if (!applyOutcome(ports, actorId, intent, pending, result, now)) return;
      continue;
    }
    if (live !== undefined && live.status === 'running') return;
    if (residentBusyUntil(state, actorId) > now) return;
    if (intent.stopAfterCurrent !== undefined) {
      const status = intent.stopAfterCurrent === 'cancel' ? 'cancelled' : 'exited';
      const next = finishIntent(intent, status, now);
      commitFinal(
        ports,
        actorId,
        next,
        requestOf(actorId, intent, status, intent.leg, intent.step),
        status,
        status,
        now,
      );
      return;
    }
    const next = nextBodyStep(state, actorId, intent, policy);
    if (!next.ok) {
      const stopped = stopIntent(intent, next.reason, now, next.facts);
      commitFinal(
        ports,
        actorId,
        stopped,
        requestOf(actorId, intent, 'stop', intent.leg, intent.step),
        'stopped',
        next.reason,
        now,
      );
      return;
    }
    if ('done' in next) {
      if (intent.leg + 1 >= intent.legs.length) {
        const completed = finishIntent(intent, 'completed', now);
        commitFinal(
          ports,
          actorId,
          completed,
          requestOf(actorId, intent, 'complete', intent.leg, 0),
          'completed',
          'completed',
          now,
        );
        return;
      }
      // The leg is already satisfied (for example a `go` whose destination is here). Advance in
      // memory; a restart simply recomputes the same no-op.
      const advanced: BodyIntent = { ...intent, leg: intent.leg + 1, step: 0 };
      commitProgress(
        ports,
        actorId,
        advanced,
        requestOf(actorId, intent, 'advance', intent.leg, intent.step),
      );
      continue;
    }
    const plan = next.plan;
    const requestId = requestOf(actorId, intent, 'step', plan.leg, plan.step);
    const prepared: BodyIntent = {
      ...intent,
      stage: plan.stage,
      stageSince: intent.stage === plan.stage ? intent.stageSince : now,
      pending: {
        leg: plan.leg,
        step: plan.step,
        request: { name: plan.name, arguments: plan.arguments, requestId },
      },
    };
    const current = ports.state.residents[actorId]!;
    ports.commit(
      actorId,
      `${requestId}-prepared`,
      'body.prepared',
      { residents: [{ ...current, body: bodyStateWithIntent(current.body, prepared) }] },
      { intentId: intent.id, leg: plan.leg, step: plan.step, request: plan.name, requestId },
    );
  }
}

function invokeBody(
  ports: BodyExecutionPorts,
  actorId: string,
  pending: NonNullable<BodyIntent['pending']>,
): OpenToolResult {
  return ports.invoke(
    actorId,
    {
      name: pending.request.name,
      arguments: pending.request.arguments,
      requestId: pending.request.requestId,
    },
    { body: true },
  );
}

function sameRequest(
  plan: { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> },
  pending: NonNullable<BodyIntent['pending']>,
): boolean {
  return (
    plan.name === pending.request.name &&
    stable(plan.arguments) === stable(pending.request.arguments)
  );
}

/** Record the outcome of one invoked step; returns false when the chain reached a terminal state. */
function applyOutcome(
  ports: BodyExecutionPorts,
  actorId: string,
  intent: BodyIntent,
  pending: NonNullable<BodyIntent['pending']>,
  result: OpenToolResult,
  now: number,
): boolean {
  // A post-action immediate signal may already have stopped this intent (for example eating the
  // last apple triggers `food-out`). Never overwrite that terminal decision with the pre-invoke
  // active copy; keep it and only attach the activity provenance the signal could not know.
  const latest = ports.state.residents[actorId]?.body?.intent;
  if (
    latest !== undefined &&
    latest.id === intent.id &&
    latest.createdRevision === intent.createdRevision &&
    latest.status !== 'active'
  ) {
    const started = startedFrom(ports.state, actorId, pending, now);
    const preserved: BodyIntent = {
      ...latest,
      ...(latest.started === undefined && started !== undefined ? { started } : {}),
    };
    commitProgress(ports, actorId, preserved, pending.request.requestId);
    return false;
  }
  if (!result.ok) {
    const reason = stopReason(result.error ?? 'refused');
    const stopped = stopIntent(intent, reason, now, {
      error: result.error ?? 'refused',
      step: pending.request.name,
      ...(result.data === undefined ? {} : { data: result.data }),
    });
    commitFinal(ports, actorId, stopped, pending.request.requestId, 'stopped', reason, now);
    return false;
  }
  const completes = stepCompletesLeg(intent, pending.step, pending.request.name);
  const done = completes && intent.leg + 1 >= intent.legs.length;
  const stage = residentActivityStage(ports.state, actorId);
  const { pending: _pending, started: _started, ...rest } = intent;
  void _pending;
  void _started;
  const started = startedFrom(ports.state, actorId, pending, now);
  const completedBase = finishIntent(intent, 'completed', now);
  const { started: _completedStarted, ...completedRest } = completedBase;
  void _completedStarted;
  const next: BodyIntent = done
    ? { ...completedRest, ...(started === undefined ? {} : { started }) }
    : {
        ...rest,
        ...(started === undefined ? {} : { started }),
        leg: completes ? intent.leg + 1 : intent.leg,
        step: completes ? 0 : pending.step + 1,
        stage: stage.stage,
        stageSince: stage.stage === intent.stage && !completes ? intent.stageSince : now,
      };
  if (done) {
    commitFinal(ports, actorId, next, pending.request.requestId, 'completed', 'completed', now);
    return false;
  }
  commitProgress(ports, actorId, next, pending.request.requestId);
  return true;
}

/** The activity or reservation this step actually started, from the post-commit world state. */
function startedFrom(
  state: OpenSocietyState,
  actorId: string,
  pending: NonNullable<BodyIntent['pending']>,
  now: number,
): BodyStartedActivity | undefined {
  const ride = state.world.publicTransit?.rides[actorId];
  if (ride !== undefined && ride.departureAt > now)
    return {
      kind: 'ride',
      command: pending.request.name,
      startedAt: ride.departureAt,
      until: ride.arrivesAt,
      fromStopId: ride.fromStopId,
      toStopId: ride.toStopId,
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
  if (rest !== undefined && rest.status === 'active' && rest.until > now)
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
  if (study !== undefined && study.status === 'active' && study.until > now)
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
    privateSession.until > now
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
  if (publicSession !== undefined && publicSession.status === 'active' && publicSession.until > now)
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

const stable = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort((a, b) => a.localeCompare(b, 'en'))
    .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
    .join(',')}}`;
};

const requestOf = (
  actorId: string,
  intent: BodyIntent,
  kind: string,
  leg: number,
  step: number,
): string =>
  `body-${digest([actorId, intent.id, intent.createdRevision, leg, step, kind]).slice(0, 32)}`;

function stepCompletesLeg(intent: BodyIntent, step: number, name: string): boolean {
  const leg = intent.legs[intent.leg];
  if (leg === undefined) return true;
  if (leg.kind === 'raw' && name === 'world.move') return false;
  if (leg.kind !== 'go') return true;
  if (name === 'transit.ride') return false;
  if (name === 'world.move') {
    // A normal walk/ride leg stays open until the arrival is reached, so `body.stop` can still
    // take effect on the way. The `ifUnavailable: 'walk'` fallback is the exception: it replaces
    // the ride itself and completes the leg when that walk is issued.
    const bound = intent.bound[intent.leg];
    if (bound === null || bound === undefined) return false;
    return step !== 2 && step !== 0;
  }
  return true;
}

function stopReason(error: string): BodyStopReason {
  if (error.includes('transit-departures-full')) return 'seats-full';
  if (error.includes('transit-service-suspended')) return 'service-suspended';
  if (error.includes('transit-ride-already-booked')) return 'state-drifted';
  if (error.includes('transit-no-route') || error.includes('transit-unknown-stop'))
    return 'route-unavailable';
  if (
    error.includes('transit-fare-unaffordable') ||
    error.includes('insufficient') ||
    error.includes('not-enough') ||
    error.includes('balance')
  )
    return 'insufficient-funds';
  if (
    error.includes('no-own-stock') ||
    error.includes('out-of-stock') ||
    error.includes('holds-these')
  )
    return 'out-of-stock';
  if (
    error.includes('price') ||
    error.includes('min-currency-out') ||
    error.includes('max-currency-in') ||
    error.includes('maxCurrencyIn') ||
    error.includes('minCurrencyOut')
  )
    return 'price-out-of-bounds';
  if (error.includes('revision') || error.includes('not-control') || error.includes('master'))
    return 'terms-changed';
  if (error.includes('busy') || error.includes('location')) return 'state-drifted';
  return `refused:${error}`;
}

function commitProgress(
  ports: BodyExecutionPorts,
  actorId: string,
  intent: BodyIntent,
  requestId: string,
): void {
  const resident = ports.state.residents[actorId]!;
  ports.commit(
    actorId,
    `${requestId}-progress`,
    'body.progressed',
    { residents: [{ ...resident, body: bodyStateWithIntent(resident.body, intent) }] },
    {
      intentId: intent.id,
      leg: intent.leg,
      step: intent.step,
      status: intent.status,
      stage: intent.stage,
    },
  );
}

/**
 * One terminal commit: the final intent state and the wake it owes are persisted together, under a
 * request id derived from the intent generation, so a crash cannot lose the wake and reusing a
 * resident-chosen intent id cannot collide.
 */
function commitFinal(
  ports: BodyExecutionPorts,
  actorId: string,
  intent: BodyIntent,
  requestId: string,
  kind: 'completed' | 'stopped' | 'cancelled' | 'exited',
  reason: BodyStopReason | 'completed' | 'cancelled' | 'exited',
  now: number,
): void {
  const resident = ports.state.residents[actorId]!;
  const busyUntil = residentBusyUntil(ports.state, actorId);
  const attention = isAttentionWake(resident.wakeReason)
    ? resident.nextWakeAt
    : Number.POSITIVE_INFINITY;
  const nextWakeAt = Math.min(attention, Math.max(now, busyUntil));
  const wakeReason = kind === 'completed' ? 'body-completed' : `body-stopped:${reason}`;
  ports.commit(
    actorId,
    `${requestId}-final`,
    `body.${kind}`,
    {
      residents: [
        {
          ...resident,
          nextWakeAt,
          wakeReason,
          body: bodyStateWithIntent(resident.body, intent),
        },
      ],
    },
    { intentId: intent.id, status: intent.status, reason },
  );
}

/**
 * resident-body-v1: with an active intent, the end of an activity wakes nobody by itself (the
 * chain continues or stops on its own). Without a body policy this is always false.
 */
export function suppressActivityCompletedWake(state: OpenSocietyState, actorId: string): boolean {
  if (state.body === undefined) return false;
  return state.residents[actorId]?.body?.intent?.status === 'active';
}
