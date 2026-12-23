/**
 * Periodic Town Statistics Bulletin (`town-stats-bulletin-v1`) for generation-2 towns.
 *
 * Purely derived from committed world events and committed state: no wall clock, no randomness,
 * no automatic policy decisions. Published every 2 simulated days into committed state and as a
 * town-plaza notice; surfaced in official briefings (mayor & judge only) and the read-only
 * observer API.
 */
import { calculateGiniCoefficient, yuanForDisplay } from '@aivilization/economy';
import {
  TOWN_STATS_BULLETIN_VERSION,
  type SocietyTownStatsLayer,
  type TownStatsBulletin,
  type TownStatsDelta,
} from '@aivilization/observability';
import {
  industryUseSpaceConfigOf,
  readOutworkByAgent,
  readW4BankingState,
  useSpaceDefinitionsMatching,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

export const TOWN_STATS_PERIOD_DAYS = 2;
const DAY_MS = 86_400_000;
const DAYS_PER_YEAR = 365;
const MAX_STORED_BULLETINS = 120;

/** Industry tags that represent B2B industrial, primary, utility, or public-sector operations rather than resident-facing retail shops. */
const NON_RETAIL_INDUSTRY_TAGS = new Set<string>([
  'building-materials',
  'timber',
  'carpentry',
  'machinery',
  'light-industry',
  'energy',
  'public-service',
  'logistics',
  'agriculture',
  'education',
  'health',
]);

/** Industry tags that are directly consumer-facing retail or daily living service shops. */
const CONSUMER_RETAIL_INDUSTRY_TAGS = new Set<string>([
  'retail',
  'catering',
  'food-processing',
  'services',
  'personal-service',
  'repair',
]);

export type GoodTradeBucket = {
  readonly qty: number;
  readonly spendCents: number;
};

export type TownStatsAccumulator = {
  readonly newLoansCents: number;
  readonly newLoanCount: number;
  readonly localRetailCents: number;
  readonly localRetailCount: number;
  readonly retailByGood: Readonly<Record<string, GoodTradeBucket>>;
  readonly producerByGood: Readonly<Record<string, GoodTradeBucket>>;
  readonly retailSalesByEnterprise: Readonly<Record<string, number>>;
  readonly producedQty: Readonly<Record<string, number>>;
  readonly consumedQty: Readonly<Record<string, number>>;
  readonly serviceOutputCents: number;
  readonly fiscalRevenueCents: number;
  readonly fiscalSpendingCents: number;
  readonly exportsCents: number;
  readonly importsCents: number;
  readonly births: number;
  readonly deaths: number;
  readonly immigrants: number;
};

export type TownStatsState = {
  readonly version: typeof TOWN_STATS_BULLETIN_VERSION;
  readonly periodDays: number;
  readonly nextPeriod: number;
  readonly periodStartAt: number;
  /** Founding reference unit prices (cents) per commodity from initial market pools, for CPI/PPI. */
  readonly basePrices: Readonly<Record<string, number>>;
  readonly accumulator: TownStatsAccumulator;
  readonly bulletins: readonly TownStatsBulletin[];
};

export type WorkingAgeEmployment = {
  readonly workingAgeCount: number;
  readonly employedCount: number;
  readonly unemployedCount: number;
  readonly unemploymentRateBps: number;
};

export function emptyTownStatsAccumulator(): TownStatsAccumulator {
  return {
    newLoansCents: 0,
    newLoanCount: 0,
    localRetailCents: 0,
    localRetailCount: 0,
    retailByGood: {},
    producerByGood: {},
    retailSalesByEnterprise: {},
    producedQty: {},
    consumedQty: {},
    serviceOutputCents: 0,
    fiscalRevenueCents: 0,
    fiscalSpendingCents: 0,
    exportsCents: 0,
    importsCents: 0,
    births: 0,
    deaths: 0,
    immigrants: 0,
  };
}

/** Enabled for generation-2 towns (those carrying `townDefinition.gen2`). */
export function townStatsEnabled(manifest: Pick<OpenSocietyManifest, 'townDefinition'>): boolean {
  return manifest.townDefinition?.gen2 !== undefined;
}

function poolUnitPrice(pool: {
  readonly currencyReserve: number;
  readonly commodityReserve: number;
}): number | undefined {
  if (!(pool.commodityReserve > 0) || !(pool.currencyReserve > 0)) return undefined;
  const price = pool.currencyReserve / pool.commodityReserve;
  return Number.isFinite(price) && price > 0 ? price : undefined;
}

export function initialTownStatsState(
  manifest: Pick<OpenSocietyManifest, 'townDefinition' | 'initialWorld'>,
): TownStatsState | undefined {
  if (!townStatsEnabled(manifest)) return undefined;
  const basePrices: Record<string, number> = {};
  for (const [commodity, pool] of Object.entries(manifest.initialWorld.marketPools ?? {})) {
    const unit = poolUnitPrice(pool);
    if (unit !== undefined) basePrices[commodity] = unit;
  }
  return {
    version: TOWN_STATS_BULLETIN_VERSION,
    periodDays: TOWN_STATS_PERIOD_DAYS,
    nextPeriod: 1,
    // Whole days, whatever hour the town opens at.
    periodStartAt: Math.floor(manifest.initialWorld.clock.now / 86_400_000) * 86_400_000,
    basePrices,
    accumulator: emptyTownStatsAccumulator(),
    bulletins: [],
  };
}

/**
 * Resolve a resident's life stage from committed state: `lifeCourse` ledger first (authoritative
 * when enabled), falling back to `world.agents[id].lifeStage`. Returns undefined only on towns
 * without life-stage tracking.
 */
export function resolvedLifeStage(
  state: OpenSocietyState,
  residentId: string,
): 'child' | 'teen' | 'adult' | 'elderly' | undefined {
  const lc = state.lifeCourse?.residents[residentId]?.stage;
  if (lc !== undefined) {
    if (lc === 'infant' || lc === 'child') return 'child';
    if (lc === 'adolescent') return 'teen';
    if (lc === 'adult') return 'adult';
    return 'elderly';
  }
  return state.world.agents[residentId]?.lifeStage;
}

/**
 * Authoritative working-age employment count from committed state.
 *
 * Working-age: living, non-retired resident whose life stage is `'adult'` (or all living,
 * non-retired residents when the town does not track life stages).
 * Employed: holds a job (`agent.job !== null`), owns an active enterprise, holds an active public
 * office, or is currently away on out-of-town work (`outwork`).
 */
export function countWorkingAgeEmployment(state: OpenSocietyState): WorkingAgeEmployment {
  const w = state.world;
  const activeOwners = new Set<string>();
  for (const firm of Object.values(w.enterprises)) {
    if (firm.status !== 'closed') activeOwners.add(firm.ownerAgentId);
  }
  const officeHolders = new Set<string>();
  for (const seat of Object.values(w.publicGovernance?.authority.offices?.seats ?? {})) {
    if (seat.holder?.residentId !== undefined) officeHolders.add(seat.holder.residentId);
  }
  const outwork = readOutworkByAgent(w);
  const hasResidentRegistry = Object.keys(state.residents).length > 0;
  let workingAgeCount = 0;
  let employedCount = 0;
  for (const [id, agent] of Object.entries(w.agents)) {
    if (state.residents[id]?.gone !== undefined) continue;
    if (hasResidentRegistry && !Object.hasOwn(state.residents, id)) continue;
    if (agent.retiredAtMs !== undefined) continue;
    const stage = resolvedLifeStage(state, id);
    if (stage !== undefined && stage !== 'adult') continue;
    workingAgeCount++;
    const employed =
      (agent.job !== null && agent.job !== undefined) ||
      activeOwners.has(id) ||
      officeHolders.has(id) ||
      outwork?.[id] !== undefined;
    if (employed) employedCount++;
  }
  const unemployedCount = workingAgeCount - employedCount;
  const unemploymentRateBps =
    workingAgeCount > 0 ? Math.round((unemployedCount / workingAgeCount) * 10_000) : 0;
  return { workingAgeCount, employedCount, unemployedCount, unemploymentRateBps };
}

function addBucket(
  map: Readonly<Record<string, GoodTradeBucket>>,
  commodity: string,
  qty: number,
  spendCents: number,
): Readonly<Record<string, GoodTradeBucket>> {
  const prev = map[commodity];
  return {
    ...map,
    [commodity]: {
      qty: (prev?.qty ?? 0) + qty,
      spendCents: (prev?.spendCents ?? 0) + spendCents,
    },
  };
}

function addQty(
  map: Readonly<Record<string, number>>,
  entries: Readonly<Record<string, number>>,
): Readonly<Record<string, number>> {
  let next: Record<string, number> | undefined;
  for (const [commodity, qty] of Object.entries(entries)) {
    if (!(qty > 0)) continue;
    next ??= { ...map };
    next[commodity] = (next[commodity] ?? 0) + qty;
  }
  return next ?? map;
}

/** Fold one committed world event into the open period's accumulator. Pure and replayable. */
export function applyTownStatsWorldEvent(
  state: TownStatsState,
  input: {
    readonly event: WorldEvent;
    readonly before: WorldProjection;
    readonly after: WorldProjection;
  },
): TownStatsState {
  const { event, before, after } = input;
  const acc = state.accumulator;

  let newLoansCents = acc.newLoansCents;
  let newLoanCount = acc.newLoanCount;
  let localRetailCents = acc.localRetailCents;
  let localRetailCount = acc.localRetailCount;
  let retailByGood = acc.retailByGood;
  let producerByGood = acc.producerByGood;
  let retailSalesByEnterprise = acc.retailSalesByEnterprise;
  let producedQty = acc.producedQty;
  let consumedQty = acc.consumedQty;
  let serviceOutputCents = acc.serviceOutputCents;
  let fiscalRevenueCents = acc.fiscalRevenueCents;
  let fiscalSpendingCents = acc.fiscalSpendingCents;
  let exportsCents = acc.exportsCents;
  let importsCents = acc.importsCents;
  let births = acc.births;
  let deaths = acc.deaths;
  let immigrants = acc.immigrants;
  let changed = false;

  // Exact fiscal revenue & spending from actual committed treasury delta (reconciles to the cent).
  const treasuryDelta = Math.round(after.treasury ?? 0) - Math.round(before.treasury ?? 0);
  if (treasuryDelta > 0) {
    fiscalRevenueCents += treasuryDelta;
    changed = true;
  } else if (treasuryDelta < 0) {
    fiscalSpendingCents += -treasuryDelta;
    changed = true;
  }

  switch (event.type) {
    case 'LoanIssued': {
      const principal = Math.round(event.payload.principal);
      if (principal > 0) {
        newLoansCents += principal;
        newLoanCount += 1;
        changed = true;
      }
      break;
    }
    case 'BankLoanIssued': {
      const principal = Math.round(event.payload.loan.principalCents);
      if (principal > 0) {
        newLoansCents += principal;
        newLoanCount += 1;
        changed = true;
      }
      break;
    }
    case 'ResidentCommerceCommitted': {
      const completedInEvent = new Set<string>();
      for (const sub of event.payload.events) {
        if (sub.type !== 'OrderChanged') continue;
        const order = sub.order;
        if (order.status !== 'completed') continue;
        if (completedInEvent.has(order.id)) continue;
        if (before.residentCommerce?.orders[order.id]?.status === 'completed') continue;
        completedInEvent.add(order.id);
        const total = Math.round(order.total);
        const qty = order.quantity;
        if (!(qty > 0) || total < 0) continue;
        if (order.buyerAccount === undefined) {
          localRetailCents += total;
          localRetailCount += 1;
          retailByGood = addBucket(retailByGood, order.commodity, qty, total);
          if (order.sellerAccount?.kind === 'enterprise') {
            const eid = order.sellerAccount.id;
            retailSalesByEnterprise = {
              ...retailSalesByEnterprise,
              [eid]: (retailSalesByEnterprise[eid] ?? 0) + total,
            };
          }
          if (order.kind === 'service') serviceOutputCents += total;
          changed = true;
        } else if (order.buyerAccount.kind === 'enterprise') {
          producerByGood = addBucket(producerByGood, order.commodity, qty, total);
          if (order.kind === 'service') serviceOutputCents += total;
          changed = true;
        }
      }
      break;
    }
    case 'ExternalTradeExecuted': {
      const total = Math.round(event.payload.totalCurrency);
      const qty = event.payload.quantity;
      if (event.payload.direction === 'export') {
        exportsCents += total;
        changed = true;
      } else {
        importsCents += total;
        if ('enterpriseId' in event.payload.trader && qty > 0) {
          producerByGood = addBucket(producerByGood, event.payload.commodityName, qty, total);
        }
        changed = true;
      }
      break;
    }
    case 'PortTradeSettled': {
      const total = Math.round(event.payload.total);
      const qty = event.payload.quantity;
      if (event.payload.direction === 'export') {
        exportsCents += total;
        changed = true;
      } else {
        importsCents += total;
        if (event.payload.asEnterpriseId !== undefined && qty > 0) {
          producerByGood = addBucket(producerByGood, event.payload.commodity, qty, total);
        }
        changed = true;
      }
      break;
    }
    case 'ResidentLaborCommitted': {
      const made = event.payload.made;
      if (made !== undefined) {
        const nextProduced = addQty(producedQty, made.produced);
        const nextConsumed = addQty(consumedQty, made.consumed);
        if (nextProduced !== producedQty || nextConsumed !== consumedQty) {
          producedQty = nextProduced;
          consumedQty = nextConsumed;
          changed = true;
        }
      }
      break;
    }
    case 'ClinicFeeCharged': {
      const amount = Math.round(event.payload.amount);
      if (amount > 0) {
        serviceOutputCents += amount;
        changed = true;
      }
      break;
    }
    case 'ResidentBorn': {
      births += 1;
      changed = true;
      break;
    }
    case 'AgentDied': {
      deaths += 1;
      changed = true;
      break;
    }
    case 'ResidentMovedIn': {
      immigrants += 1;
      changed = true;
      break;
    }
    default:
      break;
  }

  if (!changed) return state;
  return {
    ...state,
    accumulator: {
      newLoansCents,
      newLoanCount,
      localRetailCents,
      localRetailCount,
      retailByGood,
      producerByGood,
      retailSalesByEnterprise,
      producedQty,
      consumedQty,
      serviceOutputCents,
      fiscalRevenueCents,
      fiscalSpendingCents,
      exportsCents,
      importsCents,
      births,
      deaths,
      immigrants,
    },
  };
}

/** Apply a committed bulletin publication: store it and start the next 2-day period cleanly. */
export function applyTownStatsBulletinPublished(
  state: TownStatsState,
  bulletin: TownStatsBulletin,
): TownStatsState {
  if (bulletin.period !== state.nextPeriod) {
    throw new Error(
      `town-stats-period-mismatch:expected-${state.nextPeriod}:got-${bulletin.period}`,
    );
  }
  const bulletins = [...state.bulletins, bulletin].slice(-MAX_STORED_BULLETINS);
  return {
    ...state,
    nextPeriod: bulletin.period + 1,
    periodStartAt: bulletin.periodEndAt,
    accumulator: emptyTownStatsAccumulator(),
    bulletins,
  };
}

function consumerGoodsSet(manifest: OpenSocietyManifest): ReadonlySet<string> {
  const goods = new Set<string>();
  const catalog = manifest.townDefinition?.economy.goods;
  if (catalog !== undefined) {
    for (const g of catalog.goods) {
      if (g.priceCategory === 'food') goods.add(g.name);
    }
  }
  const needs = manifest.townDefinition?.gen2?.needs;
  const useSpace = industryUseSpaceConfigOf(manifest.townDefinition?.industry);
  if (needs !== undefined && useSpace !== undefined) {
    for (const cat of needs.categories)
      for (const good of useSpaceDefinitionsMatching(useSpace.terms, cat.requirement))
        goods.add(good);
  }
  for (const extra of [
    '茶水',
    '酒水',
    '药品',
    '成衣',
    '鞋',
    '日用品',
    '日化用品',
    '家具',
    '家电',
  ]) {
    goods.add(extra);
  }
  return goods;
}

function priceIndexOf(
  buckets: Readonly<Record<string, GoodTradeBucket>>,
  basePrices: Readonly<Record<string, number>>,
  fallbackWorld: WorldProjection,
): number | null {
  let actualSpend = 0;
  let baseSpend = 0;
  for (const [commodity, bucket] of Object.entries(buckets)) {
    if (!(bucket.qty > 0) || !(bucket.spendCents > 0)) continue;
    const pool = fallbackWorld.marketPools[commodity];
    const baseUnit =
      basePrices[commodity] ??
      (pool === undefined ? undefined : poolUnitPrice(pool)) ??
      bucket.spendCents / bucket.qty;
    if (!(baseUnit > 0)) continue;
    actualSpend += bucket.spendCents;
    baseSpend += bucket.qty * baseUnit;
  }
  if (!(baseSpend > 0)) return null;
  return Number(((actualSpend / baseSpend) * 100).toFixed(1));
}

function unitValuationOf(
  commodity: string,
  acc: TownStatsAccumulator,
  basePrices: Readonly<Record<string, number>>,
  world: WorldProjection,
): number {
  const retail = acc.retailByGood[commodity];
  if (retail !== undefined && retail.qty > 0 && retail.spendCents > 0) {
    return retail.spendCents / retail.qty;
  }
  const producer = acc.producerByGood[commodity];
  if (producer !== undefined && producer.qty > 0 && producer.spendCents > 0) {
    return producer.spendCents / producer.qty;
  }
  const pool = world.marketPools[commodity];
  if (pool !== undefined) {
    const spot = poolUnitPrice(pool);
    if (spot !== undefined) return spot;
  }
  return basePrices[commodity] ?? 0;
}

function depositsOfResident(world: WorldProjection, residentId: string): number {
  let total = Math.round(world.bank?.deposits[residentId] ?? 0);
  const w4 = readW4BankingState(world);
  if (w4 !== undefined) {
    for (const bank of Object.values(w4.banks)) {
      for (const dep of Object.values(bank.ledger.deposits)) {
        if (dep.holderId === residentId) total += dep.balanceCents;
      }
      for (const td of Object.values(bank.ledger.termDeposits)) {
        if (td.holderId === residentId) total += td.principalCents;
      }
    }
  }
  return total;
}

function buildDelta(
  current: Omit<TownStatsBulletin, 'delta'>,
  previous: TownStatsBulletin | undefined,
): TownStatsDelta | undefined {
  if (previous === undefined) return undefined;
  return {
    m0Cents: current.monetary.m0Cents - previous.monetary.m0Cents,
    m1Cents: current.monetary.m1Cents - previous.monetary.m1Cents,
    m2Cents: current.monetary.m2Cents - previous.monetary.m2Cents,
    loanBalanceCents: current.monetary.loanBalanceCents - previous.monetary.loanBalanceCents,
    newLoansCents: current.monetary.newLoansCents - previous.monetary.newLoansCents,
    depositAnnualRateBps:
      current.monetary.depositAnnualRateBps - previous.monetary.depositAnnualRateBps,
    loanAnnualRateBps: current.monetary.loanAnnualRateBps - previous.monetary.loanAnnualRateBps,
    valueAddedCents: current.activity.valueAddedCents - previous.activity.valueAddedCents,
    ...(current.activity.cpiIndex !== null && previous.activity.cpiIndex !== null
      ? { cpiIndex: Number((current.activity.cpiIndex - previous.activity.cpiIndex).toFixed(1)) }
      : {}),
    ...(current.activity.ppiIndex !== null && previous.activity.ppiIndex !== null
      ? { ppiIndex: Number((current.activity.ppiIndex - previous.activity.ppiIndex).toFixed(1)) }
      : {}),
    localRetailCents: current.activity.localRetailCents - previous.activity.localRetailCents,
    zeroSaleRetailShops:
      current.activity.zeroSaleRetailShops - previous.activity.zeroSaleRetailShops,
    unemploymentRateBps:
      current.livelihood.unemploymentRateBps - previous.livelihood.unemploymentRateBps,
    unemployedCount: current.livelihood.unemployedCount - previous.livelihood.unemployedCount,
    giniBps: current.livelihood.giniBps - previous.livelihood.giniBps,
    populationTotal: current.livelihood.population.total - previous.livelihood.population.total,
    fiscalRevenueCents: current.fiscal.revenueCents - previous.fiscal.revenueCents,
    fiscalSpendingCents: current.fiscal.spendingCents - previous.fiscal.spendingCents,
    fiscalBalanceCents: current.fiscal.balanceCents - previous.fiscal.balanceCents,
    tradeBalanceCents: current.external.tradeBalanceCents - previous.external.tradeBalanceCents,
  };
}

/** Build one immutable bulletin from committed state and the current period accumulator. */
export function buildTownStatsBulletin(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly periodEndAt: number;
}): TownStatsBulletin {
  const { state, manifest, policies, periodEndAt } = input;
  const stats = state.townStats;
  if (stats === undefined) throw new Error('town-stats-not-enabled');
  const w = state.world;
  const acc = stats.accumulator;
  const dayMs = policies.calendar?.dayLengthMs ?? DAY_MS;

  // 1. Monetary aggregates (exact integer cents matching ledger).
  let residentCashCents = 0;
  for (const agent of Object.values(w.agents)) residentCashCents += Math.round(agent.balance);
  let enterpriseCashCents = 0;
  for (const firm of Object.values(w.enterprises)) enterpriseCashCents += Math.round(firm.balance);
  const m0Cents = residentCashCents + enterpriseCashCents;

  let demandDepositsCents = 0;
  for (const dep of Object.values(w.bank?.deposits ?? {})) demandDepositsCents += Math.round(dep);
  let termDepositsCents = 0;
  let loanBalanceCents = 0;
  for (const loan of Object.values(w.bank?.loans ?? {})) {
    if (loan.status === 'active' || loan.status === 'defaulted') {
      loanBalanceCents += Math.round(loan.principal + loan.accruedInterest);
    }
  }
  const w4 = readW4BankingState(w);
  if (w4 !== undefined) {
    for (const bank of Object.values(w4.banks)) {
      for (const dep of Object.values(bank.ledger.deposits)) {
        demandDepositsCents += dep.balanceCents;
      }
      for (const td of Object.values(bank.ledger.termDeposits)) {
        termDepositsCents += td.principalCents;
      }
      for (const loan of Object.values(bank.ledger.loans)) {
        loanBalanceCents += loan.outstandingCents;
      }
    }
  }
  const m1Cents = m0Cents + demandDepositsCents;
  const m2Cents = m1Cents + termDepositsCents;

  const bankTerms = w.publicBank?.terms ?? policies.credit;
  const depositAnnualRateBps =
    bankTerms === undefined
      ? 0
      : Math.round(bankTerms.depositDailyInterestRate * DAYS_PER_YEAR * 10_000);
  const loanAnnualRateBps =
    bankTerms === undefined
      ? 0
      : Math.round(bankTerms.loanDailyInterestRate * DAYS_PER_YEAR * 10_000);
  const reserveRatioBps = bankTerms === undefined ? 0 : Math.round(bankTerms.reserveRatio * 10_000);

  // 2. Activity: value added (gross output - intermediate inputs), CPI, PPI, retail & zero-sale retail shops.
  let goodsOutputCents = 0;
  for (const [commodity, qty] of Object.entries(acc.producedQty)) {
    goodsOutputCents += Math.round(qty * unitValuationOf(commodity, acc, stats.basePrices, w));
  }
  let intermediateInputCents = 0;
  for (const [commodity, qty] of Object.entries(acc.consumedQty)) {
    intermediateInputCents += Math.round(
      qty * unitValuationOf(commodity, acc, stats.basePrices, w),
    );
  }
  const grossOutputCents = goodsOutputCents + acc.serviceOutputCents;
  const valueAddedCents = grossOutputCents - intermediateInputCents;

  const cpiIndex = priceIndexOf(acc.retailByGood, stats.basePrices, w);
  const ppiIndex = priceIndexOf(acc.producerByGood, stats.basePrices, w);

  const consumerGoods = consumerGoodsSet(manifest);
  const activeCountersByFirm = new Map<string, string[]>();
  for (const offer of Object.values(w.residentCommerce?.offers ?? {})) {
    if (!offer.active || offer.counter !== true) continue;
    if (offer.sellerAccount?.kind !== 'enterprise') continue;
    const list = activeCountersByFirm.get(offer.sellerAccount.id) ?? [];
    list.push(offer.commodity);
    activeCountersByFirm.set(offer.sellerAccount.id, list);
  }
  let totalRetailShops = 0;
  let zeroSaleRetailShops = 0;
  for (const firm of Object.values(w.enterprises)) {
    if (firm.status !== 'active') continue;
    const commodities = activeCountersByFirm.get(firm.enterpriseId);
    if (commodities === undefined || commodities.length === 0) continue;
    const tag = firm.industryTag;
    if (tag !== undefined && NON_RETAIL_INDUSTRY_TAGS.has(tag)) continue;
    const isConsumerShop =
      (tag !== undefined && CONSUMER_RETAIL_INDUSTRY_TAGS.has(tag)) ||
      commodities.some((commodity) => consumerGoods.has(commodity));
    if (!isConsumerShop) continue;
    totalRetailShops += 1;
    if ((acc.retailSalesByEnterprise[firm.enterpriseId] ?? 0) <= 0) {
      zeroSaleRetailShops += 1;
    }
  }

  // 3. Livelihood: unemployment, Gini (living adults & elders, cash + deposits), population.
  const employment = countWorkingAgeEmployment(state);
  const wealthValues: number[] = [];
  let populationTotal = 0;
  const hasResidentRegistry = Object.keys(state.residents).length > 0;
  for (const [id, agent] of Object.entries(w.agents)) {
    if (state.residents[id]?.gone !== undefined) continue;
    if (hasResidentRegistry && !Object.hasOwn(state.residents, id)) continue;
    populationTotal += 1;
    const stage = resolvedLifeStage(state, id);
    if (stage === undefined || stage === 'adult' || stage === 'elderly') {
      wealthValues.push(
        Math.max(0, Math.round(agent.balance)) + Math.max(0, depositsOfResident(w, id)),
      );
    }
  }
  const giniBps = Math.round(calculateGiniCoefficient(wealthValues) * 10_000);

  // 4. Fiscal & external.
  const fiscalBalanceCents = Math.round(w.treasury ?? 0);
  const tradeBalanceCents = acc.exportsCents - acc.importsCents;

  const fromDay = Math.floor(stats.periodStartAt / dayMs) + 1;
  const toDay = Math.max(fromDay, Math.ceil(periodEndAt / dayMs));

  const base: Omit<TownStatsBulletin, 'delta'> = {
    version: TOWN_STATS_BULLETIN_VERSION,
    period: stats.nextPeriod,
    periodDays: stats.periodDays,
    periodStartAt: stats.periodStartAt,
    periodEndAt,
    fromDay,
    toDay,
    monetary: {
      residentCashCents,
      enterpriseCashCents,
      m0Cents,
      demandDepositsCents,
      termDepositsCents,
      m1Cents,
      m2Cents,
      loanBalanceCents,
      newLoansCents: acc.newLoansCents,
      newLoanCount: acc.newLoanCount,
      depositAnnualRateBps,
      loanAnnualRateBps,
      reserveRatioBps,
    },
    activity: {
      valueAddedCents,
      grossOutputCents,
      intermediateInputCents,
      cpiIndex,
      ppiIndex,
      localRetailCents: acc.localRetailCents,
      localRetailCount: acc.localRetailCount,
      zeroSaleRetailShops,
      totalRetailShops,
    },
    livelihood: {
      unemployedCount: employment.unemployedCount,
      workingAgeCount: employment.workingAgeCount,
      unemploymentRateBps: employment.unemploymentRateBps,
      giniBps,
      population: {
        total: populationTotal,
        births: acc.births,
        deaths: acc.deaths,
        immigrants: acc.immigrants,
      },
    },
    fiscal: {
      revenueCents: acc.fiscalRevenueCents,
      spendingCents: acc.fiscalSpendingCents,
      balanceCents: fiscalBalanceCents,
    },
    external: {
      exportsCents: acc.exportsCents,
      importsCents: acc.importsCents,
      tradeBalanceCents,
    },
  };
  const previous = stats.bulletins.at(-1);
  const delta = buildDelta(base, previous);
  return delta === undefined ? base : { ...base, delta };
}

