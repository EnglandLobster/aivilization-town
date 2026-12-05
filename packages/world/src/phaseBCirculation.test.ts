import {
  asAgentId,
  asLocationId,
  createCommandEnvelope,
  createEventEnvelope,
  type CoreCommandType,
} from '@aivilization/sim-core';
import {
  createPublicServicesState,
  PUBLIC_LABOR_SERVICE_POSTS_POLICY,
  type PublicLaborPolicy,
  type PublicServicesTerms,
} from '@aivilization/society';
import {
  COMMERCE_POLICY,
  COUNTER_POLICY,
  MARKET_STREET_POLICY,
  emptyCommerceState,
} from '@aivilization/commerce';
import {
  applyPublicGovernanceEvent,
  applyPublicOfficesSettlement,
  createPublicGovernanceState,
  decidePublicOfficeCommand,
  decidePublicOfficesSettlement,
  enablePublicOfficesAuthority,
  enablePublicPaymentsAuthority,
  type OfficeNotice,
  type PublicGovernanceState,
  type PublicJurisdictionGrant,
  type PublicOffice,
} from '@aivilization/governance';
import { expect, test } from 'vitest';
import {
  applyWorldEvent,
  createWorldProjection,
  decideWorldPublicCare,
  dispatchWorldCommand,
  enableOutsideTraderEvent,
  publicCareChargedPayload,
  publicOfficeNoticesDueEvents,
  residentCommerceEvent,
  residentPublicGovernanceCommand,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
} from './index';

/**
 * Phase B in one world: staffed town care, a one-step counter sale, a directional outside trade
 * and a published office act taking effect, all in the same projection. Every apply is the real
 * event applier and the whole script replays from genesis to the same world. Synthetic
 * single-district evidence only (`脚本`); no mature-run claim follows.
 */
const SIM = 'sim-phase-b-circulation';
const HOUR = 3_600_000;
const DAY = 86_400_000;
const notice: OfficeNotice = {
  settingNoticeMs: 2 * HOUR,
  largePaymentNoticeMs: 6 * HOUR,
  largePaymentShare: 0.02,
  seatingNoticeMs: 0,
};
const residents = ['nurse', 'patient', 'seller', 'buyer', 'mayor', 'voter'];
const grant: PublicJurisdictionGrant = {
  id: 'town',
  source: {
    kind: 'explicit-scenario-grant',
    version: 'phase-b-circulation-v1',
    description: 'Synthetic single-town test institution, not resident consent.',
  },
  residents,
  actions: ['set-tax', 'set-budget', 'set-procedure', 'invalidate-decision'],
};
const offices: PublicOffice[] = [
  { id: 'mayor', title: 'Mayor', actions: ['set-tax'], termMs: DAY, salaryPerDay: 0 },
];
const occupations = {
  occupations: ['Nurse', 'Teacher', 'Cleaner'].map((name) => ({
    name,
    jobTier: 1 as const,
    minResidentialTier: 1,
    educationFloor: 0,
    eligibilityShare: 1,
    baseWage: 30,
    wageRegime: 'static' as const,
    source: 'test town',
  })),
};
const terms: PublicServicesTerms = {
  wagesPerHour: { Nurse: 30, Teacher: 0, Cleaner: 0 },
  care: { feePerHour: 20, publicShare: 0.5, capacityPerHour: 10 },
};
const provision = {
  posts: [
    {
      service: 'education' as const,
      placeKind: 'education',
      occupations: ['Teacher'],
      perStaff: 10,
    },
    {
      service: 'healthcare' as const,
      placeKind: 'healthcare',
      occupations: ['Nurse'],
      perStaff: 4,
    },
  ],
  treasuryBackstop: false,
};
const taxPolicy = {
  policyVersion: 'phase-b-tax',
  source: 'synthetic',
  neutralRate: 0.1,
  incomeTaxBrackets: [{ upToAmount: null, rate: 0.1 }],
  tradeTaxRate: 0,
};
const policies: WorldCommandPolicies = {
  satietyRecoveryByCommodity: {},
  maxSatiety: 100,
  wageCalculator: () => 30,
  occupations,
  laborPay: { version: 'labor-proportional-pay-v1', referenceSeconds: 3600 },
  laborCost: { energyCostPerHour: 0, satietyCostPerHour: 0 },
  criticalThresholds: { energy: 0, health: 0 },
  seeDoctor: { healthRecoveryPerSecond: 1, maxHealth: 100 },
  tax: taxPolicy,
  externalMarket: {
    policyVersion: 'external-market-liquidity-v1',
    cadenceMs: HOUR,
    commodityReserveFloor: 15,
    commodityReserveCeiling: 10_000,
    currencyReserveFloor: 100,
    currencyReserveCeiling: 10_000,
    maxAdjustmentRatioPerCadence: 0.5,
  },
};
const traderPolicy = {
  version: 'outside-market-trader-v2' as const,
  halfSpread: 0.1,
  intervalMs: DAY,
  dailyReversion: 0,
  valueAddedPremium: 0,
  shock: {
    dailyProbability: 0,
    minMagnitude: 0,
    maxMagnitude: 0,
    minDays: 1,
    maxDays: 1,
  },
  priceRecordLimit: 50,
};
const fee = {
  version: 'outside-directional-fee-v1' as const,
  surchargePerLogDeviation: 0.5,
  maxHalfSpread: 0.5,
  liquidity: 'price-preserving' as const,
};
const labourPolicy: PublicLaborPolicy = PUBLIC_LABOR_SERVICE_POSTS_POLICY;

