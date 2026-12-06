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
    if (live !== undefined && live.status === 'running') return;
    if (residentBusyUntil(state, actorId) > now) return;
    if (intent.stopAfterCurrent !== undefined) {
      const next =
        intent.stopAfterCurrent === 'cancel'
          ? finishIntent(intent, 'cancelled', now)
          : finishIntent(intent, 'exited', now);
      commitProgress(
        ports,
        actorId,
        next,
        requestOf(actorId, intent, 'settle', intent.leg, intent.step),
      );
      return;
    }
    if (intent.pending !== undefined) {
      const pending = intent.pending;
      let result: OpenToolResult;
      try {
        result = ports.invoke(
          actorId,
          {
            name: pending.request.name,
            arguments: pending.request.arguments,
            requestId: pending.request.requestId,
          },
          { body: true },
        );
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
      const after = ports.state.residents[actorId]!;
      if (!result.ok) {
        const reason = stopReason(result.error ?? 'refused');
        const stopped = stopIntent(intent, reason, now, {
          error: result.error ?? 'refused',
          step: pending.request.name,
          ...(result.data === undefined ? {} : { data: result.data }),
        });
        commitTerminal(
          ports,
          actorId,
          after,
          stopped,
          pending.request.requestId,
          'stopped',
          reason,
        );
        return;
      }
      const completes = stepCompletesLeg(intent, pending.step, pending.request.name);
      const done = completes && intent.leg + 1 >= intent.legs.length;
      const stage = residentActivityStage(ports.state, actorId);
      const { pending: _pending, ...rest } = intent;
      void _pending;
      const next: BodyIntent = done
        ? finishIntent(intent, 'completed', now)
        : {
            ...rest,
            leg: completes ? intent.leg + 1 : intent.leg,
            step: completes ? 0 : pending.step + 1,
            stage: stage.stage,
            stageSince: stage.stage === intent.stage && !completes ? intent.stageSince : now,
          };
      commitProgress(ports, actorId, next, pending.request.requestId);
      if (done) {
        wake(ports, actorId, ports.state.residents[actorId]!, 'body-completed', now);
        return;
      }
      continue;
    }
    const next = nextBodyStep(state, actorId, intent, policy);
    if (!next.ok) {
      const stopped = stopIntent(intent, next.reason, now, next.facts);
      commitTerminal(
        ports,
        actorId,
        resident,
        stopped,
        requestOf(actorId, intent, 'stop', intent.leg, intent.step),
        'stopped',
        next.reason,
      );
      return;
    }
    if ('done' in next) {
      if (intent.leg + 1 >= intent.legs.length) {
        const completed = finishIntent(intent, 'completed', now);
        commitProgress(
          ports,
          actorId,
          completed,
          requestOf(actorId, intent, 'complete', intent.leg, 0),
        );
        wake(ports, actorId, ports.state.residents[actorId]!, 'body-completed', now);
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

function commitTerminal(
  ports: BodyExecutionPorts,
  actorId: string,
  resident: ResidentRuntimeState,
  intent: BodyIntent,
  requestId: string,
  kind: string,
  reason: BodyStopReason,
): void {
  const now = ports.state.world.clock.now;
  const busyUntil = residentBusyUntil(ports.state, actorId);
  const attention = isAttentionWake(resident.wakeReason)
    ? resident.nextWakeAt
    : Number.POSITIVE_INFINITY;
  const nextWakeAt = Math.min(attention, Math.max(now, busyUntil));
  ports.commit(
    actorId,
    `${requestId}-progress`,
    `body.${kind}`,
    {
      residents: [
        {
          ...resident,
          nextWakeAt,
          wakeReason: `body-stopped:${reason}`,
          body: bodyStateWithIntent(resident.body, intent),
        },
      ],
    },
    { intentId: intent.id, status: intent.status, reason },
  );
}

function wake(
  ports: BodyExecutionPorts,
  actorId: string,
  resident: ResidentRuntimeState,
  reason: string,
  now: number,
): void {
  const busyUntil = residentBusyUntil(ports.state, actorId);
  const attention = isAttentionWake(resident.wakeReason)
    ? resident.nextWakeAt
    : Number.POSITIVE_INFINITY;
  const nextWakeAt = Math.min(attention, Math.max(now, busyUntil));
  ports.commit(
    actorId,
    `body-wake-${digest([actorId, resident.body?.intent?.id ?? '', reason]).slice(0, 24)}`,
    'body.wake',
    { residents: [{ ...resident, nextWakeAt, wakeReason: reason }] },
    { reason },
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
