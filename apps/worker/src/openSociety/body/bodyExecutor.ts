import { isAgentOnOutwork, isResidentPresent } from '@aivilization/world';
import type { OpenToolRequest, OpenToolResult } from '@aivilization/agent-runtime';
import type {
  OpenSocietyEffects,
  OpenSocietyManifest,
  OpenSocietyState,
  ResidentRuntimeState,
} from '../types';
import type { BodyIntent, BodyStopReason } from './bodyTypes';
import {
  bodyPolicyOf,
  bodyStateWithIntent,
  startedFrom,
  finishIntent,
  nextBodyStep,
  stopIntent,
  type BodyExecutionPolicy,
} from './bodyContract';
import { residentActivityStage } from './activityStage';
import { residentBusyUntil, isAttentionWake } from '../attention';
import { ToolRefusal } from '../arguments';
import { digest } from '../journal';
import { bookedCityRide } from './cityLines';
import { handBackHabit, isHabitExceptionReason } from '../routines/habitHandback';

/**
 * The runtime services a body executor needs. It is the same ordinary `invoke` a resident uses,
 * marked `{ body: true }` (an own call without a live opportunity); body commits use the same
 * system-commit path as action-plan progress.
 */
type BodyExecutionPorts = {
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
  /**
   * `scale-engine-v3` E6: visit only the residents with an active intent, in ID order (the same
   * residents and order the full scan acts on). Absent, every resident is scanned.
   */
  readonly visitDue?: (run: (actorId: string) => void) => void;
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
  if (ports.visitDue !== undefined) {
    ports.visitDue((actorId) => runOne(ports, actorId, policy));
    return;
  }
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
    if (isAgentOnOutwork(state.world, actorId) || !isResidentPresent(state.world, actorId)) return;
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
      // A bus of the town's lines is booked: the body waits at the stop until it leaves.
      if (bookedCityRide(state.world, actorId) !== undefined) return;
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
    // A bus of the town's lines is booked: the body waits at the stop until it leaves.
    if (bookedCityRide(state.world, actorId) !== undefined) return;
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
  // last apple triggers `food-out`). The invoke commit already persisted the terminal intent and
  // its complete `started` provenance; appending another progress commit would make the normal and
  // crash-recovery paths end at different revisions, so simply stop here.
  const latest = ports.state.residents[actorId]?.body?.intent;
  if (
    latest !== undefined &&
    latest.id === intent.id &&
    latest.createdRevision === intent.createdRevision &&
    latest.status !== 'active'
  )
    return false;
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
  if (leg.kind !== 'go') return true;
  // A bus booking (town transit, or the town's bus lines through feature.invoke) is waited for.
  if (name === 'transit.ride' || name === 'feature.invoke') return false;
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
  if (error.includes('ebike-unavailable') || error.includes('ebike-not-owned'))
    return 'ebike-unavailable';
  if (error.includes('transit-departures-full') || error.includes('transit:departure-full'))
    return 'seats-full';
  if (error.includes('transit:rider-not-at-stop') || error.includes('transit:ride-already-booked'))
    return 'state-drifted';
  if (
    error.includes('transit:unknown-line') ||
    error.includes('transit:rider-not-at-line-end') ||
    error.includes('transit:line-end-not-a-district')
  )
    return 'route-unavailable';
  if (error.includes('transit-service-suspended')) return 'service-suspended';
  if (error.includes('transit-ride-already-booked')) return 'state-drifted';
  if (error.includes('transit-no-route') || error.includes('transit-unknown-stop'))
    return 'route-unavailable';
  if (
    error.includes('transit-fare-unaffordable') ||
    error.includes('transit:fare-unaffordable') ||
    error.includes('insufficient') ||
    error.includes('not-enough') ||
    error.includes('balance')
  )
    return 'insufficient-funds';
  if (
    error.includes('no-own-stock') ||
    error.includes('out-of-stock') ||
    error.includes('counter-shelf-empty') ||
    error.includes('holds-these')
  )
    return 'out-of-stock';
  if (error.includes('offer-unavailable-or-revised')) return 'state-drifted';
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
  // What was done last (`go`: they arrived, `sleep`: they woke) is what tells the resident why.
  const wakeReason =
    kind === 'completed' ? `body-completed:${intent.legs.at(-1)!.kind}` : `body-stopped:${reason}`;
  let nextResident: ResidentRuntimeState = {
    ...resident,
    nextWakeAt,
    wakeReason,
    body: bodyStateWithIntent(resident.body, intent),
  };
  // habit-v3: a buy habit stopped by a counter's price, shelf or the account balance does not wait
  // for the next checkpoint or the end of an activity. The stop, its facts and an immediate wake
  // are one durable commit, so the resident decides whether to change the habit or act otherwise.
  const stoppedLeg = intent.legs[intent.leg];
  const routineOrigin = intent.origin.kind === 'routine' ? intent.origin : undefined;
  if (
    kind === 'stopped' &&
    routineOrigin !== undefined &&
    ports.state.habitTerms !== undefined &&
    ports.state.interrupts !== undefined &&
    isHabitExceptionReason(reason) &&
    stoppedLeg?.kind === 'buy-counter'
  ) {
    const exact = intent.bound[intent.leg]?.exact ?? {};
    const good = typeof exact.commodity === 'string' ? exact.commodity : undefined;
    nextResident = handBackHabit(nextResident, ports.state.interrupts, ports.manifest, {
      routineId: routineOrigin.routineId,
      occurrence: routineOrigin.occurrence,
      reason,
      at: now,
      activeTurn: resident.wakeReason === 'turn-active',
      ...(good === undefined ? {} : { good }),
      ...(stoppedLeg.supplierId === undefined ? {} : { supplierId: stoppedLeg.supplierId }),
      facts: intent.stop?.facts ?? {},
    });
  }
  ports.commit(
    actorId,
    `${requestId}-final`,
    `body.${kind}`,
    { residents: [nextResident] },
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
