/**
 * Fact-only sourcing helpers for "what is still short" lines and the market app's default order.
 *
 * These helpers never choose a supplier or rank by price as advice: they list the cheapest local
 * counters (a fact about money) and the outside quote, each with the handle of the existing action
 * that buys there, so a resident can act without another look. The market app keeps the newest
 * counter first within each relevance band ("what I am short of / plan / habitually buy" before
 * everything else).
 */
import { permitCovers } from '@aivilization/premises';
import {
  getSpotPrice,
  isExternalTradePolicyV2,
  outsideQuote,
  quoteExternalTrade,
  type AmmPool,
} from '@aivilization/economy';
import {
  charterSuspendsActor,
  firmRecipeUnitsInStock,
  industryUseSpaceConfigOf,
  nominalConstructionMaterials,
  townExternalTradeAnchors,
  w3PropertyStateOf,
} from '@aivilization/world';
import { yuanText } from '../units/humanUnits';
import {
  outsidePortV3DisplayQuote,
  outsidePortV3MaxBuyQty,
  outsidePortV3SeedOf,
  outsidePortV3TermsOf,
} from '../outsidePortCommands';
import type { AffordanceContext } from './affordanceContext';
const handleOf = (_value: unknown): string => '';
import { travelFactsFrom } from './travelFacts';
import { enabledW3FeaturesOf } from '../manifestFeatures';

const placeOf = (c: AffordanceContext) => c.state.world.agents[c.actorId]?.locationId ?? undefined;

function ownedFirms(c: AffordanceContext) {
  return Object.values(c.state.world.enterprises)
    .filter(
      (e) =>
        e.status === 'active' &&
        e.ownerAgentId === c.actorId &&
        !charterSuspendsActor({
          projection: c.state.world,
          subjectId: e.enterpriseId,
          actorId: c.actorId,
        }),
    )
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
}

/** The goods an owned firm's seed recipes lack right now. */
function firmShortageGoods(c: AffordanceContext): string[] {
  const out: string[] = [];
  for (const e of ownedFirms(c))
    for (const recipe of c.policies.firmRecipes ?? []) {
      if (recipe.industryTag !== e.industryTag) continue;
      if (firmRecipeUnitsInStock(recipe, e.inventory, c.policies.useSpace) >= 1) continue;
      for (const [good, per] of Object.entries(recipe.inputs))
        if (per > 0 && (e.inventory[good] ?? 0) < per) out.push(good);
    }
  return out;
}

type PlannedConstruction = {
  readonly materials: Readonly<Record<string, number>>;
  readonly missing: readonly (readonly [good: string, lack: number])[];
};

/** Granted, unused permits this resident holds and what each spec still lacks. */
function plannedConstruction(c: AffordanceContext): PlannedConstruction[] {
  const definition = c.manifest.townDefinition;
  const law = definition?.w2?.builtStock;
  const permitTerms = definition?.w3?.permits;
  if (
    law === undefined ||
    definition?.w3?.constructionLedger === undefined ||
    !enabledW3FeaturesOf(c.manifest).includes('development-permit-v1')
  )
    return [];
  const w = c.state.world;
  const agent = w.agents[c.actorId];
  if (agent === undefined) return [];
  const state = w3PropertyStateOf(w);
  const used = state.construction?.usedPermits ?? {};
  const out: PlannedConstruction[] = [];
  for (const permit of Object.values(state.permits ?? {}).filter(
    (entry) =>
      entry.status === 'granted' &&
      entry.applicantId === c.actorId &&
      used[entry.permitId] === undefined,
  )) {
    const useSpace = industryUseSpaceConfigOf(definition?.industry);
    for (const spec of law.specs) {
      const maxSpecArea = spec.maxFloorAreaM2 * spec.maxFloors;
      const area = Math.min(permit.floorAreaSqm, maxSpecArea);
      if (area <= 0) continue;
      if (
        !permitCovers(permit, {
          parcelId: permit.parcelId,
          applicantId: c.actorId,
          floorAreaSqm: area,
          at: w.clock.now,
          ...(permitTerms?.permitValidityMs === undefined
            ? {}
            : { validityMs: permitTerms.permitValidityMs }),
        })
      )
        continue;
      const materials = nominalConstructionMaterials({
        spec,
        floorAreaSqm: area,
        ...(useSpace === undefined ? {} : { useSpace }),
      });
      const missing = Object.entries(materials)
        .map(
          ([good, need]) =>
            [good, Math.ceil((need - (agent.inventory[good] ?? 0)) * 100) / 100] as const,
        )
        .filter(([, lack]) => lack > 1e-9);
      out.push({ materials, missing });
    }
  }
  return out;
}

