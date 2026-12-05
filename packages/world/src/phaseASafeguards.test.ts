import { asAgentId, createCommandEnvelope, type CoreCommandType } from '@aivilization/sim-core';
import {
  AMM_EXECUTION_VERSION,
  EXTERNAL_TRADE_V2_VERSION,
  type ExternalTradePolicy,
  type ExternalTradePolicyV2,
} from '@aivilization/economy';
import { ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY } from '@aivilization/enterprise';
import { LIQUID_ASSET_ASSESSMENT_POLICY } from '@aivilization/credit';
import { describe, expect, test } from 'vitest';
import {
  applyWorldEvent,
  createBankState,
  createWorldProjection,
  dispatchWorldCommand,
  enableTownSafeguardsEvent,
  startTimeWeightedDepositAccrualEvent,
  TOWN_SAFEGUARDS_VERSION,
  assertTownSafeguardsState,
  type CreditPolicy,
  type TownSafeguardsPolicy,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
} from './index';

/**
 * Phase A safeguards at the world boundary: each exploit the review found is reproduced against
 * the v0/v1 rules and shown closed under the new versions, with money conserved. Scripted
 * mechanism evidence on small synthetic worlds; no scale or mature-run claim follows from it.
 */
const DAY = 86_400_000;
const SIM = 'sim-phase-a';

const externalV1: ExternalTradePolicy = {
  policyVersion: 'external-trade-v1',
  balanceDecayRatioPerCadence: 0.01,
  cadenceMs: 1_000,
  priceImpactRatio: 0.2,
  balanceScale: 50,
  source: 'phase A test fixture',
};
const externalV2: ExternalTradePolicyV2 = {
  ...externalV1,
  policyVersion: EXTERNAL_TRADE_V2_VERSION,
  referenceAnchor: 'twap',
};
const credit: CreditPolicy = {
  policyVersion: 'credit-v1',
  depositDailyInterestRate: 0.01,
  loanDailyInterestRate: 0.01,
  loanTermDays: 3,
  accrualCadenceMs: DAY,
  reserveRatio: 0.2,
  maxLoansPerAgent: 1,
  graceMissedPayments: 3,
  baseLoanLimit: 5_000,
  creditLimitRepaidBonusRatio: 0.2,
  creditLimitDefaultPenaltyRatio: 0.5,
  creditLimitMinMultiplier: 0.1,
  creditLimitMaxMultiplier: 3,
  source: 'phase A test fixture',
};
const twap = {
  policyVersion: 'amm-twap-v1',
  observationIntervalMs: 900_000,
  capacity: 200,
  windowMs: DAY,
} as const;
const policies: WorldCommandPolicies = {
  satietyRecoveryByCommodity: {},
  maxSatiety: 100,
  wageCalculator: () => 0,
  laborCost: { energyCostPerHour: 0, satietyCostPerHour: 0 },
  criticalThresholds: { energy: 0, health: 0 },
  externalTrade: externalV1,
  credit,
  enterprise: {
    policyVersion: 'enterprise-v1',
    minimumInitialCapital: 100,
    maximumInitialCapital: 10_000,
    maximumEmployees: 10,
  },
  tax: {
    policyVersion: 'tax-phase-a',
    neutralRate: 0.1,
    incomeTaxBrackets: [{ upToAmount: null, rate: 0 }],
    tradeTaxRate: 0,
    dividendTaxRate: 0.1,
    source: 'phase A test fixture',
  },
};

function agent(agentId: string, balance: number, inventory: Record<string, number> = {}) {
  return {
    agentId: asAgentId(agentId),
    locationId: null,
    physiology: { energy: 100, satiety: 100, health: 100 },
    educationScore: 0,
    balance,
    residentialTier: 1,
    job: null,
    inventory,
  };
}

