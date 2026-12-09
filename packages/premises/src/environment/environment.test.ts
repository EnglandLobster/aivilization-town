import { describe, expect, test } from 'vitest';
import {
  applyEnvironmentFieldFact,
  applyWasteFact,
  decayedReading,
  emptyEnvironmentFieldLedger,
  emptyWasteStockLedger,
  fieldReadingAt,
  planFieldSettlement,
  wastePeriodFlow,
  type EnvironmentFieldLaw,
} from './index';

const DAY = 86_400_000;

const law = (): EnvironmentFieldLaw => ({
  version: 'environment-field-v1',
  readings: [
    {
      locationId: 'law',
      kind: 'noise',
      reading: 0,
      ceiling: 10,
      decayPerDay: 0.5,
      at: 0,
    },
  ],
  doseResponses: [{ fieldKind: 'noise', threshold: 1, maxEffect: 0.4, diffusion: 'none' }],
});

describe('environment field decay and bounds', () => {
  test('one settlement and many settlements over the same span agree', () => {
    const oneShot = fieldReadingAt(
      applyEnvironmentFieldFact(emptyEnvironmentFieldLedger(law()), {
        type: 'EnvironmentFieldSettled',
        locationId: 'place-a',
        kind: 'noise',
        at: 0,
        reading: 8,
      }),
      'place-a',
      'noise',
      4 * DAY,
    );
    const opening = applyEnvironmentFieldFact(emptyEnvironmentFieldLedger(law()), {
      type: 'EnvironmentFieldSettled',
      locationId: 'place-a',
      kind: 'noise',
      at: 0,
      reading: 8,
    });
    const half = planFieldSettlement({
      ledger: opening,
      locationId: 'place-a',
      kind: 'noise',
      at: 2 * DAY,
    });
    const segmented = fieldReadingAt(
      applyEnvironmentFieldFact(opening, {
        type: 'EnvironmentFieldSettled',
        locationId: 'place-a',
        kind: 'noise',
        at: 2 * DAY,
        reading: half,
      }),
      'place-a',
      'noise',
      4 * DAY,
    );
    expect(segmented).toBeCloseTo(oneShot, 9);
    expect(oneShot).toBeCloseTo(8 * Math.exp(-2), 9);
    expect(half).toBeCloseTo(decayedReading(8, 0, 2 * DAY, 0.5, 10), 12);
  });

  test('a settlement is bounded by the ceiling and never spreads to a neighbour', () => {
    let ledger = emptyEnvironmentFieldLedger(law());
    ledger = applyEnvironmentFieldFact(ledger, {
      type: 'EnvironmentFieldSourceRecorded',
      locationId: 'place-a',
      kind: 'noise',
      at: 0,
      magnitude: 1_000,
      source: 'byproduct',
    });
    const reading = planFieldSettlement({
      ledger,
      locationId: 'place-a',
      kind: 'noise',
      at: DAY,
    });
    expect(reading).toBeLessThanOrEqual(10);
    expect(planFieldSettlement({ ledger, locationId: 'place-b', kind: 'noise', at: DAY })).toBe(0);
    expect(() =>
      applyEnvironmentFieldFact(ledger, {
        type: 'EnvironmentFieldSettled',
        locationId: 'place-a',
        kind: 'noise',
        at: DAY,
        reading: 11,
      }),
    ).toThrow('reading');
  });

  test('uncollected waste is the waste-pile source and collection lowers it', () => {
    let waste = emptyWasteStockLedger();
    waste = applyWasteFact(waste, {
      type: 'WasteGenerated',
      locationId: 'place-a',
      at: 0,
      commodity: 'scrap',
      quantity: 10,
      source: 'consumption',
    });
    expect(wastePeriodFlow(waste, 'place-a', 'scrap')?.closing).toBe(10);
    const field = emptyEnvironmentFieldLedger(law());
    expect(
      planFieldSettlement({
        ledger: field,
        locationId: 'place-a',
        kind: 'noise',
        at: 0,
        extraSource: 3,
      }),
    ).toBe(3);
    waste = applyWasteFact(waste, {
      type: 'WasteCollected',
      locationId: 'place-a',
      at: DAY,
      commodity: 'scrap',
      quantity: 4,
    });
    const flow = wastePeriodFlow(waste, 'place-a', 'scrap')!;
    expect(flow).toMatchObject({ generated: 10, collected: 4, processed: 0, closing: 6 });
    expect(flow.opening + flow.generated).toBe(flow.closing + flow.collected + flow.processed);
    expect(() =>
      applyWasteFact(waste, {
        type: 'WasteProcessed',
        locationId: 'place-a',
        at: DAY,
        commodity: 'scrap',
        quantity: 99,
      }),
    ).toThrow('removal-above-stock');
  });
});
