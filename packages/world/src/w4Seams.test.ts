import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { applyW4BankingEvent } from './w4BankingApplier';
import { applyW4MetroEvent } from './w4MetroApplier';
import {
  W4_BANKING_EVENT_TYPES,
  W4_BLOCK_APPLIER_NAMES,
  W4_EVENT_OWNERS,
  W4_EVENT_TYPES,
  W4_METRO_EVENT_TYPES,
} from './w4Events';
import {
  assertW4Terms,
  w4CrossPartFailures,
  w4NamedGoods,
  W4_SIGNIFICANT_EVENT_KINDS,
  type W4Terms,
} from './w4Terms';
import { createW4PortDoubles, W4_PORT_NAMES } from './w4Ports';
import { createW4PortBindings } from './w4PortBindings';
import { applyRegisteredWorldEvent, registeredWorldEventAppliers } from './worldAppliers';
import { createWorldProjection, type WorldProjection } from './projection';
import type { WorldEvent } from './events';
import { W3_EVENT_TYPES } from './w3Events';
import { W2B_EVENT_TYPES } from './w2bEvents';
import { W2B_COMMERCE_EVENT_TYPES } from './w2bCommerceEvents';

/** Every `readonly Name:` key of the event payload maps declared before W4 (Z1). */
function priorWorldEventTypes(): Set<string> {
  const names = new Set<string>([
    ...W3_EVENT_TYPES,
    ...W2B_EVENT_TYPES,
    ...W2B_COMMERCE_EVENT_TYPES,
  ]);
  for (const file of ['events.ts', 'w1Events.ts', 'w2aEvents.ts', 'w2bEvents.ts', 'w3Events.ts']) {
    const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
    for (const match of source.matchAll(
      /^\s+readonly ([A-Z][A-Za-z0-9]+): [A-Z][A-Za-z0-9]+Payload;$/gmu,
    ))
      names.add(match[1]!);
  }
  return names;
}

const regulator = {
  version: 'bank-regulator-v1',
  reserveRequirementBps: 620,
  minimumCapitalRatioBps: 1_050,
  resolutionCapitalRatioBps: 400,
  loanPrimeRateOneYearBps: 300,
  loanPrimeRateFiveYearBps: 350,
  riskWeightsBps: {
    loan: 10_000,
    mortgage: 5_000,
    'public-bond': 0,
    interbank: 2_000,
    reserves: 0,
  },
} as const;

describe('W4 event vocabulary (Z1, Z2, Z4)', () => {
  test('43 frozen types: 27 banking + 16 metro, disjoint, and new to the repository', () => {
    expect(W4_BANKING_EVENT_TYPES).toHaveLength(27);
    expect(W4_METRO_EVENT_TYPES).toHaveLength(16);
    expect(W4_EVENT_TYPES).toHaveLength(43);
    expect(new Set(W4_EVENT_TYPES).size).toBe(43);
    const banking = new Set<string>(W4_BANKING_EVENT_TYPES);
    expect(W4_METRO_EVENT_TYPES.filter((type) => banking.has(type))).toEqual([]);
    const prior = priorWorldEventTypes();
    expect(prior.size).toBeGreaterThan(300);
    expect(W4_EVENT_TYPES.filter((type) => prior.has(type))).toEqual([]);
  });

  test('each type has exactly one owner among the two block appliers; block Ⅲ owns none', () => {
    expect(W4_BLOCK_APPLIER_NAMES).toEqual(['w4BankingApplier', 'w4MetroApplier']);
    expect(Object.keys(W4_EVENT_OWNERS).sort()).toEqual([...W4_EVENT_TYPES].sort());
    for (const type of W4_BANKING_EVENT_TYPES)
      expect(W4_EVENT_OWNERS[type]).toBe('w4BankingApplier');
    for (const type of W4_METRO_EVENT_TYPES) expect(W4_EVENT_OWNERS[type]).toBe('w4MetroApplier');
  });

  test('both appliers are registered and return undefined outside their own family', () => {
    const registered = registeredWorldEventAppliers();
    expect(registered).toContain(applyW4BankingEvent);
    expect(registered).toContain(applyW4MetroEvent);
    const projection = {} as WorldProjection;
    const outside = (types: readonly string[]) =>
      ['NoSuchEvent', 'TradeExecuted', 'CustodyOpened', ...types].map(
        (type) => ({ type, payload: {} }) as unknown as WorldEvent,
      );
    for (const event of outside(W4_METRO_EVENT_TYPES))
      expect(applyW4BankingEvent(projection, event)).toBeUndefined();
    for (const event of outside(W4_BANKING_EVENT_TYPES))
      expect(applyW4MetroEvent(projection, event)).toBeUndefined();
    expect(
      applyRegisteredWorldEvent(projection, { type: 'NoSuchEvent' } as unknown as WorldEvent),
    ).toBeUndefined();
  });
});