/** One world and a log of what happened to it: commands in, events folded, nothing else. */
class Sim {
  sequence = 1;
  events: WorldEvent[] = [];
  constructor(
    public world: WorldProjection,
    private readonly p: WorldCommandPolicies = policies,
  ) {}
  apply(event: WorldEvent): WorldEvent {
    this.sequence += 1;
    this.world = applyWorldEvent(this.world, event);
    return event;
  }
  command(
    type: CoreCommandType,
    payload: unknown,
    actorId?: string,
    options: { readonly id?: string; readonly system?: boolean } = {},
  ): WorldEvent[] {
    const events = dispatchWorldCommand({
      command: createCommandEnvelope({
        id: options.id ?? `${type}-${this.sequence}`,
        simulationId: SIM,
        ...(actorId === undefined ? { source: 'system' as const } : { actorId }),
        type,
        payload,
        issuedAt: this.world.clock.now,
      }),
      projection: this.world,
      policies: this.p,
      nextSequence: this.sequence,
    });
    this.sequence += events.length;
    this.world = events.reduce(applyWorldEvent, this.world);
    return events;
  }
  advance(deltaMs: number): WorldEvent[] {
    return this.command('AdvanceSimulationTime', { deltaMs });
  }
  enable(policy: Omit<TownSafeguardsPolicy, 'version'>): void {
    this.apply(
      enableTownSafeguardsEvent({
        projection: this.world,
        simulationId: SIM,
        requestId: 'safeguards',
        nextSequence: this.sequence,
        policy: { version: TOWN_SAFEGUARDS_VERSION, ...policy },
      }),
    );
  }
}
const rejected = (events: readonly WorldEvent[]) =>
  events[0]?.type === 'ActionRejected' ? (events[0].payload as { reason: string }).reason : null;
const cash = (w: WorldProjection, id: string) => w.agents[id]!.balance;
const privateMoney = (w: WorldProjection) =>
  Object.values(w.agents).reduce((a, x) => a + x.balance, 0) +
  Object.values(w.enterprises).reduce((a, x) => a + x.balance, 0) +
  Object.values(w.marketPools).reduce((a, x) => a + x.currencyReserve, 0) +
  (w.treasury ?? 0) +
  (w.bank?.balance ?? 0);

function appleWorld(extra: Partial<Parameters<typeof createWorldProjection>[0]> = {}) {
  return createWorldProjection({
    agents: [agent('trader', 100_000, { Apple: 200 }), agent('other', 1_000)],
    marketPools: [{ commodity: 'Apple', commodityReserve: 100, currencyReserve: 1_000 }],
    moneySupply: 101_000,
    clock: { now: 0, tickDurationMs: 1_000 },
    ...extra,
  });
}

