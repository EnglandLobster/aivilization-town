import type { OpenAgentRoutinesPolicy } from '@aivilization/agent-runtime';
import { describe, expect, test } from 'vitest';
import { ToolRefusal } from '../arguments';
import type { RoutineSpec } from './routineTypes';
import {
  buildRoutineSpec,
  commuteWindow,
  commuteWindowsOverlap,
  DEFAULT_ROUTINE_DAY_MS,
  foundingRoutineDrafts,
  nextDailyAfter,
  parseClockMinutes,
  routineDayLength,
  routineSpecExample,
  routineSpecProblems,
  suppliesRoutineTerms,
} from './routineSpec';

const POLICY: OpenAgentRoutinesPolicy = {
  version: 'resident-routines-v1',
  maxRoutines: 8,
  maxLegsPerRoutine: 6,
  kinds: ['eat', 'sleep', 'commute-work', 'watch'],
};
const DAY = DEFAULT_ROUTINE_DAY_MS;

const refusal = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    if (error instanceof ToolRefusal) return error.reason;
    throw error;
  }
  throw new Error('expected a refusal');
};

describe('day clock', () => {
  test('reads only HH:MM day times and resolves them against the town day', () => {
    expect(parseClockMinutes(' 08:30 ')).toBe(510);
    expect(parseClockMinutes('24:00')).toBeUndefined();
    expect(parseClockMinutes('8:30')).toBeUndefined();
    expect(routineDayLength(undefined)).toBe(DAY);
    expect(routineDayLength({ rhythm: { dayLengthMs: 0 } })).toBe(DAY);
    expect(routineDayLength({ rhythm: { dayLengthMs: Number.NaN } })).toBe(DAY);
    expect(routineDayLength({ rhythm: { dayLengthMs: 3_600_000 } })).toBe(3_600_000);
  });

  test('the next occurrence is strictly after the given instant', () => {
    const eight = 8 * 60;
    expect(nextDailyAfter(0, DAY, eight)).toEqual({ at: 8 * 3_600_000, dayIndex: 0 });
    expect(nextDailyAfter(8 * 3_600_000, DAY, eight)).toEqual({
      at: DAY + 8 * 3_600_000,
      dayIndex: 1,
    });
    expect(nextDailyAfter(DAY - 1, DAY, eight).dayIndex).toBe(1);
  });
});