/**
 * Relevance bands for the market's default page: 0 = short now, 1 = in a current plan, 2 = a
 * habit; commodities absent from the map are "the rest". No price or preference enters the key.
 */
export function marketRelevance(c: AffordanceContext): ReadonlyMap<string, number> {
  const scores = new Map<string, number>();
  const add = (good: string, score: number) => {
    const previous = scores.get(good);
    if (previous === undefined || score < previous) scores.set(good, score);
  };
  for (const good of firmShortageGoods(c)) add(good, 0);
  const plans = plannedConstruction(c);
  for (const plan of plans) {
    for (const [good] of plan.missing) add(good, 0);
    for (const good of Object.keys(plan.materials)) add(good, 1);
  }
  for (const e of ownedFirms(c)) {
    const line = (c.policies.firmRecipes ?? []).find(
      (recipe) => recipe.id === e.productionRecipeId && recipe.industryTag === e.industryTag,
    );
    if (line !== undefined) for (const good of Object.keys(line.inputs)) add(good, 1);
  }
  for (const routine of c.state.residents[c.actorId]?.routines ?? []) {
    if (routine.status !== 'active') continue;
    if (routine.spec.kind === 'buy') add(routine.spec.commodity, 2);
    else if (routine.spec.kind === 'watch') add(routine.spec.commodity, 2);
    else if (routine.spec.kind === 'eat')
      for (const food of routine.spec.foods) add(food.commodity, 2);
  }
  return scores;
}

/** Relevance score of a commodity; larger is farther from the resident's current concerns. */
export function marketRelevanceScore(
  relevance: ReadonlyMap<string, number>,
  commodity: string,
): number {
  return relevance.get(commodity) ?? Number.MAX_SAFE_INTEGER;
}

/** The one pool the outside market app quotes for a commodity, if it trades it. */
export function outsidePoolForCommodity(
  c: AffordanceContext,
  commodity: string,
): AmmPool | undefined {
  return Object.values(c.state.world.marketPools)
    .sort(
      (a, b) =>
        a.commodity.localeCompare(b.commodity, 'zh') ||
        (a.regionId ?? '').localeCompare(b.regionId ?? '', 'en'),
    )
    .find((pool) => pool.commodity === commodity && getSpotPrice(pool) > 0);
}

/** Effective outside unit price in cents, matching the outside app's quote for one unit. */
export function portQuote(
  c: AffordanceContext,
  pool: AmmPool,
  direction: 'import' | 'export',
  quantity: number,
): { readonly unitPrice: number; readonly total: number } | undefined {
  const spotPrice = getSpotPrice(pool);
  if (!(spotPrice > 0)) return undefined;
  const trader = c.state.world.outsideTrader;
  const policy = c.state.world.townSafeguards?.policy.externalTrade ?? c.policies.externalTrade;
  if (policy === undefined) {
    const q =
      trader === undefined ? { ask: spotPrice, bid: spotPrice } : outsideQuote(pool, trader.policy);
    const unit = direction === 'import' ? q.ask : q.bid;
    return { unitPrice: unit, total: Math.round(unit * quantity) };
  }
  const balanceBefore = c.state.world.externalTrade?.balancesByCommodity[pool.commodity] ?? 0;
  const anchors = isExternalTradePolicyV2(policy)
    ? townExternalTradeAnchors(c.state.world, pool.commodity, c.state.world.clock.now)
    : {};
  try {
    const quote = quoteExternalTrade({
      direction,
      policy,
      spotPrice,
      quantity,
      netExportBalance: balanceBefore,
      ...(trader === undefined ? {} : { spreadRatio: trader.policy.halfSpread }),
      ...anchors,
    });
    return { unitPrice: quote.unitPrice, total: quote.total };
  } catch {
    return undefined;
  }
}

