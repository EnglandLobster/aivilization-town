import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatTownClock, parseTownClock } from './calendar';

const DAY = 86_400_000;
const HOUR = 3_600_000;

describe('formatTownClock', () => {
  it('reads Day N · HH:MM from 1, not 0', () => {
    expect(formatTownClock(0, DAY).label).toBe('Day 1 · 00:00');
    expect(formatTownClock(DAY - 1, DAY).label).toBe('Day 1 · 23:59');
    expect(formatTownClock(DAY, DAY).label).toBe('Day 2 · 00:00');
    expect(formatTownClock(2 * DAY + 14 * HOUR + 5 * 60_000, DAY).label).toBe('Day 3 · 14:05');
  });

  it('uses the town day length, not a fixed 24 hours', () => {
    expect(formatTownClock(7_200_000 - 1, 7_200_000).label).toBe('Day 1 · 23:59');
    expect(formatTownClock(7_200_000, 7_200_000).label).toBe('Day 2 · 00:00');
    expect(formatTownClock(3_600_001, 7_200_000).label).toBe('Day 1 · 12:00');
  });
});

describe('parseTownClock', () => {
  it('round-trips every instant to the first millisecond of its displayed minute', () => {
    for (const dayLengthMs of [DAY, 7_200_000, 1_000_003]) {
      for (const atMs of [
        0,
        1,
        999,
        60_000,
        dayLengthMs - 1,
        dayLengthMs,
        3 * dayLengthMs + 12_345_678,
      ]) {
        const label = formatTownClock(atMs, dayLengthMs).label;
        const parsed = parseTownClock(label, dayLengthMs, atMs);
        expect(parsed, label).toBeDefined();
        expect(parsed!.atMs, label).toBeLessThanOrEqual(atMs);
        expect(atMs, label).toBeLessThan(parsed!.atMs + dayLengthMs / 1440);
      }
    }
  });

  it('reads a named day and a bare clock time', () => {
    expect(parseTownClock('Day 3 · 14:05', DAY, 0)!.atMs).toBe(2 * DAY + 14 * HOUR + 5 * 60_000);
    expect(parseTownClock('Day 3 14:05', DAY, 0)!.atMs).toBe(2 * DAY + 14 * HOUR + 5 * 60_000);
    // A bare time is the next occurrence at or after now.
    expect(parseTownClock('09:30', DAY, 10 * HOUR)!.atMs).toBe(DAY + 9 * HOUR + 30 * 60_000);
    expect(parseTownClock('09:30', DAY, 8 * HOUR)!.atMs).toBe(9 * HOUR + 30 * 60_000);
    expect(parseTownClock('09:30', DAY, 9 * HOUR + 30 * 60_000)!.atMs).toBe(9 * HOUR + 30 * 60_000);
  });

  it('refuses malformed or out-of-range text instead of guessing', () => {
    for (const text of [
      'Day 0 10:00',
      'Day 1 24:00',
      'Day 1 10:60',
      '25:00',
      '10:60',
      '-1:00',
      'Day 1',
      'Day x 10:00',
      'garbage',
      '',
    ])
      expect(parseTownClock(text, DAY, 0), text).toBeUndefined();
    expect(parseTownClock('10:00', 0, 0)).toBeUndefined();
    expect(parseTownClock('10:00', DAY, -1)).toBeUndefined();
    expect(parseTownClock('10:00', DAY, 1.5)).toBeUndefined();
  });

  it('is integer arithmetic over the town day length', () => {
    const odd = 1_000_003;
    const at = parseTownClock('Day 2 · 13:37', odd, 0)!.atMs;
    expect(Number.isSafeInteger(at)).toBe(true);
    expect(formatTownClock(at, odd).label).toBe('Day 2 · 13:37');
  });
});

describe('readable-time files', () => {
  it('never hard-code a 24-hour day', () => {
    const calendar = new URL('../../../packages/society/src/calendar.ts', import.meta.url);
    const readable = new URL(
      '../../../apps/worker/src/openSociety/readableTime.ts',
      import.meta.url,
    );
    expect(readFileSync(calendar, 'utf8')).not.toMatch(/86_400_000|86400000/);
    expect(readFileSync(readable, 'utf8')).not.toMatch(/86_400_000|86400000/);
  });
});
