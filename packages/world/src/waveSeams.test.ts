import { type CharterKernel } from '@aivilization/authority';
import { type CombinationLaw } from '@aivilization/materials';
import { type PresenceServiceCatalogV2 } from '@aivilization/commerce';
import { describe, expect, test } from 'vitest';
import {
  applyRegisteredWorldEvent,
  registerWorldEventApplier,
  registeredWorldEventAppliers,
} from './worldAppliers';
import { applyW1ProjectionEvent } from './w1Applier';
import { assertW2Terms, isW2Name, w2IndustryTags, w2NamedGoods, type W2Terms } from './w2Terms';
import { type WorldProjection, createWorldProjection } from './projection';
import { type WorldEvent } from './events';
import { assertW2bTerms, isW2bName, w2bNamedGoods, type W2bTerms } from './w2bTerms';
import { applyW2bHazardEvent } from './w2bHazardApplier';
import { applyW2bLossEvent } from './w2bLossApplier';
import { applyW2bStatisticsEvent } from './w2bStatisticsApplier';
import { applyW2bInsuranceEvent } from './w2bInsuranceApplier';
import { applyW2bAdjudicationEvent } from './w2bAdjudicationApplier';
import { applyW2bResearchEvent } from './w2bResearchApplier';
import { applyW2bRegistryEvent } from './w2bRegistryApplier';
import { applyW2bMasteryEvent } from './w2bMasteryApplier';
import { applyW2bTransferEvent } from './w2bTransferApplier';
import { applyW2bCommonsEvent } from './w2bCommonsApplier';
import { applyW3CityEvent } from './w3CityApplier';
import { applyW3InstitutionEvent } from './w3InstitutionApplier';
import { applyW3PropertyEvent } from './w3PropertyApplier';
import { assertW3Terms, isW3Name, w3NamedGoods, type W3Terms } from './w3Terms';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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
import { createW4PortBindings } from './w4PortBindings';
import { W3_EVENT_TYPES } from './w3Events';
import { W2B_EVENT_TYPES } from './w2bEvents';
import { W2B_COMMERCE_EVENT_TYPES } from './w2bCommerceEvents';

const charter = (): CharterKernel => ({
  version: 'charter-kernel-v1',
  subjectId: 'e-noodle',
  revision: 1,
  roles: [
    { roleId: 'manager', subjectId: 'e-noodle', operationIds: ['schedule'], delegable: false },
  ],
  grants: [
    {
      grantId: 'g-1',
      roleId: 'manager',
      actorId: 'r-manager',
      subjectId: 'e-noodle',
      operationIds: ['schedule'],
      source: 'charter-grant',
      status: 'active',
      grantedAt: 0,
      revision: 1,
    },
  ],
  appointments: [{ appointmentId: 'a-1', roleId: 'manager', holderId: 'r-manager', from: 0 }],
  holdings: [],
  amendment: { revision: 1, proposerRoles: ['manager'], consentBps: 5_000, maxDelegationDepth: 1 },
});

const law = (): CombinationLaw => ({
  version: 'combination-law-v1',
  lawId: 'cook-noodles',
  outputCommodity: 'noodles',
  primitives: [{ kind: 'weighted', inputIds: ['flour', 'water'], weights: [1, 1] }],
  extensiveAttributeIds: ['mass'],
  intensiveAttributeIds: ['taste'],
  technique: { knobId: 'heat', value: 0.5, min: 0, max: 1 },
  hiddenParameterSlot: 'definition-seed-v1',
  masterySlot: 'tier-nominal-v1',
});

const presence = (): PresenceServiceCatalogV2 => ({
  version: 'presence-service-v2',
  services: [
    {
      version: 'presence-service-v2',
      serviceId: 'eat-noodles',
      processId: 'cook-noodles',
      slotKind: 'seat-slot',
      slotDurationMs: 1_800_000,
      capacity: 8,
      price: 12,
    },
  ],
});

