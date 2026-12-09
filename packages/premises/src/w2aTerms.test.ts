import { describe, expect, test } from 'vitest';
import {
  assertBuiltStock,
  assertBuiltStockTerms,
  builtFloorArea,
  isBuiltFloorUse,
  type BuiltStock,
  type BuiltStockTerms,
} from './builtStock';
import {
  assertEnvironmentFieldReading,
  assertEnvironmentFieldTerms,
  isEnvironmentFieldKind,
  type EnvironmentFieldReading,
} from './environmentField';
import {
  assertUtilityNetworkTerms,
  isNetworkConnectionMode,
  type UtilityNetworkTerms,
} from './utilityNetwork';

const specs = (): BuiltStockTerms => ({
  version: 'built-stock-v1',
  specs: [
    {
      specId: 'brick-two-floor',
      materialCosts: { bricks: 100, planks: 20 },
      maxFloors: 2,
      maxFloorAreaM2: 60,
      designLifeMs: 30 * 365 * 24 * 3_600_000,
    },
  ],
});

const stock = (): BuiltStock => ({
  version: 'built-stock-v1',
  buildingId: 'b-noodle',
  parcelId: 'parcel-1',
  specId: 'brick-two-floor',
  floors: [
    { level: 0, areaM2: 40, use: 'commercial' },
    { level: 1, areaM2: 35, use: 'residential' },
  ],
  state: { condition: 0.8, builtAt: 0 },
});

describe('built stock contract', () => {
  test('accepts floors within the structural spec and derives total area', () => {
    expect(() => assertBuiltStockTerms(specs())).not.toThrow();
    expect(() => assertBuiltStock(stock(), specs().specs)).not.toThrow();
    expect(builtFloorArea(stock())).toBe(75);
    expect(isBuiltFloorUse('mixed')).toBe(true);
    expect(isBuiltFloorUse('palace')).toBe(false);
  });

  test('rejects a floor above the spec, duplicate levels and a bad condition', () => {
    expect(() =>
      assertBuiltStock(
        { ...stock(), floors: [{ level: 2, areaM2: 10, use: 'commercial' }] },
        specs().specs,
      ),
    ).toThrow('above-spec');
    expect(() =>
      assertBuiltStock(
        { ...stock(), floors: [{ level: 0, areaM2: 99, use: 'commercial' }] },
        specs().specs,
      ),
    ).toThrow('area-above-spec');
    expect(() =>
      assertBuiltStock(
        {
          ...stock(),
          floors: [
            { level: 0, areaM2: 10, use: 'commercial' },
            { level: 0, areaM2: 10, use: 'commercial' },
          ],
        },
        specs().specs,
      ),
    ).toThrow('duplicate');
    expect(() => assertBuiltStock({ ...stock(), state: { condition: 2, builtAt: 0 } })).toThrow(
      'condition',
    );
    expect(() => assertBuiltStock({ ...stock(), specId: 'missing' }, specs().specs)).toThrow(
      'unknown-spec',
    );
    expect(() => assertBuiltStock({ ...stock(), version: 'x' as never })).toThrow('version');
    expect(() => assertBuiltStockTerms({ ...specs(), specs: [] })).toThrow('specs');
    expect(() =>
      assertBuiltStockTerms({
        ...specs(),
        specs: [{ ...specs().specs[0]!, materialCosts: {} }],
      }),
    ).toThrow('materials');
  });
});