/** Read-only view for the observer API (`TownAtlas` / `SocietyObservationDocument`). */
export function townStatsLayerOf(state: OpenSocietyState): SocietyTownStatsLayer | undefined {
  const stats = state.townStats;
  if (stats === undefined) return undefined;
  const latest = stats.bulletins.at(-1);
  return {
    version: stats.version,
    periodDays: stats.periodDays,
    ...(latest === undefined ? {} : { latest }),
    bulletins: stats.bulletins,
  };
}

// --- Human-readable formatting (briefings & plaza notice) -------------------------------------

const fmtYuan = (cents: number): string => {
  const y = yuanForDisplay(cents);
  return Math.abs(y) >= 100 ? String(Math.round(y)) : String(Number(y.toFixed(2)));
};
const fmtBpsPct = (bps: number): string => `${(bps / 100).toFixed(2)}%`;
const fmtGini = (bps: number): string => (bps / 10_000).toFixed(3);
const dir = (delta: number | undefined): string =>
  delta === undefined ? '' : delta > 0 ? '↑' : delta < 0 ? '↓' : '→';
const signedYuan = (delta: number | undefined): string =>
  delta === undefined
    ? ''
    : `${delta > 0 ? '↑+' : delta < 0 ? '↓-' : '→'}${fmtYuan(Math.abs(delta))}元`;