describe('E-01 / E-01b / E-04: external trade priced from an anchor the trader cannot move', () => {
  /** Pump the pool by buying, then export what is held, at the same instant. */
  function pumpAndExport(world: WorldProjection, withSafeguards: boolean) {
    const sim = new Sim(world);
    if (withSafeguards)
      sim.enable({ twap, externalTrade: externalV2, ammExecution: AMM_EXECUTION_VERSION });
    // The town has run for a day: the TWAP has a history the pump cannot rewrite at once.
    sim.advance(DAY);
    const start = cash(sim.world, 'trader');
    const bought = sim.command(
      'AgentTrade',
      { side: 'buy', commodityName: 'Apple', quantity: 80 },
      'trader',
    );
    expect(bought[0]?.type, rejected(bought) ?? '').toBe('TradeExecuted');
    const spot =
      sim.world.marketPools.Apple!.currencyReserve / sim.world.marketPools.Apple!.commodityReserve;
    expect(spot).toBeGreaterThan(200);
    const exported = sim.command(
      'AgentExportCommodity',
      { commodityName: 'Apple', quantity: 100 },
      'trader',
    );
    expect(exported[0]?.type, rejected(exported) ?? '').toBe('ExternalTradeExecuted');
    return {
      sim,
      pnl: cash(sim.world, 'trader') - start,
      unit: (exported[0]!.payload as { unitPrice: number }).unitPrice,
    };
  }

  test('v1: pumping the pool and exporting at its spot is a profit; v2: the same pump loses', () => {
    const v1 = pumpAndExport(appleWorld(), false);
    const v2 = pumpAndExport(appleWorld(), true);
    // Reproduced: the v1 quote follows the pumped spot, so the loop pays far more than it cost.
    expect(v1.pnl).toBeGreaterThan(5_000);
    expect(v1.unit).toBeGreaterThan(100);
    // Closed: the quote stays at the anchor (10) however the local pool moved at this instant.
    expect(v2.unit).toBeLessThanOrEqual(10.0001);
    expect(v2.pnl).toBeLessThan(0);
  });

  test('v2: one batch and the same quantity in two batches settle the same total', () => {
    const whole = new Sim(appleWorld());
    whole.enable({ twap, externalTrade: externalV2 });
    const split = new Sim(appleWorld());
    split.enable({ twap, externalTrade: externalV2 });
    const one = whole.command(
      'AgentExportCommodity',
      { commodityName: 'Apple', quantity: 100 },
      'trader',
    );
    const first = split.command(
      'AgentExportCommodity',
      { commodityName: 'Apple', quantity: 40 },
      'trader',
    );
    const second = split.command(
      'AgentExportCommodity',
      { commodityName: 'Apple', quantity: 60 },
      'trader',
    );
    const total = (events: WorldEvent[]) =>
      (events[0]!.payload as { totalCurrency: number }).totalCurrency;
    expect(total(first) + total(second)).toBeCloseTo(total(one), 6);
    // v1 prices the whole batch at the balance before it: splitting it pays differently.
    const v1whole = new Sim(appleWorld());
    const v1split = new Sim(appleWorld());
    const w = total(
      v1whole.command('AgentExportCommodity', { commodityName: 'Apple', quantity: 100 }, 'trader'),
    );
    const s =
      total(
        v1split.command('AgentExportCommodity', { commodityName: 'Apple', quantity: 40 }, 'trader'),
      ) +
      total(
        v1split.command('AgentExportCommodity', { commodityName: 'Apple', quantity: 60 }, 'trader'),
      );
    expect(Math.abs(w - s)).toBeGreaterThan(1);
  });

  test('the TWAP accumulates across events at each pool, replayed by the same fold', () => {
    const sim = new Sim(appleWorld());
    sim.enable({ twap });
    sim.advance(3_600_000);
    sim.command('AgentTrade', { side: 'buy', commodityName: 'Apple', quantity: 50 }, 'trader');
    sim.advance(3_600_000);
    const acc = sim.world.townSafeguards!.twap!.Apple!;
    expect(acc.lastObservedAt).toBeGreaterThanOrEqual(3_600_000);
    assertTownSafeguardsState(sim.world);
    expect(privateMoney(sim.world)).toBeCloseTo(privateMoney(appleWorld()), 6);
  });
});

