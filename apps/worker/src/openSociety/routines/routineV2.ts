/**
 * `resident-routines-v2` operating continuations (W1 Track B, RFC §4 D7).
 *
 * The v1 routines cover eating, sleeping, commuting and watching a price. This module adds the
 * three continuous-operation routines: start a named process on time, open a stall or counter on
 * time, and attend a service shift on time. A routine only names the terms the person wrote; it
 * never chooses a price, a seller or a destination beyond them, and it runs only inside an
 * existing checkpoint (never as an extra brain wake).
 *
 * Founding continuations are always `founding-draft`: a draft has no `confirmedAt`, never compiles
 * and never fires until the person's own confirmation makes it active. This module is pure: all
 * time and day lengths are arguments.
 */

export const OPERATING_ROUTINES_VERSION = 'resident-routines-v2' as const;

/** A named process the resident starts at a day-clock time. */
export type ProcessShiftSpec = {
  readonly kind: 'process-shift';
  readonly processId: string;
  readonly stationId: string;
  readonly at: string;
  readonly durationMs: number;
  readonly siteSlot?: number;
  readonly toolBatchIds?: readonly string[];
};

/** A stall or counter the resident opens at a day-clock time and closes at another. */
export type StallShiftSpec = {
  readonly kind: 'stall-shift';
  readonly offerId: string;
  readonly stationId: string;
  readonly at: string;
  readonly until: string;
};

/** A service shift the resident attends at a place for a role. */
export type ServiceShiftSpec = {
  readonly kind: 'service-shift';
  readonly roleId: string;
  readonly placeId: string;
  readonly at: string;
  readonly until: string;
};

export type OperatingRoutineSpec = ProcessShiftSpec | StallShiftSpec | ServiceShiftSpec;

export type OperatingRoutineStatus = 'draft' | 'active' | 'paused' | 'cancelled';

export type OperatingRoutine = {
  readonly id: string;
  readonly ownerId: string;
  readonly revision: number;
  readonly spec: OperatingRoutineSpec;
  readonly status: OperatingRoutineStatus;
  readonly origin: 'resident' | 'founding-draft';
  readonly createdAt?: number;
  /** Only a confirmed revision may run. A founding draft has none. */
  readonly confirmedAt?: number;
};

export type OperatingOccurrence = {
  readonly routine: OperatingRoutine;
  readonly key: string;
  readonly dueAt: number;
  readonly validUntil: number;
  readonly status: 'future' | 'due' | 'expired';
};

export type OperatingCompilation =
  | {
      readonly action: 'start-process';
      readonly processId: string;
      readonly stationId: string;
      readonly at: number;
      readonly durationMs: number;
      readonly siteSlot?: number;
      readonly toolBatchIds?: readonly string[];
    }
  | {
      readonly action: 'open-stall';
      readonly offerId: string;
      readonly stationId: string;
      readonly from: number;
      readonly until: number;
    }
  | {
      readonly action: 'attend-service';
      readonly roleId: string;
      readonly placeId: string;
      readonly from: number;
      readonly until: number;
    };

export type OperatingCompileResult =
  | { readonly compiled: OperatingCompilation }
  | { readonly skipped: string };

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MINUTES_PER_DAY = 1440;

function clockMinutes(text: string): number | undefined {
  const match = CLOCK.exec(text);
  return match === null ? undefined : Number(match[1]) * 60 + Number(match[2]);
}

/** Milliseconds into a day for a `HH:MM` clock time, at any day length. */
export function operatingClockOffsetMs(dayLengthMs: number, minutes: number): number {
  return Math.round((minutes / MINUTES_PER_DAY) * dayLengthMs);
}

const dayAt = (dayIndex: number, dayLengthMs: number, minutes: number): number =>
  dayIndex * dayLengthMs + operatingClockOffsetMs(dayLengthMs, minutes);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Field paths that make one operating routine's written terms incomplete. */
