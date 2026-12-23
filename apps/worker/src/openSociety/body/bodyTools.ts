import { refusal } from '@aivilization/sim-core';
import type { OpenToolRequest, OpenToolResult } from '@aivilization/agent-runtime';
import { ToolRefusal, booleanArg, stringArg } from '../arguments';
import type { ToolExecution } from '../informationTools';
import type { OpenSocietyManifest, OpenSocietyState, ResidentRuntimeState } from '../types';
import type { BodyIntent } from './bodyTypes';
import {
  bodyPolicyOf,
  bodyStateWithIntent,
  bodyContext,
  finishIntent,
  afterCurrent,
  submitBodyIntent,
} from './bodyContract';
import { validateBodyIntent, type BodyIntentInput } from './bodyIntent';
import { residentActivityStage } from './activityStage';
import {
  bodyPlanningLocation,
  chooseTransitPair,
  ebikeMsBetween,
  walkMsBetween,
} from './bodyRoute';
import { residentBusyUntil } from '../attention';
import { digest } from '../journal';
import { withTimeLabels } from '../readableTime';
import { nextCheckpointAt } from '../interrupts/checkpoints';
import { bookedCityRide, CITY_RIDE_REASON } from './cityLines';

/**
 * The body command adapter (`resident-body-v1`). Each command is only an ordinary resident call:
 * `body.plan` records the intent, `body.preview` reads, `body.status` reads, and `body.stop`
 * issues the existing stop commands under the resident's own identity with request IDs derived
 * from this call, so a retried stop has no second effect.
 */
const bodyInput = (args: Readonly<Record<string, unknown>>): BodyIntentInput => {
  const id = args.id === undefined ? undefined : stringArg(args, 'id');
  const validUntil = args.validUntil;
  if (typeof validUntil !== 'number' && typeof validUntil !== 'string')
    throw new ToolRefusal('invalid-time:validUntil');
  return {
    note: stringArg(args, 'note'),
    validUntil,
    legs: Array.isArray(args.legs) ? args.legs : [],
    ...(id === undefined ? {} : { id }),
    ...(args.replace === undefined ? {} : { replace: booleanArg(args, 'replace') }),
  };
};

const bodyClock = (manifest: OpenSocietyManifest) => ({
  ...(manifest.policy.wakeGrid === undefined
    ? {}
    : { wakeGridQuantumMs: manifest.policy.wakeGrid.quantumMs }),
  ...(manifest.rhythm === undefined ? {} : { dayLengthMs: manifest.rhythm.dayLengthMs }),
});

/**
 * `body.preview` / `body.status` in a readable-time town: `Day N · HH:MM` siblings and T2's next
 * checkpoint, so a hand-back time is not a bare millisecond. Non-readable towns get the same
 * object as before, byte for byte.
 */
function readableBodyTimes(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  data: unknown,
): unknown {
  if (state.readableTime === undefined || data === null || typeof data !== 'object') return data;
  const next = nextCheckpointAt(state, actorId, state.world.clock.now, bodyClock(manifest));
  const withNext =
    next === undefined || Array.isArray(data) ? data : { ...data, nextCheckpointAt: next };
  return withTimeLabels(
    withNext,
    ['nextCheckpointAt', 'nextAt', 'intent.validUntil', 'intent.stop.at'],
    manifest.rhythm?.dayLengthMs,
  );
}