describe('W4 definition part', () => {
  const terms = (): W4Terms => ({
    banking: {
      regulator,
      pledgeEnforcement: {
        version: 'pledge-enforcement-v1',
        methods: ['automatic-transfer', 'judicial-auction'],
        graceDays: 3,
      },
    },
    brain: {
      brainTiers: {
        version: 'heterogeneous-brain-v1',
        tierAShareCapBps: 1_000,
        significantEventWindowHours: 24,
        tierCQuietDays: 3,
        largeTradeShareBps: 2_000,
        healthThreshold: 30,
        organisationSeatEmployees: 3,
      },
    },
  });

  test('accepts an empty part, each empty block and the frozen clauses', () => {
    expect(() => assertW4Terms({})).not.toThrow();
    expect(() => assertW4Terms({ banking: {}, metro: {}, brain: {} })).not.toThrow();
    expect(() => assertW4Terms(terms())).not.toThrow();
    expect(w4NamedGoods(terms())).toEqual([]);
    expect(W4_SIGNIFICANT_EVENT_KINDS).toHaveLength(12);
  });

  test('refuses an unknown block or clause, a broken clause and a bank without its regulator', () => {
    expect(() => assertW4Terms({ extra: {} } as never)).toThrow('invalid-w4-terms:unknown:extra');
    expect(() => assertW4Terms({ banking: { extra: true } } as never)).toThrow(
      'banking:unknown:extra',
    );
    expect(() =>
      assertW4Terms({ banking: { regulator: { ...regulator, resolutionCapitalRatioBps: 2_000 } } }),
    ).toThrow('resolution-below-capital');
    expect(() =>
      assertW4Terms({
        banking: {
          bank: {
            version: 'local-commercial-bank-v1',
            minimumPaidInCapitalCents: 100_000_000,
            eligiblePremisesTypes: ['银行'],
            sheetLagMonths: 1,
          },
        },
      }),
    ).toThrow('banking:regulator-required');
    expect(() =>
      assertW4Terms({
        metro: {
          tax: {
            version: 'tax-collection-v1',
            assessedBases: ['property-holding', 'wages'],
            collectedBases: ['wages'],
            dueDays: 15,
            openingAnnualRevenue: 1_000_000,
          },
        },
      }),
    ).toThrow('double-taxation:wages');
  });

  test('cross-part: tax needs the constitution; a district office needs a scoped institution', () => {
    const w4: W4Terms = {
      metro: {
        tax: {
          version: 'tax-collection-v1',
          assessedBases: ['property-holding'],
          collectedBases: ['wages'],
          dueDays: 15,
          openingAnnualRevenue: 0,
        },
        districtAdmin: {
          version: 'district-administration-v1',
          offices: [
            {
              officeId: 'office-district-cbd',
              componentId: 'institution-district-cbd',
              districtId: 'district-cbd',
              acts: ['plot-permit'],
              seats: 1,
            },
          ],
        },
      },
    };
    expect(w4CrossPartFailures(w4, undefined)).toEqual([
      'tax:constitution-required',
      'districtAdmin:unknown-district:district-cbd',
      'districtAdmin:scoped-institution-required:office-district-cbd',
    ]);
  });
});

describe('W4 ports (S5)', () => {
  test('the doubles answer only from construction data: single pool and W3 tax claims', () => {
    const ports = createW4PortDoubles({
      taxClaims: { 'e-1': [{ claimId: 'c-1', cents: 12_345, factId: 'f-1', at: 10 }] },
      locatedHolders: { 'e-2/shop': 'enterprise:e-2@branch-1' },
    });
    expect(Object.keys(ports).sort()).toEqual([...W4_PORT_NAMES].sort());
    expect(ports.taxClaims.outstandingTaxClaims('e-1', 5)).toEqual([]);
    expect(ports.taxClaims.outstandingTaxClaims('e-1', 10)).toEqual([
      { claimId: 'c-1', cents: 12_345, factId: 'f-1' },
    ]);
    expect(ports.locatedStock.stockHolderOf('e-1', 'shop')).toBe('enterprise:e-1');
    expect(ports.locatedStock.stockHolderOf('e-2', 'shop')).toBe('enterprise:e-2@branch-1');
  });

  test('the Wave 0 bindings answer every port over an empty town', () => {
    const projection = createWorldProjection({ agents: [], clock: { now: 0, tickDurationMs: 1 } });
    const bound = createW4PortBindings(projection, {});
    expect(Object.keys(bound).sort()).toEqual([...W4_PORT_NAMES].sort());
    expect(bound.taxClaims.outstandingTaxClaims('e-1', 0)).toEqual([]);
    expect(bound.locatedStock.stockHolderOf('e-1', 'shop')).toBe('enterprise:e-1');
  });
});
