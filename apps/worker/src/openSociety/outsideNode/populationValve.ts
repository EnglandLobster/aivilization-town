/**
 * Valve 2: Attractiveness-driven population faucet (tourists & migrant job-seekers).
 *
 * Reads only objective town facts (`openJobSlots`, `avgDailyWageYuan`, `vacantRentableHomes`,
 * `avgResidentHealth`) to regulate external people inflow scaled by `outsideScale`.
 * Strict zero-junk-population invariant:
 *   - If `outsideScale === 0` => zero tourists, zero migrants.
 *   - If a town has no open jobs AND no vacant rentable housing => zero migrants.
 *   - Tourist shopping reuses the existing `PassersByServed` event and `external:passers-by`
 *     boundary account so Balance of Payments and money conservation remain 100% exact.
 */
import type { Offer } from '@aivilization/commerce';
import { portDayOf, portReferencePriceAt, roundCents } from '@aivilization/economy';
import { netOpenJobSlots } from '@aivilization/enterprise';
import { createEventEnvelope, createSeededRandom } from '@aivilization/sim-core';
import { readW3CityProjection, type WorldEvent } from '@aivilization/world';
import { outsidePortV3SeedOf, outsidePortV3TermsOf } from '../outsidePortV3Commands';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { computeOutsideBalanceOfPayments } from './bopFold';
import { computeOutsideDemandWaves, type OutsideDemandWavesSnapshot } from './demandWaves';
import {
  resolveOutsideWorldNodeConfig,
  TOURIST_EXCLUDED_COMMODITIES,
  type OutsideWorldNodeConfig,
} from './config';

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));
const round2 = (n: number): number => Math.round(n * 100) / 100;

export type PopulationValveSnapshot = {
  readonly active: boolean;
  readonly outsideScale: number;
  readonly openJobSlots: number;
  readonly avgDailyWageYuan: number;
  readonly vacantRentableHomes: number;
  readonly avgResidentHealth: number;
  readonly attractivenessScore: number;
  readonly touristBuyerQuota: number;
  readonly migrantInflowCap: number;
  readonly reason:
    | 'active'
    | 'outside-retired'
    | 'no-jobs-or-housing'
    | 'tourists-only-no-migrant-capacity';
};