function agent(
  id: string,
  location: string,
  balance: number,
  inventory: Record<string, number> = {},
) {
  return {
    agentId: asAgentId(id),
    locationId: asLocationId(location),
    physiology: { energy: 100, satiety: 100, health: 100 },
    educationScore: 0,
    balance,
    residentialTier: 1,
    job: id === 'nurse' ? 'Nurse' : 'Cleaner',
    inventory,
  };
}

/** A mayor already seated (seating notice 0). */
function governance(): PublicGovernanceState {
  const base = createPublicGovernanceState(grant, {
    electorate: residents,
    minimumTurnout: 1,
    minimumYes: 1,
    allowVoteChanges: true,
    minimumVotingMs: 1,
    maximumVotingMs: 1000,
    executionWindowMs: DAY,
    executors: 'electorate',
  });
  let s = enablePublicOfficesAuthority(enablePublicPaymentsAuthority(base), {
    offices,
    at: 0,
    immigration: false,
    checks: { maxDailyPayShare: 0.1, maxParameterStep: 2 },
    notice,
  });
  const run = (
    actor: string,
    at: number,
    command: Parameters<typeof decidePublicOfficeCommand>[3],
  ) => {
    const d = decidePublicOfficeCommand(s, actor, at, command, (id) => residents.includes(id));
    if (!d.accepted) throw Error(d.reason);
    s = d.events.reduce(applyPublicGovernanceEvent, s);
  };
  run('mayor', 1, { type: 'stand', officeId: 'mayor', statement: 'I stand.' });
  run('voter', 2, { type: 'elect', officeId: 'mayor', candidateId: 'mayor' });
  const settled = decidePublicOfficesSettlement(s.offices!, DAY, {
    alive: (id) => residents.includes(id),
    treasury: 10_000,
  });
  if (!settled) throw Error('no office settlement');
  return { ...s, offices: applyPublicOfficesSettlement(s.offices!, settled) };
}