describe('building a routine from flat arguments', () => {
  test('eat lists every missing term and reads each food form', () => {
    expect(buildRoutineSpec('eat', {}).problems).toEqual([
      'whenSatietyBelow',
      'quantityPerMeal',
      'foods',
    ]);
    expect(
      buildRoutineSpec('eat', {
        whenSatietyBelow: 40,
        quantityPerMeal: 1,
        foods: ['Apple', 'inventory:Bread', 'stock:pantry:Rice', 'stock:Rice'],
      }).spec,
    ).toEqual({
      kind: 'eat',
      whenSatietyBelow: 40,
      quantityPerMeal: 1,
      foods: [
        { commodity: 'Apple', from: 'inventory' },
        { commodity: 'Bread', from: 'inventory' },
        { commodity: 'Rice', from: { stockId: 'pantry' } },
        { commodity: 'Rice', from: { stockId: '' } },
      ],
    });
    expect(refusal(() => buildRoutineSpec('eat', { foods: 'Apple' }))).toBe('invalid-array:foods');
    expect(refusal(() => buildRoutineSpec('eat', { foods: [1] }))).toBe('invalid-array:foods');
    expect(refusal(() => buildRoutineSpec('eat', { whenSatietyBelow: '40' }))).toBe(
      'invalid-number:whenSatietyBelow',
    );
    expect(refusal(() => buildRoutineSpec('eat', { quantityPerMeal: Infinity }))).toBe(
      'invalid-number:quantityPerMeal',
    );
  });

  test('sleep needs exactly one trigger, an end time and a travel rule', () => {
    expect(buildRoutineSpec('sleep', {}).problems).toEqual(['trigger', 'until', 'travelMode']);
    expect(
      buildRoutineSpec('sleep', { triggerAt: '23:00', triggerEnergyBelow: 20, until: '07:00' })
        .problems,
    ).toEqual(['trigger', 'travelMode']);
    expect(
      buildRoutineSpec('sleep', { triggerEnergyBelow: 20, until: '07:00', travelMode: 'walk' })
        .spec,
    ).toEqual({
      kind: 'sleep',
      trigger: { energyBelow: 20 },
      until: '07:00',
      where: 'residence',
      travel: { mode: 'walk' },
    });
    expect(
      buildRoutineSpec('sleep', {
        triggerAt: '23:00',
        until: '07:00',
        travelMode: 'transit',
        maxFare: 3,
        ifUnavailable: 'walk',
      }).spec,
    ).toMatchObject({
      trigger: { at: '23:00' },
      travel: { mode: 'transit', maxFare: 3, ifUnavailable: 'walk' },
    });
    expect(refusal(() => buildRoutineSpec('sleep', { triggerAt: 23 }))).toBe(
      'invalid-string:triggerAt',
    );
  });

  test('transit and auto travel list their own missing terms', () => {
    const base = { triggerAt: '23:00', until: '07:00' };
    expect(buildRoutineSpec('sleep', { ...base, travelMode: 'fly' }).problems).toEqual([
      'travelMode',
    ]);
    expect(buildRoutineSpec('sleep', { ...base, travelMode: 'transit' }).problems).toEqual([
      'maxFare',
      'ifUnavailable',
    ]);
    expect(buildRoutineSpec('sleep', { ...base, travelMode: 'auto' }).problems).toEqual([
      'maxFare',
      'ifUnavailable',
      'walkUpToMinutes',
    ]);
    expect(
      buildRoutineSpec('sleep', {
        ...base,
        travelMode: 'auto',
        maxFare: 2,
        ifUnavailable: 'stop',
        walkUpToMinutes: 15,
      }).spec,
    ).toMatchObject({
      travel: { mode: 'auto', maxFare: 2, walkUpToMinutes: 15, ifUnavailable: 'stop' },
    });
  });

  test('commute-work keeps an enterprise only when named and returns home by default', () => {
    expect(buildRoutineSpec('commute-work', {}).problems).toEqual([
      'leaveAt',
      'workUntil',
      'occupationName',
      'placeId',
      'travelMode',
    ]);
    const terms = {
      leaveAt: '08:00',
      workUntil: '17:00',
      occupationName: 'maker',
      placeId: 'workshop',
      travelMode: 'walk',
    };
    expect(buildRoutineSpec('commute-work', terms).spec).toEqual({
      kind: 'commute-work',
      ...{ leaveAt: '08:00', workUntil: '17:00', occupationName: 'maker', placeId: 'workshop' },
      travel: { mode: 'walk' },
      returnHome: true,
    });
    expect(
      buildRoutineSpec('commute-work', { ...terms, enterpriseId: 'e1', returnHome: false }).spec,
    ).toMatchObject({ enterpriseId: 'e1', returnHome: false });
    expect(refusal(() => buildRoutineSpec('commute-work', { ...terms, returnHome: 'no' }))).toBe(
      'invalid-boolean:returnHome',
    );
  });

  test('watch and open-shop list every missing or out-of-range term', () => {
    expect(buildRoutineSpec('watch', { side: 'hold', crosses: 'through' }).problems).toEqual([
      'commodity',
      'side',
      'crosses',
      'value',
    ]);
    expect(
      buildRoutineSpec('watch', { commodity: 'Apple', side: 'sell', crosses: 'above', value: 4 })
        .spec,
    ).toEqual({ kind: 'watch', commodity: 'Apple', side: 'sell', crosses: 'above', value: 4 });
    expect(buildRoutineSpec('open-shop', {}).problems).toEqual([
      'offerId',
      'restockFromStockId',
      'quantity',
      'at',
    ]);
    expect(
      buildRoutineSpec('open-shop', {
        offerId: 'o',
        restockFromStockId: 's',
        quantity: 2,
        at: '09:00',
      }).spec,
    ).toEqual({
      kind: 'open-shop',
      offerId: 'o',
      restockFromStockId: 's',
      quantity: 2,
      at: '09:00',
    });
    expect(refusal(() => buildRoutineSpec('dance', {}))).toBe('invalid-routine-kind');
  });

  test('only routine terms count as supplying terms', () => {
    expect(suppliesRoutineTerms({ status: 'paused' })).toBe(false);
    expect(suppliesRoutineTerms({ until: '07:00' })).toBe(true);
  });

  test('every example is a complete specification of its kind', () => {
    for (const kind of ['eat', 'sleep', 'commute-work', 'watch', 'open-shop', 'unknown']) {
      const example = routineSpecExample(kind);
      const built = buildRoutineSpec(String(example.kind), example);
      expect(built.problems, kind).toEqual([]);
      expect(
        routineSpecProblems(built.spec!, { ...POLICY, kinds: [...POLICY.kinds, 'open-shop'] }),
      ).toEqual([]);
    }
  });
});