const ownRest = (state: OpenSocietyState, actorId: string) => {
  const id = state.world.residentRest?.activeByActor[actorId];
  const session = id === undefined ? undefined : state.world.residentRest?.sessions[id];
  return id !== undefined && session?.actorId === actorId
    ? { id, expectedRevision: session.revision }
    : undefined;
};
const ownStudy = (state: OpenSocietyState, actorId: string) => {
  const id = state.world.residentStudy?.process.activeByActor[actorId];
  const session = id === undefined ? undefined : state.world.residentStudy?.process.sessions[id];
  return id !== undefined && session?.actorId === actorId
    ? { id, expectedRevision: session.revision }
    : undefined;
};
const ownLabor = (state: OpenSocietyState, actorId: string) => {
  const privateId = state.world.residentLabor?.process.activeByActor[actorId];
  const resident =
    privateId === undefined ? undefined : state.world.residentLabor?.process.sessions[privateId];
  if (resident !== undefined && resident.actorId === actorId)
    return { id: resident.id, expectedRevision: resident.revision };
  const publicId = state.world.publicLabor?.process.activeByActor[actorId];
  const publicWork =
    publicId === undefined ? undefined : state.world.publicLabor?.process.sessions[publicId];
  return publicWork !== undefined && publicWork.actorId === actorId
    ? { id: publicWork.id, expectedRevision: publicWork.revision }
    : undefined;
};

type BodyInvoke = (actorId: string, request: OpenToolRequest) => OpenToolResult;

export function executeBodyTool(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  requestId: string,
  invoke?: BodyInvoke,
): ToolExecution {
  if (state.body === undefined) throw new ToolRefusal('body-not-enabled');
  const resident = state.residents[actorId]!;
  const policy = bodyPolicyOf(manifest)!;
  const now = state.world.clock.now;
  if (name === 'body.plan') {
    const submitted = submitBodyIntent(state, actorId, bodyInput(args), policy, requestId, {
      residents: manifest.residents,
    });
    if (!submitted.ok) throw new ToolRefusal(submitted.reason, submitted.data ?? submitted.facts);
    return {
      data: {
        intent: submitted.intent,
        // body-input-v2 N5: what was rewritten in what you wrote (shape only, never a term).
        ...(submitted.normalized === undefined ? {} : { normalized: submitted.normalized }),
      },
      effects: {
        residents: [{ ...resident, body: bodyStateWithIntent(resident.body, submitted.intent) }],
      },
    };
  }
  const intent = resident.body?.intent;
  if (intent === undefined || intent.status === 'cancelled' || intent.status === 'exited')
    throw new ToolRefusal(refusal('no-active-intent'));
  if (name !== 'body.stop') throw new ToolRefusal(`unknown-body-command:${name}`);
  if (invoke === undefined) throw new ToolRefusal('body-stop-not-bound');
  return bodyStop(state, actorId, requestId, intent, resident, invoke);
}

