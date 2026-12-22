import { refusal } from '@aivilization/sim-core';
import { validInformationId } from '@aivilization/information';
import type { OpenSocietyManifest, OpenSocietyState } from './types';
import type { ToolExecution } from './informationTools';
import { latestVersions, type HistoryReader } from './residentHistory';
import { isAttentionWake, isEventWake, residentBusyUntil } from './attention';
import { numberArg, pageItems, stringArg, ToolRefusal } from './arguments';
import { parseTownClock } from '@aivilization/society';
import { readableRefusalData } from './readableTime';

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
    throw new ToolRefusal(refusal('invalid-time'), readableRefusalData(at, dayLength));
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
  if (name === 'schedule.list')
    // Every reminder in the order it was set, each as it is now; done ones are only in history.
    return {
      data: pageItems(latestVersions(history, 'reminder', actorId), args),
      effects: {},
    };
  if (name === 'schedule.wait') {
    const dayLength = state.readableTime === undefined ? undefined : manifest.rhythm?.dayLengthMs;
    const asked = scheduleTime(args, 'until', 'untilTime', at, dayLength);
    // The town moves on while a resident thinks, so the time they name may have come already. They
    // meant "wake me then": that is now, or as soon as what they are doing ends.
    const passed = asked <= at;
    const until = passed ? Math.max(at, residentBusyUntil(state, actorId)) : asked;
    const turn =
      resident.activeTurnId === undefined ? undefined : state.turns[resident.activeTurnId];
    if (turn === undefined) throw new ToolRefusal('no-active-turn');
    // A body/activity/reminder wake already owed during this turn is not pushed past its time.
    const owedEventWake =
      !isAttentionWake(resident.wakeReason) &&
      isEventWake(resident.wakeReason) &&
      resident.nextWakeAt <= until;
    return {
      data: { status: 'waiting', until, ...(passed ? { passedAt: asked } : {}) },
      effects: {
        residents: [
          {
            ...resident,
            nextWakeAt: owedEventWake ? resident.nextWakeAt : until,
            // finishTurn then wakes them at the paced time if that comes before `until`.
            wakeReason: owedEventWake
              ? resident.wakeReason
              : keepAttentionWake && isAttentionWake(resident.wakeReason)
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
    if (existing === undefined || existing.ownerId !== actorId)
      throw new ToolRefusal(refusal('not-found'));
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