const utility = (): UtilityNetworkTerms => ({
  version: 'utility-network-v1',
  carriers: [
    { commodity: 'water', storable: false, lossRate: 0.2 },
    { commodity: 'electricity', storable: false, lossRate: 0.05 },
  ],
  assets: [
    {
      assetId: 'asset-water',
      areaId: 'district-1',
      carrier: 'water',
      capacity: 100,
      connectionPoints: 2,
      condition: 0.9,
    },
  ],
  connections: [
    {
      connectionId: 'conn-meter',
      accountId: 'hh-chen',
      carrier: 'water',
      mode: 'metered',
      meterId: 'meter-1',
    },
    {
      connectionId: 'conn-flat',
      accountId: 'e-noodle',
      carrier: 'electricity',
      mode: 'flat-rate',
      monthlyPrice: 80,
    },
  ],
  meters: [{ meterId: 'meter-1', connectionId: 'conn-meter', lastReading: 10, lastReadAt: 0 }],
  rationing: [
    { ruleId: 'peak', carrier: 'electricity', priorityOrder: ['household'], publishedAt: 0 },
  ],
});

describe('utility network contract', () => {
  test('accepts metered and flat-rate connections and the frozen modes', () => {
    expect(() => assertUtilityNetworkTerms(utility())).not.toThrow();
    expect(isNetworkConnectionMode('metered')).toBe(true);
    expect(isNetworkConnectionMode('prepaid')).toBe(false);
  });

  test('rejects a storable carrier, a flat rate with a meter and an unknown carrier', () => {
    expect(() =>
      assertUtilityNetworkTerms({
        ...utility(),
        carriers: [{ commodity: 'water', storable: true as never, lossRate: 0 }],
      }),
    ).toThrow('storable');
    expect(() =>
      assertUtilityNetworkTerms({
        ...utility(),
        connections: [
          {
            connectionId: 'c',
            accountId: 'a',
            carrier: 'water',
            mode: 'flat-rate',
            monthlyPrice: 1,
            meterId: 'm',
          },
        ],
      }),
    ).toThrow('flat-rate-meter');
    expect(() =>
      assertUtilityNetworkTerms({
        ...utility(),
        connections: [{ connectionId: 'c', accountId: 'a', carrier: 'water', mode: 'metered' }],
      }),
    ).toThrow('meter');
    expect(() =>
      assertUtilityNetworkTerms({
        ...utility(),
        assets: [{ ...utility().assets[0]!, carrier: 'gas' }],
      }),
    ).toThrow('unknown-carrier');
    expect(() =>
      assertUtilityNetworkTerms({
        ...utility(),
        meters: [{ ...utility().meters[0]!, connectionId: 'missing' }],
      }),
    ).toThrow('unknown-connection');
    expect(() => assertUtilityNetworkTerms({ ...utility(), version: 'x' as never })).toThrow(
      'version',
    );
  });
});

const reading = (): EnvironmentFieldReading => ({
  locationId: 'near-market',
  kind: 'noise',
  reading: 3,
  ceiling: 10,
  decayPerDay: 0.5,
  at: 0,
});

describe('environment field contract', () => {
  test('accepts a bounded reading and rejects diffusion in W2a', () => {
    expect(isEnvironmentFieldKind('pollution')).toBe(true);
    expect(isEnvironmentFieldKind('smell')).toBe(false);
    expect(() => assertEnvironmentFieldReading(reading())).not.toThrow();
    expect(() =>
      assertEnvironmentFieldTerms({
        version: 'environment-field-v1',
        doseResponses: [{ fieldKind: 'noise', threshold: 1, maxEffect: 0.2, diffusion: 'none' }],
      }),
    ).not.toThrow();
    expect(() => assertEnvironmentFieldReading({ ...reading(), reading: 11 })).toThrow(
      'above-ceiling',
    );
    expect(() => assertEnvironmentFieldReading({ ...reading(), reading: -1 })).toThrow('reading');
    expect(() => assertEnvironmentFieldReading({ ...reading(), kind: 'smell' as never })).toThrow(
      'kind',
    );
    expect(() =>
      assertEnvironmentFieldTerms({
        version: 'environment-field-v1',
        doseResponses: [
          { fieldKind: 'noise', threshold: 1, maxEffect: 0.2, diffusion: 'local' as never },
        ],
      }),
    ).toThrow('diffusion');
  });
});
