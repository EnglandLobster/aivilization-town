/**
 * Zero-truncation 15-topic structured read views for `ai.query`.
 *
 * Every topic returns a complete compact structured table in human units (Yuan numbers,
 * `"第 N 天 HH:MM"` timestamps, real stable IDs, walk minutes). There is NO 7/10/20-row cap, NO
 * 2,850-character cap, and NO `[handle]` anywhere in the output.
 *
 * Pure read model: reuses `sourcing.ts` and `travelFacts.ts` directly without mutating state.
 */
import { canReadSpace } from '@aivilization/information';
import {
  firmRecipeUnitsInStock,
  interTownV2BoardView,
  onlineOrderPhase,
  readMarketDayState,
  readOnlineTrade,
  readStateOwnedState,
  readTownRulesState,
  readW4BankingState,
  utilityNetworkLedgerOf,
  w3PropertyStateOf,
  wasteStockLedgerOf,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { portDepthRemaining } from '@aivilization/economy';
import { ledgerMoneyEntries } from '../ledger/ledger';
import {
  outsidePortV3DisplayQuote,
  outsidePortV3TermsOf,
  outsidePortV3SeedOf,
  currentPortDepthUsage,
} from '../outsidePortV3Commands';
import { outsidePoolForCommodity, portQuote } from '../affordances/sourcing';
import { travelMinutesFrom } from '../affordances/travelFacts';
import type { AffordanceContext } from '../affordances/affordances';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { AI_NATIVE_TOPICS, type AiNativeTopic } from './catalog';
import {
  aiErr,
  aiOk,
  centsToYuan,
  DAY_MS_DEFAULT,
  formatTownTime,
  placeNameOf,
  residentNameOf,
  type AiToolResult,
} from './selfHeal';

export type AiQueryArgs = {
  readonly topic: AiNativeTopic;
  readonly target?: string;
  readonly place?: string;
  readonly side?: 'all' | 'buy' | 'sell';
  readonly scope?: 'all' | 'mine' | 'open';
};

export type AiQueryInput = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly args: Readonly<Record<string, unknown>>;
};

const dayMsOf = (policies: WorldCommandPolicies): number =>
  policies.calendar?.dayLengthMs ?? DAY_MS_DEFAULT;

const asContext = (input: AiQueryInput): AffordanceContext => ({
  state: input.state,
  manifest: input.manifest,
  policies: input.policies,
  actorId: input.actorId,
});

const walkMinOf = (c: AffordanceContext, placeId: string | undefined): number | undefined => {
  if (placeId === undefined || placeId === '') return undefined;
  return travelMinutesFrom(c, placeId).walkMinutes;
};

const matchesText = (haystack: string | undefined, needle: string | undefined): boolean => {
  if (needle === undefined || needle.trim() === '') return true;
  if (haystack === undefined) return false;
  return haystack.toLowerCase().includes(needle.trim().toLowerCase());
};

const matchesPlace = (
  state: OpenSocietyState,
  placeId: string | undefined,
  filter: string | undefined,
): boolean => {
  if (filter === undefined || filter.trim() === '') return true;
  const f = filter.trim().toLowerCase();
  if (placeId === undefined) return false;
  if (placeId.toLowerCase() === f || placeId.toLowerCase().includes(f)) return true;
  const name = state.world.locations[placeId]?.name ?? '';
  return name.toLowerCase().includes(f);
};

/** Execute `ai.query` for any of the 15 topics without paging or character truncation. */
export function runAiQuery(input: AiQueryInput): AiToolResult {
  const topicRaw = typeof input.args.topic === 'string' ? input.args.topic.trim() : '';
  if (!(AI_NATIVE_TOPICS as readonly string[]).includes(topicRaw)) {
    return aiErr(
      'invalid-query-topic',
      `不支持的查询主题「${topicRaw}」。`,
      `请使用以下 15 个主题之一：${AI_NATIVE_TOPICS.join(' / ')}，例如 query({topic:"market"})。`,
    );
  }
  const args: AiQueryArgs = {
    topic: topicRaw as AiNativeTopic,
    ...(typeof input.args.target === 'string' && input.args.target.trim() !== ''
      ? { target: input.args.target.trim() }
      : {}),
    ...(typeof input.args.place === 'string' && input.args.place.trim() !== ''
      ? { place: input.args.place.trim() }
      : {}),
    side:
      input.args.side === 'buy' || input.args.side === 'sell' || input.args.side === 'all'
        ? input.args.side
        : 'all',
    scope:
      input.args.scope === 'mine' || input.args.scope === 'open' || input.args.scope === 'all'
        ? input.args.scope
        : 'all',
  };

  switch (args.topic) {
    case 'market':
      return aiOk('query', queryMarket(input, args));
    case 'jobs':
      return aiOk('query', queryJobs(input, args));
    case 'business':
      return aiOk('query', queryBusiness(input, args));
    case 'property':
      return aiOk('query', queryProperty(input, args));
    case 'gov':
      return aiOk('query', queryGov(input, args));
    case 'bank':
      return aiOk('query', queryBank(input, args));
    case 'agreements':
      return aiOk('query', queryAgreements(input, args));
    case 'messages':
      return aiOk('query', queryMessages(input, args));
    case 'board':
      return aiOk('query', queryBoard(input, args));
    case 'people':
      return aiOk('query', queryPeople(input, args));
    case 'places':
      return aiOk('query', queryPlaces(input, args));
    case 'utilities':
      return aiOk('query', queryUtilities(input, args));
    case 'online':
      return aiOk('query', queryOnline(input, args));
    case 'calendar':
      return aiOk('query', queryCalendar(input));
    case 'ledger':
      return aiOk('query', queryLedger(input, args));
  }
}

/* -------------------------------------------------------------------------- */
/* 1. market                                                                  */
/* -------------------------------------------------------------------------- */

