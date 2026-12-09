import { describe, expect, test } from 'vitest';
import {
  compileOperatingOccurrence,
  confirmOperatingRoutine,
  dueOperatingOccurrences,
  foundingOperatingDrafts,
  operatingOccurrenceFor,
  operatingRoutineSpecProblems,
  operatingRoutineSummary,
  residentOperatingRoutine,
  setOperatingRoutineStatus,
  type OperatingRoutine,
  type OperatingRoutineSpec,
} from './routineV2';

const DAY = 24 * 60 * 60 * 1000;
const at = (hhmm: string, day = 0): number => {
  const [hour, minute] = hhmm.split(':').map(Number) as [number, number];
  return day * DAY + ((hour * 60 + minute) / 1440) * DAY;
};

const processShift: OperatingRoutineSpec = {
  kind: 'process-shift',
  processId: 'mill-run',
  stationId: 'mill',
  at: '08:00',
  durationMs: 2 * 60 * 60 * 1000,
  siteSlot: 0,
  toolBatchIds: ['mill-1'],
};
const stallShift: OperatingRoutineSpec = {
  kind: 'stall-shift',
  offerId: 'bread',
  stationId: 'stall',
  at: '09:00',
  until: '17:00',
};
const serviceShift: OperatingRoutineSpec = {
  kind: 'service-shift',
  roleId: 'clerk',
  placeId: 'shop',
  at: '10:00',
  until: '18:00',
};

describe('operating routine specification', () => {
  test('all three kinds validate and report every missing term', () => {
    expect(operatingRoutineSpecProblems(processShift)).toEqual([]);
    expect(operatingRoutineSpecProblems(stallShift)).toEqual([]);
    expect(operatingRoutineSpecProblems(serviceShift)).toEqual([]);
    expect(
      operatingRoutineSpecProblems({
        kind: 'process-shift',
        processId: '',
        stationId: '',
        at: '25:00',
        durationMs: 0,
        siteSlot: -1,
        toolBatchIds: [''],
      }),
    ).toEqual(['processId', 'stationId', 'at', 'durationMs', 'siteSlot', 'toolBatchIds']);
    expect(
      operatingRoutineSpecProblems({
        kind: 'stall-shift',
        offerId: '',
        stationId: '',
        at: '17:00',
        until: '09:00',
      }),
    ).toEqual(['offerId', 'stationId', 'until']);
    expect(
      operatingRoutineSpecProblems({
        kind: 'service-shift',
        roleId: '',
        placeId: '',
        at: 'noon',
        until: '08:00',
      }),
    ).toEqual(['roleId', 'placeId', 'at']);
  });

  test('summaries name only the written terms', () => {
    expect(operatingRoutineSummary(processShift)).toContain('mill-run');
    expect(operatingRoutineSummary(stallShift)).toContain('bread');
    expect(operatingRoutineSummary(serviceShift)).toContain('clerk');
  });
});

describe('founding drafts never run before confirmation', () => {
  test('a founding draft is not active and compiles nothing', () => {
    const [draft] = foundingOperatingDrafts('r1', [processShift]);
    expect(draft).toMatchObject({
      status: 'draft',
      origin: 'founding-draft',
      revision: 1,
    });
    expect(draft!.confirmedAt).toBeUndefined();
    expect(operatingOccurrenceFor(draft!, at('08:30'), DAY)).toBeUndefined();
    const occurrence = {
      routine: draft!,
      key: 'day-0',
      dueAt: at('08:00'),
      validUntil: at('10:00'),
      status: 'due' as const,
    };
    expect(compileOperatingOccurrence(occurrence, at('08:30'))).toEqual({
      skipped: 'routine-not-active',
    });
  });

  test('an active record without a confirmation fact still refuses to run', () => {
    const unconfirmed: OperatingRoutine = {
      ...foundingOperatingDrafts('r1', [stallShift])[0]!,
      status: 'active',
    };
    expect(operatingOccurrenceFor(unconfirmed, at('10:00'), DAY)).toBeUndefined();
    expect(
      compileOperatingOccurrence(
        {
          routine: unconfirmed,
          key: 'day-0',
          dueAt: at('09:00'),
          validUntil: at('17:00'),
          status: 'due',
        },
        at('10:00'),
      ),
    ).toEqual({ skipped: 'routine-not-confirmed' });
  });

  test('confirmation needs the exact revision and makes the occurrence due', () => {
    const [draft] = foundingOperatingDrafts('r1', [stallShift]);
    expect(() => confirmOperatingRoutine(draft!, 2, 0)).toThrow(
      'operating-routine-revision-conflict',
    );
    const active = confirmOperatingRoutine(draft!, 1, 0);
    expect(active).toMatchObject({ status: 'active', revision: 2, confirmedAt: 0 });
    expect(operatingOccurrenceFor(active, at('10:00'), DAY)).toMatchObject({
      status: 'due',
      key: 'day-0',
    });
  });

  test('pause, resume and cancel change future occurrences only', () => {
    const active = residentOperatingRoutine('r1', 'owner', serviceShift, 0);
    expect(
      operatingOccurrenceFor(setOperatingRoutineStatus(active, 'paused'), at('11:00'), DAY),
    ).toBeUndefined();
    expect(
      operatingOccurrenceFor(setOperatingRoutineStatus(active, 'active'), at('11:00'), DAY),
    ).toBeDefined();
    const cancelled = setOperatingRoutineStatus(active, 'cancelled');
    expect(() => setOperatingRoutineStatus(cancelled, 'active')).toThrow(
      'operating-routine-already-cancelled',
    );
  });
});

