import { validInformationId } from '@aivilization/information';
import type { OpenSocietyManifest, OpenSocietyState, ResidentActionPlan } from './types';
import type { ToolExecution } from './informationTools';
import { latestVersions, type HistoryReader } from './residentHistory';
import { isAttentionWake } from './attention';
import { numberArg, pageItems, stringArg, ToolRefusal } from './arguments';
import { parseActionPlanStep } from './actionPlans';
import { bodyPolicyOf, submitBodyIntent } from './body/bodyContract';
import { parseTownClock } from '@aivilization/society';
import { readableRefusalData } from './readableTime';
const requestIdOrPlan = (id: string) => `schedule-plan-${id}`;

const timeRefusal = (reason: string, at: number, dayLength: number | undefined) =>
  dayLength === undefined
    ? new ToolRefusal(reason)
    : new ToolRefusal(reason, readableRefusalData(at, dayLength));

function scheduleTime(
  args: Readonly<Record<string, unknown>>,
  msKey: 'until' | 'at',
  clockKey: 'untilTime' | 'atTime',
  at: number,
  dayLength: number | undefined,
): number {
  const supplied = args[clockKey];
  if (supplied === undefined) {
    if (typeof args[msKey] === 'number') return args[msKey];
    throw new ToolRefusal(`missing-argument:${msKey}`);
  }
  if (dayLength === undefined) throw new ToolRefusal('readable-time-not-enabled');
  if (args[msKey] !== undefined)
    throw new ToolRefusal(`conflicting-argument:${msKey}-and-${clockKey}`);
  if (typeof supplied !== 'string') throw new ToolRefusal(`invalid-string:${clockKey}`);
  const parsed = parseTownClock(supplied, dayLength, at);
  if (parsed === undefined)
    throw new ToolRefusal(`invalid-time:${clockKey}`, readableRefusalData(at, dayLength));
  return parsed.atMs;
}