function queryMarket(input: AiQueryInput, args: AiQueryArgs) {
  const { state, manifest, actorId } = input;
  const c = asContext(input);
  const w = state.world;
  const now = w.clock.now;
  const dayMs = dayMsOf(input.policies);
  const rows: Record<string, unknown>[] = [];
  const sideFilter = args.side ?? 'all';
  const mineOnly = args.scope === 'mine';

  // Local counters, market-day stalls, and personal secondhand offers — zero truncation.
  const offers = Object.values(w.residentCommerce?.offers ?? {}).sort(
    (a, b) =>
      a.commodity.localeCompare(b.commodity, 'zh') ||
      a.unitPrice - b.unitPrice ||
      a.id.localeCompare(b.id, 'en'),
  );
  for (const offer of offers) {
    if (!offer.active) continue;
    if (
      args.target !== undefined &&
      !matchesText(offer.commodity, args.target) &&
      offer.id !== args.target
    )
      continue;
    if (!matchesPlace(state, offer.placeId, args.place)) continue;
    const isMine =
      offer.sellerId === actorId ||
      (offer.sellerAccount?.kind === 'enterprise' &&
        w.enterprises[offer.sellerAccount.id]?.ownerAgentId === actorId);
    if (mineOnly && !isMine) continue;
    if (sideFilter === 'buy') continue;
    const channel =
      offer.counter === true
        ? 'counter'
        : offer.sellerAccount?.kind === 'enterprise'
          ? 'stall'
          : 'secondhand';
    const sellerId =
      offer.sellerAccount?.kind === 'enterprise'
        ? `enterprise:${offer.sellerAccount.id}`
        : offer.sellerId;
    const sellerName =
      offer.sellerAccount?.kind === 'enterprise'
        ? (w.enterprises[offer.sellerAccount.id]?.name ?? offer.sellerAccount.id)
        : residentNameOf(state, offer.sellerId);
    const available = offer.counter === true ? (offer.shelf ?? 0) : offer.maxQuantity;
    // Hide empty shelves from buyers so query(topic="market") only advertises buyable stock.
    // Owners inspecting scope="mine" (or query(topic="business")) still see zero-shelf offers.
    if (!mineOnly && available <= 0) continue;
    rows.push({
      channel,
      offerId: offer.id,
      commodity: offer.commodity,
      sellerId,
      sellerName,
      ...(offer.placeId === undefined
        ? {}
        : {
            placeId: offer.placeId,
            placeName: placeNameOf(state, offer.placeId),
            walkMin: walkMinOf(c, offer.placeId),
          }),
      side: 'sell',
      unitPriceYuan: centsToYuan(offer.unitPrice),
      available,
      isMine,
    });
  }

  // Online import quotes (when online-trade-v1 enabled and not mineOnly).
  const onlineTerms = manifest.townDefinition?.gen2?.onlineTrade;
  if (!mineOnly && onlineTerms !== undefined && sideFilter !== 'buy') {
    const portTerms = outsidePortV3TermsOf(manifest);
    const seed = outsidePortV3SeedOf(manifest);
    const commodities =
      args.target !== undefined ? [args.target] : (portTerms?.goods ?? []).map((g) => g.commodity);
    if (portTerms !== undefined) {
      for (const commodity of commodities) {
        const quote = outsidePortV3DisplayQuote({
          terms: portTerms,
          seed,
          state,
          commodity,
          direction: 'import',
        });
        if (quote === undefined) continue;
        rows.push({
          channel: 'online',
          commodity,
          sellerId: 'external:online-shop',
          side: 'sell',
          unitPriceYuan: centsToYuan(quote.unitPrice),
          shippingYuan: centsToYuan(onlineTerms.deliveryBaseFeeCents),
          etaDays: onlineTerms.deliveryDays,
          available: Math.floor(quote.remaining),
        });
      }
    }
  }

  // Outside port buy/sell quotes + remaining daily quota.
  if (!mineOnly) {
    const portTerms = outsidePortV3TermsOf(manifest);
    const seed = outsidePortV3SeedOf(manifest);
    const usage = currentPortDepthUsage(state);
    if (portTerms !== undefined) {
      for (const good of portTerms.goods) {
        if (args.target !== undefined && !matchesText(good.commodity, args.target)) continue;
        if (sideFilter === 'all' || sideFilter === 'sell') {
          const buyFromPort = outsidePortV3DisplayQuote({
            terms: portTerms,
            seed,
            state,
            commodity: good.commodity,
            direction: 'import',
          });
          if (buyFromPort !== undefined) {
            rows.push({
              channel: 'port',
              commodity: good.commodity,
              side: 'buy_from_port',
              unitPriceYuan: centsToYuan(buyFromPort.unitPrice),
              remainingToday: Math.floor(portDepthRemaining(good, 'import', usage)),
            });
          }
        }
        if (sideFilter === 'all' || sideFilter === 'buy') {
          const sellToPort = outsidePortV3DisplayQuote({
            terms: portTerms,
            seed,
            state,
            commodity: good.commodity,
            direction: 'export',
          });
          if (sellToPort !== undefined) {
            rows.push({
              channel: 'port',
              commodity: good.commodity,
              side: 'sell_to_port',
              unitPriceYuan: centsToYuan(sellToPort.unitPrice),
              remainingToday: Math.floor(portDepthRemaining(good, 'export', usage)),
            });
          }
        }
      }
    } else {
      const commodities = [...new Set(Object.values(w.marketPools).map((p) => p.commodity))].sort(
        (a, b) => a.localeCompare(b, 'zh'),
      );
      for (const commodity of commodities) {
        if (args.target !== undefined && !matchesText(commodity, args.target)) continue;
        const pool = outsidePoolForCommodity(c, commodity);
        if (pool === undefined) continue;
        if (sideFilter === 'all' || sideFilter === 'sell') {
          const imp = portQuote(c, pool, 'import', 1);
          if (imp !== undefined) {
            rows.push({
              channel: 'port',
              commodity,
              side: 'buy_from_port',
              unitPriceYuan: centsToYuan(imp.unitPrice),
            });
          }
        }
        if (sideFilter === 'all' || sideFilter === 'buy') {
          const exp = portQuote(c, pool, 'export', 1);
          if (exp !== undefined) {
            rows.push({
              channel: 'port',
              commodity,
              side: 'sell_to_port',
              unitPriceYuan: centsToYuan(exp.unitPrice),
            });
          }
        }
      }
    }
  }

  // Inter-town v2 trade offers (multi-town growth trunk).
  const definition = manifest.townDefinition;
  if (
    definition !== undefined &&
    (manifest.enabledW5Features ?? []).includes('inter-town-trade-v2') &&
    sideFilter !== 'buy'
  ) {
    const board = interTownV2BoardView({
      projection: w,
      definition,
      townId: definition.id,
      limit: Number.MAX_SAFE_INTEGER,
    });
    for (const entry of board) {
      const offer = entry.offer;
      if (args.target !== undefined && !matchesText(offer.commodity, args.target)) continue;
      const isMine = offer.sellerId === actorId;
      if (mineOnly && !isMine) continue;
      rows.push({
        channel: 'intertown',
        offerId: offer.offerId,
        fromTown: offer.sellerTown,
        commodity: offer.commodity,
        quantity: offer.quantity,
        sellerId: offer.sellerId,
        side: 'sell',
        unitPriceYuan: centsToYuan(offer.unitPriceCents),
        ...(entry.quote === undefined
          ? {}
          : {
              freightYuan: centsToYuan(entry.quote.freightCents),
              landedUnitPriceYuan: centsToYuan(entry.quote.landedUnitPriceCents),
              goodsYuan: centsToYuan(entry.quote.goodsCents),
            }),
        isMine,
      });
    }
  }

  return {
    topic: 'market',
    ...(args.target === undefined ? {} : { commodity: args.target }),
    asOf: formatTownTime(now, dayMs),
    total: rows.length,
    rows,
  };
}