function genesis(): WorldProjection {
  const base = createWorldProjection({
    agents: [
      agent('nurse', 'clinic', 200),
      agent('patient', 'clinic', 200),
      agent('seller', 'shop', 200, { Apple: 20 }),
      agent('buyer', 'shop', 200),
      agent('mayor', 'shop', 200),
      agent('voter', 'shop', 200),
    ],
    locations: [
      {
        locationId: asLocationId('clinic'),
        name: 'Clinic',
        kind: 'healthcare',
        activityAffinities: ['health'],
        capacity: 20,
      },
      {
        locationId: asLocationId('shop'),
        name: 'Shop',
        kind: 'market',
        activityAffinities: ['socialize'],
        capacity: 20,
      },
    ],
    marketPools: [{ commodity: 'Apple', commodityReserve: 100, currencyReserve: 1000 }],
    treasury: 10_000,
    moneySupply: 10_000 + 6 * 200 + 1_000,
    clock: { now: DAY + 1, tickDurationMs: 1000 },
  });
  const publicServices = createPublicServicesState({ at: 0, terms, occupations, provision });
  const publicLabor: NonNullable<WorldProjection['publicLabor']> = {
    configuration: {
      policy: labourPolicy,
      sourceId: 'initial-public-employment-v1',
      pay: { version: 'labor-proportional-pay-v1', referenceSeconds: 3600 },
      body: {
        decay: { energyPerHour: 0, satietyPerHour: 0 },
        critical: { energy: 0, health: 0 },
      },
      effort: { energyCostPerHour: 0, satietyCostPerHour: 0 },
      locationIds: ['clinic'],
      occupationWages: { Nurse: 30, Cleaner: 0 },
      posts: [{ service: 'healthcare', occupations: ['Nurse'], locationIds: ['clinic'] }],
    },
    process: {
      policy: labourPolicy,
      sessions: {
        'nurse-session': {
          id: 'nurse-session',
          actorId: 'nurse',
          locationId: 'clinic',
          revision: 1,
          startedAt: 0,
          until: 10 * DAY,
          settledAt: 0,
          elapsedMs: HOUR,
          terms: {
            grossMicros: 30_000_000,
            taxMicros: 0,
            taxPolicyVersion: 'phase-b-tax',
            withholdingVersion: 'labor-reference-period-withholding-v1',
            sourceKind: 'initial-public-employment-regime',
            sourceId: 'initial-public-employment-v1',
            occupation: 'Nurse',
            quotedWage: 30,
            referenceSeconds: 3600,
            energyCostPerHour: 0,
            satietyCostPerHour: 0,
            service: 'healthcare',
          },
          earnedMicros: 30_000_000,
          paidMicros: 30_000_000,
          withheldMicros: 0,
          refundedMicros: 0,
          paidFromAccountMicros: 30_000_000,
          lapsedMicros: 0,
          status: 'active',
        },
      },
      activeByActor: { nurse: 'nurse-session' },
    },
  };
  return {
    ...base,
    publicBudget: {
      serviceBalances: { healthcare: 1_000, education: 0 },
      cumulativeSpendingByService: {},
      lastSettledAt: 0,
    },
    publicServices,
    publicLabor,
    residentCommerce: emptyCommerceState(COMMERCE_POLICY, MARKET_STREET_POLICY, undefined, {
      counter: COUNTER_POLICY,
    }),
    publicGovernance: {
      authority: governance(),
      institutionPolicy: {
        policyVersion: 'test-public-bound-v1',
        allowedBudgetServices: ['education'],
        maximumAllocationPerCadence: 1000,
        maximumTreasuryReserve: 1000,
        maximumSubsidyBalanceFloor: 100,
        maximumSubsidyPerCadence: 10,
      },
    },
  };
}