function bodyStop(
  state: OpenSocietyState,
  actorId: string,
  requestId: string,
  intent: BodyIntent,
  resident: ResidentRuntimeState,
  invoke: BodyInvoke,
): ToolExecution {
  const now = state.world.clock.now;
  const stopped = (kind: string): ToolExecution => {
    const next = finishIntent(intent, 'exited', now);
    return {
      data: { intent: next, stopped: kind },
      effects: { residents: [{ ...resident, body: bodyStateWithIntent(resident.body, next) }] },
    };
  };
  const afterArrival = (kind: string): ToolExecution => {
    const next = afterCurrent(intent, 'exit');
    return {
      data: { intent: next, stopped: kind },
      effects: { residents: [{ ...resident, body: bodyStateWithIntent(resident.body, next) }] },
    };
  };
  const ride = state.world.publicTransit?.rides[actorId];
  const journey = state.world.transitByAgent?.[actorId];
  const restId = state.world.residentRest?.activeByActor[actorId];
  const restSession = restId === undefined ? undefined : state.world.residentRest?.sessions[restId];
  const studyId = state.world.residentStudy?.process.activeByActor[actorId];
  const studySession =
    studyId === undefined ? undefined : state.world.residentStudy?.process.sessions[studyId];
  const privateId = state.world.residentLabor?.process.activeByActor[actorId];
  const privateSession =
    privateId === undefined ? undefined : state.world.residentLabor?.process.sessions[privateId];
  const publicId = state.world.publicLabor?.process.activeByActor[actorId];
  const publicSession =
    publicId === undefined ? undefined : state.world.publicLabor?.process.sessions[publicId];
  const started = intent.started;
  const other = (): ToolExecution => ({
    data: {
      intent,
      stopped: 'other-activity',
    },
    effects: {},
  });
  if (started === undefined) {
    const running =
      ride !== undefined ||
      journey !== undefined ||
      restSession !== undefined ||
      studySession !== undefined ||
      privateSession !== undefined ||
      publicSession !== undefined;
    return running ? other() : stopped('idle');
  }
  if (started.kind === 'ride') {
    if (started.bookingId === undefined) return other();
    const cityRide = bookedCityRide(state.world, actorId);
    if (cityRide !== undefined && cityRide.id === started.bookingId)
      return afterArrival('waiting-transit');
    if (ride === undefined) {
      if (
        journey !== undefined &&
        (journey.reason === 'public-transit' || journey.reason === CITY_RIDE_REASON) &&
        journey.fromLocationId === started.fromStopId &&
        journey.toLocationId === started.toStopId &&
        (journey.arrivesAt === started.until || journey.reason === CITY_RIDE_REASON)
      )
        return afterArrival('riding');
      return stopped('idle');
    }
    if (ride.id !== started.bookingId) return other();
    if (state.world.publicTransit?.policy.rideCancellation === undefined)
      return afterArrival('waiting-transit');
    const result = invokeStop(invoke, actorId, 'transit.cancel', {}, requestId, 'transit-cancel');
    if (!result.ok) throw new ToolRefusal(`stop-refused:${result.error ?? 'transit-cancel'}`);
    return stopped('waiting-transit');
  }
  if (started.kind === 'move') {
    if (journey === undefined) return stopped('idle');
    if (
      journey.reason === 'public-transit' ||
      journey.reason === CITY_RIDE_REASON ||
      journey.departedAt !== started.startedAt ||
      journey.arrivesAt !== started.until ||
      journey.toLocationId !== started.toStopId
    )
      return other();
    return afterArrival('walking');
  }
  if (started.kind === 'rest') {
    if (restSession === undefined) return stopped('idle');
    if (
      started.id !== undefined
        ? restSession.id !== started.id
        : restSession.startedAt !== started.startedAt || restSession.until !== started.until
    )
      return other();
    const rest = ownRest(state, actorId)!;
    const result = invokeStop(invoke, actorId, 'world.stop_rest', rest, requestId, 'stop-rest');
    if (!result.ok) throw new ToolRefusal(`stop-refused:${result.error ?? 'stop-rest'}`);
    return stopped('sleeping');
  }
  if (started.kind === 'study') {
    if (studySession === undefined) return stopped('idle');
    if (
      started.id !== undefined
        ? studySession.id !== started.id
        : studySession.startedAt !== started.startedAt || studySession.until !== started.until
    )
      return other();
    const study = ownStudy(state, actorId)!;
    const result = invokeStop(invoke, actorId, 'world.stop_study', study, requestId, 'stop-study');
    if (!result.ok) throw new ToolRefusal(`stop-refused:${result.error ?? 'stop-study'}`);
    return stopped('studying');
  }
  if (started.kind === 'work') {
    const session = privateSession ?? publicSession;
    if (session === undefined) return stopped('idle');
    if (
      started.id !== undefined
        ? session.id !== started.id
        : session.startedAt !== started.startedAt || session.until !== started.until
    )
      return other();
    const labor = ownLabor(state, actorId)!;
    const result = invokeStop(invoke, actorId, 'world.stop_work', labor, requestId, 'stop-work');
    if (!result.ok) throw new ToolRefusal(`stop-refused:${result.error ?? 'stop-work'}`);
    return stopped('working');
  }
  return stopped('idle');
}

/**
 * A stop command is issued through the same ordinary `invoke` the resident uses, with a request
 * ID derived deterministically from this `body.stop` call, so retrying it has no second effect.
 */
function invokeStop(
  invoke: BodyInvoke,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  requestId: string,
  suffix: string,
): OpenToolResult {
  return invoke(actorId, {
    name,
    arguments: args,
    requestId: `${requestId}-${digest([actorId, suffix]).slice(0, 16)}`,
  });
}
