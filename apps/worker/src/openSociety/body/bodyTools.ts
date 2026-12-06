import type { OpenToolRequest, OpenToolResult } from '@aivilization/agent-runtime';
import { ToolRefusal, booleanArg, stringArg } from '../arguments';
import type { ToolExecution } from '../informationTools';
import type { OpenSocietyManifest, OpenSocietyState, ResidentRuntimeState } from '../types';
import type { BodyIntent, BodyStartedActivity } from './bodyTypes';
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
import { chooseTransitPair, walkMsBetween } from './bodyRoute';
import { residentBusyUntil } from '../attention';
import { digest } from '../journal';
import { withTimeLabels } from '../readableTime';
import { nextCheckpointAt } from '../interrupts/checkpoints';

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
const ownProduction = (state: OpenSocietyState, actorId: string) => {
  const found = Object.values(state.world.materials?.productions ?? {}).find(
    (job) => job.status === 'open' && job.session?.actorId === actorId,
  );
  return found === undefined ? undefined : { id: found.id, expectedRevision: found.revision };
};

export type BodyInvoke = (actorId: string, request: OpenToolRequest) => OpenToolResult;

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
    const submitted = submitBodyIntent(state, actorId, bodyInput(args), policy, requestId);
    if (!submitted.ok) throw new ToolRefusal(submitted.reason, submitted.data ?? submitted.facts);
    return {
      data: {
        intent: submitted.intent,
        runs: 'Legs run as your own ordinary commands, one at a time, without waking you; you are woken when the chain completes or stops, and every changed term is handed back.',
      },
      effects: {
        residents: [{ ...resident, body: bodyStateWithIntent(resident.body, submitted.intent) }],
      },
    };
  }
  if (name === 'body.preview') {
    const submitted = validateBodyIntent(
      state,
      actorId,
      bodyInput(args),
      policy.body,
      policy.dayLengthMs,
      requestId,
    );
    if (!submitted.ok)
      return {
        data: {
          valid: false,
          reason: submitted.reason,
          facts: submitted.data ?? submitted.facts,
        },
        effects: {},
      };
    return {
      data: readableBodyTimes(state, manifest, actorId, preview(state, actorId, submitted.intent)),
      effects: {},
    };
  }
  if (name === 'body.status')
    return {
      data: readableBodyTimes(
        state,
        manifest,
        actorId,
        bodyContext(state, actorId) ?? {
          intent: null,
          stage: residentActivityStage(state, actorId),
        },
      ),
      effects: {},
    };
  const intent = resident.body?.intent;
  if (intent === undefined || intent.status === 'cancelled' || intent.status === 'exited')
    throw new ToolRefusal('no-active-intent');
  if (name === 'body.cancel') {
    if (intent.status !== 'active') throw new ToolRefusal('no-active-intent');
    const busy = residentBusyUntil(state, actorId) > now;
    const next = busy ? afterCurrent(intent, 'cancel') : finishIntent(intent, 'cancelled', now);
    return {
      data: {
        intent: next,
        note: busy
          ? 'You finish what you are already doing and then stop; nothing else is cancelled.'
          : 'Your remaining legs are cancelled.',
      },
      effects: { residents: [{ ...resident, body: bodyStateWithIntent(resident.body, next) }] },
    };
  }
  if (name !== 'body.stop') throw new ToolRefusal(`unknown-body-command:${name}`);
  if (invoke === undefined) throw new ToolRefusal('body-stop-not-bound');
  return bodyStop(state, actorId, requestId, intent, resident, invoke);
}

