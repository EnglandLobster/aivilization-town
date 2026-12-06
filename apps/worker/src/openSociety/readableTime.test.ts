import { describe, expect, test } from 'vitest';
import { readableRefusalData, timeLabel, townClock, withTimeLabels } from './readableTime';
import type { OpenSocietyState } from './types';

const DAY = 24 * 3_600_000;

const state = {
  world: { clock: { now: DAY + 14 * 3_600_000 + 5 * 60_000 } },
} as unknown as OpenSocietyState;

describe('readable time helpers', () => {
  test('townClock reads the town calendar and refuses without one', () => {
    expect(townClock(state, { calendar: { dayLengthMs: DAY } })).toEqual({
      nowMs: DAY + 14 * 3_600_000 + 5 * 60_000,
      dayLengthMs: DAY,
      now: 'Day 2 · 14:05',
      day: 2,
      minuteOfDay: 845,
    });
    expect(townClock(state, {})).toBeUndefined();
  });

  test('withTimeLabels adds sibling labels and keeps the original values', () => {
    const value = {
      at: DAY,
      action: { endsAt: 90 * 60_000, name: 'sleep' },
      reminders: [{ at: 2 * DAY, text: 'later' }],
      untouched: 'x',
    };
    const labelled = withTimeLabels(value, ['at', 'action.endsAt', 'reminders[].at'], DAY);
    expect(labelled).toEqual({
      at: DAY,
      atLabel: 'Day 2 · 00:00',
      action: { endsAt: 90 * 60_000, endsAtLabel: 'Day 1 · 01:30', name: 'sleep' },
      reminders: [{ at: 2 * DAY, atLabel: 'Day 3 · 00:00', text: 'later' }],
      untouched: 'x',
    });
    // The original object is not changed.
    expect(value.action.endsAt).toBe(90 * 60_000);
    expect(withTimeLabels(value, ['at'], undefined)).toBe(value);
  });

  test('labels use the town day length and a refusal carries both forms', () => {
    expect(timeLabel(7_200_000, 7_200_000)).toBe('Day 2 · 00:00');
    expect(timeLabel(1, undefined)).toBeUndefined();
    expect(readableRefusalData(DAY + 1, DAY)).toEqual({
      now: 'Day 2 · 00:00',
      nowMs: DAY + 1,
      dayLengthMs: DAY,
    });
  });
});