const signedCount = (delta: number | undefined, unit = ''): string =>
  delta === undefined
    ? ''
    : `${delta > 0 ? '↑+' : delta < 0 ? '↓-' : '→'}${Math.abs(delta)}${unit}`;
const signedPctPts = (deltaBps: number | undefined): string =>
  deltaBps === undefined
    ? ''
    : `${deltaBps > 0 ? '↑+' : deltaBps < 0 ? '↓-' : '→'}${(Math.abs(deltaBps) / 100).toFixed(2)}百分点`;
const signedIndex = (delta: number | undefined): string =>
  delta === undefined
    ? ''
    : `${delta > 0 ? '↑+' : delta < 0 ? '↓-' : '→'}${Math.abs(delta).toFixed(1)}`;

/** Compact official briefing line (mayor & judge only; never shown to ordinary residents). */
export function formatTownStatsBriefLine(b: TownStatsBulletin): string {
  const d = b.delta;
  const cpi =
    b.activity.cpiIndex === null
      ? '无成交'
      : `${b.activity.cpiIndex.toFixed(1)}${dir(d?.cpiIndex)}`;
  const ppi =
    b.activity.ppiIndex === null
      ? '无成交'
      : `${b.activity.ppiIndex.toFixed(1)}${dir(d?.ppiIndex)}`;
  return (
    `统计公报第${b.period}期（第${b.fromDay}–${b.toDay}天）：` +
    `M0 ${fmtYuan(b.monetary.m0Cents)}元${dir(d?.m0Cents)}、` +
    `M1 ${fmtYuan(b.monetary.m1Cents)}元${dir(d?.m1Cents)}、` +
    `M2 ${fmtYuan(b.monetary.m2Cents)}元${dir(d?.m2Cents)}、` +
    `贷款余额 ${fmtYuan(b.monetary.loanBalanceCents)}元（新增 ${fmtYuan(b.monetary.newLoansCents)}元/${b.monetary.newLoanCount}笔${dir(d?.newLoansCents)}）、` +
    `存/贷年利率 ${fmtBpsPct(b.monetary.depositAnnualRateBps)}${dir(d?.depositAnnualRateBps)}/${fmtBpsPct(b.monetary.loanAnnualRateBps)}${dir(d?.loanAnnualRateBps)}；` +
    `增加值 ${fmtYuan(b.activity.valueAddedCents)}元${dir(d?.valueAddedCents)}、` +
    `本地零售 ${fmtYuan(b.activity.localRetailCents)}元${dir(d?.localRetailCents)}、` +
    `零售零成交 ${b.activity.zeroSaleRetailShops}/${b.activity.totalRetailShops}家${dir(d?.zeroSaleRetailShops)}、` +
    `CPI ${cpi}、PPI ${ppi}；` +
    `失业率 ${fmtBpsPct(b.livelihood.unemploymentRateBps)}（${b.livelihood.unemployedCount}/${b.livelihood.workingAgeCount}人${dir(d?.unemploymentRateBps)}）、` +
    `基尼 ${fmtGini(b.livelihood.giniBps)}${dir(d?.giniBps)}、` +
    `人口 ${b.livelihood.population.total}人（生${b.livelihood.population.births}/亡${b.livelihood.population.deaths}/迁入${b.livelihood.population.immigrants}）；` +
    `财政收 ${fmtYuan(b.fiscal.revenueCents)}/支 ${fmtYuan(b.fiscal.spendingCents)}/余 ${fmtYuan(b.fiscal.balanceCents)}元${dir(d?.fiscalBalanceCents)}、` +
    `进出口差额 ${fmtYuan(b.external.tradeBalanceCents)}元${dir(d?.tradeBalanceCents)}`
  );
}