export function executeScheduleTool(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  history: HistoryReader,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  /** resident-addressed-wake-v1: a wait keeps a wake still owed to something addressed to you. */
  keepAttentionWake = false,
): ToolExecution {
  const resident = state.residents[actorId]!;
  const at = state.world.clock.now;
  if (name === 'schedule.configure') {
    const interval = numberArg(args, 'freeActivityIntervalMs');
    if (!Number.isSafeInteger(interval) || interval < 60_000 || interval > 86_400_000)
      throw new ToolRefusal('invalid-free-activity-interval');
    return {
      data: { freeActivityIntervalMs: interval },
      effects: { residents: [{ ...resident, freeActivityIntervalMs: interval }] },
    };
  }
  if (name === 'schedule.plan') {
    const policy = state.actionPlans;
    if (!policy) throw new ToolRefusal('action-plans-not-enabled');
    const id = stringArg(args, 'id');
    if (!validInformationId(id)) throw new ToolRefusal('invalid-plan-id');
    // Validated against the schema already: each a command line or a typed {tool, arguments}.
    const steps: unknown = args.steps;
    if (!Array.isArray(steps)) throw new ToolRefusal('invalid-array:steps');
    const commands = steps as readonly Parameters<typeof parseActionPlanStep>[0][];
    if (!commands.length || commands.length > policy.maxSteps)
      throw new ToolRefusal('invalid-plan-length');
    const parsedSteps = commands.map((command) => parseActionPlanStep(command, policy.version));
    // resident-body-v1: a body town compiles the queued steps into raw legs of one intent and
    // runs them through the same terms guard and executor as any other body intent.
    if (state.body !== undefined) {
      const active = resident.body?.intent;
      const replace =
        active?.status === 'active' ? active.origin.kind === 'schedule-plan' : undefined;
      if (replace === false) throw new ToolRefusal('body-intent-active');
      const bodyPolicy = bodyPolicyOf(manifest);
      if (bodyPolicy === undefined) throw new ToolRefusal('body-not-enabled');
      const submitted = submitBodyIntent(
        state,
        actorId,
        {
          id,
          note: stringArg(args, 'note'),
          validUntil: at + state.body.maxIntentLifetimeMs,
          legs: parsedSteps.map((step) => ({ kind: 'raw' as const, step })),
          origin: { kind: 'schedule-plan' },
          ...(replace === undefined ? {} : { replace }),
        },
        bodyPolicy,
        requestIdOrPlan(id),
      );
      if (!submitted.ok) throw new ToolRefusal(submitted.reason, submitted.data ?? submitted.facts);
      return {
        data: {
          plan: submitted.intent,
          replaced: replace === true ? (active?.id ?? null) : null,
          validUntil: submitted.intent.validUntil,
          runs: 'Steps start after this opportunity and run as your own commands without waking you; you are woken when the chain completes or stops.',
        },
        effects: {
          residents: [
            {
              ...resident,
              body: {
                ...(resident.body ?? {}),
                intent: submitted.intent,
                lastIntentId: submitted.intent.id,
              },
            },
          ],
        },
      };
    }
    const plan: ResidentActionPlan = {
      version: policy.version,
      id,
      note: stringArg(args, 'note'),
      createdAt: at,
      createdRevision: state.revision,
      steps: parsedSteps,
      next: 0,
      status: 'active',
    };
    return {
      data: {
        plan,
        replaced: resident.plan?.status === 'active' ? resident.plan.id : null,
        runs: 'Steps start after this opportunity, once you are not busy, and continue without waking you. You are woken when it completes, a step is refused, or a paced message arrives.',
      },
      effects: { residents: [{ ...resident, plan }] },
    };
  }
  if (name === 'schedule.plan-cancel') {
    if (state.body !== undefined) {
      const intent = resident.body?.intent;
      if (
        intent === undefined ||
        intent.status !== 'active' ||
        intent.origin.kind !== 'schedule-plan'
      )
        throw new ToolRefusal('no-active-plan');
      const cancelled = { ...intent, status: 'cancelled' as const };
      return {
        data: { plan: cancelled },
        effects: {
          residents: [{ ...resident, body: { ...(resident.body ?? {}), intent: cancelled } }],
        },
      };
    }
    if (resident.plan?.status !== 'active') throw new ToolRefusal('no-active-plan');
    const plan: ResidentActionPlan = { ...resident.plan, status: 'cancelled' };
    return { data: { plan }, effects: { residents: [{ ...resident, plan }] } };
  }
  if (name === 'schedule.list')
    // Every reminder in the order it was set, each as it is now; done ones are only in history.
    return {
      data: pageItems(latestVersions(history, 'reminder', actorId), args),
      effects: {},
    };
  if (name === 'schedule.wait') {
    const dayLength = state.readableTime === undefined ? undefined : manifest.rhythm?.dayLengthMs;
    const until = scheduleTime(args, 'until', 'untilTime', at, dayLength);
    if (until <= at) throw timeRefusal('wait-must-be-in-future', at, dayLength);
    const turn =
      resident.activeTurnId === undefined ? undefined : state.turns[resident.activeTurnId];
    if (turn === undefined) throw new ToolRefusal('no-active-turn');
    return {
      data: { status: 'waiting', until },
      effects: {
        residents: [
          {
            ...resident,
            nextWakeAt: until,
            // finishTurn then wakes them at the paced time if that comes before `until`.
            wakeReason:
              keepAttentionWake && isAttentionWake(resident.wakeReason)
                ? resident.wakeReason
                : 'scheduled-wake',
          },
        ],
        turns: [
          { ...turn, status: 'waiting', summary: stringArg(args, 'summary'), nextWakeAt: until },
        ],
      },
    };
  }
  const suppliedId = stringArg(args, 'id');
  // Receipts and lists expose the durable owner-qualified ID. Accept it only for
  // that owner's cancellation, while preserving the existing local-ID interface.
  const prefix = `${actorId}:`;
  const id =
    name === 'schedule.cancel' && suppliedId.startsWith(prefix)
      ? suppliedId.slice(prefix.length)
      : suppliedId;
  if (!validInformationId(id)) throw new ToolRefusal('invalid-reminder-id');
  const key = `${actorId}:${id}`;
  const existing = state.reminders[key] ?? history.latest('reminder', actorId, key);
  if (name === 'schedule.cancel') {
    if (existing === undefined || existing.ownerId !== actorId) throw new ToolRefusal('not-found');
    const reminder = { ...existing, done: true };
    return { data: reminder, effects: { reminders: [reminder] } };
  }
  if (name !== 'schedule.remind') throw new ToolRefusal('unknown-schedule-tool');
  const dayLength = state.readableTime === undefined ? undefined : manifest.rhythm?.dayLengthMs;
  const due = scheduleTime(args, 'at', 'atTime', at, dayLength);
  if (due <= at) throw timeRefusal('reminder-must-be-in-future', at, dayLength);
  if (existing !== undefined) throw new ToolRefusal('reminder-id-unavailable');
  if (
    Object.values(state.reminders).filter((entry) => entry.ownerId === actorId && !entry.done)
      .length >= 100
  )
    throw new ToolRefusal('reminder-limit');
  const reminder = {
    id: key,
    ownerId: actorId,
    at: due,
    text: stringArg(args, 'text'),
    done: false,
  };
  return { data: reminder, effects: { reminders: [reminder] } };
}