/* -------------------------------------------------------------------------- */
/* 2. jobs                                                                    */
/* -------------------------------------------------------------------------- */

function queryJobs(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const c = asContext(input);
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const me = w.agents[actorId];
  const publicPosts: Record<string, unknown>[] = [];
  const enterpriseJobs: Record<string, unknown>[] = [];

  const labor = w.publicLabor?.configuration;
  if (labor !== undefined && args.scope !== 'mine') {
    for (const post of labor.posts ?? []) {
      const places = post.locationIds;
      for (const occ of post.occupations) {
        if (
          args.target !== undefined &&
          !matchesText(occ, args.target) &&
          !matchesText(post.service, args.target)
        )
          continue;
        if (args.place !== undefined && !places.some((p) => matchesPlace(state, p, args.place)))
          continue;
        const filled = Object.values(w.agents).filter(
          (a) => a.job === occ && state.residents[a.agentId]?.deceased === undefined,
        ).length;
        const seats = labor.occupationSeats?.[occ];
        const open = seats === undefined ? null : Math.max(0, seats - filled);
        // Hide full public posts during open browsing so residents do not waste turns applying.
        if (
          (args.scope === 'open' || (args.scope === 'all' && args.target === undefined)) &&
          open !== null &&
          open <= 0
        )
          continue;
        publicPosts.push({
          service: post.service,
          occupation: occ,
          wagePerHourYuan: centsToYuan(labor.occupationWages[occ] ?? 0),
          seats: seats ?? null,
          filled,
          open,
          places: places.map((id) => ({
            id,
            name: placeNameOf(state, id),
            walkMin: walkMinOf(c, id),
          })),
        });
      }
    }
  }

  for (const firm of Object.values(w.enterprises).sort((a, b) =>
    a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
  )) {
    if (firm.status !== 'active') continue;
    const isEmployee = (firm.employeeAgentIds as readonly string[]).includes(actorId);
    const isOwner = firm.ownerAgentId === actorId;
    const isMine = isOwner || isEmployee;
    if (args.scope === 'mine' && !isMine) continue;
    if (
      args.target !== undefined &&
      !matchesText(firm.name, args.target) &&
      !matchesText(firm.enterpriseId, args.target) &&
      !matchesText(firm.industryTag, args.target)
    )
      continue;
    if (!matchesPlace(state, firm.placeId, args.place)) continue;
    const posting = firm.jobPosting;
    const openSlots = posting?.openSlots ?? 0;
    // Only show genuinely open positions unless inspecting own firm or querying a specific target.
    if (openSlots <= 0 && !isMine && (args.scope !== 'all' || args.target === undefined)) continue;
    if (openSlots > 0 || isMine || args.scope === 'all') {
      enterpriseJobs.push({
        enterpriseId: firm.enterpriseId,
        enterpriseName: firm.name,
        ownerId: firm.ownerAgentId,
        placeId: firm.placeId ?? null,
        placeName: placeNameOf(state, firm.placeId),
        walkMin: walkMinOf(c, firm.placeId) ?? null,
        openSlots,
        wageOfferYuan: centsToYuan(posting?.wageOffer ?? 0),
        employeeCount: firm.employeeAgentIds.length,
        isEmployee,
        isOwner,
      });
    }
  }

  const outworkTerms = input.manifest.townDefinition?.gen2?.outwork;
  const outworkJobs =
    outworkTerms === undefined || args.scope === 'mine'
      ? []
      : outworkTerms.destinations.map((dest) => ({
          destinationId: dest.id,
          name: dest.name,
          wagePerDayYuan: centsToYuan(dest.dailyWageCents),
        }));

  return {
    topic: 'jobs',
    asOf: formatTownTime(w.clock.now, dayMs),
    myJob: me?.job ?? null,
    myEmployerId:
      Object.values(w.enterprises).find(
        (e) => e.status === 'active' && (e.employeeAgentIds as readonly string[]).includes(actorId),
      )?.enterpriseId ?? null,
    publicPosts,
    enterpriseJobs,
    outworkJobs,
  };
}