const terms = (): W2Terms => ({
  attributeSpace: {
    version: 'attribute-space-v1',
    dimensions: [
      { id: 'mass', kind: 'extensive', min: 0, max: 10 },
      { id: 'taste', kind: 'intensive', min: 0, max: 1 },
    ],
    points: [{ commodity: 'noodles', coordinates: { mass: 3, taste: 0.6 } }],
  },
  hedonicPricing: {
    version: 'hedonic-pricing-v1',
    base: 5,
    terms: [{ dimensionId: 'mass', weight: 1 }],
    saturation: 4,
  },
  combinationLaws: [law()],
  charter: charter(),
  directiveScope: {
    version: 'directive-scope-v1',
    occupations: ['chef'],
    shifts: [
      { weekdays: [1, 2, 3, 4, 5], startMinute: 540, endMinute: 840, locationIds: ['noodle-shop'] },
    ],
    maxOvertimeMs: 3_600_000,
    industryTags: ['food'],
  },
  builtStock: {
    version: 'built-stock-v1',
    specs: [
      {
        specId: 'brick-two-floor',
        materialCosts: { bricks: 100 },
        maxFloors: 2,
        maxFloorAreaM2: 60,
        designLifeMs: 30 * 365 * 24 * 3_600_000,
      },
    ],
  },
  lifeCourse: {
    version: 'life-course-v2',
    stages: [
      { stage: 'infant', minAgeDays: 0, maxAgeDays: 730 },
      { stage: 'child', minAgeDays: 730, maxAgeDays: 3650 },
      { stage: 'adolescent', minAgeDays: 3650, maxAgeDays: 6570 },
      { stage: 'adult', minAgeDays: 6570, maxAgeDays: 21900 },
      { stage: 'elder', minAgeDays: 21900 },
    ],
    birth: {
      version: 'birth-procedure-v1',
      gestationDays: 280,
      requiresBothPartners: true,
      registersNewResident: true,
    },
    brainThreshold: { ageDays: 3650, profile: 'light' },
    retirement: { retirementAgeDays: 21900, pensionScheduleId: 'pension-v2' },
  },
  skillTiers: {
    version: 'skill-tiers-v2',
    tiers: [
      { tier: 'apprentice', practiceHours: 0, requiresExam: false },
      { tier: 'general', practiceHours: 100, requiresExam: false },
      { tier: 'skilled', practiceHours: 400, requiresExam: true },
      { tier: 'professional', practiceHours: 1200, requiresExam: true },
      { tier: 'master', practiceHours: 3000, requiresExam: true },
    ],
    apprenticeships: [
      {
        version: 'apprenticeship-v1',
        masterId: 'r-chef',
        apprenticeId: 'r-apprentice',
        industryTag: 'food',
        trainingHours: 600,
        masterPresentFactor: 0.5,
      },
    ],
  },
  partnership: {
    version: 'partnership-v1',
    form: 'general',
    members: [
      { memberId: 'r-manager', contribution: 10_000, profitShareBps: 6_000 },
      { memberId: 'r-chef', contribution: 5_000, profitShareBps: 4_000 },
    ],
    jointLiability: true,
  },
  guarantee: {
    version: 'credit-guarantee-v1',
    guaranteeId: 'g-1',
    contractId: 'loan-1',
    guarantorId: 'r-manager',
    debtorId: 'r-chef',
    creditorId: 'bank',
    maxAmount: 1_000,
    agreedAt: 0,
  },
  presenceService: presence(),
  visitors: [
    {
      version: 'visitors-v1',
      visitorId: 'v-1',
      reason: 'passerby',
      arrivesAt: 0,
      leavesAt: 3,
      walletId: 'wallet-v-1',
      brainProfile: 'light',
    },
  ],
  utilityNetwork: {
    version: 'utility-network-v1',
    carriers: [{ commodity: 'water', storable: false, lossRate: 0.2 }],
    assets: [],
    connections: [],
    meters: [],
    rationing: [],
  },
  wasteStock: {
    version: 'waste-stock-v1',
    stocks: [
      {
        version: 'waste-stock-v1',
        locationId: 'near-market',
        commodity: 'kitchen-waste',
        quantity: 3,
        kind: 'bad-thing',
        since: 0,
      },
    ],
  },
  environmentField: {
    version: 'environment-field-v1',
    doseResponses: [{ fieldKind: 'noise', threshold: 1, maxEffect: 0.2, diffusion: 'none' }],
  },
  sectorTax: {
    version: 'sector-tax-v2',
    items: [
      { industryTag: 'food', rate: 0.05, threshold: 100 },
      { industryTag: 'retail', rate: -0.1, threshold: 0, budgetAccountId: 'budget-affairs' },
    ],
  },
  interruptFilter: {
    version: 'interrupt-filter-v1',
    residentId: 'r-manager',
    exceptionIds: ['r-chef'],
    emergencyCategories: ['medical-emergency'],
    revision: 1,
  },
  lowCashReminder: {
    version: 'enterprise-lifecycle-reminder-v1',
    mode: 'remind-only',
    threshold: 500,
    visibleTo: 'owner-only',
    consequences: 'none',
  },
});

