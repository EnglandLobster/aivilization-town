import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import { describe, expect, test } from 'vitest';
import {
  DEFAULT_TOWN_MAX_RESIDENTS,
  assertTownDefinition,
  assertW1Terms,
  createInMemoryLienPort,
  createInMemoryProcessSessionPort,
  createReducerRegistry,
  townMaxResidents,
  uniqueIds,
  W1_AGENT_ACTION_SLOTS,
  W1_EVENT_TYPES,
  W1_HANDLER_SLOTS,
  type TownDefinition,
  type W1Terms,
} from './index';

const w1: W1Terms = {
  production: {
    version: 'production-process-v2',
    recipes: [
      {
        version: 'production-process-v2',
        id: 'process-1',
        inputs: { Apple: 1 },
        outputs: { Bread: 1 },
        byproducts: {},
        skillRequirements: [{ tier: 'general', workMs: 1_000 }],
        siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1_000 },
        tools: [],
        industryTag: 'food',
      },
    ],
  },
  capacity: {
    version: 'premises-capacity-v2',
    facilities: [
      {
        kind: 'stove',
        role: 'production',
        capacity: { semantics: 'time-slot', slots: 1, slotMs: 1_000 },
      },
    ],
  },
  land: {
    version: 'land-tenure-v1',
    parcels: [
      { version: 'land-tenure-v1', parcelId: 'p1', owner: 'public', areaSqm: 10, use: 'shop' },
    ],
    leases: [
      {
        version: 'land-tenure-v1',
        leaseId: 'l1',
        parcelId: 'p1',
        lessorId: 'town',
        lesseeId: 'r1',
        use: 'shop',
        from: 0,
        to: 100,
        rentPerPeriod: 10,
        due: { version: 'due-schedule-v1', cadence: 'monthly', firstDueAt: 30, graceMs: 0 },
        transferable: true,
        subleaseAllowed: true,
      },
    ],
  },
  skills: {
    version: 'skill-tiers-v1',
    industryTags: ['food'],
    practiceHoursToTier: [100, 500],
    foundingQualifications: [
      {
        version: 'skill-tiers-v1',
        residentId: 'r1',
        industryTag: 'food',
        tier: 'skilled',
        origin: 'founding',
        earnedAt: 0,
      },
    ],
  },
  orders: {
    version: 'standing-orders-v1',
    maxOpenPerResident: 3,
    executionCadenceMs: 1_000,
    defaultDue: { version: 'due-schedule-v1', cadence: 'daily', firstDueAt: 1_000, graceMs: 0 },
  },
  credit: { version: 'secured-credit-v1', maxLtvBps: 7_000, minPledgeValue: 1 },
  port: {
    version: 'outside-port-v3',
    currency: 'CNY',
    portDistanceKm: 10,
    freightPerKgKm: 0.5,
    goods: [
      {
        commodity: 'Apple',
        unitWeightKg: 1,
        path: { referencePrice: 10, meanReversion: 0.1, volatility: 0.05, min: 5, max: 20 },
        importMarkup: 0.1,
        exportDiscount: 0.1,
        dailyImportDepth: 100,
        dailyExportDepth: 100,
      },
    ],
  },
  transfers: {
    version: 'definition-transfers-v1',
    currency: 'CNY',
    rules: [{ ruleId: 'g', kind: 'superior-grant', cadence: 'monthly', perCapita: 1 }],
  },
  sectorTax: {
    version: 'sector-tax-v1',
    currency: 'CNY',
    items: [{ industryTag: 'food', rateBps: 300, threshold: 0 }],
  },
  openingBalanceSheet: {
    version: 'opening-balance-sheet-v1',
    currency: 'CNY',
    accounts: [
      {
        sector: 'household',
        cash: 100,
        deposits: 0,
        loansReceivable: 0,
        loansPayable: 0,
        inventoryValue: 0,
        fixedCapitalValue: 0,
      },
    ],
  },
};

const withW1 = (part: W1Terms): TownDefinition => ({
  ...structuredClone(TOWN_DEFINITION_V0),
  w1: part,
});