/* -------------------------------------------------------------------------- */
/* 3. business                                                                */
/* -------------------------------------------------------------------------- */

function queryBusiness(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId, policies } = input;
  const c = asContext(input);
  const w = state.world;
  const dayMs = dayMsOf(policies);
  const stateOwned = readStateOwnedState(w);
  const allOffers = Object.values(w.residentCommerce?.offers ?? {});

  const firms = Object.values(w.enterprises)
    .filter((e) => {
      if (
        args.scope === 'mine' &&
        e.ownerAgentId !== actorId &&
        !(e.employeeAgentIds as readonly string[]).includes(actorId)
      )
        return false;
      if (args.scope === 'open' && e.status !== 'active') return false;
      if (
        args.target !== undefined &&
        e.enterpriseId !== args.target &&
        !matchesText(e.name, args.target) &&
        !matchesText(e.industryTag, args.target)
      )
        return false;
      if (!matchesPlace(state, e.placeId, args.place)) return false;
      return true;
    })
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))
    .map((firm) => {
      const shelves = allOffers
        .filter(
          (o) =>
            o.active &&
            o.sellerAccount?.kind === 'enterprise' &&
            o.sellerAccount.id === firm.enterpriseId,
        )
        .sort((a, b) => a.id.localeCompare(b.id, 'en'))
        .map((o) => ({
          offerId: o.id,
          commodity: o.commodity,
          priceYuan: centsToYuan(o.unitPrice),
          shelf: o.shelf ?? 0,
          maxQuantity: o.maxQuantity,
          counter: o.counter === true,
        }));
      const availableRecipes = (policies.firmRecipes ?? [])
        .filter((r) => r.industryTag === firm.industryTag)
        .sort((a, b) => a.id.localeCompare(b.id, 'en'));
      const activeRecipe = availableRecipes.find((r) => r.id === firm.productionRecipeId);
      const staleServiceRecipe =
        firm.productionRecipeId !== undefined && activeRecipe === undefined
          ? firm.productionRecipeId
          : undefined;
      const recipeShortages =
        activeRecipe === undefined
          ? []
          : Object.entries(activeRecipe.inputs)
              .map(([good, need]) => ({
                commodity: good,
                needPerBatch: need,
                inStock: firm.inventory[good] ?? 0,
                batchesAvailable: firmRecipeUnitsInStock(
                  activeRecipe,
                  firm.inventory,
                  policies.useSpace,
                ),
              }))
              .filter((row) => row.inStock < row.needPerBatch);
      const so = stateOwned?.enterprises[firm.enterpriseId];
      const rawPolicy = (firm as { readonly operatingPolicy?: unknown }).operatingPolicy;
      const wageArrearsYuan = centsToYuan(firm.wageArrears ?? 0);
      const productionMode =
        availableRecipes.length > 0
          ? 'recipe'
          : firm.industryTag === 'retail'
            ? 'retail'
            : 'service-order';
      return {
        enterpriseId: firm.enterpriseId,
        name: firm.name,
        status: firm.status,
        ownerId: firm.ownerAgentId,
        ownerName: residentNameOf(state, firm.ownerAgentId),
        industryTag: firm.industryTag ?? null,
        placeId: firm.placeId ?? null,
        placeName: placeNameOf(state, firm.placeId),
        walkMin: walkMinOf(c, firm.placeId) ?? null,
        cashYuan: centsToYuan(firm.balance),
        wageArrearsYuan,
        inventory: firm.inventory,
        shelves,
        productionMode,
        productionRecipeId: activeRecipe?.id ?? null,
        availableRecipes: availableRecipes.map((r) => ({
          recipeId: r.id,
          outputs: r.outputs,
          inputs: r.inputs,
          workMinutes: Math.max(1, Math.round(r.workMs / 60_000)),
        })),
        ...(staleServiceRecipe === undefined
          ? {}
          : {
              productionNote:
                '该企业属零售或服务类，原旧配方已下线，无需调用 set_line；零售请用 set_policy / sell，服务请用服务约定或柜台售卖。',
            }),
        recipeShortages,
        employees: firm.employeeAgentIds.map((id) => ({
          id,
          name: residentNameOf(state, id),
          wageYuan: centsToYuan(firm.employeeWageOffers?.[id] ?? firm.jobPosting?.wageOffer ?? 0),
        })),
        openJobSlots: firm.jobPosting?.openSlots ?? 0,
        wageOfferYuan: centsToYuan(firm.jobPosting?.wageOffer ?? 0),
        operatingPolicy: rawPolicy ?? null,
        stateOwned:
          so === undefined
            ? null
            : {
                commodity: so.commodity,
                minPriceYuan: centsToYuan(so.minPrice),
                maxPriceYuan: centsToYuan(so.maxPrice),
                defaultPriceYuan: centsToYuan(so.defaultPrice),
                minShelfTarget: so.minShelfTarget,
                dailySubsidyCapYuan: centsToYuan(so.dailySubsidyCap),
              },
      };
    });

  return {
    topic: 'business',
    asOf: formatTownTime(w.clock.now, dayMs),
    total: firms.length,
    firms,
  };
}

/* -------------------------------------------------------------------------- */
/* 4. property                                                                */
/* -------------------------------------------------------------------------- */

