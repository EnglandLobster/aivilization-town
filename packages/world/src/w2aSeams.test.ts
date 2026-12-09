import type { CharterKernel } from '@aivilization/authority';
import type { CombinationLaw } from '@aivilization/materials';
import type { PresenceServiceCatalogV2 } from '@aivilization/commerce';
import { describe, expect, test } from 'vitest';
import {
  applyRegisteredWorldEvent,
  registerWorldEventApplier,
  registeredWorldEventAppliers,
} from './worldAppliers';
import { applyW1ProjectionEvent } from './w1Applier';
import { assertW2Terms, isW2Name, w2IndustryTags, w2NamedGoods, type W2Terms } from './w2Terms';
import { createW2aPortDoubles } from './w2aPorts';
import type { WorldProjection } from './projection';
import type { WorldEvent } from './events';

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
  test('the doubles answer only from their construction data', () => {
    const ports = createW2aPortDoubles({
      grants: charter().grants,
      scopes: {
        'agreement-1': {
          version: 'directive-scope-v1',
          occupations: ['chef'],
          shifts: [
            {
              weekdays: [1],
              startMinute: 540,
              endMinute: 840,
              locationIds: ['noodle-shop'],
            },
          ],
          maxOvertimeMs: 3_600_000,
          industryTags: ['food'],
        },
      },
      guardians: { 'r-child': 'r-parent' },
      guardianOperations: [
        { guardianId: 'r-parent', wardId: 'r-child', operationId: 'inherit-cash' },
      ],
      availability: { 'conn-1': 5 },
      fieldReadings: { 'near-market': 2 },
      interruptPreferences: {
        'r-sleeper': { exceptionIds: ['r-parent'], emergencyCategories: ['ward-in-danger'] },
      },
    });
    expect(
      ports.charter.authorize({
        subjectId: 'e-noodle',
        actorId: 'r-manager',
        roleId: 'manager',
        operationId: 'schedule',
        at: 1,
      }),
    ).toBe(true);
    expect(
      ports.charter.authorize({
        subjectId: 'e-noodle',
        actorId: 'r-manager',
        roleId: 'manager',
        operationId: 'pay-wages',
        at: 1,
      }),
    ).toBe(false);
    expect(ports.directiveScope.scopeFor('agreement-1')?.version).toBe('directive-scope-v1');
    expect(ports.directiveScope.scopeFor('missing')).toBeUndefined();
    expect(
      ports.directiveScope.isWithinScope({
        agreementId: 'agreement-1',
        managerId: 'r-manager',
        workerId: 'r-chef',
        occupation: 'chef',
        industryTag: 'food',
        weekday: 1,
        startMinute: 600,
        endMinute: 700,
        locationId: 'noodle-shop',
        overtimeMs: 0,
      }),
    ).toBe(true);
    expect(
      ports.directiveScope.isWithinScope({
        agreementId: 'agreement-1',
        managerId: 'r-manager',
        workerId: 'r-chef',
        occupation: 'chef',
        industryTag: 'food',
        weekday: 2,
        startMinute: 600,
        endMinute: 700,
        locationId: 'noodle-shop',
        overtimeMs: 0,
      }),
    ).toBe(false);
    expect(ports.guardianship.guardianOf('r-child')).toBe('r-parent');
    expect(
      ports.guardianship.authorizes({
        guardianId: 'r-parent',
        wardId: 'r-child',
        operationId: 'inherit-cash',
      }),
    ).toBe(true);
    expect(
      ports.guardianship.authorizes({
        guardianId: 'r-parent',
        wardId: 'r-child',
        operationId: 'sell-house',
      }),
    ).toBe(false);
    expect(ports.network.available('conn-1', 0)).toBe(5);
    expect(ports.network.available('missing', 0)).toBe(0);
    expect(ports.environment.readingAt('near-market', 'noise', 0)).toBe(2);
    expect(ports.environment.readingAt('elsewhere', 'noise', 0)).toBe(0);
    expect(
      ports.interruptFilter.shouldWake({
        residentId: 'r-sleeper',
        senderId: 'r-parent',
        category: 'ordinary',
        asleep: true,
      }),
    ).toBe(true);
    expect(
      ports.interruptFilter.shouldWake({
        residentId: 'r-sleeper',
        senderId: 'r-stranger',
        category: 'ward-in-danger',
        asleep: true,
      }),
    ).toBe(true);
    expect(
      ports.interruptFilter.shouldWake({
        residentId: 'r-sleeper',
        senderId: 'r-stranger',
        category: 'ordinary',
        asleep: true,
      }),
    ).toBe(false);
    expect(
      ports.interruptFilter.shouldWake({
        residentId: 'r-awake',
        senderId: 'r-stranger',
        category: 'ordinary',
        asleep: false,
      }),
    ).toBe(true);
  });

  test('W1 is the first registered family and a new family appends, never replaces', () => {
    expect(registeredWorldEventAppliers()[0]).toBe(applyW1ProjectionEvent);
    const projection = {} as WorldProjection;
    expect(
      applyRegisteredWorldEvent(projection, { type: 'NoSuchEvent' } as unknown as WorldEvent),
    ).toBeUndefined();
    const before = registeredWorldEventAppliers().length;
    const stub = (current: WorldProjection): WorldProjection => current;
    registerWorldEventApplier(stub);
    registerWorldEventApplier(stub);
    expect(registeredWorldEventAppliers().length).toBe(before + 1);
    expect(
      applyRegisteredWorldEvent(projection, { type: 'NoSuchEvent' } as unknown as WorldEvent),
    ).toBe(projection);
  });
});
