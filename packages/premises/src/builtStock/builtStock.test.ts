import { describe, expect, test } from 'vitest';
import type { BuiltFloor } from '../builtStock';
import {
  applyBuiltStockEvent,
  assertBuiltStockLedger,
  emptyBuiltStockLedger,
  settleBuiltStockLedger,
  type BuiltStockLedger,
} from './aggregate';
import {
  CONDITION_SCALE,
  conditionNumberToUnits,
  conditionUnitsToNumber,
  settleCondition,
} from './depreciation';
import {
  assertBuiltStockLaw,
  builtCapacityByUse,
  builtConstructionCost,
  builtDemolitionYield,
  builtEmbodiedMaterials,
  type BuiltStockLaw,
} from './law';
import {
  cancelBuiltStockProcess,
  completeBuiltStockProcess,
  openBuiltStockProcess,
  recordBuiltStockWork,
  type BuiltStockProcess,
} from './process';

const law = (): BuiltStockLaw => ({
  version: 'built-stock-v1',
  specs: [
    {
      specId: 'shop-home',
      materialCosts: { 'material-a': 2, 'material-b': 1 },
      maxFloors: 3,
      maxFloorAreaM2: 80,
      designLifeMs: 1_000,
      costPerM2: 10,
      capacityPerM2: { commercial: 0.5, residential: 0.1 },
      demolitionRecoveryBps: 6_000,
    },
  ],
});

const floors = (): BuiltFloor[] => [
  { level: 0, areaM2: 60, use: 'commercial' },
  { level: 1, areaM2: 40, use: 'residential' },
];

const processFor = (
  plan: BuiltStockProcess['plan'],
  requiredWorkMs = 100,
  processId = 'p-1',
): BuiltStockProcess =>
  openBuiltStockProcess({
    processId,
    buildingId: 'b-shop',
    parcelId: 'parcel-1',
    openedAt: 0,
    requiredWorkMs,
    plan,
  });

const completed = (): BuiltStockLedger => {
  const ledger = emptyBuiltStockLedger(law(), { 'parcel-1': 160 });
  const process = recordBuiltStockWork(
    processFor({ kind: 'new-build', specId: 'shop-home', floors: floors() }),
    100,
  );
  const decision = completeBuiltStockProcess(
    ledger,
    process,
    { law: law(), parcelAreaM2: { 'parcel-1': 110 } },
    0,
  );
  if (!decision.accepted) throw new Error(decision.reason);
  return decision.next;
};

describe('built-stock law', () => {
  test('accepts the Track B clauses and refuses malformed ones', () => {
    expect(() => assertBuiltStockLaw(law())).not.toThrow();
    expect(() =>
      assertBuiltStockLaw({ ...law(), specs: [{ ...law().specs[0]!, costPerM2: -1 }] }),
    ).toThrow('cost');
    expect(() =>
      assertBuiltStockLaw({
        ...law(),
        specs: [{ ...law().specs[0]!, capacityPerM2: { palace: 1 } as never }],
      }),
    ).toThrow('capacity');
    expect(() =>
      assertBuiltStockLaw({
        ...law(),
        specs: [{ ...law().specs[0]!, demolitionRecoveryBps: 10_001 }],
      }),
    ).toThrow('recovery');
  });

  test('derives mixed-use capacity, cost and embodied material from area × law', () => {
    const ledger = completed();
    const building = ledger.buildings['b-shop']!;
    const spec = law().specs[0]!;
    expect(builtCapacityByUse(building, spec)).toMatchObject({
      commercial: 30,
      residential: 4,
      industrial: 0,
    });
    expect(builtConstructionCost(building, spec)).toBe(1_000);
    expect(builtEmbodiedMaterials(building, spec)).toEqual({
      'material-a': 200,
      'material-b': 100,
    });
  });
});