function queryProperty(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const p = w3PropertyStateOf(w);

  const grants = Object.values(p.landGrants ?? {})
    .filter((entry) => {
      if (args.scope === 'mine' && entry.granteeId !== actorId) return false;
      if (
        args.target !== undefined &&
        !matchesText(entry.parcelId, args.target) &&
        !matchesText(entry.grantId, args.target)
      )
        return false;
      return true;
    })
    .sort((a, b) => a.parcelId.localeCompare(b.parcelId, 'en'))
    .map((entry) => ({
      grantId: entry.grantId,
      parcelId: entry.parcelId,
      granteeId: entry.granteeId,
      priceYuan: centsToYuan(entry.price),
      method: entry.method,
      grantedAt: formatTownTime(entry.grantedAt, dayMs),
    }));

  const permits = Object.values(p.permits ?? {})
    .filter((entry) => {
      if (args.scope === 'mine' && entry.applicantId !== actorId) return false;
      if (args.scope === 'open' && entry.status !== 'applied' && entry.status !== 'granted')
        return false;
      if (
        args.target !== undefined &&
        !matchesText(entry.permitId, args.target) &&
        !matchesText(entry.parcelId, args.target)
      )
        return false;
      return true;
    })
    .sort((a, b) => a.permitId.localeCompare(b.permitId, 'en'))
    .map((entry) => ({
      permitId: entry.permitId,
      parcelId: entry.parcelId,
      applicantId: entry.applicantId,
      use: entry.use,
      floorAreaSqm: entry.floorAreaSqm,
      status: entry.status,
      used: p.construction?.usedPermits?.[entry.permitId] !== undefined,
    }));

  const properties = Object.values(p.property?.records ?? {})
    .filter((entry) => {
      if (args.scope === 'mine' && entry.holderId !== actorId) return false;
      if (
        args.target !== undefined &&
        !matchesText(entry.propertyId, args.target) &&
        !matchesText(entry.parcelId, args.target)
      )
        return false;
      return true;
    })
    .sort((a, b) => a.propertyId.localeCompare(b.propertyId, 'en'))
    .map((entry) => ({
      propertyId: entry.propertyId,
      parcelId: entry.parcelId,
      holderId: entry.holderId,
      holderName: residentNameOf(state, entry.holderId),
      rightKind: entry.rightKind,
      liens: entry.liens.map((l) => ({
        lienId: l.lienId,
        holderId: l.holderId,
        securedAmountYuan: centsToYuan(l.amount),
      })),
    }));

  const openConstructions = Object.entries(p.construction?.open ?? {})
    .filter(([id, proj]) => {
      const ownerId = proj.principalId ?? proj.builderId;
      if (args.scope === 'mine' && ownerId !== actorId) return false;
      if (
        args.target !== undefined &&
        !matchesText(id, args.target) &&
        !matchesText(proj.parcelId, args.target)
      )
        return false;
      return true;
    })
    .map(([id, proj]) => ({
      processId: id,
      parcelId: proj.parcelId,
      ownerId: proj.principalId ?? proj.builderId,
      specId: proj.specId,
      floorAreaSqm: proj.floors.reduce((sum, f) => sum + f.areaM2, 0),
      status: 'open',
      startedAt: formatTownTime(proj.at, dayMs),
    }));

  const recentSales = Object.entries(p.property?.lastPrice ?? {})
    .slice(-30)
    .map(([propertyId, fact]) => ({
      propertyId,
      priceYuan: centsToYuan(fact.price),
      at: formatTownTime(fact.at, dayMs),
    }));

  const permitTerms = input.manifest.townDefinition?.w3?.permits;
  return {
    topic: 'property',
    asOf: formatTownTime(w.clock.now, dayMs),
    minFloorAreaSqm:
      (permitTerms as { readonly minFloorAreaSqm?: number } | undefined)?.minFloorAreaSqm ?? 40,
    grants,
    permits,
    properties,
    openConstructions,
    recentSales,
  };
}

/* -------------------------------------------------------------------------- */
/* 5. gov                                                                     */
/* -------------------------------------------------------------------------- */

function queryGov(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const gov = w.publicGovernance;
  const offices = Object.entries(gov?.authority.offices?.seats ?? {}).map(([seatId, seat]) => ({
    seatId,
    holderId: seat.holder?.residentId ?? null,
    holderName: seat.holder === undefined ? null : residentNameOf(state, seat.holder.residentId),
  }));
  const cases = Object.values(state.agreements?.cases ?? {})
    .filter((kase) => {
      if (args.scope === 'open' && kase.status !== 'open') return false;
      if (
        args.scope === 'mine' &&
        kase.filerId !== actorId &&
        kase.respondentId !== actorId &&
        kase.judgeId !== actorId
      )
        return false;
      if (args.target !== undefined && kase.id !== args.target) return false;
      return true;
    })
    .sort((a, b) => b.filedAt - a.filedAt)
    .map((kase) => ({
      id: kase.id,
      status: kase.status,
      filerId: kase.filerId,
      respondentId: kase.respondentId,
      judgeId: kase.judgeId ?? null,
      claim: kase.claim,
      filedAt: formatTownTime(kase.filedAt, dayMs),
    }));
  const townRules = readTownRulesState(w);
  const proposalsRaw = gov?.authority.proposals ?? {};
  const proposals = Object.values(proposalsRaw)
    .filter((prop) => {
      if (args.scope === 'open' && prop.status !== 'voting') return false;
      if (args.scope === 'mine' && prop.authorId !== actorId) return false;
      if (args.target !== undefined && prop.id !== args.target) return false;
      return true;
    })
    .map((prop) => ({
      id: prop.id,
      proposerId: prop.authorId,
      text: prop.text,
      status: prop.status,
      votes: prop.votes ?? {},
      closesAt: formatTownTime(prop.closesAt, dayMs),
    }));

  const proposalActionKinds = [
    {
      kind: 'remove-officer',
      use: 'gov({act:"petition_remove", target:"<holderId>", text:"理由"})',
    },
    {
      kind: 'invalidate-decision',
      use: 'gov({act:"petition_overturn", target:"<proposalId>", text:"理由"})',
    },
    {
      kind: 'set-tax / set-budget / set-subsidy / set-relief / set-transit / set-services / pay',
      note: '需要完整结构化 action（含 kind、expectedRevision 与 terms）；当前简洁 gov.propose 接口不接收自由文本自动生成税率或拨款。',
    },
  ];

  return {
    topic: 'gov',
    asOf: formatTownTime(w.clock.now, dayMs),
    treasuryYuan: centsToYuan(w.treasury ?? 0),
    offices,
    proposals,
    proposalActionKinds,
    cases,
    rules: townRules === undefined ? [] : Object.values(townRules.rules),
  };
}