/** Preview compiles the same terms and routes without committing anything. */
function preview(state: OpenSocietyState, actorId: string, intent: BodyIntent) {
  const now = state.world.clock.now;
  const here = state.world.agents[actorId]?.locationId ?? '';
  const legs = intent.legs.map((leg, index) => {
    const bound = intent.bound[index];
    if (leg.kind !== 'go')
      return {
        leg: index,
        kind: leg.kind,
        bound,
        steps: [{ command: leg.kind }],
      };
    if (bound === null) {
      const ms = walkMsBetween(state.world, here, leg.to) ?? null;
      return {
        leg: index,
        kind: leg.kind,
        mode: 'walk',
        to: leg.to,
        walkMs: ms,
        steps: [{ command: 'world.move', targetLocationId: leg.to }],
      };
    }
    const pair = chooseTransitPair(state, actorId, leg.to, now);
    return {
      leg: index,
      kind: leg.kind,
      mode: 'transit',
      bound,
      to: leg.to,
      ...('ok' in pair
        ? { refusal: pair.reason, facts: pair.facts }
        : {
            fromStopId: pair.fromStopId,
            toStopId: pair.toStopId,
            fare: pair.fare,
            walkToStopMs: pair.walkToStopMs,
            rideMs: pair.rideMs,
            walkFromStopMs: pair.walkFromStopMs,
            estimatedMs: pair.walkToStopMs + pair.rideMs + pair.walkFromStopMs,
          }),
      steps: [
        { command: 'world.move', targetLocationId: 'fromStopId' },
        { command: 'transit.ride', toStopId: 'toStopId' },
        { command: 'world.move', targetLocationId: leg.to },
      ],
    };
  });
  return {
    valid: true,
    intent: {
      id: intent.id,
      validUntil: intent.validUntil,
      legs: intent.legs.length,
      note: intent.note,
    },
    legs,
    note: 'Nothing is committed by a preview.',
  };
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
  const stopped = (kind: string, note: string): ToolExecution => {
    const next = finishIntent(intent, 'exited', now);
    return {
      data: { intent: next, stopped: kind, note },
      effects: { residents: [{ ...resident, body: bodyStateWithIntent(resident.body, next) }] },
    };
  };
  const afterArrival = (kind: string, note: string): ToolExecution => {
    const next = afterCurrent(intent, 'exit');
    return {
      data: { intent: next, stopped: kind, note },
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
  const production = ownProduction(state, actorId);
  const productionJob =
    production === undefined ? undefined : state.world.materials?.productions[production.id];
  const leg = intent.legs[intent.leg];
  const bound = intent.bound[intent.leg] ?? null;
  const boundStop = (key: string) =>
    typeof bound?.exact[key] === 'string' ? bound.exact[key] : undefined;
  // Old progress rows written before `started` existed can still attribute their own booking/activity
  // from the current leg and the activity's start boundary. This is a compatibility path, not the
  // normal identity match used for new intents.
  const legacy = (): BodyStartedActivity | undefined => {
    // A freshly submitted intent has executed no step and owns nothing. Never infer an external
    // booking or activity from a leg it has not run yet.
    const executed =
      intent.pending !== undefined ||
      intent.step > 0 ||
      intent.leg > 0 ||
      intent.stage !== 'leaving';
    if (!executed) return undefined;
    if (leg?.kind === 'go' && ride !== undefined) {
      if (
        boundStop('fromStopId') === ride.fromStopId &&
        boundStop('toStopId') === ride.toStopId &&
        ride.departureAt >= intent.createdAt
      )
        return {
          kind: 'ride',
          command: 'transit.ride',
          startedAt: ride.departureAt,
          until: ride.arrivesAt,
          fromStopId: ride.fromStopId,
          toStopId: ride.toStopId,
          bookingId: ride.id,
        };
    }
    if (leg?.kind === 'go' && journey !== undefined && journey.departedAt === intent.stageSince)
      return {
        kind: 'move',
        command: 'world.move',
        startedAt: journey.departedAt,
        until: journey.arrivesAt,
        toStopId: journey.toLocationId,
      };
    if (
      leg?.kind === 'sleep' &&
      restSession !== undefined &&
      restSession.startedAt === intent.stageSince
    )
      return {
        kind: 'rest',
        command: 'world.sleep',
        startedAt: restSession.startedAt,
        until: restSession.until,
        id: restSession.id,
      };
    if (
      leg?.kind === 'study' &&
      studySession !== undefined &&
      studySession.startedAt === intent.stageSince
    )
      return {
        kind: 'study',
        command: 'world.study',
        startedAt: studySession.startedAt,
        until: studySession.until,
        id: studySession.id,
      };
    const session = privateSession ?? publicSession;
    if (leg?.kind === 'work' && session !== undefined && session.startedAt === intent.stageSince)
      return {
        kind: 'work',
        command: 'world.work',
        startedAt: session.startedAt,
        until: session.until,
        id: session.id,
      };
    if (
      (leg?.kind === 'produce' || leg?.kind === 'gather') &&
      productionJob !== undefined &&
      productionJob.session?.startedAt === intent.stageSince
    )
      return {
        kind: 'production',
        command: 'production.start',
        startedAt: productionJob.session.startedAt,
        ...(productionJob.session.until === undefined
          ? {}
          : { until: productionJob.session.until }),
        id: productionJob.id,
      };
    return undefined;
  };
  const started = intent.started ?? legacy();
  const other = (): ToolExecution => ({
    data: {
      intent,
      stopped: 'other-activity',
      note: 'The activity now running was not started by this intent; nothing was stopped.',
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
      publicSession !== undefined ||
      production !== undefined;
    return running
      ? other()
      : stopped('idle', 'Nothing was running; the remaining legs are dropped.');
  }
  if (started.kind === 'ride') {
    if (ride === undefined) {
      if (journey !== undefined && journey.arrivesAt === started.until)
        return afterArrival(
          journey.reason === 'public-transit' ? 'riding' : 'walking',
          `You cannot stop between stops; you arrive at ${journey.arrivesAt} and then are free.`,
        );
      return stopped('idle', 'Your ride is no longer waiting; nothing is left.');
    }
    if (
      started.bookingId !== undefined
        ? ride.id !== started.bookingId
        : ride.fromStopId !== started.fromStopId ||
          ride.toStopId !== started.toStopId ||
          ride.arrivesAt !== started.until ||
          ride.departureAt !== started.startedAt
    )
      return other();
    if (state.world.publicTransit?.policy.rideCancellation === undefined)
      return afterArrival(
        'waiting-transit',
        `This town has no waiting cancellation; you ride at ${ride.departureAt} and get off at your stop.`,
      );
    const result = invokeStop(invoke, actorId, 'transit.cancel', {}, requestId, 'transit-cancel');
    if (!result.ok) throw new ToolRefusal(`stop-refused:${result.error ?? 'transit-cancel'}`);
    return stopped(
      'waiting-transit',
      'Your booked ride is cancelled, the seat released, the fare returned and you are free now.',
    );
  }
  if (started.kind === 'move') {
    if (journey === undefined)
      return stopped('idle', 'You already arrived; nothing is left to stop.');
    if (journey.arrivesAt !== started.until) return other();
    return afterArrival(
      journey.reason === 'public-transit' ? 'riding' : 'walking',
      `You cannot stop between stops; you arrive at ${journey.arrivesAt} and then are free.`,
    );
  }
  if (started.kind === 'rest') {
    if (restSession === undefined)
      return stopped('idle', 'You are no longer resting; nothing is left to stop.');
    if (
      started.id !== undefined
        ? restSession.id !== started.id
        : restSession.startedAt !== started.startedAt || restSession.until !== started.until
    )
      return other();
    const rest = ownRest(state, actorId)!;
    const result = invokeStop(invoke, actorId, 'world.stop_rest', rest, requestId, 'stop-rest');
    if (!result.ok) throw new ToolRefusal(`stop-refused:${result.error ?? 'stop-rest'}`);
    return stopped('sleeping', 'You woke up; already elapsed recovery is kept.');
  }
  if (started.kind === 'study') {
    if (studySession === undefined)
      return stopped('idle', 'You are no longer studying; nothing is left to stop.');
    if (
      started.id !== undefined
        ? studySession.id !== started.id
        : studySession.startedAt !== started.startedAt || studySession.until !== started.until
    )
      return other();
    const study = ownStudy(state, actorId)!;
    const result = invokeStop(invoke, actorId, 'world.stop_study', study, requestId, 'stop-study');
    if (!result.ok) throw new ToolRefusal(`stop-refused:${result.error ?? 'stop-study'}`);
    return stopped(
      'studying',
      'You stopped studying; learning already earned and its funding are kept.',
    );
  }
  if (started.kind === 'work') {
    const session = privateSession ?? publicSession;
    if (session === undefined)
      return stopped('idle', 'Your shift has ended; nothing is left to stop.');
    if (
      started.id !== undefined
        ? session.id !== started.id
        : session.startedAt !== started.startedAt || session.until !== started.until
    )
      return other();
    const labor = ownLabor(state, actorId)!;
    const result = invokeStop(invoke, actorId, 'world.stop_work', labor, requestId, 'stop-work');
    if (!result.ok) throw new ToolRefusal(`stop-refused:${result.error ?? 'stop-work'}`);
    return stopped('working', 'You ended the work session; earned wages remain yours.');
  }
  if (started.kind === 'production') {
    if (production === undefined || production.id !== started.id)
      return production === undefined
        ? stopped('idle', 'Your batch is no longer running; nothing is left to stop.')
        : other();
    if (productionJob?.session?.startedAt !== started.startedAt)
      return stopped('idle', 'That work session has already been replaced.');
    const result = invokeStop(
      invoke,
      actorId,
      'production.leave',
      production,
      requestId,
      'production-leave',
    );
    if (!result.ok) throw new ToolRefusal(`stop-refused:${result.error ?? 'production-leave'}`);
    return stopped('producing', 'You left the batch; actual work and progress are kept.');
  }
  return stopped('idle', 'Nothing was running; the remaining legs are dropped.');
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