describe('W1 town-definition part', () => {
  test('accepts a complete W1 clause set and keeps pre-W1 defaults', () => {
    expect(() => assertW1Terms(w1)).not.toThrow();
    expect(() => assertTownDefinition(withW1(w1))).not.toThrow();
    expect(assertTownDefinition(TOWN_DEFINITION_V0)).toBeUndefined();
    expect(townMaxResidents(TOWN_DEFINITION_V0)).toBe(DEFAULT_TOWN_MAX_RESIDENTS);
    expect(
      townMaxResidents({
        scale: { capacity: { districtMaxResidents: 120, townMaxResidents: 500 } },
      }),
    ).toBe(500);
  });

  test('accepts a dining clause whose meals name a real process and refuses a missing one', () => {
    const dining = {
      version: 'dining-service-v1' as const,
      meals: [
        {
          mealId: 'meal-1',
          processId: 'process-1',
          outputCommodity: 'Bread',
          experience: { hot: true, freshlyMade: true, seated: true },
        },
      ],
    };
    expect(() => assertW1Terms({ ...w1, dining })).not.toThrow();
    expect(() =>
      assertW1Terms({
        ...w1,
        dining: { ...dining, meals: [{ ...dining.meals[0]!, processId: 'missing' }] },
      }),
    ).toThrow('invalid-w1-terms:dining:unknown-process:missing');
    expect(() =>
      assertW1Terms({
        ...w1,
        dining: {
          ...dining,
          meals: [
            {
              ...dining.meals[0]!,
              experience: { hot: true, freshlyMade: true } as never,
            },
          ],
        },
      }),
    ).toThrow('invalid-w1-terms:dining:invalid-dining-meal:experience');
  });

  test('cross-checks goods and industry tags against the definition', () => {
    expect(() =>
      assertTownDefinition(
        withW1({
          ...w1,
          production: {
            ...w1.production,
            recipes: [{ ...w1.production.recipes[0]!, outputs: { Truffle: 1 } }],
          },
        }),
      ),
    ).toThrow('invalid-town-definition:unknown-good:w1:Truffle');
    expect(() =>
      assertTownDefinition(
        withW1({
          ...w1,
          sectorTax: {
            ...w1.sectorTax,
            items: [{ industryTag: 'unknown', rateBps: 1, threshold: 0 }],
          },
        }),
      ),
    ).toThrow('invalid-town-definition:unknown-industry-tag:sector-tax:unknown');
    expect(() =>
      assertTownDefinition(
        withW1({
          ...w1,
          production: {
            ...w1.production,
            recipes: [{ ...w1.production.recipes[0]!, industryTag: 'unknown' }],
          },
        }),
      ),
    ).toThrow('invalid-town-definition:unknown-industry-tag:production:unknown');
  });

  test('refuses an unknown w1 key, a bad land reference and a bad capacity', () => {
    expect(() => assertW1Terms({ ...w1, extra: 1 } as never)).toThrow(
      'invalid-w1-terms:unknown:extra',
    );
    expect(() =>
      assertW1Terms({
        ...w1,
        land: { ...w1.land, leases: [{ ...w1.land.leases[0]!, parcelId: 'missing' }] },
      }),
    ).toThrow('invalid-w1-terms:land:unknown-parcel:missing');
    expect(() =>
      assertW1Terms({
        ...w1,
        skills: { ...w1.skills, industryTags: ['a', 'a'] },
      }),
    ).toThrow('invalid-w1-terms:skills:duplicate-tag');
    expect(() =>
      assertW1Terms({
        ...w1,
        skills: { ...w1.skills, practiceHoursToTier: [1] },
      }),
    ).toThrow('invalid-w1-terms:skills:practice-hours');
    expect(() =>
      assertW1Terms({
        ...w1,
        skills: {
          ...w1.skills,
          foundingQualifications: [{ ...w1.skills.foundingQualifications[0]!, industryTag: 'x' }],
        },
      }),
    ).toThrow('invalid-w1-terms:skills:unknown-tag:x');
    expect(() => assertW1Terms({ ...w1, orders: { ...w1.orders, maxOpenPerResident: 0 } })).toThrow(
      'invalid-w1-terms:orders:max-open',
    );
    expect(() => assertW1Terms({ ...w1, credit: { ...w1.credit, maxLtvBps: 10_001 } })).toThrow(
      'invalid-w1-terms:credit:ltv',
    );
    expect(() =>
      assertW1Terms({
        ...w1,
        openingBalanceSheet: {
          ...w1.openingBalanceSheet,
          accounts: [w1.openingBalanceSheet.accounts[0]!, w1.openingBalanceSheet.accounts[0]!],
        },
      }),
    ).toThrow(
      'invalid-w1-terms:openingBalanceSheet:invalid-opening-balance-sheet:duplicate-sector:household',
    );
  });

  test('the opening balance sheet refuses a negative magnitude and unknown sector', () => {
    expect(() =>
      assertW1Terms({
        ...w1,
        openingBalanceSheet: {
          ...w1.openingBalanceSheet,
          accounts: [{ ...w1.openingBalanceSheet.accounts[0]!, cash: -1 }],
        },
      }),
    ).toThrow('invalid-w1-terms:openingBalanceSheet:invalid-opening-balance-sheet:cash:household');
    expect(() =>
      assertW1Terms({
        ...w1,
        openingBalanceSheet: {
          ...w1.openingBalanceSheet,
          accounts: [{ ...w1.openingBalanceSheet.accounts[0]!, sector: 'church' as never }],
        },
      }),
    ).toThrow('invalid-w1-terms:openingBalanceSheet:invalid-opening-balance-sheet:sector:church');
  });
});