/* -------------------------------------------------------------------------- */
/* 6. bank                                                                    */
/* -------------------------------------------------------------------------- */

function queryBank(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const publicBank = w.publicBank;
  const w4 = readW4BankingState(w);

  const commercialBanks = Object.values(w4?.banks ?? {})
    .filter(
      (b) =>
        args.target === undefined ||
        matchesText(b.bankId, args.target) ||
        matchesText(b.name, args.target),
    )
    .map((bank) => ({
      bankId: bank.bankId,
      name: bank.name,
      status: bank.status,
      rates: bank.rates,
      myAccounts: Object.values(bank.ledger.deposits)
        .filter((acc) => acc.holderId === actorId)
        .map((acc) => ({
          accountId: acc.accountId,
          balanceYuan: centsToYuan(acc.balanceCents),
        })),
      myTermDeposits: Object.values(bank.ledger.termDeposits)
        .filter((t) => t.holderId === actorId)
        .map((t) => ({
          termId: t.termId,
          principalYuan: centsToYuan(t.principalCents),
          rateBps: t.rateBps,
          maturesAt: formatTownTime(t.maturesAt, dayMs),
        })),
      myLoans: Object.values(bank.ledger.loans)
        .filter((l) => l.borrowerId === actorId)
        .map((l) => ({
          loanId: l.loanId,
          principalYuan: centsToYuan(l.principalCents),
          outstandingYuan: centsToYuan(l.outstandingCents),
          rateBps: l.rateBps,
          maturesAt: formatTownTime(l.maturesAt, dayMs),
        })),
      myOffers: Object.values(bank.offers)
        .filter((o) => o.borrowerId === actorId && o.status === 'open')
        .map((o) => ({
          offerId: o.offerId,
          principalYuan: centsToYuan(o.principalCents),
          rateBps: o.rateBps,
          termDays: o.termDays,
        })),
    }));

  const myDeposit = w.bank?.deposits[actorId] ?? 0;
  const myLoanRecord = w.bank?.loans[actorId];
  const myLoan = myLoanRecord === undefined ? 0 : myLoanRecord.principal;
  return {
    topic: 'bank',
    asOf: formatTownTime(w.clock.now, dayMs),
    myCashYuan: centsToYuan(w.agents[actorId]?.balance ?? 0),
    townBank:
      publicBank === undefined
        ? null
        : {
            depositDailyRate: publicBank.terms.depositDailyInterestRate,
            loanDailyRate: publicBank.terms.loanDailyInterestRate,
            myDepositYuan: centsToYuan(myDeposit),
            myLoanYuan: centsToYuan(myLoan),
          },
    commercialBanks,
  };
}

/* -------------------------------------------------------------------------- */
/* 7. agreements                                                              */
/* -------------------------------------------------------------------------- */

function queryAgreements(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const dayMs = dayMsOf(input.policies);
  const ag = state.agreements;
  if (ag === undefined) {
    return {
      topic: 'agreements',
      asOf: formatTownTime(state.world.clock.now, dayMs),
      agreements: [],
      obligations: [],
    };
  }
  const mineOrAll = (parties: readonly string[]) =>
    args.scope === 'mine' || args.scope === 'open' ? parties.includes(actorId) : true;
  const agreements = Object.values(ag.agreements)
    .filter((a) => {
      if (!mineOrAll([a.proposerId, a.counterpartyId])) return false;
      if (args.scope === 'open' && a.status !== 'open' && a.status !== 'accepted') return false;
      if (args.target !== undefined && a.id !== args.target) return false;
      return true;
    })
    .sort((a, b) => b.proposedAt - a.proposedAt)
    .map((a) => ({
      id: a.id,
      status: a.status,
      from: a.proposerId,
      fromName: residentNameOf(state, a.proposerId),
      to: a.counterpartyId,
      toName: residentNameOf(state, a.counterpartyId),
      text: a.text,
      proposedAt: formatTownTime(a.proposedAt, dayMs),
    }));
  const obligations = Object.values(ag.obligations)
    .filter((o) => {
      if (!mineOrAll([o.debtorId, o.creditorId])) return false;
      if (args.scope === 'open' && o.status !== 'open' && o.status !== 'defaulted') return false;
      if (args.target !== undefined && o.id !== args.target && o.source.id !== args.target)
        return false;
      return true;
    })
    .sort((a, b) => a.dueAt - b.dueAt)
    .map((o) => ({
      id: o.id,
      source: o.source,
      status: o.status,
      debtorId: o.debtorId,
      creditorId: o.creditorId,
      content:
        o.content.kind === 'money'
          ? { kind: 'money', amountYuan: centsToYuan(o.content.amountCents) }
          : o.content,
      dueAt: formatTownTime(o.dueAt, dayMs),
    }));
  return {
    topic: 'agreements',
    asOf: formatTownTime(state.world.clock.now, dayMs),
    agreements,
    obligations,
  };
}

/* -------------------------------------------------------------------------- */
/* 8. messages                                                                */
/* -------------------------------------------------------------------------- */