describe('W2 definition part', () => {
  test('accepts the frozen clauses and exposes their names', () => {
    expect(() => assertW2Terms(terms())).not.toThrow();
    expect(w2NamedGoods(terms())).toContain('noodles');
    expect(w2IndustryTags(terms())).toEqual(expect.arrayContaining(['food', 'retail']));
    expect(isW2Name('food')).toBe(true);
    expect(isW2Name(' food ')).toBe(false);
  });

  test('rejects an unknown key and an unproven combination law', () => {
    expect(() => assertW2Terms({ ...terms(), extra: true } as never)).toThrow('unknown');
    expect(() =>
      assertW2Terms({ ...terms(), combinationLaws: [{ ...law(), outputCommodity: 'unknown' }] }),
    ).toThrow('unknown-output-point');
    expect(() =>
      assertW2Terms({
        ...terms(),
        hedonicPricing: {
          ...terms().hedonicPricing,
          terms: [{ dimensionId: 'unknown', weight: 1 }],
        },
      }),
    ).toThrow('unknown-dimension');
    expect(() => assertW2Terms({ ...terms(), version: 'x' } as never)).toThrow('unknown');
    expect(() =>
      assertW2Terms({
        ...terms(),
        visitors: [terms().visitors[0]!, terms().visitors[0]!],
      }),
    ).toThrow('duplicate');
  });
});

describe('W2a ports and applier registry', () => {
  test('W1 is the first registered family and a new family appends, never replaces', () => {
    expect(registeredWorldEventAppliers()[0]).toBe(applyW1ProjectionEvent);
    const projection = {} as WorldProjection;
    expect(
      applyRegisteredWorldEvent(projection, { type: 'NoSuchEvent' } as unknown as WorldEvent),
    ).toBeUndefined();
    const before = registeredWorldEventAppliers().length;
    // The probe family owns one event type of its own, so it leaves every other family's events
    // (and the later registry checks in this process) untouched.
    const probe = { type: 'SeamProbeApplied' } as unknown as WorldEvent;
    const stub = (current: WorldProjection, event: WorldEvent): WorldProjection | undefined =>
      event.type === probe.type ? current : undefined;
    registerWorldEventApplier(stub);
    registerWorldEventApplier(stub);
    expect(registeredWorldEventAppliers().length).toBe(before + 1);
    expect(applyRegisteredWorldEvent(projection, probe)).toBe(projection);
    expect(
      applyRegisteredWorldEvent(projection, { type: 'NoSuchEvent' } as unknown as WorldEvent),
    ).toBeUndefined();
  });
});

const statisticsTerms = (): W2bTerms => ({
  statistics: {
    version: 'public-statistics-v1',
    methodId: 'county-monthly',
    methodVersion: 'method-1',
    periodDays: 30,
    lagDays: 5,
    suppression: { version: 'public-statistics-v1', thresholdK: 3, secondarySuppression: true },
    priceBasket: {
      version: 'public-statistics-v1',
      basePeriod: '2024-01',
      items: [{ commodity: 'noodles', weight: 1 }],
    },
  },
});

