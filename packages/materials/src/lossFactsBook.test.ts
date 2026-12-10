import { describe, expect, test } from 'vitest';
import type { LossFactsTerms } from './lossFacts';
import {
  buildLossFact,
  lossConservation,
  lossDamageValue,
  lossSeveritySharePpm,
  DEFAULT_ASH_SHARE_PPM,
} from './lossFactsBook';

const terms: LossFactsTerms = {
  version: 'loss-facts-v1',
  replacementPriceByCommodity: { grain: 10, cloth: 40 },
  ashCommodity: 'ash',
  scrapCommodity: 'scrap',
};

describe('loss fact book', () => {
  test('splits destroyed stock into ash and scrap with exact conservation', () => {
    const fact = buildLossFact(terms, {
      lossId: 'loss-1',
      cause: 'fire',
      subjectId: 'b-1',
      at: 10,
      inventory: [{ locationId: 'e-shop', commodity: 'grain', quantity: 10 }],
    });
    expect(fact.replacementValue).toBe(100);
    expect(fact.inventory).toEqual([
      { locationId: 'e-shop', commodity: 'grain', quantity: 4, wasteCommodity: 'ash' },
      { locationId: 'e-shop', commodity: 'grain', quantity: 6, wasteCommodity: 'scrap' },
    ]);
    const conservation = lossConservation(fact);
    expect(conservation).toEqual({
      destroyedByCommodity: { grain: 10 },
      wasteByCommodity: { ash: 4, scrap: 6 },
      destroyedTotal: 10,
      wasteTotal: 10,
      conserved: true,
    });
    expect(DEFAULT_ASH_SHARE_PPM).toBe(400_000);
  });

  test('values the lost building and every commodity at the port replacement price', () => {
    const fact = buildLossFact(terms, {
      lossId: 'loss-2',
      cause: 'fire',
      subjectId: 'b-1',
      at: 10,
      premises: {
        buildingId: 'b-1',
        parcelId: 'p-1',
        areaLostM2: 20,
        conditionLost: 0.5,
        replacementValue: 1_000,
      },
      inventory: [{ locationId: 'e-shop', commodity: 'cloth', quantity: 2 }],
    });
    expect(fact.replacementValue).toBe(1_080);
    expect(fact.premises).toEqual([
      { buildingId: 'b-1', parcelId: 'p-1', areaLostM2: 20, conditionLost: 0.5 },
    ]);
  });

  test('refuses an unvalued commodity and a bad severity share', () => {
    expect(() =>
      buildLossFact(terms, {
        lossId: 'loss-3',
        cause: 'fire',
        subjectId: 'b-1',
        at: 10,
        inventory: [{ locationId: 'e-shop', commodity: 'unknown', quantity: 1 }],
      }),
    ).toThrow('no-price');
    expect(() =>
      buildLossFact(
        { ...terms, severitySharePpm: { minor: 2_000_000 } },
        {
          lossId: 'loss-4',
          cause: 'fire',
          subjectId: 'b-1',
          at: 10,
        },
      ),
    ).toThrow('severity-share');
  });

  test('the severity table is the definition override with a versioned default', () => {
    expect(lossSeveritySharePpm(terms, 'minor')).toBe(50_000);
    expect(lossDamageValue(terms, 'severe', 1_000)).toBe(500);
    expect(
      lossSeveritySharePpm({ ...terms, severitySharePpm: { severe: 900_000 } }, 'severe'),
    ).toBe(900_000);
  });
});