describe('built-stock processes and the no-process invariant', () => {
  test('a completed new build is the only way a building appears', () => {
    const ledger = emptyBuiltStockLedger(law(), { 'parcel-1': 160 });
    expect(ledger.buildings).toEqual({});
    const decision = completeBuiltStockProcess(
      ledger,
      recordBuiltStockWork(
        processFor({ kind: 'new-build', specId: 'shop-home', floors: floors() }),
        100,
      ),
      { law: law(), parcelAreaM2: { 'parcel-1': 110 } },
      0,
    );
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(decision.event.type).toBe('BuiltStockCompleted');
    expect(decision.next.buildings['b-shop']?.floors).toHaveLength(2);
    expect(decision.next.buildings['b-shop']?.state.condition).toBe(1);
    expect(() => assertBuiltStockLedger(decision.next)).not.toThrow();
  });

  test('incomplete, cancelled and duplicate processes change nothing', () => {
    const ledger = completed();
    const open = processFor({ kind: 'renovate', targetCondition: 1 }, 100, 'p-2');
    const incomplete = completeBuiltStockProcess(
      ledger,
      open,
      { law: law(), parcelAreaM2: {} },
      10,
    );
    expect(incomplete).toEqual({ accepted: false, reason: 'work-incomplete' });
    const cancelled = completeBuiltStockProcess(
      ledger,
      cancelBuiltStockProcess(open),
      { law: law(), parcelAreaM2: {} },
      10,
    );
    expect(cancelled).toEqual({ accepted: false, reason: 'process-not-open' });
    const done = completeBuiltStockProcess(
      ledger,
      recordBuiltStockWork(open, 100),
      { law: law(), parcelAreaM2: {} },
      10,
    );
    expect(done.accepted).toBe(true);
    if (!done.accepted) return;
    expect(() => applyBuiltStockEvent(done.next, { ...done.event })).toThrow(
      'process-already-completed',
    );
  });

  test('a second completion of the same building and a no-op use change are refused', () => {
    const ledger = completed();
    const duplicate = completeBuiltStockProcess(
      ledger,
      recordBuiltStockWork(
        processFor(
          { kind: 'new-build', specId: 'shop-home', floors: floors() },
          100,
          'duplicate-build',
        ),
        100,
      ),
      { law: law(), parcelAreaM2: { 'parcel-1': 160 } },
      0,
    );
    expect(duplicate).toEqual({
      accepted: false,
      reason: 'building-already-exists',
    });
    const noChange = completeBuiltStockProcess(
      ledger,
      recordBuiltStockWork(
        processFor({ kind: 'change-use', floors: floors() }, 100, 'use-noop'),
        100,
      ),
      { law: law(), parcelAreaM2: { 'parcel-1': 160 } },
      0,
    );
    expect(noChange).toEqual({ accepted: false, reason: 'use-change-only-in-name' });
    const duplicateLevel = completeBuiltStockProcess(
      ledger,
      recordBuiltStockWork(
        processFor(
          { kind: 'add-floor', floor: { level: 1, areaM2: 5, use: 'storage' } },
          100,
          'add-dup',
        ),
        100,
      ),
      { law: law(), parcelAreaM2: { 'parcel-1': 160 } },
      0,
    );
    expect(duplicateLevel.accepted).toBe(false);
  });

  test('area above the structural spec or the parcel limit is refused', () => {
    const context = { law: law(), parcelAreaM2: { 'parcel-1': 90 } };
    const overSpec = completeBuiltStockProcess(
      emptyBuiltStockLedger(law(), { 'parcel-1': 160 }),
      recordBuiltStockWork(
        processFor({
          kind: 'new-build',
          specId: 'shop-home',
          floors: [{ level: 0, areaM2: 81, use: 'commercial' }],
        }),
        100,
      ),
      context,
      0,
    );
    expect(overSpec).toEqual({ accepted: false, reason: 'floor-area-above-spec' });
    const overParcel = completeBuiltStockProcess(
      emptyBuiltStockLedger(law(), { 'parcel-1': 160 }),
      recordBuiltStockWork(
        processFor({ kind: 'new-build', specId: 'shop-home', floors: floors() }),
        100,
      ),
      context,
      0,
    );
    expect(overParcel).toEqual({ accepted: false, reason: 'parcel-area-above-limit' });
    const aboveFloors = completeBuiltStockProcess(
      emptyBuiltStockLedger(law(), { 'parcel-1': 160 }),
      recordBuiltStockWork(
        processFor({
          kind: 'new-build',
          specId: 'shop-home',
          floors: [{ level: 3, areaM2: 10, use: 'commercial' }],
        }),
        100,
      ),
      context,
      0,
    );
    expect(aboveFloors).toEqual({ accepted: false, reason: 'floor-level-above-spec' });
  });

  test('renovation restores condition only through a completed process', () => {
    const settled = settleBuiltStockLedger(completed(), 500);
    expect(settled.buildings['b-shop']?.state.conditionUnits).toBe(500_000);
    const decision = completeBuiltStockProcess(
      settled,
      recordBuiltStockWork(
        processFor({ kind: 'renovate', targetCondition: 0.9 }, 100, 'renovate-1'),
        100,
      ),
      { law: law(), parcelAreaM2: { 'parcel-1': 110 } },
      500,
    );
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(decision.event.change).toBe('renovated');
    expect(decision.next.buildings['b-shop']?.state.conditionUnits).toBe(900_000);
    expect(decision.next.buildings['b-shop']?.state.decayCarry).toBe(0);
    expect(decision.next.buildings['b-shop']?.state.lastChangedAt).toBe(500);
    const belowCurrent = completeBuiltStockProcess(
      settleBuiltStockLedger(decision.next, 600),
      recordBuiltStockWork(
        processFor({ kind: 'renovate', targetCondition: 0.75 }, 100, 'renovate-2'),
        100,
      ),
      { law: law(), parcelAreaM2: { 'parcel-1': 110 } },
      600,
    );
    expect(belowCurrent).toEqual({ accepted: false, reason: 'renovation-not-restoring' });
  });

  test('an added floor and a use change keep the footprint rules', () => {
    const added = completeBuiltStockProcess(
      completed(),
      recordBuiltStockWork(
        processFor(
          { kind: 'add-floor', floor: { level: 2, areaM2: 10, use: 'storage' } },
          100,
          'add-1',
        ),
        100,
      ),
      { law: law(), parcelAreaM2: { 'parcel-1': 110 } },
      0,
    );
    expect(added.accepted).toBe(true);
    if (!added.accepted) return;
    expect(added.event.change).toBe('added-floor');
    expect(added.next.buildings['b-shop']?.floors).toHaveLength(3);
    const overParcel = completeBuiltStockProcess(
      completed(),
      recordBuiltStockWork(
        processFor(
          { kind: 'add-floor', floor: { level: 2, areaM2: 11, use: 'storage' } },
          100,
          'add-2',
        ),
        100,
      ),
      { law: law(), parcelAreaM2: { 'parcel-1': 110 } },
      0,
    );
    expect(overParcel).toEqual({ accepted: false, reason: 'parcel-area-above-limit' });
    const changed = completeBuiltStockProcess(
      completed(),
      recordBuiltStockWork(
        processFor(
          {
            kind: 'change-use',
            floors: [
              { level: 0, areaM2: 60, use: 'storage' },
              { level: 1, areaM2: 40, use: 'residential' },
            ],
          },
          100,
          'use-1',
        ),
        100,
      ),
      { law: law(), parcelAreaM2: { 'parcel-1': 110 } },
      0,
    );
    expect(changed.accepted).toBe(true);
    if (!changed.accepted) return;
    expect(changed.event.change).toBe('use-changed');
    expect(changed.next.buildings['b-shop']?.floors[0]?.use).toBe('storage');
    const moved = completeBuiltStockProcess(
      completed(),
      recordBuiltStockWork(
        processFor(
          {
            kind: 'change-use',
            floors: [
              { level: 0, areaM2: 61, use: 'storage' },
              { level: 1, areaM2: 40, use: 'residential' },
            ],
          },
          100,
          'use-2',
        ),
        100,
      ),
      { law: law(), parcelAreaM2: { 'parcel-1': 110 } },
      0,
    );
    expect(moved).toEqual({ accepted: false, reason: 'use-change-moves-area' });
  });

  test('demolition conserves embodied material into recovered goods and waste', () => {
    const ledger = completed();
    const building = ledger.buildings['b-shop']!;
    const expected = builtDemolitionYield(building, law().specs[0]!, CONDITION_SCALE);
    expect(expected.recoveredGoods).toEqual({ 'material-a': 120, 'material-b': 60 });
    expect(expected.wasteGoods).toEqual({ 'material-a': 80, 'material-b': 40 });
    const embodied = builtEmbodiedMaterials(building, law().specs[0]!);
    for (const [good, quantity] of Object.entries(embodied)) {
      expect((expected.recoveredGoods[good] ?? 0) + (expected.wasteGoods[good] ?? 0)).toBe(
        quantity,
      );
    }
    const decision = completeBuiltStockProcess(
      ledger,
      recordBuiltStockWork(processFor({ kind: 'demolish' }, 100, 'demolish-1'), 100),
      { law: law(), parcelAreaM2: { 'parcel-1': 110 } },
      0,
    );
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(decision.next.buildings['b-shop']).toBeUndefined();
    expect(decision.next.recoveredGoods).toEqual(expected.recoveredGoods);
    expect(decision.next.wasteGoods).toEqual(expected.wasteGoods);
    const twice = completeBuiltStockProcess(
      decision.next,
      recordBuiltStockWork(processFor({ kind: 'demolish' }, 100, 'demolish-2'), 100),
      { law: law(), parcelAreaM2: { 'parcel-1': 110 } },
      0,
    );
    expect(twice).toEqual({ accepted: false, reason: 'unknown-building' });
  });

  test('a process fact without a process id cannot change an existing building', () => {
    const ledger = settleBuiltStockLedger(completed(), 100);
    expect(() =>
      applyBuiltStockEvent(ledger, {
        type: 'BuiltStockRenovated',
        buildingId: 'b-shop',
        parcelId: 'parcel-1',
        at: 100,
        change: 'renovated',
        condition: 0.9,
      }),
    ).toThrow('process-required');
  });
});

