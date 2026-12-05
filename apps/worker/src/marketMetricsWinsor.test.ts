import { createAmmPool } from '@aivilization/economy';
import {
  InMemoryEventStore,
  asSimulationId,
  createSimulationPartition,
} from '@aivilization/sim-core';
import {
  applyWorldEvent,
  createWorldProjection,
  enableTownSafeguardsEvent,
  TOWN_SAFEGUARDS_VERSION,
  type TownSafeguardsPolicy,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { describe, expect, test } from 'vitest';
import { recordMarketMetricsToEventStream } from './index';
import { TOWN_SAFEGUARD_TERMS } from './openSociety/townSafeguardTerms';

/**
 * E-06: one pool pushed to an extreme must not move the price index without bound. Scripted
 * arithmetic on small pools: mechanism evidence for price-index-winsorized-v1 and the TWAP input,
 * not a claim about any run.
 */
const simulationId = asSimulationId('sim-market-winsor');
const partition = createSimulationPartition({ simulationId, partitionKey: 'world-main' });
const COMMODITIES = ['Apple', 'Bread', 'Wood', 'Book'] as const;

const pools = (pumped: number) =>
  COMMODITIES.map((commodity) =>
    createAmmPool({
      commodity,
      commodityReserve: 100,
      currencyReserve: commodity === 'Apple' ? 1_000 * pumped : 1_000,
    }),
  );

function record(input: {
  readonly policy?: Omit<TownSafeguardsPolicy, 'version'>;
  readonly pumped: number;
}) {
  const baseline = createWorldProjection({ agents: [], marketPools: pools(1) });
  let current: WorldProjection = createWorldProjection({ agents: [], marketPools: pools(1) });
  if (input.policy)
    current = applyWorldEvent(
      current,
      enableTownSafeguardsEvent({
        projection: current,
        simulationId,
        requestId: 'safeguards',
        nextSequence: 1,
        policy: { version: TOWN_SAFEGUARDS_VERSION, ...input.policy },
      }),
    );
  // The pump lands in the pools without time passing: the observer has seen only the old price.
  current = {
    ...current,
    marketPools: Object.fromEntries(pools(input.pumped).map((p) => [p.commodity, p])),
  };
  const eventStore = new InMemoryEventStore<WorldEvent>();
  const result = recordMarketMetricsToEventStream({
    simulationId,
    baselineProjection: baseline,
    currentProjection: current,
    baselineAt: 0,
    issuedAt: 100,
    eventStore,
    streamName: partition.eventStreamName,
    expectedVersion: 0,
    appendIdempotencyKey: `index:${input.pumped}`,
  });
  const event = result.events.find(
    (e): e is Extract<WorldEvent, { type: 'MarketPriceIndexRecorded' }> =>
      e.type === 'MarketPriceIndexRecorded',
  )!;
  return event.payload;
}

describe('E-06: the price index under a pumped pool', () => {
  const twap = { ...TOWN_SAFEGUARD_TERMS.twap };
  const priceIndex = { ...TOWN_SAFEGUARD_TERMS.priceIndexWinsor };

  test('unprotected, the pump moves the index by the pump itself', () => {
    const index = record({ pumped: 10_000 });
    expect(index.ratios.Apple).toBe(10_000);
    // One pool at 10,000x moves the whole food index by an order of magnitude.
    expect(index.food).toBeGreaterThan(50);
    expect(index.winsorPolicyVersion).toBeUndefined();
  });

  test('with the winsor policy the ratio that enters the means is bounded', () => {
    const index = record({ policy: { priceIndex }, pumped: 10_000 });
    expect(index.winsorPolicyVersion).toBe('price-index-winsorized-v1');
    expect(index.ratios.Apple).toBe(10_000);
    expect(index.winsorizedRatios!.Apple).toBe(priceIndex.maxRatio);
    expect(index.clampedCommodities).toEqual(['Apple']);
    expect(index.currentPriceSource).toBe('spot');
    expect(index.overall).toBeLessThan(priceIndex.maxRatio);
  });

  test('with the observer the current price is the town TWAP, which a same-instant pump cannot move', () => {
    const index = record({ policy: { priceIndex, twap }, pumped: 10_000 });
    expect(index.currentPriceSource).toBe('twap-geometric');
    expect(index.winsorizedRatios!.Apple).toBeCloseTo(1, 6);
    expect(index.clampedCommodities).toEqual([]);
    expect(index.overall).toBeCloseTo(1, 6);
  });

  test('a world that never enabled the safeguards records the index it always did', () => {
    const plain = record({ pumped: 2 });
    expect(plain.ratios.Apple).toBe(2);
    expect(plain.currentPriceSource).toBeUndefined();
    expect(plain.winsorizedRatios).toBeUndefined();
  });
});