test('phase B in one world: care, counter, directional fee and a published act, conserved and replayable', () => {
  const initial = genesis();
  const events: WorldEvent[] = [];
  let world = initial;
  /** Money in residents' hands, the treasury and the named service accounts. */
  const total = (w: WorldProjection) =>
    Object.values(w.agents).reduce((sum, a) => sum + a.balance, 0) +
    (w.treasury ?? 0) +
    Object.values(w.publicBudget?.serviceBalances ?? {}).reduce((sum, b) => sum + b, 0);
  const commit = (list: readonly WorldEvent[]) => {
    for (const event of list) {
      const before = total(world);
      world = applyWorldEvent(world, event);
      events.push(event);
      // Care and counter are domestic transfers; the outside trade is asserted on its own.
      if (event.type !== 'TradeExecuted') expect(total(world), event.type).toBeCloseTo(before, 6);
    }
  };

  // 1. The nurse is on duty at the clinic, so the town treats the patient: the patient's share
  // goes to the healthcare account and the treasury does not move.
  const care = decideWorldPublicCare(world, 'patient', 3600);
  expect(care.accepted, JSON.stringify(care)).toBe(true);
  if (!care.accepted) return;
  const treasuryBeforeCare = world.treasury;
  commit([
    createEventEnvelope({
      id: 'care-1',
      simulationId: SIM,
      sequence: events.length + 1,
      occurredAt: world.clock.now,
      type: 'PublicCareCharged',
      payload: publicCareChargedPayload('care-1', 'patient', care.quote),
    }),
  ]);
  expect(world.agents.patient!.balance).toBeCloseTo(190, 9);
  expect(world.treasury).toBe(treasuryBeforeCare);
  expect(world.publicBudget!.serviceBalances.healthcare).toBeCloseTo(1_010, 9);

  // 2. The seller puts stock on a counter shelf; the buyer takes it in one step.
  const publish = residentCommerceEvent({
    projection: world,
    actorId: 'seller',
    command: {
      type: 'offers.publish',
      id: 'offer-counter',
      kind: 'goods',
      commodity: 'Apple',
      description: 'Apples on the shelf.',
      unitPrice: 5,
      maxQuantity: 10,
      placeId: 'shop',
      deliveryMode: 'in-person',
      counter: true,
      shelf: 5,
    },
    requestId: 'publish',
    simulationId: SIM,
    nextSequence: events.length + 1,
  });
  expect(publish.accepted, JSON.stringify(publish)).toBe(true);
  if (!publish.accepted) return;
  commit(publish.events);
  const buy = residentCommerceEvent({
    projection: world,
    actorId: 'buyer',
    command: {
      type: 'orders.buy-now',
      id: 'order-counter',
      offerId: 'offer-counter',
      offerRevision: 1,
      quantity: 2,
    },
    requestId: 'buy',
    simulationId: SIM,
    nextSequence: events.length + 1,
  });
  expect(buy.accepted, JSON.stringify(buy)).toBe(true);
  if (!buy.accepted) return;
  commit(buy.events);
  expect(world.agents.buyer!.balance).toBeCloseTo(190, 9);
  expect(world.agents.buyer!.inventory.Apple).toBe(2);
  expect(world.agents.seller!.balance).toBeCloseTo(210, 9);

  // 3. The outside trades under its directional fee; the spread goes to the outside account.
  commit([
    enableOutsideTraderEvent({
      projection: world,
      policy: traderPolicy,
      seed: 'phase-b-circulation',
      fee,
      requestId: 'enable-outside',
      simulationId: SIM,
      nextSequence: events.length + 1,
    }),
  ]);
  const command = (type: CoreCommandType, payload: unknown, actorId: string) =>
    dispatchWorldCommand({
      projection: world,
      policies,
      nextSequence: events.length + 1,
      command: createCommandEnvelope({
        id: `cmd-${events.length + 1}`,
        simulationId: SIM,
        type,
        payload,
        issuedAt: world.clock.now,
        actorId,
      }),
    });
  const buyUnits = command(
    'AgentTrade',
    { side: 'buy', commodityName: 'Apple', quantity: 1 },
    'buyer',
  );
  const supplyBefore = world.moneySupply;
  commit(buyUnits);
  const traded = buyUnits.find((e) => e.type === 'TradeExecuted');
  expect(traded).toBeDefined();
  const spread = traded!.payload as {
    outsideSpread?: { directional?: unknown; amount: number };
  };
  expect(spread.outsideSpread?.amount).toBeGreaterThan(0);
  expect(spread.outsideSpread?.directional).toBeDefined();
  expect(world.moneySupply).toBeLessThanOrEqual(supplyBefore);

  // 4. The mayor publishes a set-tax act; it waits out its notice and takes effect on the world
  // at its deadline.
  const act = residentPublicGovernanceCommand({
    projection: world,
    actorId: 'mayor',
    requestId: 'act-tax',
    simulationId: SIM,
    nextSequence: events.length + 1,
    standingPolicies: { tax: taxPolicy },
    command: {
      type: 'act',
      officeId: 'mayor',
      action: {
        kind: 'set-tax',
        expectedRevision: 0,
        terms: {
          neutralRate: 0.12,
          incomeTaxBrackets: [{ upToAmount: null, rate: 0.12 }],
          tradeTaxRate: 0,
        },
      },
    },
  });
  expect(act.accepted, JSON.stringify(act)).toBe(true);
  if (!act.accepted) return;
  commit(act.events);
  const pending = Object.values(world.publicGovernance!.authority.offices!.acts).find(
    (a) => a.status === 'pending-notice',
  );
  expect(pending).toBeDefined();
  commit(
    command(
      'AdvanceSimulationTime',
      { deltaMs: pending!.effectiveAt! - world.clock.now },
      'system',
    ),
  );
  const due = publicOfficeNoticesDueEvents({
    projection: world,
    actorId: 'system',
    requestId: 'notice',
    simulationId: SIM,
    nextSequence: events.length + 1,
    standingPolicies: { tax: taxPolicy },
  });
  expect(due.length).toBeGreaterThan(0);
  commit(due);
  expect(
    Object.values(world.publicGovernance!.authority.offices!.acts).some(
      (a) => a.status === 'in-force',
    ),
  ).toBe(true);

  // The same event stream from genesis gives the same world.
  expect(events.reduce(applyWorldEvent, initial)).toEqual(world);
});