export function computePopulationValve(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly config: OutsideWorldNodeConfig;
  readonly waves: OutsideDemandWavesSnapshot;
}): PopulationValveSnapshot {
  const { state, config, waves } = input;
  const w = state.world;

  // 1. Open job slots: unfilled public posts (occupationSeats - living filled) + open enterprise hiring slots.
  let openJobSlots = 0;
  let wageSumCents = 0;
  let wageCount = 0;
  const labor = w.publicLabor?.configuration;
  const livingAgents = Object.values(w.agents).filter(
    (a) => state.residents[a.agentId]?.deceased === undefined,
  );
  if (labor !== undefined) {
    const filledByOcc = new Map<string, number>();
    for (const agent of livingAgents) {
      if (agent.job !== null) {
        filledByOcc.set(agent.job, (filledByOcc.get(agent.job) ?? 0) + 1);
      }
    }
    const seenOcc = new Set<string>();
    for (const post of labor.posts ?? []) {
      for (const occ of post.occupations) {
        if (seenOcc.has(occ)) continue;
        seenOcc.add(occ);
        const seats = labor.occupationSeats?.[occ];
        const filled = filledByOcc.get(occ) ?? 0;
        if (typeof seats === 'number' && seats > filled) openJobSlots += seats - filled;
        const hourlyWage = labor.occupationWages[occ];
        if (typeof hourlyWage === 'number' && hourlyWage > 0) {
          wageSumCents += hourlyWage * 8;
          wageCount += 1;
        }
      }
    }
  }
  // Also count active private enterprises' genuine open hiring slots (net of already hired staff).
  for (const firm of Object.values(w.enterprises)) {
    if (firm.status !== 'active') continue;
    const posting = firm.jobPosting;
    if (posting === undefined) continue;
    const open = netOpenJobSlots(firm);
    if (open > 0) openJobSlots += open;
    if (Number.isFinite(posting.wageOffer) && posting.wageOffer > 0) {
      wageSumCents += posting.wageOffer;
      wageCount += 1;
    }
  }
  const avgDailyWageYuan = wageCount > 0 ? round2(wageSumCents / wageCount / 100) : 160;

  // 3. Vacant rentable beds/homes across residence locations & mean living resident health.
  const occupantsByLoc = new Map<string, number>();
  let healthSum = 0;
  let healthCount = 0;
  for (const agent of livingAgents) {
    if (agent.residenceLocationId !== undefined && agent.residenceLocationId !== null) {
      occupantsByLoc.set(
        agent.residenceLocationId,
        (occupantsByLoc.get(agent.residenceLocationId) ?? 0) + 1,
      );
    }
    const rawHealth = agent.physiology?.health;
    if (typeof rawHealth === 'number' && Number.isFinite(rawHealth)) {
      healthSum += rawHealth;
      healthCount += 1;
    }
  }
  let vacantRentableHomes = 0;
  for (const loc of Object.values(w.locations)) {
    if (loc.kind !== 'residence') continue;
    const cap = Math.max(0, Math.floor(loc.capacity ?? 0));
    const occ = occupantsByLoc.get(loc.locationId) ?? 0;
    if (cap > occ) vacantRentableHomes += cap - occ;
  }

  const avgResidentHealth = healthCount > 0 ? round2(healthSum / healthCount) : 80;

  // 4. Composite attractiveness score in [0, 1] from objective facts only.
  const jobSignal = clamp01(openJobSlots / 10);
  const wageSignal = clamp01(avgDailyWageYuan / 250);
  const housingSignal = clamp01(vacantRentableHomes / 12);
  const healthSignal = clamp01(avgResidentHealth / 100);
  const attractivenessScore = round2(
    0.35 * jobSignal + 0.25 * wageSignal + 0.25 * housingSignal + 0.15 * healthSignal,
  );

  if (config.outsideScale <= 0) {
    return {
      active: false,
      outsideScale: 0,
      openJobSlots,
      avgDailyWageYuan,
      vacantRentableHomes,
      avgResidentHealth,
      attractivenessScore,
      touristBuyerQuota: 0,
      migrantInflowCap: 0,
      reason: 'outside-retired',
    };
  }

  const touristBuyerQuota = Math.max(
    0,
    Math.round(
      config.maxTouristsPerCycle *
        config.outsideScale *
        (0.4 + 0.6 * attractivenessScore) *
        waves.rebalanceBoostFactor,
    ),
  );

  if (openJobSlots <= 0 && vacantRentableHomes <= 0) {
    return {
      active: touristBuyerQuota > 0,
      outsideScale: config.outsideScale,
      openJobSlots,
      avgDailyWageYuan,
      vacantRentableHomes,
      avgResidentHealth,
      attractivenessScore,
      touristBuyerQuota,
      migrantInflowCap: 0,
      reason: 'no-jobs-or-housing',
    };
  }

  const physicalCapacity =
    openJobSlots > 0 && vacantRentableHomes > 0
      ? Math.min(openJobSlots, vacantRentableHomes)
      : Math.max(openJobSlots, vacantRentableHomes);
  const scaledCap = Math.floor(
    config.maxMigrantsPerCycle * config.outsideScale * (0.5 + 0.5 * attractivenessScore),
  );
  const migrantInflowCap = Math.max(0, Math.min(physicalCapacity, scaledCap));

  return {
    active: touristBuyerQuota > 0 || migrantInflowCap > 0,
    outsideScale: config.outsideScale,
    openJobSlots,
    avgDailyWageYuan,
    vacantRentableHomes,
    avgResidentHealth,
    attractivenessScore,
    touristBuyerQuota,
    migrantInflowCap,
    reason: migrantInflowCap > 0 ? 'active' : 'tourists-only-no-migrant-capacity',
  };
}

/**
 * Plans one deterministic `PassersByServed` event for passing tourists shopping at real open
 * consumer/retail counters. Returns `undefined` when no eligible counter exists or quota is 0.
 */