/** Full public notice posted to the town square (广场告示) every 2 simulated days. */
export function formatTownStatsNotice(b: TownStatsBulletin): string {
  const d = b.delta;
  const tag = (s: string) => (s === '' ? '' : `（较上期 ${s}）`);
  const cpiText =
    b.activity.cpiIndex === null
      ? '本期无居民柜台成交'
      : `${b.activity.cpiIndex.toFixed(1)}${tag(signedIndex(d?.cpiIndex))}`;
  const ppiText =
    b.activity.ppiIndex === null
      ? '本期无企业间及进口原料成交'
      : `${b.activity.ppiIndex.toFixed(1)}${tag(signedIndex(d?.ppiIndex))}`;
  return [
    `# 第 ${b.period} 期镇统计公报（第 ${b.fromDay}–${b.toDay} 天）`,
    '',
    '## 一、货币与银行',
    `- M0（居民和企业手上现金）：${fmtYuan(b.monetary.m0Cents)} 元${tag(signedYuan(d?.m0Cents))}（居民 ${fmtYuan(b.monetary.residentCashCents)} 元，企业 ${fmtYuan(b.monetary.enterpriseCashCents)} 元）`,
    `- M1（M0 + 活期存款）：${fmtYuan(b.monetary.m1Cents)} 元${tag(signedYuan(d?.m1Cents))}（活期存款 ${fmtYuan(b.monetary.demandDepositsCents)} 元）`,
    `- M2（M1 + 定期存款）：${fmtYuan(b.monetary.m2Cents)} 元${tag(signedYuan(d?.m2Cents))}（定期存款 ${fmtYuan(b.monetary.termDepositsCents)} 元）`,
    `- 贷款余额：${fmtYuan(b.monetary.loanBalanceCents)} 元${tag(signedYuan(d?.loanBalanceCents))}；本期新增贷款 ${fmtYuan(b.monetary.newLoansCents)} 元（${b.monetary.newLoanCount} 笔）${tag(signedYuan(d?.newLoansCents))}`,
    `- 镇银行年利率：存款 ${fmtBpsPct(b.monetary.depositAnnualRateBps)}${tag(signedPctPts(d?.depositAnnualRateBps))}，贷款 ${fmtBpsPct(b.monetary.loanAnnualRateBps)}${tag(signedPctPts(d?.loanAnnualRateBps))}，准备金率 ${(b.monetary.reserveRatioBps / 100).toFixed(0)}%`,
    '',
    '## 二、经济运行与物价',
    `- 全镇增加值（产出减原料）：${fmtYuan(b.activity.valueAddedCents)} 元${tag(signedYuan(d?.valueAddedCents))}（总产出 ${fmtYuan(b.activity.grossOutputCents)} 元，中间原料投入 ${fmtYuan(b.activity.intermediateInputCents)} 元）`,
    `- CPI（居民柜台实际购买加权，开镇=100）：${cpiText}`,
    `- PPI（企业间及进口原料成交价，开镇=100）：${ppiText}`,
    `- 本地零售额：${fmtYuan(b.activity.localRetailCents)} 元（${b.activity.localRetailCount} 笔）${tag(signedYuan(d?.localRetailCents))}`,
    `- 面向居民的零售店零成交：${b.activity.zeroSaleRetailShops} / ${b.activity.totalRetailShops} 家${tag(signedCount(d?.zeroSaleRetailShops, '家'))}`,
    '',
    '## 三、民生与人口',
    `- 失业率：${fmtBpsPct(b.livelihood.unemploymentRateBps)}${tag(signedPctPts(d?.unemploymentRateBps))}（劳动年龄没工作的 ${b.livelihood.unemployedCount} 人 / 共 ${b.livelihood.workingAgeCount} 人${d?.unemployedCount === undefined ? '' : `，${signedCount(d.unemployedCount, '人')}`}）`,
    `- 基尼系数（成年及老年居民现金加存款）：${fmtGini(b.livelihood.giniBps)}${d?.giniBps === undefined ? '' : `（较上期 ${d.giniBps > 0 ? '↑+' : d.giniBps < 0 ? '↓-' : '→'}${(Math.abs(d.giniBps) / 10_000).toFixed(3)}）`}`,
    `- 人口：总计 ${b.livelihood.population.total} 人${tag(signedCount(d?.populationTotal, '人'))}（本期出生 ${b.livelihood.population.births}、去世 ${b.livelihood.population.deaths}、迁入 ${b.livelihood.population.immigrants}）`,
    '',
    '## 四、财政与对外贸易',
    `- 镇财政：本期收入 ${fmtYuan(b.fiscal.revenueCents)} 元${tag(signedYuan(d?.fiscalRevenueCents))}，支出 ${fmtYuan(b.fiscal.spendingCents)} 元${tag(signedYuan(d?.fiscalSpendingCents))}，期末余额 ${fmtYuan(b.fiscal.balanceCents)} 元${tag(signedYuan(d?.fiscalBalanceCents))}`,
    `- 外地贸易：出口 ${fmtYuan(b.external.exportsCents)} 元，进口 ${fmtYuan(b.external.importsCents)} 元，进出口差额 ${fmtYuan(b.external.tradeBalanceCents)} 元${tag(signedYuan(d?.tradeBalanceCents))}`,
  ].join('\n');
}