export function operatingRoutineSpecProblems(spec: OperatingRoutineSpec): readonly string[] {
  const problems: string[] = [];
  switch (spec.kind) {
    case 'process-shift':
      if (!isName(spec.processId)) problems.push('processId');
      if (!isName(spec.stationId)) problems.push('stationId');
      if (clockMinutes(spec.at) === undefined) problems.push('at');
      if (!Number.isSafeInteger(spec.durationMs) || spec.durationMs <= 0)
        problems.push('durationMs');
      if (
        spec.siteSlot !== undefined &&
        (!Number.isSafeInteger(spec.siteSlot) || spec.siteSlot < 0)
      )
        problems.push('siteSlot');
      if (
        spec.toolBatchIds !== undefined &&
        (!Array.isArray(spec.toolBatchIds) ||
          !spec.toolBatchIds.every(isName) ||
          new Set(spec.toolBatchIds).size !== spec.toolBatchIds.length)
      )
        problems.push('toolBatchIds');
      break;
    case 'stall-shift': {
      if (!isName(spec.offerId)) problems.push('offerId');
      if (!isName(spec.stationId)) problems.push('stationId');
      const at = clockMinutes(spec.at);
      const until = clockMinutes(spec.until);
      if (at === undefined) problems.push('at');
      if (until === undefined) problems.push('until');
      if (at !== undefined && until !== undefined && until <= at) problems.push('until');
      break;
    }
    case 'service-shift': {
      if (!isName(spec.roleId)) problems.push('roleId');
      if (!isName(spec.placeId)) problems.push('placeId');
      const at = clockMinutes(spec.at);
      const until = clockMinutes(spec.until);
      if (at === undefined) problems.push('at');
      if (until === undefined) problems.push('until');
      if (at !== undefined && until !== undefined && until <= at) problems.push('until');
      break;
    }
  }
  return problems;
}