/** Max whole units an account with `balanceCents` can import under the live quote curve. */
export function maxPortImportQty(
  c: AffordanceContext,
  pool: AmmPool,
  balanceCents: number,
): number {
  const one = portQuote(c, pool, 'import', 1);
  if (one === undefined || !(one.total > 0) || balanceCents < one.total) return 0;
  let hi = Math.min(100_000, Math.max(1, Math.floor(balanceCents / one.total)));
  const hiQuote = portQuote(c, pool, 'import', hi);
  if (hiQuote !== undefined && hiQuote.total <= balanceCents) return hi;
  let lo = 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const q = portQuote(c, pool, 'import', mid);
    if (q !== undefined && q.total <= balanceCents) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Effective outside ask (cents per unit) for a commodity, or undefined when untraded. */
export function outsideAskCents(c: AffordanceContext, commodity: string): number | undefined {
  const portTerms = outsidePortV3TermsOf(c.manifest);
  if (portTerms !== undefined) {
    const quote = outsidePortV3DisplayQuote({
      terms: portTerms,
      seed: outsidePortV3SeedOf(c.manifest),
      state: c.state,
      commodity,
      direction: 'import',
    });
    if (quote === undefined) return undefined;
    const ask = Math.round(quote.unitPrice);
    return ask > 0 ? ask : undefined;
  }
  const pool = outsidePoolForCommodity(c, commodity);
  if (pool === undefined) return undefined;
  const trader = c.state.world.outsideTrader;
  const ask =
    trader === undefined
      ? Math.round(portQuote(c, pool, 'import', 1)?.unitPrice ?? getSpotPrice(pool))
      : Math.round(outsideQuote(pool, trader.policy).ask);
  return ask > 0 ? ask : undefined;
}

/** Max whole units an owned firm can buy from outside now; 0 when it cannot buy one. */
export function enterpriseOutsideMaxBuyQty(
  c: AffordanceContext,
  enterpriseId: string,
  commodity: string,
  askCents: number,
): number {
  const firm = c.state.world.enterprises[enterpriseId];
  if (firm === undefined) return 0;
  const portTerms = outsidePortV3TermsOf(c.manifest);
  if (portTerms !== undefined) {
    const quote = outsidePortV3DisplayQuote({
      terms: portTerms,
      seed: outsidePortV3SeedOf(c.manifest),
      state: c.state,
      commodity,
      direction: 'import',
    });
    if (quote === undefined) return 0;
    return outsidePortV3MaxBuyQty(quote.unitPrice, Math.round(firm.balance), quote.remaining);
  }
  const pool = outsidePoolForCommodity(c, commodity);
  if (pool === undefined || askCents <= 0) return 0;
  const trader = c.state.world.outsideTrader;
  return trader === undefined
    ? maxPortImportQty(c, pool, Math.round(firm.balance))
    : Math.floor(firm.balance / Math.max(1, askCents));
}

/** Cheapest active local counter price per unit (cents), excluding the buyer's own/enterprise offers. */
export function localLowestCounterPriceCents(
  c: AffordanceContext,
  commodity: string,
  options: { readonly asEnterpriseId?: string } = {},
): number | undefined {
  const offers = Object.values(c.state.world.residentCommerce?.offers ?? {}).filter(
    (o) =>
      o.active &&
      o.counter === true &&
      o.commodity === commodity &&
      (o.shelf ?? 0) > 0 &&
      o.placeId !== undefined &&
      o.sellerId !== c.actorId &&
      !(
        options.asEnterpriseId !== undefined &&
        o.sellerAccount?.kind === 'enterprise' &&
        o.sellerAccount.id === options.asEnterpriseId
      ) &&
      o.unitPrice > 0,
  );
  if (offers.length === 0) return undefined;
  return Math.min(...offers.map((o) => o.unitPrice));
}

/**
 * A recipe/construction basket's material cost in two factual columns: the sum of local lowest
 * counter prices and the sum of outside landed import prices. Missing quotes are named, never
 * estimated; no supplier is recommended.
 */
export function materialCostFacts(
  c: AffordanceContext,
  materials: Readonly<Record<string, number>>,
  options: { readonly asEnterpriseId?: string; readonly compact?: boolean } = {},
): string {
  const entries = Object.entries(materials).filter(([, qty]) => qty > 0);
  if (entries.length === 0) return '本地最低价 无 / 外地落地价 无';
  let localTotal = 0;
  let outsideTotal = 0;
  const localMissing: string[] = [];
  const outsideMissing: string[] = [];
  for (const [good, qty] of entries) {
    const local = localLowestCounterPriceCents(c, good, options);
    if (local === undefined) localMissing.push(good);
    else localTotal += qty * local;
    const outside = outsideAskCents(c, good);
    if (outside === undefined) outsideMissing.push(good);
    else outsideTotal += qty * outside;
  }
  const column = (label: string, total: number, missing: readonly string[]) =>
    missing.length === entries.length
      ? options.compact
        ? `${label} 缺 ${missing.length} 种`
        : `${label} 无报价（缺 ${missing.join('、')}）`
      : missing.length > 0
        ? options.compact
          ? `${label} 约 ${yuanText(Math.round(total))}（缺 ${missing.length} 种）`
          : `${label} 约 ${yuanText(Math.round(total))}（缺 ${missing.join('、')} 报价）`
        : `${label} 约 ${yuanText(Math.round(total))}`;
  return options.compact
    ? `${column('本地', localTotal, localMissing)} / ${column('外地', outsideTotal, outsideMissing)}`
    : `${column('本地最低价', localTotal, localMissing)} / ${column('外地落地价', outsideTotal, outsideMissing)}`;
}

function activeLocalCounterOffers(
  c: AffordanceContext,
  commodity: string,
  options: { readonly asEnterpriseId?: string },
) {
  return Object.values(c.state.world.residentCommerce?.offers ?? {})
    .filter(
      (o) =>
        o.active &&
        o.counter === true &&
        o.commodity === commodity &&
        (o.shelf ?? 0) > 0 &&
        o.placeId !== undefined &&
        o.sellerId !== c.actorId &&
        !(
          options.asEnterpriseId !== undefined &&
          o.sellerAccount?.kind === 'enterprise' &&
          o.sellerAccount.id === options.asEnterpriseId
        ),
    )
    .sort((a, b) => a.unitPrice - b.unitPrice || b.at - a.at || a.id.localeCompare(b.id, 'en'));
}

/** Cheapest active local counters (up to `limit`) as facts with their callable handles. */
export function localCounterFacts(
  c: AffordanceContext,
  commodity: string,
  options: { readonly asEnterpriseId?: string; readonly limit?: number } = {},
): string {
  const w = c.state.world;
  const here = placeOf(c);
  const offers = activeLocalCounterOffers(c, commodity, options).slice(0, options.limit ?? 3);
  if (offers.length === 0) return '本地无柜台';
  return `本地 ${offers
    .map((o) => {
      const placeId = o.placeId!;
      const placeName = w.locations[placeId]?.name ?? placeId;
      const atHere = placeId === here;
      const identity = atHere
        ? options.asEnterpriseId === undefined
          ? ['counter', o.id]
          : ['counter-for', o.id, options.asEnterpriseId]
        : ['counter-elsewhere', o.id];
      const handle = handleOf({ identity, snapshot: [] });
      const travel = atHere ? undefined : travelFactsFrom(c, placeId);
      const firm =
        options.asEnterpriseId === undefined
          ? undefined
          : c.state.world.enterprises[options.asEnterpriseId];
      const account =
        options.asEnterpriseId === undefined
          ? `你个人现金（余额 ${yuanText(Math.round(c.state.world.agents[c.actorId]?.balance ?? 0))}）`
          : `${firm?.name ?? options.asEnterpriseId}企业账户（余额 ${yuanText(Math.round(firm?.balance ?? 0))}）`;
      const warehouse =
        options.asEnterpriseId === undefined
          ? '你的个人库存'
          : `${firm?.name ?? options.asEnterpriseId}库存`;
      return `[${handle}] ${placeName} 每份 ${yuanText(Math.round(o.unitPrice))}（架上 ${Math.floor(o.shelf ?? 0)}；扣${account}，货进${warehouse}，${atHere ? '在此处柜台买' : '去该柜台买'}${travel === undefined ? '' : `；${travel}`}）`;
    })
    .join('；')}`;
}

/** Outside quote fact with the callable handle, or a no-quote fact. */
export function outsideSourcingFact(
  c: AffordanceContext,
  commodity: string,
  options: { readonly asEnterpriseId?: string } = {},
): string {
  const ask = outsideAskCents(c, commodity);
  if (ask === undefined) return '外地无报价';
  const portTerms = outsidePortV3TermsOf(c.manifest);
  if (portTerms !== undefined) {
    const quote = outsidePortV3DisplayQuote({
      terms: portTerms,
      seed: outsidePortV3SeedOf(c.manifest),
      state: c.state,
      commodity,
      direction: 'import',
    });
    if (quote === undefined) return '外地无报价';
    if (quote.remaining < 1) return `外地 今日进口额度已用完（每份约 ${yuanText(ask)}）`;
  }
  if (options.asEnterpriseId !== undefined) {
    const maxQty = enterpriseOutsideMaxBuyQty(c, options.asEnterpriseId, commodity, ask);
    if (maxQty < 1) return `外地每份约 ${yuanText(ask)}（今日额度或店里现金不足 1 份）`;
    const handle = handleOf({
      identity: ['outside-buy-for', options.asEnterpriseId, commodity],
      snapshot: [],
    });
    const firm = c.state.world.enterprises[options.asEnterpriseId];
    return `外地 [${handle}] 每份约 ${yuanText(ask)}（扣${firm?.name ?? options.asEnterpriseId}企业账户（余额 ${yuanText(Math.round(firm?.balance ?? 0))}），货进${firm?.name ?? options.asEnterpriseId}库存）`;
  }
  const handle = handleOf({ identity: ['outside-buy', commodity], snapshot: [] });
  return `外地 [${handle}] 每份约 ${yuanText(ask)}（扣你个人现金余额 ${yuanText(Math.round(c.state.world.agents[c.actorId]?.balance ?? 0))}，货进你的个人库存）`;
}

/** One good's local-counter and outside facts for a shortage line. */
export function sourcingFactsText(
  c: AffordanceContext,
  commodity: string,
  options: { readonly asEnterpriseId?: string; readonly limit?: number } = {},
): string {
  return `${localCounterFacts(c, commodity, options)}；${outsideSourcingFact(c, commodity, options)}`;
}

/**
 * Compact one-good sourcing facts for a shortage row: the cheapest local counter and the outside
 * quote with their (up to two) handles and unit prices, without repeating account, warehouse or
 * full travel templates per line. Handles still resolve through the ordinary purchase actions.
 */
export function compactSourcingFacts(
  c: AffordanceContext,
  commodity: string,
  options: { readonly asEnterpriseId?: string } = {},
): string {
  const w = c.state.world;
  const here = placeOf(c);
  const offer = activeLocalCounterOffers(c, commodity, options)[0];
  let local: string;
  if (offer === undefined) local = '本地无';
  else {
    const placeId = offer.placeId!;
    const placeName = w.locations[placeId]?.name ?? placeId;
    const atHere = placeId === here;
    const identity = atHere
      ? options.asEnterpriseId === undefined
        ? ['counter', offer.id]
        : ['counter-for', offer.id, options.asEnterpriseId]
      : ['counter-elsewhere', offer.id];
    const handle = handleOf({ identity, snapshot: [] });
    local = `本地 [${handle}] ${placeName} ${yuanText(Math.round(offer.unitPrice))}`;
  }
  const ask = outsideAskCents(c, commodity);
  let outside: string;
  if (ask === undefined) outside = '外地无';
  else {
    const portTerms = outsidePortV3TermsOf(c.manifest);
    const quote =
      portTerms === undefined
        ? undefined
        : outsidePortV3DisplayQuote({
            terms: portTerms,
            seed: outsidePortV3SeedOf(c.manifest),
            state: c.state,
            commodity,
            direction: 'import',
          });
    if (portTerms !== undefined && quote === undefined) outside = '外地无';
    else if (quote !== undefined && quote.remaining < 1)
      outside = `外地额度用完（约${yuanText(ask)}）`;
    else if (options.asEnterpriseId !== undefined) {
      const maxQty = enterpriseOutsideMaxBuyQty(c, options.asEnterpriseId, commodity, ask);
      if (maxQty < 1) outside = `外地约${yuanText(ask)}（额度或现金不足1份）`;
      else {
        const handle = handleOf({
          identity: ['outside-buy-for', options.asEnterpriseId, commodity],
          snapshot: [],
        });
        outside = `外地 [${handle}] 约${yuanText(ask)}`;
      }
    } else {
      const handle = handleOf({ identity: ['outside-buy', commodity], snapshot: [] });
      outside = `外地 [${handle}] 约${yuanText(ask)}`;
    }
  }
  return `${local}；${outside}`;
}