describe('lazy depreciation is additive', () => {
  test('one settlement and any segmented settlement are exactly equal', () => {
    const once = settleBuiltStockLedger(completed(), 250).buildings['b-shop']!.state;
    let segmented = completed();
    for (const at of [100, 180, 250]) segmented = settleBuiltStockLedger(segmented, at);
    const state = segmented.buildings['b-shop']!.state;
    expect(state).toEqual(once);
    expect(state.conditionUnits).toBe(750_000);
    expect(state.decayCarry).toBe(0);
  });

  test('usage wear applied in different batches is equal when the total is equal', () => {
    const once = settleBuiltStockLedger(completed(), 250, { 'b-shop': 12_000 }).buildings['b-shop']!
      .state;
    let segmented = completed();
    segmented = settleBuiltStockLedger(segmented, 100, { 'b-shop': 5_000 });
    segmented = settleBuiltStockLedger(segmented, 180, { 'b-shop': 7_000 });
    segmented = settleBuiltStockLedger(segmented, 250, {});
    expect(segmented.buildings['b-shop']!.state).toEqual(once);
    expect(once.conditionUnits).toBe(738_000);
  });

  test('a design life that does not divide the elapsed time carries the remainder exactly', () => {
    const odd = (): BuiltStockLaw => ({
      version: 'built-stock-v1',
      specs: [{ ...law().specs[0]!, designLifeMs: 7 }],
    });
    let ledger = emptyBuiltStockLedger(odd(), { 'parcel-1': 160 });
    const decision = completeBuiltStockProcess(
      ledger,
      recordBuiltStockWork(
        processFor({ kind: 'new-build', specId: 'shop-home', floors: floors() }),
        100,
      ),
      { law: odd(), parcelAreaM2: { 'parcel-1': 110 } },
      0,
    );
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    ledger = decision.next;
    const once = settleBuiltStockLedger(ledger, 10).buildings['b-shop']!.state;
    let segmented = ledger;
    for (const at of [1, 3, 6, 10]) segmented = settleBuiltStockLedger(segmented, at);
    expect(segmented.buildings['b-shop']!.state).toEqual(once);
    expect(conditionNumberToUnits(once.condition)).toBe(once.conditionUnits);
    expect(conditionUnitsToNumber(once.conditionUnits)).toBe(once.condition);
  });

  test('settling backwards and a zero design life are refused', () => {
    expect(() => settleBuiltStockLedger(settleBuiltStockLedger(completed(), 100), 99)).toThrow(
      'backwards',
    );
    expect(() => settleCondition(completed().buildings['b-shop']!.state, 0, 1)).toThrow('life');
  });
});