describe('E-03: with regional markets no pair of regional spots is an arbitrage against the outside', () => {
  const regionalPolicies: WorldCommandPolicies = {
    ...policies,
    regionalMarkets: { enabled: true },
  };
  function twoRegions() {
    const where = (locationId: string) => ({
      ...agent('trader', 100_000),
      locationId: locationId as never,
    });
    return createWorldProjection({
      agents: [where('harbor-market')],
      locations: [
        {
          locationId: 'downtown-market' as never,
          name: 'Downtown Market',
          kind: 'market',
          activityAffinities: ['trade'],
          capacity: 10,
          regionId: 'downtown',
        },
        {
          locationId: 'harbor-market' as never,
          name: 'Harbor Market',
          kind: 'market',
          activityAffinities: ['trade'],
          capacity: 10,
          regionId: 'harbor',
        },
      ],
      marketPools: [
        { commodity: 'Apple', commodityReserve: 100, currencyReserve: 1_000, regionId: 'downtown' },
        { commodity: 'Apple', commodityReserve: 100, currencyReserve: 1_000, regionId: 'harbor' },
      ],
      moneySupply: 100_000,
      clock: { now: 0, tickDurationMs: 1_000 },
    });
  }
  /** Pump the harbor pool, export there at its spot, walk to downtown and import at its spot. */
  function loop(safeguards: boolean) {
    const sim = new Sim(twoRegions(), regionalPolicies);
    if (safeguards)
      sim.enable({ twap, externalTrade: externalV2, ammExecution: AMM_EXECUTION_VERSION });
    sim.advance(DAY);
    const start = cash(sim.world, 'trader');
    const bought = sim.command(
      'AgentTrade',
      { side: 'buy', commodityName: 'Apple', quantity: 80 },
      'trader',
    );
    expect(bought[0]?.type, rejected(bought) ?? '').toBe('TradeExecuted');
    const exported = sim.command(
      'AgentExportCommodity',
      { commodityName: 'Apple', quantity: 80 },
      'trader',
    );
    expect(exported[0]?.type, rejected(exported) ?? '').toBe('ExternalTradeExecuted');
    // The same instant, the other region: the outside sells at that region's own spot (v1).
    sim.world = {
      ...sim.world,
      agents: {
        ...sim.world.agents,
        trader: { ...sim.world.agents.trader!, locationId: 'downtown-market' as never },
      },
    };
    const imported = sim.command(
      'AgentImportCommodity',
      { commodityName: 'Apple', quantity: 80 },
      'trader',
    );
    expect(imported[0]?.type, rejected(imported) ?? '').toBe('ExternalTradeExecuted');
    return {
      pnl: cash(sim.world, 'trader') - start,
      exportUnit: (exported[0]!.payload as { unitPrice: number }).unitPrice,
      importUnit: (imported[0]!.payload as { unitPrice: number }).unitPrice,
    };
  }
  test('v1 pays the spread between two regional spots; v2 quotes one anchor for both', () => {
    const v1 = loop(false);
    expect(v1.exportUnit).toBeGreaterThan(5 * v1.importUnit);
    expect(v1.pnl).toBeGreaterThan(0);
    const v2 = loop(true);
    // The same town-wide anchor in both regions, so exporting dearer than importing is impossible
    // beyond the price impact the shared balance charges, and the loop loses money.
    expect(v2.exportUnit).toBeLessThanOrEqual(v2.importUnit);
    expect(v2.pnl).toBeLessThan(0);
  });
});