function queryMessages(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const dayMs = dayMsOf(input.policies);
  const direct = Object.values(state.information.messages)
    .filter((m) => m.senderId === actorId || m.recipientId === actorId)
    .filter(
      (m) =>
        args.target === undefined ||
        m.senderId === args.target ||
        m.recipientId === args.target ||
        matchesText(residentNameOf(state, m.senderId), args.target) ||
        matchesText(residentNameOf(state, m.recipientId), args.target),
    )
    .sort((a, b) => b.sentAt - a.sentAt)
    .map((m) => ({
      id: m.id,
      from: m.senderId,
      fromName: residentNameOf(state, m.senderId),
      to: m.recipientId,
      toName: residentNameOf(state, m.recipientId),
      content: m.content,
      at: formatTownTime(m.sentAt, dayMs),
    }));

  const groups = Object.values(state.communication?.groups ?? {})
    .filter((g) => g.members.includes(actorId))
    .map((g) => ({
      groupId: g.id,
      title: g.title,
      members: g.members,
      messages: Object.values(state.communication?.messages ?? {})
        .filter((m) => m.groupId === g.id)
        .sort((a, b) => b.sequence - a.sequence)
        .map((m) => ({
          id: m.id,
          authorId: m.authorId,
          authorName: residentNameOf(state, m.authorId),
          content: m.content,
          at: formatTownTime(m.at, dayMs),
        })),
    }));

  return {
    topic: 'messages',
    asOf: formatTownTime(state.world.clock.now, dayMs),
    direct,
    groups,
  };
}

/* -------------------------------------------------------------------------- */
/* 9. board                                                                   */
/* -------------------------------------------------------------------------- */

