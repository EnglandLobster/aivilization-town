import { describe, expect, test } from 'vitest';
import { createOpenSocietyManifest } from '../manifest';
import { initialOpenSocietyState } from '../state';
import { TOWN_BODY_TERMS } from '../townBodyTerms';
import type { OpenSocietyState } from '../types';
import { deliveredInterrupts, reflectionDue, residentInterruptContext } from './interruptContext';
import type { InterruptSignal, ResidentAttentionState } from './interruptTypes';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const manifest = createOpenSocietyManifest({ count: 1, seed: 'interrupts', simulationId: 'i' });
const founded = initialOpenSocietyState(manifest);
const resident = Object.keys(founded.residents)[0]!;
const policy = { ...TOWN_BODY_TERMS.interrupts, maxPendingSignals: 2 };

function town(
  now: number,
  attention?: ResidentAttentionState,
  withPolicy = true,
): OpenSocietyState {
  return {
    ...founded,
    ...(withPolicy ? { interrupts: policy } : { interrupts: undefined }),
    world: {
      ...founded.world,
      clock: { ...founded.world.clock, now },
      activityTimeByAgent: {},
    },
    residents: {
      ...founded.residents,
      [resident]: {
        ...founded.residents[resident]!,
        ...(attention === undefined ? {} : { attention }),
      },
    },
  } as OpenSocietyState;
}
const signal = (
  type: string,
  key: string,
  urgency: InterruptSignal['urgency'],
  deliverAt: number,
): InterruptSignal => ({
  type,
  key,
  urgency,
  detectedAt: 0,
  deliverAt,
  summary: `${type}:${key}`,
  sourceIds: [],
});
const attention = (overrides: Partial<ResidentAttentionState> = {}): ResidentAttentionState => ({
  pending: [],
  suppressed: 0,
  deliveredToday: { day: 0, count: 0 },
  delivered: [],
  reflection: { dayFraction: 0.5 },
  ...overrides,
});

describe('the interrupt slice of a resident context', () => {
  test('is absent without the policy and defaulted without any attention yet', () => {
    expect(residentInterruptContext(town(HOUR, undefined, false), resident)).toBeUndefined();
    expect(residentInterruptContext(town(HOUR), resident)).toEqual({
      pending: [],
      suppressed: 0,
      deliveredToday: { day: 0, count: 0 },
      reflection: { dayFraction: policy.reflectionDayFraction },
      nextCheckpointAt: HOUR,
    });
  });

  test('lists immediate signals first, then by time, type and key, within the policy bound', () => {
    const context = residentInterruptContext(
      town(
        HOUR,
        attention({
          pending: [
            signal('wage-unpaid', 'b', 'next-checkpoint', 5),
            signal('addressed', 'z', 'immediate', 9),
            signal('wage-unpaid', 'a', 'next-checkpoint', 5),
            signal('food-out', 'a', 'next-checkpoint', 5),
          ],
          suppressed: 3,
          socialDeliveredToday: { day: 0, count: 1 },
        }),
      ),
      resident,
    )!;
    expect(context.pending.map((entry) => entry.summary)).toEqual(['addressed:z', 'food-out:a']);
    expect(context.suppressed).toBe(3);
    expect(context.socialDeliveredToday).toEqual({ day: 0, count: 1 });
  });

  test('a wake consumes only the signals already due', () => {
    expect(deliveredInterrupts(town(HOUR), resident)).toEqual([]);
    expect(
      deliveredInterrupts(
        town(
          HOUR,
          attention({
            pending: [
              signal('a', '1', 'next-checkpoint', HOUR),
              signal('b', '2', 'next-checkpoint', DAY),
            ],
          }),
        ),
        resident,
      ),
    ).toEqual(['a:1']);
  });
});

describe('the daily reflection point', () => {
  test('is due once a day after its own time, never without a policy or a day length', () => {
    expect(reflectionDue(town(DAY - 1, undefined, false), resident, DAY)).toBe(false);
    expect(reflectionDue(town(DAY - 1), resident, undefined)).toBe(false);
    const evening = policy.reflectionDayFraction * DAY;
    expect(reflectionDue(town(evening - 1), resident, DAY)).toBe(false);
    expect(reflectionDue(town(evening), resident, DAY)).toBe(true);
    const noon = attention({ reflection: { dayFraction: 0.5 } });
    expect(reflectionDue(town(DAY / 2, noon), resident, DAY)).toBe(true);
    const done = attention({ reflection: { dayFraction: 0.5, lastDay: 0 } });
    expect(reflectionDue(town(DAY / 2, done), resident, DAY)).toBe(false);
    expect(reflectionDue(town(DAY + DAY / 2, done), resident, DAY)).toBe(true);
  });
});