describe('E-02 / E-07: credit-v2 closes the borrow, default and re-borrow loop', () => {
  const creditLowDeposit = { ...credit, depositDailyInterestRate: 0.001 };
  function bankWorld() {
    return createWorldProjection({
      agents: [agent('saver', 3_000), agent('borrower', 500)],
      marketPools: [{ commodity: 'Apple', commodityReserve: 100, currencyReserve: 1_000 }],
      moneySupply: 13_500,
      bank: createBankState({ reserves: 10_000 }),
      clock: { now: 0, tickDurationMs: 1_000 },
    });
  }
  const startV2 = (sim: Sim) =>
    sim.apply(
      startTimeWeightedDepositAccrualEvent({
        projection: sim.world,
        simulationId: SIM,
        requestId: 'credit-v2',
        nextSequence: sim.sequence,
      }),
    );
  /** Three rounds of: borrow what the bank allows, park it all in the deposit, wait ten days. */
  function loop(v2: boolean) {
    const sim = new Sim(bankWorld(), { ...policies, credit: creditLowDeposit });
    if (v2) startV2(sim);
    const start = cash(sim.world, 'borrower');
    let loans = 0;
    for (let round = 0; round < 3; round += 1) {
      const got = sim.command('AgentRequestLoan', { amount: 2_500 }, 'borrower');
      if (got[0]?.type === 'LoanIssued') loans += 1;
      sim.command('AgentDeposit', { amount: cash(sim.world, 'borrower') }, 'borrower');
      for (let day = 0; day < 10; day += 1) sim.advance(DAY);
    }
    const deposit = sim.world.bank!.deposits.borrower ?? 0;
    if (deposit > 0) sim.command('AgentWithdraw', { amount: deposit }, 'borrower');
    const statuses = Object.values(sim.world.bank!.loans).map((l) => l.status);
    return { sim, loans, statuses, net: cash(sim.world, 'borrower') - start };
  }

  test('v1: the loop leaves the borrower holding the loans, all defaulted; v2: the deposit pays them', () => {
    const v1 = loop(false);
    const v2 = loop(true);
    // Reproduced under v1: wallet cash is never enough, the deposit is never touched, the loans
    // default one after another and the borrower keeps every one.
    expect(v1.loans).toBeGreaterThanOrEqual(2);
    expect(v1.statuses.every((status) => status === 'defaulted')).toBe(true);
    expect(v1.net).toBeGreaterThan(4_000);
    // Closed under v2: the same-bank deposit is set off against each installment, so nothing
    // defaults and the loop ends no richer than it began.
    expect(v2.statuses.every((status) => status !== 'defaulted')).toBe(true);
    expect(v2.net).toBeLessThanOrEqual(1e-6);
    // The bank and the borrower together hold the same money before and after, in both worlds.
    expect(privateMoney(v1.sim.world)).toBeCloseTo(privateMoney(bankWorld()), 4);
    expect(privateMoney(v2.sim.world)).toBeCloseTo(privateMoney(bankWorld()), 4);
  });

  test('v2: defaulted debt blocks new loans and holds back withdrawals until it is repaid', () => {
    const sim = new Sim(bankWorld(), { ...policies, credit: creditLowDeposit });
    startV2(sim);
    sim.command('AgentRequestLoan', { amount: 2_500 }, 'borrower');
    // The borrower spends every coin at the market: nothing in the wallet, no deposit to set off.
    sim.command('AgentTrade', { side: 'buy', commodityName: 'Apple', quantity: 70 }, 'borrower');
    expect(cash(sim.world, 'borrower')).toBeLessThan(1_000);
    sim.command(
      'AgentTrade',
      { side: 'sell', commodityName: 'Apple', quantity: 0.0001 },
      'borrower',
    );
    const wallet = cash(sim.world, 'borrower');
    sim.command('AgentTrade', { side: 'buy', commodityName: 'Apple', quantity: 15 }, 'borrower');
    for (let day = 0; day < 10; day += 1) sim.advance(DAY);
    const loan = Object.values(sim.world.bank!.loans)[0]!;
    expect(wallet).toBeGreaterThan(0);
    expect(loan.status).toBe('defaulted');
    // Blocked: no new loan while the defaulted debt stands.
    const blocked = sim.command('AgentRequestLoan', { amount: 100 }, 'borrower');
    expect(rejected(blocked)).toMatch(/default/i);
    // The borrower sells the goods and repays in cash; the block lifts with the debt.
    const held = sim.world.agents.borrower!.inventory.Apple ?? 0;
    sim.command('AgentTrade', { side: 'sell', commodityName: 'Apple', quantity: held }, 'borrower');
    const bankBefore = sim.world.bank!.balance;
    const repaid = sim.command(
      'AgentRepayDefaultedLoan',
      { loanId: loan.loanId, amount: cash(sim.world, 'borrower') },
      'borrower',
    );
    expect(repaid[0]?.type, rejected(repaid) ?? '').toBe('DefaultedLoanRecovered');
    expect(sim.world.bank!.balance).toBeGreaterThan(bankBefore);
    // Another resident cannot repay (or touch) a loan that is not theirs.
    expect(
      rejected(
        sim.command('AgentRepayDefaultedLoan', { loanId: loan.loanId, amount: 10 }, 'saver'),
      ),
    ).toContain('not your loan');
    expect(privateMoney(sim.world)).toBeCloseTo(privateMoney(bankWorld()), 4);
  });

  test('v1 banks refuse the repayment command: the rule is credit-v2 only', () => {
    const sim = new Sim(bankWorld(), { ...policies, credit: creditLowDeposit });
    sim.command('AgentRequestLoan', { amount: 100 }, 'borrower');
    const loanId = Object.keys(sim.world.bank!.loans)[0]!;
    expect(
      rejected(sim.command('AgentRepayDefaultedLoan', { loanId, amount: 10 }, 'borrower')),
    ).toBe('credit-v2-not-enabled');
  });

  test('v2: deposit interest is weighted by time held, so a one-instant balance earns nothing', () => {
    const sim = new Sim(bankWorld());
    startV2(sim);
    // Deposit one millisecond before the day's accrual: v1 pays the whole day on it.
    sim.advance(DAY - 1);
    sim.command('AgentDeposit', { amount: 3_000 }, 'saver');
    const events = sim.advance(1);
    const interest = events
      .filter((e) => e.type === 'TimeWeightedDepositInterestPaid')
      .flatMap(
        (e) =>
          (e.payload as unknown as { settlements: { agentId: string; amount: number }[] })
            .settlements,
      )
      .find((settlement) => settlement.agentId === 'saver');
    expect(interest?.amount ?? 0).toBeLessThan(0.01);
    const v1 = new Sim(bankWorld());
    v1.advance(DAY - 1);
    v1.command('AgentDeposit', { amount: 3_000 }, 'saver');
    const paid = v1
      .advance(1)
      .filter((e) => e.type === 'DepositInterestPaid')
      .flatMap(
        (e) =>
          (e.payload as unknown as { payments: { agentId: string; amount: number }[] }).payments,
      )
      .find((payment) => payment.agentId === 'saver');
    expect(paid?.amount).toBeGreaterThan(20);
  });
});