describe('W1 seams', () => {
  test('the lien port blocks pledged and under-collateralised moves', () => {
    const port = createInMemoryLienPort();
    expect(port.mayMove('a')).toEqual({ allowed: true });
    port.register({ pledgeId: 'p', assetId: 'a', debtorId: 'r', lenderId: 'bank', value: 100 });
    expect(port.activeLien('a')?.pledgeId).toBe('p');
    expect(port.mayMove('a')).toEqual({ allowed: false, reason: 'pledged', pledgeId: 'p' });
    expect(port.mayMove('a', 90)).toEqual({
      allowed: false,
      reason: 'below-pledge-value',
      pledgeId: 'p',
    });
    expect(port.mayMove('a', 100)).toEqual({ allowed: true });
    port.release('a');
    expect(port.mayMove('a')).toEqual({ allowed: true });
  });

  test('the process session port keeps a slot, a person and a tool exclusive', () => {
    const port = createInMemoryProcessSessionPort();
    const base = {
      sessionId: 's1',
      processId: 'cook',
      stationId: 'stove',
      actorId: 'r1',
      slot: 0,
      from: 0,
      to: 10,
      toolBatchIds: ['t1'],
    };
    expect(port.request(base)).toEqual({ accepted: true });
    expect(port.request({ ...base, sessionId: 's2', actorId: 'r2' })).toEqual({
      accepted: false,
      reason: 'station-slot-taken',
    });
    expect(port.request({ ...base, sessionId: 's3', stationId: 'other', slot: 1 })).toEqual({
      accepted: false,
      reason: 'actor-busy',
    });
    expect(
      port.request({
        ...base,
        sessionId: 's4',
        stationId: 'other',
        slot: 1,
        actorId: 'r2',
      }),
    ).toEqual({ accepted: false, reason: 'tool-busy' });
    expect(
      port.request({
        ...base,
        sessionId: 's5',
        stationId: 'other',
        slot: 1,
        actorId: 'r2',
        toolBatchIds: ['t2'],
      }),
    ).toEqual({ accepted: true });
    expect(port.activeSessions()).toHaveLength(2);
    port.release('s1');
    port.release('s5');
    expect(port.activeSessions()).toHaveLength(0);
    port.reset();
  });

  test('the slice registry copies only the touched entities', () => {
    type State = { readonly items: Readonly<Record<string, { readonly n: number }>> };
    const registry = createReducerRegistry<{ readonly n: number }, { readonly id: string }>({
      stateOf: (state) => (state as State).items,
      replaceState: (state, items) => ({ ...(state as State), items }),
    });
    registry.register({
      key: 'increment',
      entitiesOf: (event) => uniqueIds([event.id, undefined, '']),
      apply: (current) => ({ n: (current?.n ?? 0) + 1 }),
    });
    const before: State = { items: { a: { n: 1 }, b: { n: 1 } } };
    const after = registry.apply(before, { id: 'a' }) as State;
    expect(after.items.a?.n).toBe(2);
    expect(after.items.b).toBe(before.items.b);
    expect(() =>
      registry.register({ key: 'increment', entitiesOf: () => [], apply: () => undefined }),
    ).toThrow('duplicate-reducer:increment');
    const added = registry.apply(before, { id: 'missing' }) as State;
    expect(added.items.missing?.n).toBe(1);
    expect(added.items.b).toBe(before.items.b);
  });

  test('handler and action slots name real W1 events and unique modules', () => {
    const eventTypes = new Set<string>(W1_EVENT_TYPES);
    for (const slot of W1_HANDLER_SLOTS)
      for (const type of slot.eventTypes) expect(eventTypes.has(type), type).toBe(true);
    expect(new Set(W1_HANDLER_SLOTS.map((slot) => slot.family)).size).toBe(W1_HANDLER_SLOTS.length);
    expect(new Set(W1_AGENT_ACTION_SLOTS.map((slot) => slot.command)).size).toBe(
      W1_AGENT_ACTION_SLOTS.length,
    );
    const modules = new Set(W1_HANDLER_SLOTS.map((slot) => slot.module));
    for (const slot of W1_AGENT_ACTION_SLOTS)
      expect(modules.has(slot.module), slot.module).toBe(true);
  });
});