describe('specification problems', () => {
  test('a kind outside the policy is a problem even when its terms are sound', () => {
    const shop = buildRoutineSpec('open-shop', routineSpecExample('open-shop')).spec!;
    expect(routineSpecProblems(shop, POLICY)).toEqual(['kind']);
  });

  test('eat reports unreasonable thresholds, empty foods and empty stock ids', () => {
    const spec: RoutineSpec = {
      kind: 'eat',
      whenSatietyBelow: -1,
      quantityPerMeal: 0,
      foods: [
        { commodity: '', from: 'inventory' },
        { commodity: 'Rice', from: { stockId: '' } },
      ],
    };
    expect(routineSpecProblems(spec, POLICY)).toEqual([
      'whenSatietyBelow',
      'quantityPerMeal',
      'foods[0].commodity',
      'foods[1].stockId',
    ]);
    expect(routineSpecProblems({ ...spec, foods: [] }, POLICY)).toContain('foods');
  });

  test('sleep reports its trigger, times, place and travel terms', () => {
    const spec = {
      kind: 'sleep',
      trigger: { energyBelow: -5 },
      until: '7am',
      where: 'park',
      travel: { mode: 'transit', maxFare: -1, ifUnavailable: 'wait' },
    } as unknown as RoutineSpec;
    expect(routineSpecProblems(spec, POLICY)).toEqual([
      'trigger.energyBelow',
      'until',
      'where',
      'maxFare',
      'ifUnavailable',
    ]);
    expect(
      routineSpecProblems(
        {
          kind: 'sleep',
          trigger: { at: '25:00' },
          until: '07:00',
          where: 'residence',
          travel: { mode: 'walk' },
        },
        POLICY,
      ),
    ).toEqual(['trigger.at']);
    expect(
      routineSpecProblems(
        {
          kind: 'sleep',
          trigger: {} as { at: string },
          until: '07:00',
          where: 'residence',
          travel: { mode: 'teleport' } as unknown as { mode: 'walk' },
        },
        POLICY,
      ),
    ).toEqual(['trigger', 'travelMode']);
  });

  test('commute-work reports an inverted window, empty names and auto travel terms', () => {
    const spec: RoutineSpec = {
      kind: 'commute-work',
      leaveAt: '17:00',
      workUntil: '08:00',
      occupationName: '',
      enterpriseId: '',
      placeId: '',
      travel: { mode: 'auto', maxFare: 1, walkUpToMinutes: -1, ifUnavailable: 'stop' },
      returnHome: true,
    };
    expect(routineSpecProblems(spec, POLICY)).toEqual([
      'workUntil',
      'occupationName',
      'placeId',
      'enterpriseId',
      'walkUpToMinutes',
    ]);
    expect(
      routineSpecProblems({ ...spec, leaveAt: 'soon', workUntil: 'late' }, POLICY).slice(0, 2),
    ).toEqual(['leaveAt', 'workUntil']);
  });

  test('watch and open-shop report their own terms', () => {
    expect(
      routineSpecProblems(
        {
          kind: 'watch',
          commodity: '',
          side: 'hold',
          crosses: 'flat',
          value: 0,
        } as unknown as RoutineSpec,
        POLICY,
      ),
    ).toEqual(['commodity', 'side', 'crosses', 'value']);
    expect(
      routineSpecProblems(
        { kind: 'open-shop', offerId: '', restockFromStockId: '', quantity: 0, at: 'noon' },
        { ...POLICY, kinds: ['open-shop'] },
      ),
    ).toEqual(['offerId', 'restockFromStockId', 'quantity', 'at']);
  });
});

describe('commute windows', () => {
  const commute = (leaveAt: string, workUntil: string): RoutineSpec => ({
    kind: 'commute-work',
    leaveAt,
    workUntil,
    occupationName: 'maker',
    placeId: 'workshop',
    travel: { mode: 'walk' },
    returnHome: true,
  });

  test('half-open windows overlap only when they share time', () => {
    expect(commuteWindow(commute('08:00', '12:00'))).toEqual({ start: 480, end: 720 });
    expect(commuteWindow(commute('12:00', '08:00'))).toBeUndefined();
    expect(commuteWindow(buildRoutineSpec('watch', routineSpecExample('watch')).spec!)).toBe(
      undefined,
    );
    expect(commuteWindowsOverlap(commute('08:00', '12:00'), commute('11:00', '14:00'))).toBe(true);
    expect(commuteWindowsOverlap(commute('08:00', '12:00'), commute('12:00', '14:00'))).toBe(false);
    expect(commuteWindowsOverlap(commute('08:00', '12:00'), commute('xx', '14:00'))).toBe(false);
  });
});

test('founding drafts never run and replay to the same ids', () => {
  const specs = [buildRoutineSpec('sleep', routineSpecExample('sleep')).spec!];
  const drafts = foundingRoutineDrafts('r1', specs);
  expect(drafts).toEqual(foundingRoutineDrafts('r1', specs));
  expect(drafts[0]).toMatchObject({ ownerId: 'r1', revision: 1, status: 'draft' });
  expect(drafts[0]!.id).not.toBe(foundingRoutineDrafts('r2', specs)[0]!.id);
});