describe('E-08: closing a firm taxes the profit it returns', () => {
  function closeFirm(withTax: boolean) {
    const sim = new Sim(
      createWorldProjection({
        agents: [agent('owner', 1_000)],
        enterprises: [
          {
            enterpriseId: 'firm',
            name: 'Firm',
            ownerAgentId: asAgentId('owner'),
            occupationName: 'Cleaner',
            balance: 1_000,
            inventory: {},
            maxEmployees: 2,
            employeeAgentIds: [],
            status: 'active',
            foundedAt: 0,
            cumulativeSales: 800,
            cumulativePurchases: 0,
            cumulativeWages: 0,
            retainedEarnings: 800,
          },
        ],
        moneySupply: 2_000,
        treasury: 0,
      }),
    );
    if (withTax)
      sim.enable({ enterpriseClosureTax: { ...ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY } });
    const events = sim.command('AgentCloseEnterprise', { enterpriseId: 'firm' }, 'owner');
    expect(rejected(events)).toBeNull();
    return { sim, events };
  }
  test('v1: the owner takes the whole profit untaxed; v1.1: dividend tax reaches the treasury', () => {
    const plain = closeFirm(false);
    expect(cash(plain.sim.world, 'owner')).toBe(2_000);
    expect(plain.sim.world.treasury).toBe(0);
    const taxed = closeFirm(true);
    expect(taxed.events.map((e) => e.type)).toContain('DividendTaxCharged');
    // The profit returned (800) pays the dividend rate (10%) into the treasury.
    expect(taxed.sim.world.treasury).toBeCloseTo(80, 6);
    expect(cash(taxed.sim.world, 'owner')).toBeCloseTo(2_000 - 80, 6);
    expect(taxed.sim.world.enterprises.firm).toMatchObject({ status: 'closed', balance: 0 });
    // Closing is never cheaper than the scheduled dividend route, and no money is lost.
    expect(privateMoney(taxed.sim.world)).toBeCloseTo(2_000, 6);
  });
});