function queryBoard(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const dayMs = dayMsOf(input.policies);
  const info = state.information;
  const spaces = Object.values(info.spaces)
    .filter((s) => canReadSpace(s, actorId))
    .filter(
      (s) => args.target === undefined || s.id === args.target || matchesText(s.title, args.target),
    )
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
    .map((s) => ({
      spaceId: s.id,
      title: s.title,
      visibility: s.visibility,
    }));
  const spaceIds = new Set(spaces.map((s) => s.spaceId));
  const posts = Object.values(info.documents)
    .filter((d) => !d.deleted && spaceIds.has(d.spaceId))
    .filter(
      (d) =>
        args.target === undefined ||
        d.spaceId === args.target ||
        d.id === args.target ||
        matchesText(d.title, args.target) ||
        matchesText(d.content, args.target),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((d) => ({
      id: d.id,
      spaceId: d.spaceId,
      title: d.title ?? null,
      authorId: d.authorId,
      authorName: residentNameOf(state, d.authorId),
      content: d.content,
      updatedAt: formatTownTime(d.updatedAt, dayMs),
    }));
  return {
    topic: 'board',
    asOf: formatTownTime(state.world.clock.now, dayMs),
    spaces,
    posts,
  };
}

/* -------------------------------------------------------------------------- */
/* 10. people                                                                 */
/* -------------------------------------------------------------------------- */

function queryPeople(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const c = asContext(input);
  const w = state.world;
  const me = w.agents[actorId];
  const people = Object.values(w.agents)
    .filter((a) => {
      if (args.scope === 'open' && state.residents[a.agentId]?.deceased !== undefined) return false;
      if (args.scope === 'mine' && a.locationId !== me?.locationId) return false;
      if (
        args.target !== undefined &&
        a.agentId !== args.target &&
        !matchesText(residentNameOf(state, a.agentId, input.manifest), args.target) &&
        !matchesText(a.job ?? undefined, args.target)
      )
        return false;
      if (!matchesPlace(state, a.locationId ?? undefined, args.place)) return false;
      return true;
    })
    .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'))
    .map((a) => ({
      id: a.agentId,
      name: residentNameOf(state, a.agentId, input.manifest),
      placeId: a.locationId ?? null,
      placeName: placeNameOf(state, a.locationId ?? undefined),
      here: me?.locationId !== undefined && a.locationId === me.locationId,
      walkMin: walkMinOf(c, a.locationId ?? undefined) ?? null,
      job: a.job ?? null,
      deceased: state.residents[a.agentId]?.deceased !== undefined,
    }));
  return {
    topic: 'people',
    asOf: formatTownTime(w.clock.now, dayMsOf(input.policies)),
    total: people.length,
    people,
  };
}

/* -------------------------------------------------------------------------- */
/* 11. places                                                                 */
/* -------------------------------------------------------------------------- */

function queryPlaces(input: AiQueryInput, args: AiQueryArgs) {
  const { state } = input;
  const c = asContext(input);
  const w = state.world;
  const places = Object.values(w.locations)
    .filter(
      (l) =>
        (args.target === undefined ||
          matchesText(l.name, args.target) ||
          matchesText(l.locationId, args.target)) &&
        matchesPlace(state, l.locationId, args.place),
    )
    .sort((a, b) => a.locationId.localeCompare(b.locationId, 'en'))
    .map((l) => {
      const travel = travelMinutesFrom(c, l.locationId);
      const occupantCount = Object.values(w.agents).filter(
        (a) =>
          a.locationId === l.locationId &&
          w.transitByAgent?.[a.agentId] === undefined &&
          state.residents[a.agentId]?.deceased === undefined,
      ).length;
      return {
        placeId: l.locationId,
        name: l.name,
        kind: l.kind,
        walkMin: travel.walkMinutes ?? null,
        ebikeMin: travel.ebikeMinutes ?? null,
        transitMin: travel.transitMinutes ?? null,
        occupantCount,
      };
    });
  return {
    topic: 'places',
    asOf: formatTownTime(w.clock.now, dayMsOf(input.policies)),
    total: places.length,
    places,
  };
}

/* -------------------------------------------------------------------------- */
/* 12. utilities                                                              */
/* -------------------------------------------------------------------------- */

function queryUtilities(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const w = state.world;
  const so = readStateOwnedState(w);
  const network = utilityNetworkLedgerOf(w);
  const waste = wasteStockLedgerOf(w);
  const suppliers = Object.values(so?.enterprises ?? {}).map((entry) => ({
    enterpriseId: entry.enterpriseId,
    name: w.enterprises[entry.enterpriseId]?.name ?? entry.enterpriseId,
    commodity: entry.commodity,
    minPriceYuan: centsToYuan(entry.minPrice),
    maxPriceYuan: centsToYuan(entry.maxPrice),
    minShelfTarget: entry.minShelfTarget,
    dailySubsidyCapYuan: centsToYuan(entry.dailySubsidyCap),
  }));
  const connections = Object.values(network?.connections ?? {}).filter(
    (conn) => args.scope !== 'mine' || conn.accountId === actorId,
  );
  return {
    topic: 'utilities',
    asOf: formatTownTime(w.clock.now, dayMsOf(input.policies)),
    suppliers,
    connections,
    wasteStocks: waste?.stocks ?? {},
  };
}

/* -------------------------------------------------------------------------- */
/* 13. online                                                                 */
/* -------------------------------------------------------------------------- */

function queryOnline(input: AiQueryInput, args: AiQueryArgs) {
  const { state, manifest, actorId } = input;
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const online = readOnlineTrade(w);
  const terms = manifest.townDefinition?.gen2?.onlineTrade;
  const stations = Object.values(online?.stations ?? {}).map((st) => ({
    enterpriseId: st.enterpriseId,
    name: w.enterprises[st.enterpriseId]?.name ?? st.enterpriseId,
    pickupFeeYuan: centsToYuan(st.pickupFeeCents),
    deliveryFeeYuan: centsToYuan(st.deliveryFeeCents),
    courierPieceWageYuan: centsToYuan(st.courierPieceWageCents),
  }));
  const listings = Object.values(online?.listings ?? {})
    .filter((l) => l.status === 'active')
    .filter((l) => args.scope !== 'mine' || l.sellerId === actorId)
    .filter((l) => args.target === undefined || matchesText(l.commodity, args.target))
    .map((l) => ({
      listingId: l.id,
      sellerId: l.sellerId,
      commodity: l.commodity,
      quantity: l.quantity,
      remaining: l.remaining,
      unitPriceYuan: centsToYuan(l.unitPrice),
    }));
  const orders = Object.values(online?.orders ?? {})
    .filter((o) => args.scope !== 'mine' || o.buyerId === actorId)
    .filter(
      (o) =>
        args.target === undefined || o.id === args.target || matchesText(o.commodity, args.target),
    )
    .map((o) => ({
      orderId: o.id,
      buyerId: o.buyerId,
      commodity: o.commodity,
      quantity: o.quantity,
      phase: onlineOrderPhase(o, w.clock.now),
      totalPaidYuan: centsToYuan(o.totalPaid),
      arrivesAt: formatTownTime(o.arrivesAt, dayMs),
      pickupLocationId: o.pickupLocationId,
      pickupPlaceName: placeNameOf(state, o.pickupLocationId),
    }));
  return {
    topic: 'online',
    asOf: formatTownTime(w.clock.now, dayMs),
    importTerms:
      terms === undefined
        ? null
        : {
            deliveryBaseFeeYuan: centsToYuan(terms.deliveryBaseFeeCents),
            deliveryPerKgFeeYuan: centsToYuan(terms.deliveryPerKgFeeCents),
            deliveryDays: terms.deliveryDays,
            returnWindowDays: Math.max(1, Math.round(terms.returnWindowMs / DAY_MS_DEFAULT)),
            returnShippingFeeYuan: centsToYuan(terms.returnShippingFeeCents),
          },
    stations,
    listings,
    orders,
  };
}

/* -------------------------------------------------------------------------- */
/* 14. calendar                                                               */
/* -------------------------------------------------------------------------- */

function queryCalendar(input: AiQueryInput) {
  const { state, policies } = input;
  const w = state.world;
  const dayMs = dayMsOf(policies);
  const marketDay = readMarketDayState(w);
  return {
    topic: 'calendar',
    asOf: formatTownTime(w.clock.now, dayMs),
    day: Math.floor(w.clock.now / dayMs) + 1,
    dayLengthMs: dayMs,
    marketDay: marketDay ?? null,
  };
}

/* -------------------------------------------------------------------------- */
/* 15. ledger                                                                 */
/* -------------------------------------------------------------------------- */

function queryLedger(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const myBalanceYuan = centsToYuan(w.agents[actorId]?.balance ?? 0);
  const myFirms = Object.values(w.enterprises)
    .filter((e) => e.ownerAgentId === actorId)
    .map((e) => ({
      enterpriseId: e.enterpriseId,
      name: e.name,
      cashYuan: centsToYuan(e.balance),
    }));
  const allMoney = state.ledger === undefined ? [] : ledgerMoneyEntries(state.ledger);
  const entries = allMoney
    .filter(
      (e) =>
        args.scope !== 'mine' ||
        e.actorId === actorId ||
        e.entries.some((line) => line.accountId === actorId),
    )
    .slice(-100)
    .map((e) => ({
      id: e.id,
      at: formatTownTime(e.at, dayMs),
      purpose: e.purpose,
      reason: e.reason,
      entries: e.entries.map((line) => ({
        accountId: line.accountId,
        sector: line.sector,
        amountYuan: centsToYuan(line.amount),
      })),
    }));
  return {
    topic: 'ledger',
    asOf: formatTownTime(w.clock.now, dayMs),
    myBalanceYuan,
    myFirms,
    treasuryYuan: centsToYuan(w.treasury ?? 0),
    entries,
  };
}