describe('W2b definition part', () => {
  test('accepts the frozen clauses, an empty part and its names', () => {
    expect(() => assertW2bTerms({})).not.toThrow();
    expect(() => assertW2bTerms(statisticsTerms())).not.toThrow();
    expect(w2bNamedGoods(statisticsTerms())).toEqual(['noodles']);
    expect(isW2bName('noodles')).toBe(true);
    expect(isW2bName(' noodles ')).toBe(false);
  });

  test('rejects an unknown key and a broken clause', () => {
    expect(() => assertW2bTerms({ ...statisticsTerms(), extra: true } as never)).toThrow('unknown');
    expect(() =>
      assertW2bTerms({
        statistics: { ...statisticsTerms().statistics!, periodDays: 0 },
      }),
    ).toThrow('period');
    expect(() =>
      assertW2bTerms({
        statistics: {
          ...statisticsTerms().statistics!,
          priceBasket: { ...statisticsTerms().statistics!.priceBasket, items: [] },
        },
      }),
    ).toThrow('basket');
  });
});

describe('W2b ports and applier registry', () => {
  test('W1 stays first and every W2b family is registered, empty and non-replacing', () => {
    expect(registeredWorldEventAppliers()[0]).toBe(applyW1ProjectionEvent);
    const registered = registeredWorldEventAppliers();
    for (const applier of [
      applyW2bStatisticsEvent,
      applyW2bHazardEvent,
      applyW2bLossEvent,
      applyW2bInsuranceEvent,
      applyW2bAdjudicationEvent,
      applyW2bResearchEvent,
      applyW2bRegistryEvent,
      applyW2bMasteryEvent,
      applyW2bTransferEvent,
      applyW2bCommonsEvent,
    ])
      expect(registered).toContain(applier);
    const projection = {} as WorldProjection;
    for (const applier of registered.slice(1))
      expect(applier(projection, { type: 'NoSuchEvent' } as unknown as WorldEvent)).toBeUndefined();
    expect(
      applyRegisteredWorldEvent(projection, { type: 'NoSuchEvent' } as unknown as WorldEvent),
    ).toBeUndefined();
  });
});

const w3Terms = (): W3Terms => ({
  custody: { version: 'court-custody-v1', auctionStepBps: 1_000, minimumListingWindowMs: 1 },
  claims: { version: 'transferable-claims-v1', registerAssignments: true },
  constructionLedger: { version: 'built-stock-process-v1', maximumWasteBps: 500 },
});

describe('W3 definition part', () => {
  test('accepts an empty part and the frozen clauses', () => {
    expect(() => assertW3Terms({})).not.toThrow();
    expect(() => assertW3Terms(w3Terms())).not.toThrow();
    expect(w3NamedGoods(w3Terms())).toEqual([]);
    expect(isW3Name('district-old-town-center')).toBe(true);
    expect(isW3Name(' ')).toBe(false);
  });

  test('rejects an unknown key and a broken clause', () => {
    expect(() => assertW3Terms({ ...w3Terms(), extra: true } as never)).toThrow('unknown');
    expect(() =>
      assertW3Terms({
        custody: { version: 'court-custody-v1', auctionStepBps: 0, minimumListingWindowMs: 1 },
      }),
    ).toThrow('auction-step');
  });
});

describe('W3 ports and applier registry', () => {
  test('the three W3 families are registered, empty and non-replacing', () => {
    const registered = registeredWorldEventAppliers();
    for (const applier of [applyW3InstitutionEvent, applyW3PropertyEvent, applyW3CityEvent])
      expect(registered).toContain(applier);
    const projection = {} as WorldProjection;
    for (const applier of [applyW3InstitutionEvent, applyW3PropertyEvent, applyW3CityEvent])
      expect(applier(projection, { type: 'NoSuchEvent' } as unknown as WorldEvent)).toBeUndefined();
    expect(
      applyRegisteredWorldEvent(projection, { type: 'NoSuchEvent' } as unknown as WorldEvent),
    ).toBeUndefined();
  });
});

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
  test('the bindings answer every port over an empty town', () => {
    const projection = createWorldProjection({ agents: [], clock: { now: 0, tickDurationMs: 1 } });
    const bound = createW4PortBindings(projection, {});
    expect(Object.keys(bound).sort()).toEqual(['locatedStock', 'taxClaims']);
    expect(bound.taxClaims.outstandingTaxClaims('e-1', 0)).toEqual([]);
    expect(bound.locatedStock.stockHolderOf('e-1', 'shop')).toBe('enterprise:e-1');
  });
});