describe('E-08 (stock): profit held as goods is taxed as profit, at a price the closer cannot move', () => {
  function closeWithStock(tax: boolean, options: { twap?: boolean; pump?: boolean } = {}) {
    const sim = new Sim(
      createWorldProjection({
        agents: [agent('owner', 1_000), agent('pumper', 2_000)],
        enterprises: [
          {
            enterpriseId: 'firm',
            name: 'Firm',
            ownerAgentId: asAgentId('owner'),
            occupationName: 'Cleaner',
            // Cash was turned into goods just before closing: little cash, most profit in stock.
            balance: 100,
            inventory: { Apple: 70 },
            maxEmployees: 2,
            employeeAgentIds: [],
            status: 'active',
            foundedAt: 0,
            cumulativeSales: 800,
            cumulativePurchases: 0,
            cumulativeWages: 0,
            retainedEarnings: 800,
          },
        ],
        marketPools: [{ commodity: 'Apple', commodityReserve: 100, currencyReserve: 1_000 }],
        moneySupply: 4_100,
        treasury: 0,
      }),
    );
    if (tax)
      sim.enable({
        enterpriseClosureTax: { ...ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY },
        ...(options.twap ? { twap } : {}),
      });
    sim.advance(DAY);
    if (options.pump)
      sim.command('AgentTrade', { side: 'buy', commodityName: 'Apple', quantity: 60 }, 'pumper');
    const events = sim.command('AgentCloseEnterprise', { enterpriseId: 'firm' }, 'owner');
    expect(rejected(events)).toBeNull();
    return { sim, events };
  }
  test('the stock counts toward the taxable profit, so the cash it was swapped from pays the tax', () => {
    const { sim, events } = closeWithStock(true);
    // 800 of profit at 10%: 80, drawn from the 100 in the till (the stock alone is worth 700).
    expect(sim.world.treasury).toBeCloseTo(80, 6);
    const charged = events.find((e) => e.type === 'DividendTaxCharged');
    expect(charged?.payload).toMatchObject({ dividendAmount: 800, amount: 80 });
    expect(cash(sim.world, 'owner')).toBeCloseTo(1_000 + 20, 6);
    expect(sim.world.agents.owner!.inventory.Apple).toBe(70);
    expect(privateMoney(sim.world)).toBeCloseTo(privateMoney(closeWithStock(false).sim.world), 6);
  });
  test('a pump just before closing does not move the base when the town keeps a TWAP', () => {
    const calm = closeWithStock(true, { twap: true });
    const pumped = closeWithStock(true, { twap: true, pump: true });
    expect(pumped.sim.world.marketPools.Apple!.currencyReserve).toBeGreaterThan(2_000);
    expect(pumped.sim.world.treasury).toBeCloseTo(calm.sim.world.treasury!, 6);
    expect(calm.sim.world.treasury).toBeCloseTo(80, 6);
    // Without the safeguard the cash-only base is the whole story.
    expect(closeWithStock(false).sim.world.treasury).toBe(0);
  });
});

describe('E-09: the safety net counts the deposit a resident could withdraw', () => {
  function relief(liquid: boolean) {
    const sim = new Sim(
      createWorldProjection({
        agents: [agent('hoarder', 0), agent('poor', 0)],
        moneySupply: 10_000,
        treasury: 5_000,
        bank: {
          ...createBankState({ reserves: 4_000 }),
          balance: 4_000,
          deposits: { hoarder: 1_000 },
        },
        clock: { now: 0, tickDurationMs: 1_000 },
      }),
      {
        ...policies,
        safetyNetSubsidy: { minimumBalance: 50, maxSubsidy: 20 },
      },
    );
    if (liquid) sim.enable({ liquidAssets: { ...LIQUID_ASSET_ASSESSMENT_POLICY } });
    sim.events = sim.advance(DAY);
    return sim;
  }
  test('v1: a wallet of zero qualifies whatever sits in the bank; the assessment excludes it', () => {
    const subsidized = (sim: Sim) =>
      sim.events
        .filter((e) => e.type === 'SubsidyPaid')
        .map((e) => (e.payload as { agentId: string }).agentId);
    // Reproduced: the hoarder, with 1,000 in the bank and nothing in hand, draws the safety net.
    expect(subsidized(relief(false))).toEqual(['hoarder', 'poor']);
    const v2 = relief(true);
    expect(subsidized(v2)).toEqual(['poor']);
  });
});

