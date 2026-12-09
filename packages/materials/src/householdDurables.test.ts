import { describe, expect, test } from 'vitest';
import {
  acquireHouseholdDurable,
  assertHouseholdDurableLedger,
  emptyHouseholdDurableLedger,
  householdRemainingDurability,
  householdWearFor,
  repairHouseholdDurable,
  wearHouseholdDurable,
} from './householdDurables';

const ledger = () =>
  acquireHouseholdDurable(emptyHouseholdDurableLedger(), {
    durableId: 'durable-1',
    ownerId: 'owner-1',
    commodity: 'commodity-1',
    attributes: { durability: 100 },
    at: 0,
  });

describe('household durables wear and repair conserve service life', () => {
  test('the durability attribute sets the service life and one use consumes its share', () => {
    const entry = ledger().entries['durable-1']!;
    expect(entry.initialDurability).toBe(100);
    expect(householdWearFor({ entry, uses: 25 })).toBeCloseTo(25, 10);
  });

  test('wear is additive and never exceeds the remaining life', () => {
    const first = wearHouseholdDurable(ledger(), {
      entry: ledger().entries['durable-1']!,
      uses: 70,
      at: 1,
    });
    expect(first.wear).toBeCloseTo(70, 10);
    expect(first.remainingDurability).toBeCloseTo(30, 10);
    expect(first.replacementNeeded).toBe(false);
    const second = wearHouseholdDurable(first.ledger, {
      entry: first.ledger.entries['durable-1']!,
      uses: 80,
      at: 2,
    });
    expect(second.wear).toBeCloseTo(30, 10);
    expect(second.remainingDurability).toBe(0);
    expect(second.replacementNeeded).toBe(true);
  });

  test('repair never adds life that wear did not remove', () => {
    const worn = wearHouseholdDurable(ledger(), {
      entry: ledger().entries['durable-1']!,
      uses: 10,
      at: 1,
    });
    const repaired = repairHouseholdDurable(worn.ledger, {
      durableId: 'durable-1',
      points: 100,
      at: 2,
    });
    expect(repaired.repaired).toBeCloseTo(10, 10);
    expect(repaired.remainingDurability).toBeCloseTo(100, 10);
    const again = repairHouseholdDurable(repaired.ledger, {
      durableId: 'durable-1',
      points: 5,
      at: 3,
    });
    expect(again.repaired).toBe(0);
    expect(householdRemainingDurability(again.ledger.entries['durable-1']!)).toBeCloseTo(100, 10);
    expect(() => assertHouseholdDurableLedger(again.ledger)).not.toThrow();
  });

  test('a durable without the durability attribute cannot be worn', () => {
    expect(() =>
      acquireHouseholdDurable(emptyHouseholdDurableLedger(), {
        durableId: 'durable-2',
        ownerId: 'owner-1',
        commodity: 'commodity-1',
        attributes: {},
        at: 0,
      }),
    ).toThrow('durability-attribute');
  });

  test('a duplicate id and a repair of an unknown durable are rejected', () => {
    expect(() =>
      acquireHouseholdDurable(ledger(), {
        durableId: 'durable-1',
        ownerId: 'owner-2',
        commodity: 'commodity-1',
        attributes: { durability: 10 },
        at: 1,
      }),
    ).toThrow('duplicate');
    expect(() =>
      repairHouseholdDurable(ledger(), { durableId: 'missing', points: 1, at: 1 }),
    ).toThrow('unknown');
  });
});