export function planOutsideNodeTouristEvent(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly at: number;
  readonly nextSequence: number;
  readonly valve: PopulationValveSnapshot;
}): WorldEvent | undefined {
  const { state, manifest, requestId, at, nextSequence, valve } = input;
  const commerce = state.world.residentCommerce;
  if (commerce === undefined) return undefined;
  if (valve.touristBuyerQuota <= 0 || valve.outsideScale <= 0) return undefined;
  if (commerce.passersByServedAt !== undefined && at < commerce.passersByServedAt) return undefined;
  if (at > state.world.clock.now) return undefined;

  const portTerms = outsidePortV3TermsOf(manifest) ?? manifest.townDefinition?.w1?.port;
  const seed = outsidePortV3SeedOf(manifest);
  const day = portDayOf(at);
  const portGoods = new Map((portTerms?.goods ?? []).map((g) => [g.commodity, g]));

  const capFor = (commodity: string): number => {
    const good = portGoods.get(commodity);
    if (good !== undefined) {
      return Math.max(100, Math.round(portReferencePriceAt(good, seed, day) * 1.35));
    }
    // Non-port hospitality items (meals, tea, lodging, etc.)
    return 10_000;
  };

  const candidates = Object.values(commerce.offers)
    .filter((offer): offer is Offer & { readonly shelf: number } => {
      if (!offer.active || offer.counter !== true) return false;
      if ((offer.shelf ?? 0) < 1) return false;
      if (TOURIST_EXCLUDED_COMMODITIES.has(offer.commodity)) return false;
      return offer.unitPrice <= capFor(offer.commodity);
    })
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));

  if (candidates.length === 0) return undefined;

  const rng = createSeededRandom(`${seed}:outside-world-node-tourists:${at}`);
  const remainingShelf = new Map<string, number>();
  const bought = new Map<string, number>();
  // Reserve at least half of each open counter's shelf (when >= 2) so tourists never wipe out
  // local residents' daily goods.
  const reservedOf = (offer: Offer & { readonly shelf: number }) =>
    offer.shelf >= 2 ? Math.ceil(offer.shelf / 2) : 0;
  const leftOf = (offer: Offer & { readonly shelf: number }) =>
    Math.max(0, (remainingShelf.get(offer.id) ?? offer.shelf) - reservedOf(offer));

  for (let buyer = 0; buyer < valve.touristBuyerQuota; buyer += 1) {
    const open = candidates.filter((o) => leftOf(o) >= 1);
    if (open.length === 0) break;
    // Half pick the best price/cap ratio; half browse deterministically along the street.
    const chosen =
      buyer % 2 === 0
        ? open.reduce((best, cur) =>
            cur.unitPrice / capFor(cur.commodity) < best.unitPrice / capFor(best.commodity)
              ? cur
              : best,
          )
        : open[Math.floor(rng.nextFloat() * open.length)]!;
    remainingShelf.set(chosen.id, leftOf(chosen) - 1);
    bought.set(chosen.id, (bought.get(chosen.id) ?? 0) + 1);
  }

  if (bought.size === 0) return undefined;

  const servings = [...bought.entries()].map(([offerId, quantity]) => {
    const offer = commerce.offers[offerId]!;
    return {
      offerId,
      offerRevision: offer.revision,
      commodity: offer.commodity,
      quantity,
      unitPrice: offer.unitPrice,
      amount: roundCents(offer.unitPrice * quantity),
    };
  });

  return createEventEnvelope({
    id: `${requestId}:outside-node-tourists:${at}`,
    simulationId: manifest.simulationId,
    type: 'PassersByServed',
    sequence: nextSequence,
    occurredAt: at,
    payload: { at, servings },
  });
}

const DAY_MS = 86_400_000;

export type MigrantArrivalGateResult = {
  readonly allowed: boolean;
  readonly reason: 'ok' | 'migrant:outside-retired' | 'migrant:inflow-cap-reached';
  readonly arrivedToday: number;
  readonly migrantInflowCap: number;
  readonly valve: PopulationValveSnapshot;
};

/**
 * Gates `migrant-labor-v1` arrivals against the Outside World Node 0 population valve.
 * Blocks immediately when `outsideScale <= 0` (`migrantInflowCap === 0`) or when today's
 * arrivals already reached the town's job/housing-constrained cap.
 */
export function evaluateMigrantArrivalGate(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  configOverride?: Partial<OutsideWorldNodeConfig>,
): MigrantArrivalGateResult {
  const config = resolveOutsideWorldNodeConfig(manifest, configOverride);
  const bop = computeOutsideBalanceOfPayments(state);
  const waves = computeOutsideDemandWaves({ state, manifest, config, bop });
  const valve = computePopulationValve({ state, manifest, config, waves });
  const day = Math.floor(state.world.clock.now / DAY_MS);
  const migrants = readW3CityProjection(state.world)?.migrants ?? {};
  const arrivedToday = Object.values(migrants).filter(
    (m) => Math.floor(m.arrivedAt / DAY_MS) === day,
  ).length;
  if (config.outsideScale <= 0) {
    return {
      allowed: false,
      reason: 'migrant:outside-retired',
      arrivedToday,
      migrantInflowCap: 0,
      valve,
    };
  }
  if (arrivedToday >= valve.migrantInflowCap) {
    return {
      allowed: false,
      reason: 'migrant:inflow-cap-reached',
      arrivedToday,
      migrantInflowCap: valve.migrantInflowCap,
      valve,
    };
  }
  return {
    allowed: true,
    reason: 'ok',
    arrivedToday,
    migrantInflowCap: valve.migrantInflowCap,
    valve,
  };
}