describe('P1-9: a seller short of goods in hand is told where the goods are', () => {
  test('the refusal names the stock, its place, the quantity and the command that takes it out', () => {
    const base = appleWorld();
    const world: WorldProjection = {
      ...base,
      materials: {
        stocks: {
          'stock-1': {
            id: 'stock-1',
            ownerId: 'other',
            locationId: 'workshop',
            status: 'open',
            inventory: { Apple: 7 },
          },
        },
        jobs: {},
      } as unknown as NonNullable<WorldProjection['materials']>,
    };
    const sim = new Sim(world);
    const events = sim.command(
      'AgentTrade',
      { side: 'sell', commodityName: 'Apple', quantity: 5 },
      'other',
    );
    const reason = rejected(events) ?? '';
    expect(reason).toContain('insufficient Apple');
    expect(reason).toContain('stock-1');
    expect(reason).toContain('workshop');
    expect(reason).toContain('7 available');
    expect(reason).toContain('stocks withdraw');
    // Nobody is told about goods they do not hold.
    const none = new Sim(appleWorld()).command(
      'AgentTrade',
      { side: 'sell', commodityName: 'Apple', quantity: 5 },
      'other',
    );
    expect(rejected(none)).not.toContain('stock');
  });
});

describe('amm-execution-v1: price limits and rounding against the trader', () => {
  test('a buy over its limit is refused with the quote; with no safeguard the limit is not a thing', () => {
    const sim = new Sim(appleWorld());
    const early = sim.command(
      'AgentTrade',
      { side: 'buy', commodityName: 'Apple', quantity: 10, maxCurrencyIn: 1 },
      'trader',
    );
    expect(rejected(early)).toBe('amm-execution-v1-not-enabled');
    sim.enable({ ammExecution: AMM_EXECUTION_VERSION });
    const limited = sim.command(
      'AgentTrade',
      { side: 'buy', commodityName: 'Apple', quantity: 10, maxCurrencyIn: 1 },
      'trader',
    );
    expect(rejected(limited)).toContain('quote');
    const before = cash(sim.world, 'trader');
    const filled = sim.command(
      'AgentTrade',
      { side: 'buy', commodityName: 'Apple', quantity: 10, maxCurrencyIn: 200 },
      'trader',
    );
    expect(filled[0]?.type).toBe('TradeExecuted');
    expect(cash(sim.world, 'trader')).toBeLessThan(before);
    // A budget buy spends exactly the budget.
    const budget = sim.command(
      'AgentTrade',
      { side: 'buy', commodityName: 'Apple', quantity: 1, currencyBudget: 100 },
      'trader',
    );
    expect(rejected(budget)).toBeNull();
    // A buy then an immediate sell of the same goods never takes value out of the pool.
    const pool = sim.world.marketPools.Apple!;
    const k = pool.commodityReserve * pool.currencyReserve;
    const held = sim.world.agents.trader!.inventory.Apple ?? 0;
    sim.command('AgentTrade', { side: 'sell', commodityName: 'Apple', quantity: held }, 'trader');
    const after = sim.world.marketPools.Apple!;
    expect(after.commodityReserve * after.currencyReserve).toBeGreaterThanOrEqual(k * (1 - 1e-12));
  });

  test('a dust sell the rounding would pay nothing for is refused cleanly, never a zero-amount trade', () => {
    const sim = new Sim(appleWorld());
    sim.enable({ ammExecution: AMM_EXECUTION_VERSION });
    const events = sim.command(
      'AgentTrade',
      { side: 'sell', commodityName: 'Apple', quantity: 1e-15 },
      'trader',
    );
    expect(events[0]?.type).toBe('ActionRejected');
    expect(rejected(events)).toMatch(/too small/);
    // Nothing moved: the pool and the trader are as they were, and the world still folds.
    expect(sim.world.marketPools.Apple).toEqual(appleWorld().marketPools.Apple);
    expect(cash(sim.world, 'trader')).toBe(100_000);
  });
});