const digest = (parts: readonly (string | number)[]): string => {
  // A small deterministic FNV-1a, used only for stable routine ids.
  let hash = 2166136261;
  for (const part of parts) {
    const text = String(part);
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    hash ^= 0x7c;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

/** A founding draft: never active, never confirmed, never runnable. */
export function foundingOperatingDrafts(
  ownerId: string,
  specs: readonly OperatingRoutineSpec[],
): readonly OperatingRoutine[] {
  return specs.map((spec, index) => ({
    id: `routine-${digest([ownerId, index, spec.kind]).slice(0, 16)}`,
    ownerId,
    revision: 1,
    spec,
    status: 'draft',
    origin: 'founding-draft',
  }));
}

/** The resident's own write: their act confirms the revision immediately. */
export function residentOperatingRoutine(
  id: string,
  ownerId: string,
  spec: OperatingRoutineSpec,
  at: number,
): OperatingRoutine {
  return {
    id,
    ownerId,
    revision: 1,
    spec,
    status: 'active',
    origin: 'resident',
    createdAt: at,
    confirmedAt: at,
  };
}

/** Confirm a founding draft at the exact revision the person read. */
export function confirmOperatingRoutine(
  routine: OperatingRoutine,
  expectedRevision: number,
  at: number,
): OperatingRoutine {
  if (routine.status !== 'draft') throw new Error('operating-routine-not-draft');
  if (routine.revision !== expectedRevision) throw new Error('operating-routine-revision-conflict');
  if (!Number.isSafeInteger(at) || at < 0) throw new Error('operating-routine-invalid-time');
  return { ...routine, status: 'active', revision: routine.revision + 1, confirmedAt: at };
}

/** Pause, resume or cancel future occurrences only. */
export function setOperatingRoutineStatus(
  routine: OperatingRoutine,
  status: Exclude<OperatingRoutineStatus, 'draft'>,
): OperatingRoutine {
  if (routine.status === 'cancelled') throw new Error('operating-routine-already-cancelled');
  return { ...routine, status, revision: routine.revision + 1 };
}

function windowOf(
  spec: OperatingRoutineSpec,
  day: number,
  dayLengthMs: number,
): { readonly dueAt: number; readonly validUntil: number } {
  const at = clockMinutes(spec.at) ?? 0;
  const dueAt = dayAt(day, dayLengthMs, at);
  if (spec.kind === 'process-shift') return { dueAt, validUntil: dueAt + spec.durationMs };
  const until = clockMinutes(spec.until) ?? at;
  const validUntil = dayAt(day, dayLengthMs, until);
  return { dueAt, validUntil: validUntil <= dueAt ? validUntil + dayLengthMs : validUntil };
}

/**
 * The occurrence this active routine is inside or heading for. A draft, paused or cancelled
 * routine never has one, and neither does an active routine without a confirmation fact.
 */
export function operatingOccurrenceFor(
  routine: OperatingRoutine,
  now: number,
  dayLengthMs: number,
): OperatingOccurrence | undefined {
  if (routine.status !== 'active' || routine.confirmedAt === undefined) return undefined;
  if (!Number.isSafeInteger(dayLengthMs) || dayLengthMs <= 0) return undefined;
  const today = Math.floor(now / dayLengthMs);
  const week = [today - 1, today, today + 1];
  for (const day of week) {
    const window = windowOf(routine.spec, day, dayLengthMs);
    if (now < window.dueAt) continue;
    if (now >= window.validUntil) continue;
    return { routine, key: `day-${day}`, ...window, status: 'due' };
  }
  const next = week
    .map((day) => windowOf(routine.spec, day, dayLengthMs))
    .find((window) => window.dueAt > now);
  if (next !== undefined) return { routine, key: `next`, ...next, status: 'future' };
  const morning = windowOf(routine.spec, today + 2, dayLengthMs);
  return { routine, key: `day-${today + 2}`, ...morning, status: 'future' };
}

/**
 * Compile one due occurrence into the mechanism action it names. Nothing is executed here; the
 * caller merges these at a checkpoint.
 */
export function compileOperatingOccurrence(
  occurrence: OperatingOccurrence,
  now: number,
): OperatingCompileResult {
  const routine = occurrence.routine;
  if (routine.status !== 'active') return { skipped: 'routine-not-active' };
  if (routine.confirmedAt === undefined) return { skipped: 'routine-not-confirmed' };
  if (occurrence.status === 'expired') return { skipped: 'window-passed' };
  if (occurrence.status === 'future' || now < occurrence.dueAt) return { skipped: 'not-due' };
  if (now >= occurrence.validUntil) return { skipped: 'window-passed' };
  const spec = routine.spec;
  if (operatingRoutineSpecProblems(spec).length > 0) return { skipped: 'terms-incomplete' };
  switch (spec.kind) {
    case 'process-shift':
      return {
        compiled: {
          action: 'start-process',
          processId: spec.processId,
          stationId: spec.stationId,
          at: occurrence.dueAt,
          durationMs: spec.durationMs,
          ...(spec.siteSlot === undefined ? {} : { siteSlot: spec.siteSlot }),
          ...(spec.toolBatchIds === undefined ? {} : { toolBatchIds: spec.toolBatchIds }),
        },
      };
    case 'stall-shift':
      return {
        compiled: {
          action: 'open-stall',
          offerId: spec.offerId,
          stationId: spec.stationId,
          from: occurrence.dueAt,
          until: occurrence.validUntil,
        },
      };
    case 'service-shift':
      return {
        compiled: {
          action: 'attend-service',
          roleId: spec.roleId,
          placeId: spec.placeId,
          from: occurrence.dueAt,
          until: occurrence.validUntil,
        },
      };
  }
}

/**
 * Every due occurrence at this checkpoint, deterministic by due time then id. The caller merges
 * the list into the checkpoint it was already running; this function never schedules a wake.
 */
export function dueOperatingOccurrences(
  routines: readonly OperatingRoutine[],
  now: number,
  dayLengthMs: number,
): readonly OperatingOccurrence[] {
  const due: OperatingOccurrence[] = [];
  for (const routine of routines) {
    const occurrence = operatingOccurrenceFor(routine, now, dayLengthMs);
    if (occurrence?.status === 'due') due.push(occurrence);
  }
  return due.sort((a, b) => a.dueAt - b.dueAt || a.routine.id.localeCompare(b.routine.id, 'en'));
}

/** The action summaries a resident context can show without exposing anyone else's facts. */
export function operatingRoutineSummary(spec: OperatingRoutineSpec): string {
  switch (spec.kind) {
    case 'process-shift':
      return `start process ${spec.processId} at ${spec.stationId} at ${spec.at}`;
    case 'stall-shift':
      return `open ${spec.offerId} at ${spec.stationId} from ${spec.at} to ${spec.until}`;
    case 'service-shift':
      return `attend service ${spec.roleId} at ${spec.placeId} from ${spec.at} to ${spec.until}`;
  }
}
