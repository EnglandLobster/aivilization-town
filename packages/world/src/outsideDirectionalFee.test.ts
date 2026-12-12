import { asAgentId, createCommandEnvelope, type CoreCommandType } from '@aivilization/sim-core';
import { AMM_EXECUTION_VERSION, economicAccount } from '@aivilization/economy';
import { describe, expect, test } from 'vitest';
import {
  applyWorldEvent,
  assertOutsideSpreadCharge,
  createWorldProjection,
  dispatchWorldCommand,
  enableOutsideTraderEvent,
  enableTownSafeguardsEvent,
  outsideSpreadCharge,
  quoteOutsideTrade,
  townOutsideAnchors,
  TOWN_SAFEGUARDS_VERSION,
  type OutsideSpreadCharge,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
} from './index';

/**
 * Track B at the world boundary: scripted mechanism evidence on small synthetic worlds. Nothing
 * here claims a full-run or real-agent result.
 */
const DAY = 86_400_000;
const SIM = 'sim-phase-b-track-b';

const traderPolicy = {
  version: 'outside-market-trader-v2' as const,
  halfSpread: 0.25,
  intervalMs: DAY,
  dailyReversion: 0.1,
  valueAddedPremium: 0.1,
  shock: {
    dailyProbability: 0,
    minMagnitude: 0,
    maxMagnitude: 0.2,
    minDays: 1,
    maxDays: 3,
  },
  priceRecordLimit: 50,
};
const feePolicy = {
  version: 'outside-directional-fee-v1' as const,
  surchargePerLogDeviation: 0.5,
  maxHalfSpread: 0.5,
  liquidity: 'price-preserving' as const,
};
const externalMarket = {
  policyVersion: 'external-market-liquidity-v1',
  cadenceMs: 1_000,
  commodityReserveFloor: 15,
  commodityReserveCeiling: 1_000,
  currencyReserveFloor: 120,
  currencyReserveCeiling: 10_000,
  maxAdjustmentRatioPerCadence: 0.5,
};
const policies: WorldCommandPolicies = {
  satietyRecoveryByCommodity: {},
  maxSatiety: 100,
  wageCalculator: () => 0,
  laborCost: { energyCostPerHour: 0, satietyCostPerHour: 0 },
  criticalThresholds: { energy: 0, health: 0 },
  externalMarket,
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

function appleWorld(extra: Partial<Parameters<typeof createWorldProjection>[0]> = {}) {
  return createWorldProjection({
    agents: [agent('trader', 100_000, { Apple: 100 })],
    marketPools: [{ commodity: 'Apple', commodityReserve: 100, currencyReserve: 1_000 }],
    moneySupply: 101_000,
    clock: { now: 0, tickDurationMs: 1_000 },
    ...extra,
  });
}

class Sim {
  sequence = 1;
  events: WorldEvent[] = [];
  constructor(public world: WorldProjection) {}
  apply(event: WorldEvent): void {
    this.events.push(event);
    this.world = applyWorldEvent(this.world, event);
    this.sequence = event.sequence + 1;
  }
  command(type: CoreCommandType, payload: unknown, actorId?: string): WorldEvent[] {
    const events = dispatchWorldCommand({
      command: createCommandEnvelope({
        id: `${type}-${this.sequence}`,
        simulationId: SIM,
        ...(actorId === undefined ? { source: 'system' as const } : { actorId }),
        type,
        payload,
        issuedAt: this.world.clock.now,
      }),
      projection: this.world,
      policies,
      nextSequence: this.sequence,
    });
    for (const event of events) this.events.push(event);
    this.world = events.reduce(applyWorldEvent, this.world);
    this.sequence += events.length;
    return events;
  }
  enableOutside(withFee: boolean): void {
    this.apply(
      enableOutsideTraderEvent({
        projection: this.world,
        simulationId: SIM,
        requestId: 'outside-trader',
        nextSequence: this.sequence,
        policy: traderPolicy,
        seed: 'track-b-seed',
        ...(withFee ? { fee: feePolicy } : {}),
      }),
    );
  }
  enableAmm(): void {
    this.apply(
      enableTownSafeguardsEvent({
        projection: this.world,
        simulationId: SIM,
        requestId: 'safeguards',
        nextSequence: this.sequence,
        policy: { version: TOWN_SAFEGUARDS_VERSION, ammExecution: AMM_EXECUTION_VERSION },
      }),
    );
  }
}

const rejected = (events: readonly WorldEvent[]) =>
  events[0]?.type === 'ActionRejected' ? (events[0].payload as { reason: string }).reason : null;
const outside = (event: WorldEvent): OutsideSpreadCharge | undefined =>
  (event.payload as { outsideSpread?: OutsideSpreadCharge }).outsideSpread;

describe('outside-directional-fee-v1 at the world boundary', () => {
  test('B-T8 without the fee the charge is byte-identical and the payload has no fee key', () => {
    const sim = new Sim(appleWorld());
    const enabled = enableOutsideTraderEvent({
      projection: sim.world,
      simulationId: SIM,
      requestId: 'outside-trader',
      nextSequence: sim.sequence,
      policy: traderPolicy,
      seed: 'track-b-seed',
    });
    expect(enabled.type).toBe('OutsideTraderEnabled');
    expect(Object.hasOwn(enabled.payload as object, 'fee')).toBe(false);
    sim.apply(enabled);
    const charge = outsideSpreadCharge(sim.world, {
      eventId: 'event',
      payer: economicAccount('agent', 'trader'),
      poolAmount: 100,
    });
    expect(JSON.stringify(charge)).toBe(
      JSON.stringify({
        policyVersion: 'outside-market-trader-v2',
        halfSpread: 0.25,
        amount: 25,
        transaction: {
          transactionId: 'event:outside-spread',
          reason: 'outside-market-spread',
          entries: [
            { account: economicAccount('agent', 'trader'), amount: -25 },
            { account: economicAccount('external', 'outside-market'), amount: 25 },
          ],
        },
      }),
    );
    expect(Object.hasOwn(charge as object, 'directional')).toBe(false);
  });

  test('B-T9 a directional trade replays, refuses tampering and conserves money', () => {
    const sim = new Sim(appleWorld());
    sim.enableOutside(true);
    const before = sim.world;
    const events = sim.command(
      'AgentTrade',
      { side: 'buy', commodityName: 'Apple', quantity: 10 },
      'trader',
    );
    expect(events[0]?.type, rejected(events) ?? '').toBe('TradeExecuted');
    const charge = outside(events[0]!)!;
    expect(charge.amount).toBeGreaterThan(0);
    expect(charge.directional?.side).toBe('buy');
    const after = sim.world;
    const poolBefore = before.marketPools.Apple!;
    const poolAfter = after.marketPools.Apple!;
    expect(after.moneySupply).toBeCloseTo(
      before.moneySupply - (poolAfter.currencyReserve - poolBefore.currencyReserve) - charge.amount,
      9,
    );
    // Full replay from the same base is identical.
    const replayed = events.reduce<WorldProjection>(
      (world, event) => applyWorldEvent(world, event),
      before,
    );
    expect(JSON.parse(JSON.stringify(replayed))).toEqual(JSON.parse(JSON.stringify(after)));

    for (const tamper of [
      (event: WorldEvent) => {
        const payload = (event as { payload: { outsideSpread: { amount: number } } }).payload;
        payload.outsideSpread.amount += 1;
      },
      (event: WorldEvent) => {
        const payload = (event as { payload: { outsideSpread: { directional: { side: string } } } })
          .payload;
        payload.outsideSpread.directional.side = 'sell';
      },
    ]) {
      const copy = structuredClone(events[0]!);
      tamper(copy);
      expect(() => applyWorldEvent(before, copy)).toThrow('invalid-outside-spread');
    }
    // The recorded charge is what the assertion recomputes (and its circulation delta is negative).
    expect(
      assertOutsideSpreadCharge(before, charge, {
        eventId: charge.transaction.transactionId.replace(/:outside-spread$/, ''),
        payer: economicAccount('agent', 'trader'),
        poolAmount: (events[0]!.payload as { currencyQuantity: number }).currencyQuantity,
      }),
    ).toBeLessThan(0);
  });

  test('B-T10 slippage limits compare the total including the directional fee', () => {
    const buySim = new Sim(appleWorld());
    buySim.enableAmm();
    buySim.enableOutside(true);
    const buyQuote = quoteOutsideTrade(buySim.world, {
      commodity: 'Apple',
      side: 'buy',
      quantity: 10,
    })!;
    const tooLittle = buySim.command(
      'AgentTrade',
      {
        side: 'buy',
        commodityName: 'Apple',
        quantity: 10,
        maxCurrencyIn: buyQuote.total - 0.5,
      },
      'trader',
    );
    expect(rejected(tooLittle)).toMatch(/^max-currency-in-exceeded: total .*outside fee/);
    const bought = buySim.command(
      'AgentTrade',
      {
        side: 'buy',
        commodityName: 'Apple',
        quantity: 10,
        maxCurrencyIn: buyQuote.total + 1,
      },
      'trader',
    );
    expect(bought[0]?.type, rejected(bought) ?? '').toBe('TradeExecuted');

    const sellSim = new Sim(appleWorld());
    sellSim.enableAmm();
    sellSim.enableOutside(true);
    const sellQuote = quoteOutsideTrade(sellSim.world, {
      commodity: 'Apple',
      side: 'sell',
      quantity: 10,
    })!;
    const tooMuch = sellSim.command(
      'AgentTrade',
      {
        side: 'sell',
        commodityName: 'Apple',
        quantity: 10,
        minCurrencyOut: sellQuote.total + 0.5,
      },
      'trader',
    );
    expect(rejected(tooMuch)).toMatch(/^min-currency-out-not-met: net .*outside fee/);
    const sold = sellSim.command(
      'AgentTrade',
      {
        side: 'sell',
        commodityName: 'Apple',
        quantity: 10,
        minCurrencyOut: sellQuote.total - 1,
      },
      'trader',
    );
    expect(sold[0]?.type, rejected(sold) ?? '').toBe('TradeExecuted');
    // The quote is what the trade actually did.
    expect((sold[0]!.payload as { currencyQuantity: number }).currencyQuantity).toBeCloseTo(
      sellQuote.poolAmount,
      9,
    );
  });

  test('B-T11 one anchor per commodity across regions; the shock moves only the current anchor', () => {
    const single = new Sim(appleWorld());
    single.enableOutside(true);
    const singleAnchors = townOutsideAnchors(single.world, 'Apple')!;

    const twoRegions = new Sim(
      appleWorld({
        marketPools: [
          { commodity: 'Apple', commodityReserve: 100, currencyReserve: 1_000, regionId: 'harbor' },
          { commodity: 'Apple', commodityReserve: 100, currencyReserve: 1_000, regionId: 'river' },
        ],
      }),
    );
    twoRegions.enableOutside(true);
    const twoAnchors = townOutsideAnchors(twoRegions.world, 'Apple')!;
    expect(twoAnchors.anchor).toBeCloseTo(singleAnchors.anchor, 12);
    expect(twoAnchors.anchorBase).toBeCloseTo(singleAnchors.anchorBase, 12);
    expect(singleAnchors.anchor).toBeCloseTo(singleAnchors.anchorBase, 12);

    const shocked = {
      ...twoRegions.world,
      outsideTrader: {
        ...twoRegions.world.outsideTrader!,
        shock: {
          commodity: 'Apple',
          direction: 'up' as const,
          magnitude: Math.log(1.2),
          factor: 1.2,
          since: 0,
          until: DAY,
        },
      },
    };
    const withShock = townOutsideAnchors(shocked, 'Apple')!;
    expect(withShock.anchorBase).toBeCloseTo(twoAnchors.anchorBase, 12);
    expect(withShock.anchor).not.toBeCloseTo(withShock.anchorBase, 6);
    expect(withShock.anchor / withShock.anchorBase).toBeCloseTo(1.2, 12);
  });

  test('B-T13 the rebalance uses v2 only where the fee is on; otherwise events are unchanged', () => {
    const depleted = () =>
      appleWorld({
        marketPools: [{ commodity: 'Apple', commodityReserve: 10, currencyReserve: 100 }],
      });
    const withFee = new Sim(depleted());
    withFee.enableOutside(true);
    const feeEvents = withFee.command('AdvanceSimulationTime', { deltaMs: 1_000 });
    const feeRebalance = feeEvents.filter((event) => event.type === 'ExternalMarketRebalanced');
    expect(feeRebalance.length).toBeGreaterThan(0);
    expect((feeRebalance[0]!.payload as { policyVersion: string }).policyVersion).toBe(
      'external-market-liquidity-v2',
    );
    const beforeSpot = 100 / 10;
    const after = withFee.world.marketPools.Apple!;
    expect(
      Math.abs((after.currencyReserve / after.commodityReserve - beforeSpot) / beforeSpot),
    ).toBeLessThan(1e-12);

    const withoutFee = new Sim(depleted());
    withoutFee.enableOutside(false);
    const plainEvents = withoutFee.command('AdvanceSimulationTime', { deltaMs: 1_000 });
    const untouched = new Sim(depleted());
    const untouchedEvents = untouched.command('AdvanceSimulationTime', { deltaMs: 1_000 });
    const plainRebalanced = plainEvents.filter(
      (event) => event.type === 'ExternalMarketRebalanced',
    );
    const untouchedRebalanced = untouchedEvents.filter(
      (event) => event.type === 'ExternalMarketRebalanced',
    );
    expect(JSON.stringify(plainRebalanced.map((event) => event.payload))).toBe(
      JSON.stringify(untouchedRebalanced.map((event) => event.payload)),
    );
    expect((plainRebalanced[0]!.payload as { policyVersion: string }).policyVersion).toBe(
      'external-market-liquidity-v1',
    );
    // v2 does not change the spot; v1 here does (15/120 → 15/150).
    expect(
      untouched.world.marketPools.Apple!.currencyReserve /
        untouched.world.marketPools.Apple!.commodityReserve,
    ).toBeCloseTo(8, 12);
  });
});

describe('P1-4 review: replay refuses dropped spreads, zero money deltas and wrong rebalances', () => {
  test('a real outside charge cannot be omitted and a tampered money-supply delta is refused', () => {
    const sim = new Sim(appleWorld());
    sim.enableOutside(true);
    const before = sim.world;
    const [trade] = sim.command(
      'AgentTrade',
      { side: 'buy', commodityName: 'Apple', quantity: 2 },
      'trader',
    );
    if (trade?.type !== 'TradeExecuted') throw Error('no trade');
    const { outsideSpread: _spread, ...plainPayload } = trade.payload;
    void _spread;
    const noSpread = { ...trade, payload: plainPayload };
    expect(() => applyWorldEvent(before, noSpread)).toThrow('invalid-outside-spread');
    const zeroDelta = {
      ...trade,
      payload: { ...trade.payload, moneySupplyDelta: 0 },
    } as WorldEvent;
    expect(() => applyWorldEvent(before, zeroDelta)).toThrow();
    const samePool = {
      ...trade,
      payload: { ...trade.payload, poolAfter: before.marketPools.Apple! },
    } as WorldEvent;
    expect(() => applyWorldEvent(before, samePool)).toThrow('invalid-trade-event');
    const nanDelta = {
      ...trade,
      payload: { ...trade.payload, moneySupplyDelta: Number.NaN },
    } as WorldEvent;
    expect(() => applyWorldEvent(before, nanDelta)).toThrow('invalid-trade-event');
    const cheapBuy = {
      ...trade,
      payload: {
        ...trade.payload,
        currencyQuantity: 1,
        moneySupplyDelta: -1,
        poolAfter: {
          ...before.marketPools.Apple!,
          commodityReserve: 99,
          currencyReserve: 1_001,
        },
      },
    } as WorldEvent;
    expect(() => applyWorldEvent(before, cheapBuy)).toThrow('invalid-trade-invariant');
    const relabelled = {
      ...trade,
      payload: {
        ...trade.payload,
        poolAfter: { ...trade.payload.poolAfter, commodity: 'Bread' },
      },
    } as WorldEvent;
    expect(() => applyWorldEvent(before, relabelled)).toThrow('invalid-trade-pool-identity');
  });

  test('a v2 town cannot relabel its rebalance as v1, and λ beyond its r is refused', () => {
    const sim = new Sim(
      appleWorld({
        marketPools: [{ commodity: 'Apple', commodityReserve: 10, currencyReserve: 100 }],
      }),
    );
    sim.apply(
      enableOutsideTraderEvent({
        projection: sim.world,
        simulationId: SIM,
        requestId: 'outside-trader-r',
        nextSequence: sim.sequence,
        policy: traderPolicy,
        seed: 'track-b-seed',
        fee: { ...feePolicy, maxLiquidityAdjustmentRatioPerCadence: 0.5 },
      }),
    );
    const before = sim.world;
    const events = sim.command('AdvanceSimulationTime', { deltaMs: 1_000 });
    const rebalance = events.find((e) => e.type === 'ExternalMarketRebalanced');
    if (rebalance?.type !== 'ExternalMarketRebalanced') throw Error('no rebalance');
    expect(rebalance.payload.policyVersion).toBe('external-market-liquidity-v2');
    const asV1 = {
      ...rebalance,
      payload: { ...rebalance.payload, policyVersion: 'external-market-liquidity-v1' },
    } as WorldEvent;
    expect(() => applyWorldEvent(before, asV1)).toThrow('invalid-external-market-rebalance');
    const lambda = 1.9;
    const after = rebalance.payload.poolAfter;
    const over = {
      ...rebalance,
      payload: {
        ...rebalance.payload,
        poolAfter: {
          ...after,
          commodityReserve: after.commodityReserve * lambda,
          currencyReserve: after.currencyReserve * lambda,
        },
        commodityReserveDelta:
          after.commodityReserve * lambda - before.marketPools.Apple!.commodityReserve,
        currencyReserveDelta:
          after.currencyReserve * lambda - before.marketPools.Apple!.currencyReserve,
      },
    } as WorldEvent;
    expect(() => applyWorldEvent(before, over)).toThrow('invalid-external-market-rebalance');
    const nanRebalance = {
      ...rebalance,
      payload: { ...rebalance.payload, commodityReserveDelta: Number.NaN },
    } as WorldEvent;
    expect(() => applyWorldEvent(before, nanRebalance)).toThrow(
      'invalid-external-market-rebalance',
    );
    const relabelledRebalance = {
      ...rebalance,
      payload: {
        ...rebalance.payload,
        poolAfter: { ...rebalance.payload.poolAfter, commodity: 'Bread' },
      },
    } as WorldEvent;
    expect(() => applyWorldEvent(before, relabelledRebalance)).toThrow(
      'invalid-external-market-pool-identity',
    );
  });
});

test('P1-5: a tiny sell whose fee reaches its proceeds is unquotable and cleanly refused', () => {
  const sim = new Sim(appleWorld());
  sim.enableOutside(true);
  expect(
    quoteOutsideTrade(sim.world, { commodity: 'Apple', side: 'sell', quantity: 1e-8 }),
  ).toBeUndefined();
  const events = sim.command(
    'AgentTrade',
    { side: 'sell', commodityName: 'Apple', quantity: 1e-8 },
    'trader',
  );
  expect(events[0]?.type).toBe('ActionRejected');
  // money-cents-v1: a sale worth less than a cent is no trade before the fee is even reached.
  expect((events[0]!.payload as { reason: string }).reason).toMatch(
    /trade-net-proceeds-non-positive|too small to pay out a cent/,
  );
});

test('P1-4: a budget buy replays and ammExecution requires the pool before the trade', () => {
  const deep = new Sim(
    appleWorld({
      marketPools: [
        { commodity: 'Apple', commodityReserve: 100_000, currencyReserve: 1_000_000_000 },
      ],
    }),
  );
  deep.enableAmm();
  const bought = deep.command(
    'AgentTrade',
    { side: 'buy', commodityName: 'Apple', quantity: 0.0001, currencyBudget: 3 },
    'trader',
  );
  expect(bought[0]?.type, rejected(bought) ?? '').toBe('TradeExecuted');

  const shallow = new Sim(
    appleWorld({
      marketPools: [{ commodity: 'Apple', commodityReserve: 100, currencyReserve: 1e-18 }],
    }),
  );
  shallow.enableAmm();
  const rounded = shallow.command(
    'AgentTrade',
    { side: 'buy', commodityName: 'Apple', quantity: 1, currencyBudget: 3 },
    'trader',
  );
  expect(rounded[0]?.type, rejected(rounded) ?? '').toBe('TradeExecuted');

  const empty = new Sim(
    createWorldProjection({
      agents: [agent('trader', 100_000, { Apple: 100 })],
      moneySupply: 100_000,
      clock: { now: 0, tickDurationMs: 1_000 },
    }),
  );
  empty.enableAmm();
  const template = new Sim(appleWorld());
  template.enableAmm();
  const [real] = template.command(
    'AgentTrade',
    { side: 'buy', commodityName: 'Apple', quantity: 1 },
    'trader',
  );
  if (real?.type !== 'TradeExecuted') throw Error('no trade');
  expect(() => applyWorldEvent(empty.world, real)).toThrow('invalid-trade-amm-execution');
});