describe('occurrence compilation', () => {
  test('starts the written process at its due time', () => {
    const routine = residentOperatingRoutine('r1', 'owner', processShift, 0);
    const occurrence = operatingOccurrenceFor(routine, at('08:30'), DAY)!;
    expect(compileOperatingOccurrence(occurrence, at('08:30'))).toEqual({
      compiled: {
        action: 'start-process',
        processId: 'mill-run',
        stationId: 'mill',
        at: at('08:00'),
        durationMs: 2 * 60 * 60 * 1000,
        siteSlot: 0,
        toolBatchIds: ['mill-1'],
      },
    });
  });

  test('opens the written stall and attends the written service shift', () => {
    const stall = residentOperatingRoutine('r2', 'owner', stallShift, 0);
    const stallOccurrence = operatingOccurrenceFor(stall, at('10:00'), DAY)!;
    expect(compileOperatingOccurrence(stallOccurrence, at('10:00'))).toEqual({
      compiled: {
        action: 'open-stall',
        offerId: 'bread',
        stationId: 'stall',
        from: at('09:00'),
        until: at('17:00'),
      },
    });
    const service = residentOperatingRoutine('r3', 'owner', serviceShift, 0);
    const serviceOccurrence = operatingOccurrenceFor(service, at('11:00'), DAY)!;
    expect(compileOperatingOccurrence(serviceOccurrence, at('11:00'))).toEqual({
      compiled: {
        action: 'attend-service',
        roleId: 'clerk',
        placeId: 'shop',
        from: at('10:00'),
        until: at('18:00'),
      },
    });
  });

  test('a missed window, an early call and incomplete terms are skipped', () => {
    const routine = residentOperatingRoutine('r1', 'owner', stallShift, 0);
    const occurrence = {
      routine,
      key: 'day-0',
      dueAt: at('09:00'),
      validUntil: at('17:00'),
      status: 'due' as const,
    };
    expect(compileOperatingOccurrence(occurrence, at('18:00'))).toEqual({
      skipped: 'window-passed',
    });
    expect(compileOperatingOccurrence(occurrence, at('08:00'))).toEqual({ skipped: 'not-due' });
    const expired = { ...occurrence, status: 'expired' as const };
    expect(compileOperatingOccurrence(expired, at('10:00'))).toEqual({
      skipped: 'window-passed',
    });
    const incomplete = residentOperatingRoutine('bad', 'owner', { ...stallShift, offerId: '' }, 0);
    expect(compileOperatingOccurrence({ ...occurrence, routine: incomplete }, at('10:00'))).toEqual(
      { skipped: 'terms-incomplete' },
    );
  });

  test('due occurrences are deduplicated by routine and sorted deterministically', () => {
    const first = residentOperatingRoutine('b', 'owner', stallShift, 0);
    const second = residentOperatingRoutine(
      'a',
      'owner',
      {
        ...stallShift,
        at: '09:00',
      },
      0,
    );
    const due = dueOperatingOccurrences([first, second], at('10:00'), DAY);
    expect(due.map((occurrence) => occurrence.routine.id)).toEqual(['a', 'b']);
  });
});
