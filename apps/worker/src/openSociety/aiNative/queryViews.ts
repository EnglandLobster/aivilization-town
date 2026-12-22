/**
 * Zero-truncation 15-topic structured read views for `ai.query`.
 *
 * Every topic returns a complete compact structured table in human units (Yuan numbers,
 * `"第 N 天 HH:MM"` timestamps, real stable IDs, walk minutes). There is NO 7/10/20-row cap, NO
 * 2,850-character cap, and NO `[handle]` anywhere in the output.
 *
 * Pure read model: reuses `sourcing.ts` and `travelFacts.ts` directly without mutating state.
 */
import {
  activeDelegatedManagerIds,
  activePayrollReserveCents,
  earnedPayrollArrears,
  enterpriseMayOperate,
  isDelegatedManager,
  isEnterpriseOwnerOrManager,
  maxDividendCashCents,
  netOpenJobSlots,
  unpaidEarnedCents,
} from '@aivilization/enterprise';
import { officeChecksOf, officePaidWithinDay } from '@aivilization/governance';
import { canReadSpace } from '@aivilization/information';
import { landAuctionAsk, parcelRightHolder } from '@aivilization/premises';
import {
  firmRecipeUnitsInStock,
  industryUseSpaceConfigOf,
  interTownV2BoardView,
  interTownV2ContractsView,
  landAuctionSettings,
  maxAvailableLaborSeconds,
  nominalConstructionMaterials,
  onlineOrderPhase,
  outworkPhaseEtaAt,
  propertyRegistryOf,
  publicInfraAddedCapacityOf,
  publicInfraSpentWithinDay,
  readCivMigration,
  readEnterpriseDelegatedAuditFor,
  readInterTownTradeState,
  readMarketDayState,
  readOnlineTrade,
  readOutworkByAgent,
  readStandingSupplyAlerts,
  readStandingSupplyContracts,
  readStateOwnedState,
  readTownRulesState,
  readW4BankingState,
  resolveEnterpriseTradingPlaceId,
  unplacedStartupFallbackPlace,
  utilityNetworkLedgerOf,
  w3PropertyStateOf,
  wasteStockLedgerOf,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { portDepthRemaining } from '@aivilization/economy';
import { ageDaysOf, legalCapacityOf } from '../lifeCourse/legalCapacity';
import { ledgerMoneyEntries } from '../ledger/ledger';
import { buildDeliveryGigs, buildFreightSupplyView } from '../logistics/view';
import { outsideWorldGovView, outsideWorldMarketView } from '../outsideNode';
import { buildInfrastructureProjectsView } from '../publicInfra';
import {
  buildBundleAndCardViews,
  buildCustomVenueRows,
  buildSellerReputationIndex,
  sellerReputationFor,
} from '../marketReputation/view';
import {
  buildBankMortgageView,
  buildHouseholdLedgerSection,
  buildMortgagePlans,
  enrichResidentialTierView,
} from '../mortgage/view';
import {
  buildCaseJudgeDossier,
  buildPublicDishonestRegistry,
  computeActorCreditFacts,
} from '../justiceCredit';
import {
  outsidePortDisplayQuote,
  outsidePortTermsOf,
  outsidePortSeedOf,
  currentPortDepthUsage,
} from '../outsidePortCommands';
import { officeHolder } from '../property/context';
import {
  localLowestCounterPriceCents,
  materialCostFacts,
  outsideAskCents,
  outsidePoolForCommodity,
  portQuote,
} from './sourcing';
import { travelMinutesFrom } from './travelFacts';
import type { AffordanceContext } from './affordanceContext';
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
import { canContributeEnterpriseInventory, liveOfferAvailable } from './executors/shared';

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
  const hay = haystack.toLowerCase();
  const trimmed = needle.trim().toLowerCase();
  if (hay.includes(trimmed)) return true;
  // Support OR keyword queries (e.g. "一碗面|米饭|馒头" or "面,饭") used by residents browsing food.
  if (/[|,，、]/u.test(trimmed)) {
    const terms = trimmed
      .split(/[|,，、]+/u)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    return terms.some((t) => hay.includes(t));
  }
  return false;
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

function toSnakeKey(key: string): string {
  // Only convert pure lowerCamelCase identifiers; leave IDs (with `-`, `:`, `.`), Chinese labels,
  // and commodity keys untouched.
  if (!/^[a-z][a-z0-9]*[A-Z][a-zA-Z0-9]*$/u.test(key)) return key;
  return key.replace(/([a-z0-9])([A-Z])/gu, '$1_$2').toLowerCase();
}

export function keysToSnakeCase(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(keysToSnakeCase);
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[toSnakeKey(k)] = keysToSnakeCase(v);
  }
  return out;
}

/** Execute `ai.query` for any of the 15 topics without paging or character truncation. */
export function runAiQuery(input: AiQueryInput): AiToolResult {
  const topicRaw = typeof input.args.topic === 'string' ? input.args.topic.trim() : '';
  if (!(AI_NATIVE_TOPICS as readonly string[]).includes(topicRaw)) {
    return aiErr(
      'invalid-query-topic',
      `不支持的查询主题「${topicRaw}」。`,
      `请使用以下 15 个主题之一：${AI_NATIVE_TOPICS.join(' / ')}，例如 query_table(topic="market")。`,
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
  const raw = dispatchAiQuery(input, args);
  if (!raw.ok) return raw;
  return aiOk(raw.tool, keysToSnakeCase(raw.data), raw.effects);
}

function dispatchAiQuery(input: AiQueryInput, args: AiQueryArgs): AiToolResult {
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

/** Build compact actionable order views with in-person handover locations and counterparty hints. */
function openOrderRowsFor(
  input: AiQueryInput,
  options?: { readonly target?: string; readonly enterpriseId?: string },
): Record<string, unknown>[] {
  const { state, actorId, manifest } = input;
  const c = asContext(input);
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const orders = w.residentCommerce?.orders ?? {};
  const hasLogistics = w.residentLogistics !== undefined;
  const actsFor = (entId: string | undefined) => {
    if (entId === undefined) return false;
    const ent = w.enterprises[entId];
    return ent !== undefined && enterpriseMayOperate(ent, actorId, 'trade');
  };
  return Object.values(orders)
    .filter((o) => {
      if (['completed', 'cancelled', 'refunded', 'settled'].includes(o.status)) return false;
      if (options?.enterpriseId !== undefined) {
        return (
          o.buyerAccount?.id === options.enterpriseId ||
          o.sellerAccount?.id === options.enterpriseId
        );
      }
      const isBuyer = o.buyerId === actorId || actsFor(o.buyerAccount?.id);
      const isSeller = o.sellerId === actorId || actsFor(o.sellerAccount?.id);
      if (!isBuyer && !isSeller) return false;
      if (
        options?.target !== undefined &&
        o.id !== options.target &&
        !matchesText(o.commodity, options.target)
      )
        return false;
      return true;
    })
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id, 'en'))
    .map((o) => {
      const isSeller = o.sellerId === actorId || actsFor(o.sellerAccount?.id);
      const role = isSeller ? 'seller' : 'buyer';
      const counterpartyId = isSeller ? o.buyerId : o.sellerId;
      const counterpartyName = residentNameOf(state, counterpartyId, manifest);
      const counterpartyPlaceId = w.agents[counterpartyId]?.locationId ?? undefined;
      const actorPlaceId = w.agents[actorId]?.locationId ?? undefined;
      const deliveryMode = o.deliveryMode ?? 'in-person';
      const isInPerson = deliveryMode !== 'shipped' && deliveryMode !== 'remote';
      const colocated =
        actorPlaceId !== undefined &&
        counterpartyPlaceId !== undefined &&
        actorPlaceId === counterpartyPlaceId;
      const handoverPlaceId = o.placeId ?? counterpartyPlaceId;
      const handoverHint = isInPerson
        ? colocated
          ? `双方已在 ${placeNameOf(state, actorPlaceId)} 碰头，保持空闲后可${isSeller ? `调用 fulfill_order(action="deliver", order_id="${o.id}")` : '等待卖家交货'}。`
          : `需当面交割：对方（${counterpartyName}）当前在 ${placeNameOf(state, counterpartyPlaceId)}（${counterpartyPlaceId ?? '位置未知'}），可先 go_to(destination="${counterpartyPlaceId ?? counterpartyId}") 碰头后再${isSeller ? '交货' : '收货'}${hasLogistics ? '（也可在双方约定后改走驿站包裹寄送）' : ''}。`
        : deliveryMode === 'shipped'
          ? `寄送包裹单：${isSeller ? `前往驿站调用 fulfill_order(action="deliver", order_id="${o.id}") 寄出包裹` : '等待卖家寄出包裹并签收'}。`
          : '远程交割单：无需当面碰头。';
      return {
        orderId: o.id,
        role,
        status: o.status,
        commodity: o.commodity,
        quantity: o.quantity,
        totalYuan: centsToYuan(o.total),
        deliveryMode,
        ...(handoverPlaceId === undefined
          ? {}
          : {
              handoverPlaceId,
              handoverPlaceName: placeNameOf(state, handoverPlaceId),
            }),
        counterpartyId,
        counterpartyName,
        counterpartyPlaceId: counterpartyPlaceId ?? null,
        counterpartyPlaceName:
          counterpartyPlaceId === undefined ? null : placeNameOf(state, counterpartyPlaceId),
        counterpartyWalkMin: walkMinOf(c, counterpartyPlaceId) ?? null,
        colocated,
        handoverHint,
        createdAt: formatTownTime(o.at, dayMs),
      };
    });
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
  const reputationIndex = buildSellerReputationIndex(state, manifest, actorId, input.policies);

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
        (() => {
          const ent = w.enterprises[offer.sellerAccount.id];
          return ent !== undefined && isEnterpriseOwnerOrManager(ent, actorId);
        })());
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
    const available = liveOfferAvailable(state, offer);
    // Hide empty/unbacked shelves & secondhand offers from buyers so query(topic="market") only
    // advertises genuinely buyable stock. Owners inspecting scope="mine" still see zero-stock offers.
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
      ...(mineOnly ? { availableNow: available, maxQuantity: offer.maxQuantity } : {}),
      isMine,
      reputation: sellerReputationFor(reputationIndex, sellerId),
    });
  }

  // Online import quotes (when online-trade-v1 enabled and not mineOnly).
  const onlineTerms = manifest.townDefinition?.gen2?.onlineTrade;
  if (!mineOnly && onlineTerms !== undefined && sideFilter !== 'buy') {
    const portTerms = outsidePortTermsOf(manifest);
    const seed = outsidePortSeedOf(manifest);
    const commodities =
      args.target !== undefined ? [args.target] : (portTerms?.goods ?? []).map((g) => g.commodity);
    if (portTerms !== undefined) {
      for (const commodity of commodities) {
        const quote = outsidePortDisplayQuote({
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
    const portTerms = outsidePortTermsOf(manifest);
    const seed = outsidePortSeedOf(manifest);
    const usage = currentPortDepthUsage(state);
    if (portTerms !== undefined) {
      for (const good of portTerms.goods) {
        if (args.target !== undefined && !matchesText(good.commodity, args.target)) continue;
        if (sideFilter === 'all' || sideFilter === 'sell') {
          const buyFromPort = outsidePortDisplayQuote({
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
          const sellToPort = outsidePortDisplayQuote({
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

  // Inter-town v2 trade offers (multi-town growth trunk). Zero bytes added for single towns.
  const definition = manifest.townDefinition;
  const interTownState = readInterTownTradeState(w);
  const interTownEnabled =
    definition?.civ?.trade?.trade !== undefined && interTownState !== undefined;
  let interTownSummary: Record<string, unknown> | undefined;
  if (interTownEnabled) {
    const board = interTownV2BoardView({
      projection: w,
      definition,
      townId: interTownState.townId,
      limit: Number.MAX_SAFE_INTEGER,
    });
    if (sideFilter !== 'buy') {
      for (const entry of board) {
        const offer = entry.offer;
        if (
          args.target !== undefined &&
          !matchesText(offer.commodity, args.target) &&
          offer.offerId !== args.target
        )
          continue;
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
          ...(offer.expiresAt === undefined
            ? {}
            : { expiresAt: formatTownTime(offer.expiresAt, dayMs) }),
          ...(entry.quote === undefined
            ? {}
            : {
                freightYuan: centsToYuan(entry.quote.freightCents),
                goodsYuan: centsToYuan(entry.quote.goodsCents),
                totalYuan: centsToYuan(entry.quote.totalCents),
                landedUnitPriceYuan: centsToYuan(entry.quote.landedUnitPriceCents),
                weightKg: Math.round(entry.quote.unitWeightKg * entry.quote.quantity * 1000) / 1000,
                distanceKm: entry.quote.distanceKm,
                freightYuanPerKgKm: entry.quote.freightPerKgKm,
                dailyCapacityKg: entry.quote.dailyCapacityKg,
              }),
          isMine,
        });
      }
    }
    const fed = interTownState.federation;
    const serviceDay = Math.floor((now - fed.startsAt) / fed.dayLengthMs);
    const addedRoadCapKg = publicInfraAddedCapacityOf(w, 'road');
    const routes = fed.routes.map((route) => {
      const toTown = route.towns.find((t) => t !== interTownState.townId) ?? '';
      const usedKg = interTownState.freightUsedKg[`${route.routeId}:${serviceDay}`] ?? 0;
      const effectiveCapKg = route.freight.dailyCapacityKg + addedRoadCapKg;
      return {
        routeId: route.routeId,
        toTown,
        distanceKm: route.distanceKm,
        dailyCapacityKg: effectiveCapKg,
        freightUsedTodayKg: Math.round(usedKg * 1000) / 1000,
        freightRemainingTodayKg: Math.round(Math.max(0, effectiveCapKg - usedKg) * 1000) / 1000,
        freightYuanPerKgKm: route.freight.feePerKgKm,
        messageLatencyMinutes: Math.max(1, Math.round(route.messageLatencyMs / 60_000)),
      };
    });
    const myOffers = Object.values(interTownState.offers)
      .filter(
        (rec) =>
          rec.offer.sellerId === actorId &&
          (args.target === undefined ||
            matchesText(rec.offer.commodity, args.target) ||
            rec.offer.offerId === args.target),
      )
      .sort((a, b) => b.offer.postedAt - a.offer.postedAt)
      .map((rec) => ({
        offerId: rec.offer.offerId,
        status: rec.status,
        commodity: rec.offer.commodity,
        quantity: rec.offer.quantity,
        unitPriceYuan: centsToYuan(rec.offer.unitPriceCents),
        toTowns: rec.offer.toTowns,
        postedAt: formatTownTime(rec.offer.postedAt, dayMs),
        ...(rec.offer.expiresAt === undefined
          ? {}
          : { expiresAt: formatTownTime(rec.offer.expiresAt, dayMs) }),
      }));
    const myContracts = interTownV2ContractsView(w, actorId).map((ct) => ({
      contractId: ct.contractId,
      offerId: ct.offerId,
      status: ct.status,
      sellerTown: ct.sellerTown,
      buyerTown: ct.buyerTown,
      commodity: ct.commodity,
      quantity: ct.quantity,
      unitPriceYuan: centsToYuan(ct.unitPriceCents),
      escrowYuan: centsToYuan(ct.escrowCents),
      ...(ct.freightCents === undefined ? {} : { freightYuan: centsToYuan(ct.freightCents) }),
      ...(ct.totalCents === undefined ? {} : { totalYuan: centsToYuan(ct.totalCents) }),
    }));
    const gazetteReceived = readCivMigration(w)?.gazettes.received ?? {};
    const gazettes = Object.entries(gazetteReceived)
      .map(([townId, byDay]) => {
        const latest = Object.values(byDay).sort((a, b) => b.day - a.day)[0];
        if (latest === undefined) return undefined;
        return {
          townId,
          day: latest.day,
          ...(latest.values.population === undefined
            ? {}
            : { population: latest.values.population }),
          ...(latest.values.medianWageCents === undefined
            ? {}
            : { medianWageYuan: centsToYuan(latest.values.medianWageCents) }),
          ...(latest.values.medianRentCents === undefined
            ? {}
            : { medianRentYuan: centsToYuan(latest.values.medianRentCents) }),
          ...(latest.values.cpiIndex === undefined ? {} : { cpiIndex: latest.values.cpiIndex }),
          ...(latest.values.openJobs === undefined ? {} : { openJobs: latest.values.openJobs }),
          ...(latest.values.immigrationVacancies === undefined
            ? {}
            : { immigrationVacancies: latest.values.immigrationVacancies }),
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined)
      .sort((a, b) => a.townId.localeCompare(b.townId, 'en'));
    interTownSummary = {
      townId: interTownState.townId,
      routes,
      myOffers,
      myContracts,
      ...(gazettes.length === 0 ? {} : { gazettes }),
    };
  }

  const openOrders = openOrderRowsFor(input, {
    ...(args.target === undefined ? {} : { target: args.target }),
  });
  const freightSupply =
    !mineOnly &&
    (args.target === undefined || matchesText('运输服务 货运 搬运 logistics', args.target))
      ? buildFreightSupplyView(state)
      : undefined;
  const customVenues =
    sideFilter === 'buy'
      ? []
      : buildCustomVenueRows({
          state,
          manifest,
          policies: input.policies,
          actorId,
          index: reputationIndex,
          ...(args.target === undefined ? {} : { target: args.target }),
          ...(args.place === undefined ? {} : { place: args.place }),
        });
  const { bundles, prepaidCards } =
    sideFilter === 'buy'
      ? { bundles: [], prepaidCards: [] }
      : buildBundleAndCardViews({
          state,
          manifest,
          policies: input.policies,
          actorId,
          ...(args.target === undefined ? {} : { target: args.target }),
        });

  return {
    topic: 'market',
    ...(args.target === undefined ? {} : { commodity: args.target }),
    asOf: formatTownTime(now, dayMs),
    hotPromosAndMovers: reputationIndex.hotPromosAndMovers,
    total: rows.length,
    rows,
    ...(customVenues.length === 0 ? {} : { customVenues }),
    ...(bundles.length === 0 ? {} : { bundles }),
    ...(prepaidCards.length === 0 ? {} : { prepaidCards }),
    ...(openOrders.length === 0 && !mineOnly ? {} : { orders: openOrders }),
    ...(freightSupply === undefined ? {} : { freightSupply }),
    ...(interTownSummary === undefined ? {} : { interTown: interTownSummary }),
    outsideWorld: outsideWorldMarketView(state, manifest),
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
  const actorCapacity = legalCapacityOf(state, actorId);
  const actorAgeDays = ageDaysOf(state, actorId);
  const childWork = state.childhood?.work;
  const isLightWorkMinor =
    childWork !== undefined &&
    actorAgeDays !== undefined &&
    actorAgeDays < childWork.lightWorkUntilAgeDays;
  const eligibilityForOccupation = (occ: string) => {
    if (actorCapacity === 'none' || actorCapacity === 'everyday') {
      return { eligible: false as const, reason: 'no-legal-capacity' as const };
    }
    if (
      actorCapacity === 'everyday-and-work' &&
      isLightWorkMinor &&
      childWork.heavyOccupations.includes(occ)
    ) {
      return { eligible: false as const, reason: 'light-work-only' as const };
    }
    return { eligible: true as const };
  };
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
        const eligibility = eligibilityForOccupation(occ);
        // Hide ineligible posts (e.g. heavy work for minors) when browsing open jobs without a target.
        if (args.scope === 'open' && args.target === undefined && !eligibility.eligible) continue;
        publicPosts.push({
          service: post.service,
          occupation: occ,
          wagePerHourYuan: centsToYuan(labor.occupationWages[occ] ?? 0),
          seats: seats ?? null,
          filled,
          open,
          eligible: eligibility.eligible,
          ...(eligibility.eligible ? {} : { reason: eligibility.reason }),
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
    const openSlots = netOpenJobSlots(firm);
    // Only show genuinely joinable positions (`min(openSlots, maxEmployees) - employeeCount > 0`)
    // unless inspecting own firm or querying a specific target explicitly.
    if (openSlots <= 0 && !isMine && (args.scope !== 'all' || args.target === undefined)) continue;
    if (openSlots > 0 || isMine || args.scope === 'all') {
      const eligibility = eligibilityForOccupation(firm.occupationName);
      // Hide ineligible jobs (e.g. heavy work for minors) during open browsing so residents see
      // only jobs they can actually apply to; explicit target/all queries still show the reason.
      if (!isMine && args.scope === 'open' && args.target === undefined && !eligibility.eligible) {
        continue;
      }
      const fallbackPlaceId = unplacedStartupFallbackPlace(w, firm.enterpriseId);
      enterpriseJobs.push({
        enterpriseId: firm.enterpriseId,
        enterpriseName: firm.name,
        ownerId: firm.ownerAgentId,
        placeId: firm.placeId ?? null,
        placeName: placeNameOf(state, firm.placeId),
        walkMin: walkMinOf(c, firm.placeId) ?? null,
        ...(fallbackPlaceId === undefined
          ? {}
          : {
              effectiveWorkplaceId: fallbackPlaceId,
              effectiveWorkplaceName: placeNameOf(state, fallbackPlaceId),
            }),
        openSlots,
        wageOfferYuan: centsToYuan(posting?.wageOffer ?? 0),
        employeeCount: firm.employeeAgentIds.length,
        maxEmployees: firm.maxEmployees,
        eligible: isMine ? true : eligibility.eligible,
        ...(isMine || eligibility.eligible ? {} : { reason: eligibility.reason }),
        isEmployee,
        isOwner,
      });
    }
  }

  const outworkTerms = input.manifest.townDefinition?.gen2?.outwork;
  const canOutwork = actorCapacity === 'full';
  const outworkJobs =
    outworkTerms === undefined ||
    args.scope === 'mine' ||
    (args.scope === 'open' && args.target === undefined && !canOutwork)
      ? []
      : outworkTerms.destinations.map((dest) => ({
          destinationId: dest.id,
          name: dest.name,
          wagePerDayYuan: centsToYuan(dest.dailyWageCents),
          eligible: canOutwork,
          ...(canOutwork ? {} : { reason: 'no-legal-capacity' as const }),
        }));

  const myOutworkRec = readOutworkByAgent(w)?.[actorId];
  const myOutworkEtaAt = myOutworkRec === undefined ? undefined : outworkPhaseEtaAt(myOutworkRec);
  const myOutwork =
    myOutworkRec === undefined
      ? undefined
      : {
          phase: myOutworkRec.phase,
          destinationId: myOutworkRec.destinationId,
          destinationName: myOutworkRec.destinationName,
          settledDays: myOutworkRec.settledDays,
          stayDays: myOutworkRec.stayDays,
          ...(myOutworkEtaAt === undefined
            ? {}
            : { etaAt: myOutworkEtaAt, etaText: formatTownTime(myOutworkEtaAt, dayMs) }),
          note:
            myOutworkRec.phase === 'on-leave'
              ? '你正在镇上临时探亲（外地工位保留）；可 outwork_trip(action="return") 回去上工或 wait_until(summary="继续在外打工") 留在镇上。'
              : myOutworkRec.phase === 'working'
                ? '你正在外地打工，离镇期间不能申请镇内岗位；提前回镇可调 outwork_trip(action="return") 或 wait 等期满。'
                : '你正在外出务工往返途中，暂不能申请镇内岗位；请 wait 等待抵达。',
        };

  const canDeliverGigs = actorCapacity === 'full' || actorCapacity === 'everyday-and-work';
  const canPickupParcels = actorCapacity !== 'none';
  const isOpenBrowse = args.scope === 'open' && args.target === undefined;
  const deliveryGigs = buildDeliveryGigs({
    state,
    manifest: input.manifest,
    actorId,
    ...(args.target === undefined ? {} : { target: args.target }),
    ...(args.place === undefined ? {} : { place: args.place }),
    mineOnly: args.scope === 'mine',
    canDeliver: canDeliverGigs,
    canPickup: canPickupParcels,
    paidOnly: isOpenBrowse,
    hideIneligible: isOpenBrowse,
  });

  const myLaborBudget =
    me === undefined || w.residentLabor === undefined
      ? undefined
      : {
          remainingHours:
            Math.round(
              (maxAvailableLaborSeconds({
                projection: w,
                actorId,
                maxSeconds: 28_800,
                minSeconds: 1800,
                policies: input.policies,
              }) /
                3600) *
                10,
            ) / 10,
          energy: Math.round(me.physiology.energy),
          health: Math.round(me.physiology.health),
          energyCostPerHour: w.residentLabor.configuration.effort.energyCostPerHour,
          note: '工时额度随精力恢复（睡觉/休息）动态回升；默认或8小时上工超过余额时会自动按剩余额度排班。',
        };

  return {
    topic: 'jobs',
    asOf: formatTownTime(w.clock.now, dayMs),
    myJob: me?.job ?? null,
    myEmployerId:
      Object.values(w.enterprises).find(
        (e) => e.status === 'active' && (e.employeeAgentIds as readonly string[]).includes(actorId),
      )?.enterpriseId ?? null,
    ...(myOutwork === undefined ? {} : { myOutwork }),
    ...(myLaborBudget === undefined ? {} : { myLaborBudget }),
    publicPosts,
    enterpriseJobs,
    outworkJobs,
    deliveryGigs,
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
        !isEnterpriseOwnerOrManager(e, actorId) &&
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
      const isUntaggedStartup = firm.industryTag === undefined || firm.industryTag === '';
      const availableRecipes = (policies.firmRecipes ?? [])
        .filter((r) => isUntaggedStartup || r.industryTag === firm.industryTag)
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
      const personalStockHints =
        canContributeEnterpriseInventory(w, firm, actorId) && recipeShortages.length > 0
          ? recipeShortages
              .map((row) => {
                const ownedQty = w.agents[actorId]?.inventory[row.commodity] ?? 0;
                return ownedQty > 0
                  ? `你随身有「${row.commodity}」×${ownedQty}，可调 transfer_pay(to_account="enterprise:${firm.enterpriseId}", commodity="${row.commodity}", quantity=${ownedQty}) 补入店仓`
                  : undefined;
              })
              .filter((s): s is string => s !== undefined)
          : [];
      const so = stateOwned?.enterprises[firm.enterpriseId];
      const rawPolicy = (firm as { readonly operatingPolicy?: unknown }).operatingPolicy;
      const wageArrearsYuan = centsToYuan(firm.wageArrears ?? 0);
      const earnedPayrollArrearsCents =
        firm.earnedPayroll === undefined ? 0 : earnedPayrollArrears(firm.earnedPayroll);
      const activePayrollReserve = activePayrollReserveCents(firm);
      const maxDividendYuan = centsToYuan(maxDividendCashCents(firm));
      const unpaidEarnedWorkers =
        firm.earnedPayroll === undefined
          ? []
          : Object.values(firm.earnedPayroll.claims)
              .filter((c) => unpaidEarnedCents(c) > 0)
              .sort(
                (a, b) =>
                  a.actorId.localeCompare(b.actorId, 'en') || a.id.localeCompare(b.id, 'en'),
              )
              .map((c) => ({
                actorId: c.actorId,
                actorName: residentNameOf(state, c.actorId),
                unpaidYuan: centsToYuan(unpaidEarnedCents(c)),
                status: c.status,
              }));
      const productionMode =
        availableRecipes.length > 0
          ? 'recipe'
          : firm.industryTag === 'retail'
            ? 'retail'
            : 'service-order';
      const firmOrders = openOrderRowsFor(input, { enterpriseId: firm.enterpriseId });
      const activeManagerIds = activeDelegatedManagerIds(firm);
      const myRole =
        firm.ownerAgentId === actorId
          ? 'owner'
          : isDelegatedManager(firm, actorId)
            ? 'manager'
            : (firm.employeeAgentIds as readonly string[]).includes(actorId)
              ? 'employee'
              : 'visitor';
      const delegatedAudit = readEnterpriseDelegatedAuditFor(w, firm.enterpriseId).map((entry) => ({
        at: formatTownTime(entry.at, dayMs),
        actorId: entry.actorId,
        actorName: residentNameOf(state, entry.actorId),
        action: entry.action,
        detail: entry.detail,
      }));
      const supplyContracts = Object.values(readStandingSupplyContracts(w))
        .filter(
          (sc) =>
            sc.sellerEnterpriseId === firm.enterpriseId ||
            sc.buyerEnterpriseId === firm.enterpriseId,
        )
        .sort((a, b) => a.contractId.localeCompare(b.contractId, 'en'))
        .map((sc) => ({
          contractId: sc.contractId,
          agreementId: sc.agreementId ?? null,
          role: sc.sellerEnterpriseId === firm.enterpriseId ? 'seller' : 'buyer',
          status: sc.status,
          sellerEnterpriseId: sc.sellerEnterpriseId,
          buyerEnterpriseId: sc.buyerEnterpriseId,
          commodity: sc.commodity,
          quantityPerCycle: sc.quantityPerCycle,
          unitPriceYuan: centsToYuan(sc.unitPriceCents),
          everyDays: Math.round((sc.everyMs / dayMs) * 100) / 100,
          nextDueAt: formatTownTime(sc.nextDueAt, dayMs),
          completedCycles: sc.completedCycles,
          defaultedCycles: sc.defaultedCycles,
          remainingCycles: sc.remainingCycles ?? null,
          lastAlertReason: sc.lastAlertReason ?? null,
        }));
      const supplyAlerts = readStandingSupplyAlerts(w)
        .filter(
          (al) =>
            al.sellerEnterpriseId === firm.enterpriseId ||
            al.buyerEnterpriseId === firm.enterpriseId,
        )
        .slice(-10)
        .map((al) => ({
          contractId: al.contractId,
          commodity: al.commodity,
          reason: al.reason,
          neededQty: al.neededQty,
          availableQty: al.availableQty,
          neededYuan: centsToYuan(al.neededCents),
          availableYuan: centsToYuan(al.availableCents),
          cycleIndex: al.cycleIndex,
          at: formatTownTime(al.at, dayMs),
        }));
      return {
        enterpriseId: firm.enterpriseId,
        name: firm.name,
        status: firm.status,
        myRole,
        ownerId: firm.ownerAgentId,
        ownerName: residentNameOf(state, firm.ownerAgentId),
        ...(activeManagerIds.length === 0
          ? {}
          : {
              managers: activeManagerIds.map((id) => ({
                id,
                name: residentNameOf(state, id),
              })),
            }),
        ...(firm.operatingPolicy?.pieceBonusBps === undefined
          ? {}
          : { pieceBonusBps: firm.operatingPolicy.pieceBonusBps }),
        ...(firm.operatingPolicy?.pieceBonusPerBatchCents === undefined
          ? {}
          : { pieceBonusPerBatchYuan: centsToYuan(firm.operatingPolicy.pieceBonusPerBatchCents) }),
        ...(delegatedAudit.length === 0 ? {} : { delegatedAudit }),
        ...(supplyContracts.length === 0 ? {} : { supplyContracts }),
        ...(supplyAlerts.length === 0 ? {} : { supplyAlerts }),
        industryTag: firm.industryTag ?? null,
        placeId: firm.placeId ?? null,
        placeName: placeNameOf(state, firm.placeId),
        walkMin: walkMinOf(c, firm.placeId) ?? null,
        ...(() => {
          const fb = unplacedStartupFallbackPlace(w, firm.enterpriseId);
          const trading =
            firm.placeId === undefined ? resolveEnterpriseTradingPlaceId(w, firm) : undefined;
          return {
            ...(fb === undefined
              ? {}
              : {
                  effectiveWorkplaceId: fb,
                  effectiveWorkplaceName: placeNameOf(state, fb),
                }),
            ...(trading === undefined
              ? {}
              : {
                  tradingPlaceId: trading,
                  tradingPlaceName: placeNameOf(state, trading),
                }),
          };
        })(),
        cashYuan: centsToYuan(firm.balance),
        wageArrearsYuan,
        earnedPayrollYuan: centsToYuan(earnedPayrollArrearsCents),
        activeShiftPayrollReserveYuan: centsToYuan(activePayrollReserve),
        maxDividendYuan,
        ...(unpaidEarnedWorkers.length === 0 ? {} : { unpaidEarnedWorkers }),
        inventory: firm.inventory,
        shelves,
        ...(firmOrders.length === 0 ? {} : { openOrders: firmOrders }),
        productionMode,
        productionRecipeId: activeRecipe?.id ?? null,
        availableRecipes: availableRecipes.map((r) => ({
          recipeId: r.id,
          outputs: r.outputs,
          inputs: r.inputs,
          workMinutes: Math.max(1, Math.round(r.workMs / 60_000)),
        })),
        ...(staleServiceRecipe === undefined
          ? isUntaggedStartup && availableRecipes.length > 0
            ? {
                productionNote:
                  '该初创企业尚未绑定行业；直接调用 manage_enterprise(action="set_line", firm_id="' +
                  firm.enterpriseId +
                  '", recipe_id="<recipeId>") 选定任意合法配方即可自动绑定对应行业并启用产线。',
              }
            : {}
          : {
              productionNote:
                '该企业属零售或服务类，原旧配方已下线，无需调用 set_line；零售请用 set_shop_policy / market_sell(action="list")，服务请用服务约定或柜台售卖。',
            }),
        ...(firm.operatingPolicy?.autoRestock === true && recipeShortages.length > 0
          ? {
              restockNote: `auto_restock 仅补齐 skus 中的零售柜台商品，不自动采购产线原料；产线缺料请用 port_or_intertown_trade(action="import", commodity="${recipeShortages[0]!.commodity}", quantity=10, as_enterprise_id="${firm.enterpriseId}") 以企业名义采购，或用 transfer_pay(to_account="enterprise:${firm.enterpriseId}", commodity="${recipeShortages[0]!.commodity}", quantity=<N>) 将随身原料补入仓。`,
            }
          : {}),
        ...(firm.industryTag === 'logistics'
          ? {
              freightSupplyNote:
                (firm.inventory['运输服务'] ?? 0) > 0 &&
                !shelves.some(
                  (sh) => sh.commodity === '运输服务' && (sh.shelf > 0 || sh.maxQuantity > 0),
                )
                  ? `仓库有 ${firm.inventory['运输服务']} 份「运输服务」待上架；用 market_sell(action="list", commodity="运输服务", as_enterprise_id="${firm.enterpriseId}", ...) 或 set_shop_policy() 供全镇商家采购。`
                  : '货运企业产出「运输服务」（配方 haul-freight），供本镇生产、出口及跨镇贸易商家采购。',
            }
          : {}),
        recipeShortages,
        ...(personalStockHints.length === 0
          ? {}
          : { personalStockHint: personalStockHints.join('；') }),
        employees: firm.employeeAgentIds.map((id) => ({
          id,
          name: residentNameOf(state, id),
          wageYuan: centsToYuan(firm.employeeWageOffers?.[id] ?? firm.jobPosting?.wageOffer ?? 0),
        })),
        openJobSlots: netOpenJobSlots(firm),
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

  const myAgent = w.agents[actorId];
  const myLaborBudget =
    myAgent === undefined || w.residentLabor === undefined
      ? undefined
      : {
          remainingHours:
            Math.round(
              (maxAvailableLaborSeconds({
                projection: w,
                actorId,
                maxSeconds: 28_800,
                minSeconds: 1800,
                policies: input.policies,
              }) /
                3600) *
                10,
            ) / 10,
          energy: Math.round(myAgent.physiology.energy),
          health: Math.round(myAgent.physiology.health),
          energyCostPerHour: w.residentLabor.configuration.effort.energyCostPerHour,
          note: '工时额度随精力恢复（睡觉/休息）动态回升；默认或8小时上工超过余额时会自动按剩余额度排班。',
        };

  return {
    topic: 'business',
    asOf: formatTownTime(w.clock.now, dayMs),
    ...(myLaborBudget === undefined ? {} : { myLaborBudget }),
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
  const minFloorAreaSqm =
    (permitTerms as { readonly minFloorAreaSqm?: number } | undefined)?.minFloorAreaSqm ?? 40;
  const landTerms = input.manifest.townDefinition?.w3?.landGrant;
  const grantedMap = p.landGrants ?? {};
  const myBalance = w.agents[actorId]?.balance ?? 0;
  const c = asContext(input);
  const approverId =
    landTerms === undefined ? undefined : officeHolder(w, landTerms.grantOfficeIds);
  const auctionCfg = landTerms === undefined ? undefined : landAuctionSettings(landTerms);
  const availableParcels =
    landTerms === undefined || auctionCfg === undefined
      ? []
      : (landTerms.parcels ?? [])
          .filter((parcel) => grantedMap[parcel.parcelId] === undefined)
          .filter((parcel) => landTerms.methods.includes(parcel.method))
          .filter(
            (parcel) =>
              args.target === undefined ||
              matchesText(parcel.parcelId, args.target) ||
              matchesText(parcel.districtId, args.target) ||
              matchesText(parcel.use, args.target),
          )
          .map((parcel) => {
            const currentAskCents =
              parcel.method === 'judicial-auction'
                ? landAuctionAsk(parcel, auctionCfg, w.clock.now)
                : parcel.floorPrice;
            const requiresOfficeConsent =
              parcel.method === 'negotiated-lease' || parcel.method === 'homestead-allocation';
            return {
              parcelId: parcel.parcelId,
              areaSqm: parcel.areaSqm,
              use: parcel.use,
              ...(parcel.districtId === undefined ? {} : { districtId: parcel.districtId }),
              method: parcel.method,
              floorPriceYuan: centsToYuan(parcel.floorPrice),
              currentAskYuan: centsToYuan(currentAskCents),
              affordable: myBalance + 1e-9 >= currentAskCents,
              requiresOfficeConsent,
              ...(requiresOfficeConsent && approverId !== undefined
                ? {
                    approverOfficeHolderId: approverId,
                    approverOfficeHolderName: residentNameOf(state, approverId),
                  }
                : {}),
            };
          });

  const registry = propertyRegistryOf(w);
  const heldParcelIds = new Set<string>();
  const allPublishedParcels = [
    ...(landTerms?.parcels ?? []).map((entry) => ({
      parcelId: entry.parcelId,
      areaSqm: entry.areaSqm,
      use: entry.use,
      districtId: entry.districtId,
    })),
    ...(input.manifest.townDefinition?.w1?.land.parcels ?? []).map((entry) => ({
      parcelId: entry.parcelId,
      areaSqm: entry.areaSqm,
      use: permitTerms?.defaultUse ?? 'residential',
      districtId: undefined,
    })),
  ];
  const heldUnbuiltParcels = allPublishedParcels
    .filter((entry) => {
      if (heldParcelIds.has(entry.parcelId)) return false;
      const holder = parcelRightHolder(registry, entry.parcelId, 'use-right');
      if (holder !== actorId) return false;
      heldParcelIds.add(entry.parcelId);
      return true;
    })
    .map((entry) => {
      const activePermit = Object.values(p.permits ?? {}).find(
        (perm) =>
          perm.parcelId === entry.parcelId &&
          perm.applicantId === actorId &&
          (perm.status === 'applied' || perm.status === 'granted') &&
          p.construction?.usedPermits?.[perm.permitId] === undefined,
      );
      return {
        parcelId: entry.parcelId,
        areaSqm: entry.areaSqm,
        use: entry.use,
        ...(entry.districtId === undefined ? {} : { districtId: entry.districtId }),
        permitStatus: activePermit?.status ?? 'none',
        ...(activePermit === undefined ? {} : { permitId: activePermit.permitId }),
      };
    });

  const builtLaw = input.manifest.townDefinition?.w2?.builtStock;
  const useSpace = industryUseSpaceConfigOf(input.manifest.townDefinition?.industry);
  const buildSpecs =
    builtLaw === undefined
      ? []
      : builtLaw.specs.map((spec) => {
          const areaPresets = [40, 60, 100].filter(
            (sqm) => sqm >= minFloorAreaSqm - 1e-6 && sqm <= spec.maxFloorAreaM2 * spec.maxFloors,
          );
          const estimates = areaPresets.map((areaSqm) => {
            const materials = nominalConstructionMaterials({
              spec,
              floorAreaSqm: areaSqm,
              ...(useSpace === undefined ? {} : { useSpace }),
            });
            let localTotalCents = 0;
            let outsideTotalCents = 0;
            let missingLocal = false;
            let missingOutside = false;
            for (const [good, qty] of Object.entries(materials)) {
              if (qty <= 0) continue;
              const local = localLowestCounterPriceCents(c, good);
              if (local === undefined) missingLocal = true;
              else localTotalCents += qty * local;
              const outside = outsideAskCents(c, good);
              if (outside === undefined) missingOutside = true;
              else outsideTotalCents += qty * outside;
            }
            return {
              areaSqm,
              materials,
              estimatedLocalYuan: missingLocal ? null : centsToYuan(Math.round(localTotalCents)),
              estimatedOutsideYuan: missingOutside
                ? null
                : centsToYuan(Math.round(outsideTotalCents)),
              costSummary: materialCostFacts(c, materials, { compact: true }),
            };
          });
          return {
            specId: spec.specId,
            maxFloors: spec.maxFloors,
            maxFloorAreaM2: spec.maxFloorAreaM2,
            estimates,
          };
        });

  const me = w.agents[actorId];
  const upgradePolicy = input.policies.residentialTierUpgrade;
  const currentTier = me?.residentialTier ?? 1;
  const maxTier =
    upgradePolicy?.maxResidentialTier ??
    (upgradePolicy !== undefined && upgradePolicy.costs.length > 0
      ? Math.max(...upgradePolicy.costs.map((entry) => entry.targetResidentialTier))
      : undefined);
  const nextTier = maxTier !== undefined && currentTier >= maxTier ? null : currentTier + 1;
  const nextCost =
    nextTier === null
      ? undefined
      : upgradePolicy?.costs.find((entry) => entry.targetResidentialTier === nextTier);
  const myResidentialTier = enrichResidentialTierView(
    { state, manifest: input.manifest, policies: input.policies, actorId },
    {
      currentTier,
      maxTier: maxTier ?? null,
      nextTier,
      ...(nextCost === undefined
        ? {}
        : {
            requirements: {
              currencyCostYuan: centsToYuan(nextCost.currencyCost ?? 0),
              minEducationScore: nextCost.minEducationScore ?? 0,
              inventoryCosts: nextCost.inventoryCosts ?? {},
            },
            canUpgrade:
              me !== undefined &&
              me.balance >= (nextCost.currencyCost ?? 0) &&
              me.educationScore >= (nextCost.minEducationScore ?? 0) &&
              Object.entries(nextCost.inventoryCosts ?? {}).every(
                ([good, need]) => (me.inventory[good] ?? 0) >= need,
              ),
          }),
    },
  );
  const mortgagePlans = buildMortgagePlans({
    state,
    manifest: input.manifest,
    policies: input.policies,
    actorId,
  });

  return {
    topic: 'property',
    asOf: formatTownTime(w.clock.now, dayMs),
    minFloorAreaSqm,
    myResidentialTier,
    mortgagePlans,
    availableParcels,
    heldUnbuiltParcels,
    buildSpecs,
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
  const offices = Object.entries(gov?.authority.offices?.seats ?? {}).map(([seatId, seat]) => {
    const voteCounts: Record<string, number> = {};
    for (const ballot of Object.values(seat.ballots ?? {})) {
      voteCounts[ballot.candidateId] = (voteCounts[ballot.candidateId] ?? 0) + 1;
    }
    const candidates = Object.values(seat.candidates ?? {})
      .sort((a, b) => a.order - b.order || a.residentId.localeCompare(b.residentId, 'en'))
      .map((cand) => ({
        residentId: cand.residentId,
        name: residentNameOf(state, cand.residentId, input.manifest),
        statement: cand.statement,
        voteCount: voteCounts[cand.residentId] ?? 0,
      }));
    return {
      seatId,
      holderId: seat.holder?.residentId ?? null,
      holderName:
        seat.holder === undefined
          ? null
          : residentNameOf(state, seat.holder.residentId, input.manifest),
      electionClosesAt: formatTownTime(seat.electionClosesAt, dayMs),
      candidates,
      totalBallots: Object.keys(seat.ballots ?? {}).length,
      myVote: seat.ballots?.[actorId]?.candidateId ?? null,
    };
  });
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
    .map((kase) =>
      buildCaseJudgeDossier({
        state,
        manifest: input.manifest,
        policies: input.policies,
        kase,
        dayMs,
      }),
    );
  const townRules = readTownRulesState(w);
  const proposalsRaw = gov?.authority.proposals ?? {};
  const proposals = Object.values(proposalsRaw)
    .filter((prop) => {
      if (args.scope === 'open' && prop.status !== 'voting') return false;
      if (args.scope === 'mine' && prop.authorId !== actorId) return false;
      if (args.target !== undefined && prop.id !== args.target) return false;
      return true;
    })
    .map((prop) => {
      const votes = prop.votes ?? {};
      const counts = { yes: 0, no: 0, abstain: 0 };
      for (const v of Object.values(votes)) {
        if (v.choice === 'yes' || v.choice === 'no' || v.choice === 'abstain')
          counts[v.choice] += 1;
      }
      return {
        id: prop.id,
        revision: prop.revision,
        proposerId: prop.authorId,
        text: prop.text,
        status: prop.status,
        votes,
        counts,
        closesAt: formatTownTime(prop.closesAt, dayMs),
      };
    });

  const payOffice = gov?.authority.offices?.offices.find((o) => o.actions.includes('pay'));
  const payChecks =
    gov?.authority.offices === undefined ? undefined : officeChecksOf(gov.authority.offices.policy);
  const treasuryCents = w.treasury ?? 0;
  const dailyCapCents =
    payChecks === undefined
      ? undefined
      : Math.floor(payChecks.maxDailyPayShare * Math.max(0, treasuryCents));
  const paidTodayCents =
    gov?.authority.offices === undefined || payOffice === undefined
      ? 0
      : officePaidWithinDay(gov.authority.offices, payOffice.id, w.clock.now) +
        publicInfraSpentWithinDay(w, w.clock.now, gov.authority.offices.policy.dayMs);
  const publicSpend =
    gov?.authority.grant.payments !== undefined && payOffice !== undefined
      ? {
          enabled: true,
          mode: 'office-pay' as const,
          officeId: payOffice.id,
          treasuryBalanceYuan: centsToYuan(treasuryCents),
          ...(dailyCapCents === undefined
            ? {}
            : {
                dailyPayShare: payChecks!.maxDailyPayShare,
                dailyCapYuan: centsToYuan(dailyCapCents),
                paidTodayYuan: centsToYuan(paidTodayCents),
                remainingCapYuan: centsToYuan(Math.max(0, dailyCapCents - paidTodayCents)),
              }),
          usage:
            'civic_governance(action="public_spend", bill_or_target_id="<受助居民或企业ID>", amount_yuan=<元>, text="临时困难救济/拨款用途")',
        }
      : undefined;
  const relief =
    w.publicRelief === undefined
      ? undefined
      : {
          revision: w.publicRelief.current.revision,
          axis: w.publicRelief.current.terms.axis,
          below: w.publicRelief.current.terms.below,
          amountYuan: centsToYuan(w.publicRelief.current.terms.amount),
          paidCount: w.publicRelief.paid,
          lapsedCount: w.publicRelief.lapsed,
        };

  const proposalActionKinds = [
    {
      kind: 'remove-officer',
      use: 'civic_governance(action="petition_remove", bill_or_target_id="<holderId>", text="理由")',
    },
    {
      kind: 'invalidate-decision',
      use: 'civic_governance(action="petition_overturn", bill_or_target_id="<proposalId>", text="理由")',
    },
    {
      kind: 'pay',
      use:
        publicSpend === undefined
          ? '需要完整结构化 action（kind:"pay", source, recipient, amount, purpose）。'
          : publicSpend.usage,
    },
    {
      kind: 'set-tax / set-budget / set-subsidy / set-relief / set-transit / set-services',
      note: '需要完整结构化 action（含 kind、expectedRevision 与 terms）；当前简洁 gov.propose 接口不接收自由文本自动生成税率或预算条款。',
    },
  ];

  return {
    topic: 'gov',
    asOf: formatTownTime(w.clock.now, dayMs),
    treasuryYuan: centsToYuan(treasuryCents),
    treasuryBalanceYuan: centsToYuan(treasuryCents),
    ...(publicSpend === undefined ? {} : { publicSpend }),
    ...(relief === undefined ? {} : { relief }),
    offices,
    proposals,
    proposalActionKinds,
    cases,
    dishonestRegistry: buildPublicDishonestRegistry(state, input.manifest),
    rules: townRules === undefined ? [] : Object.values(townRules.rules),
    infrastructureProjects: buildInfrastructureProjectsView(state, input.manifest, actorId),
    outsideWorld: outsideWorldGovView(state, input.manifest),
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
  const bankMortgage = buildBankMortgageView({
    state,
    manifest: input.manifest,
    policies: input.policies,
    actorId,
  });
  const creditRecord = computeActorCreditFacts(state, actorId);
  const counterpartyCreditRecord =
    args.target !== undefined && args.target !== actorId && w.agents[args.target] !== undefined
      ? computeActorCreditFacts(state, args.target)
      : undefined;
  return {
    topic: 'bank',
    asOf: formatTownTime(w.clock.now, dayMs),
    myCashYuan: centsToYuan(w.agents[actorId]?.balance ?? 0),
    creditRecord,
    unsecuredLoanBlockedByJudgmentDebt: creditRecord.hasDishonestRecord,
    ...(counterpartyCreditRecord === undefined ? {} : { counterpartyCreditRecord }),
    townBank:
      publicBank === undefined
        ? null
        : {
            depositDailyRate: publicBank.terms.depositDailyInterestRate,
            loanDailyRate: publicBank.terms.loanDailyInterestRate,
            myDepositYuan: centsToYuan(myDeposit),
            myLoanYuan: bankMortgage.myLoanYuan,
            maxLoanYuan: bankMortgage.maxLoanYuan,
            reserveAvailableYuan: bankMortgage.reserveAvailableYuan,
            loans: bankMortgage.loans,
          },
    mortgagePlans: bankMortgage.mortgagePlans,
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
    .map((a) => {
      const counterpartyId = a.proposerId === actorId ? a.counterpartyId : a.proposerId;
      const cpCredit =
        state.world.agents[counterpartyId] === undefined
          ? undefined
          : computeActorCreditFacts(state, counterpartyId);
      return {
        id: a.id,
        status: a.status,
        from: a.proposerId,
        fromName: residentNameOf(state, a.proposerId),
        to: a.counterpartyId,
        toName: residentNameOf(state, a.counterpartyId),
        text: a.text,
        proposedAt: formatTownTime(a.proposedAt, dayMs),
        ...(cpCredit === undefined
          ? {}
          : {
              counterpartyCreditRecord: {
                onTimeFulfilledCount: cpCredit.onTimeFulfilledCount,
                defaultedCount: cpCredit.defaultedCount,
                courtLostCount: cpCredit.courtLostCount,
                unpaidJudgmentDebtYuan: cpCredit.unpaidJudgmentDebtYuan,
                totalOutstandingDebtYuan: cpCredit.totalOutstandingDebtYuan,
                hasDishonestRecord: cpCredit.hasDishonestRecord,
              },
            }),
      };
    });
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
  const myFirmIds = new Set(
    Object.values(state.world.enterprises)
      .filter((e) => isEnterpriseOwnerOrManager(e, actorId))
      .map((e) => e.enterpriseId),
  );
  const supplyContracts = Object.values(readStandingSupplyContracts(state.world))
    .filter((sc) => {
      if (args.scope === 'mine' || args.scope === 'open') {
        const involvesMe =
          sc.sellerActorId === actorId ||
          sc.buyerActorId === actorId ||
          myFirmIds.has(sc.sellerEnterpriseId) ||
          myFirmIds.has(sc.buyerEnterpriseId);
        if (!involvesMe) return false;
      }
      if (args.scope === 'open' && sc.status !== 'proposed' && sc.status !== 'active') return false;
      if (
        args.target !== undefined &&
        sc.contractId !== args.target &&
        sc.agreementId !== args.target
      )
        return false;
      return true;
    })
    .sort((a, b) => a.contractId.localeCompare(b.contractId, 'en'))
    .map((sc) => ({
      contractId: sc.contractId,
      agreementId: sc.agreementId ?? null,
      status: sc.status,
      sellerEnterpriseId: sc.sellerEnterpriseId,
      buyerEnterpriseId: sc.buyerEnterpriseId,
      commodity: sc.commodity,
      quantityPerCycle: sc.quantityPerCycle,
      unitPriceYuan: centsToYuan(sc.unitPriceCents),
      everyDays: Math.round((sc.everyMs / dayMs) * 100) / 100,
      nextDueAt: formatTownTime(sc.nextDueAt, dayMs),
      completedCycles: sc.completedCycles,
      defaultedCycles: sc.defaultedCycles,
      remainingCycles: sc.remainingCycles ?? null,
      lastAlertReason: sc.lastAlertReason ?? null,
    }));
  return {
    topic: 'agreements',
    asOf: formatTownTime(state.world.clock.now, dayMs),
    agreements,
    obligations,
    ...(supplyContracts.length === 0 ? {} : { supplyContracts }),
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
  const { state, manifest, actorId } = input;
  const dayMs = dayMsOf(input.policies);
  const info = state.information;
  const reputationIndex = buildSellerReputationIndex(state, manifest, actorId, input.policies);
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
    recentPromos: reputationIndex.hotPromosAndMovers.recentPromos,
    merchantHighlights: reputationIndex.merchantHighlights,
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
    .map((a) => {
      const credit = computeActorCreditFacts(state, a.agentId);
      return {
        id: a.agentId,
        name: residentNameOf(state, a.agentId, input.manifest),
        placeId: a.locationId ?? null,
        placeName: placeNameOf(state, a.locationId ?? undefined),
        here: me?.locationId !== undefined && a.locationId === me.locationId,
        walkMin: walkMinOf(c, a.locationId ?? undefined) ?? null,
        job: a.job ?? null,
        deceased: state.residents[a.agentId]?.deceased !== undefined,
        creditRecord: {
          onTimeFulfilledCount: credit.onTimeFulfilledCount,
          defaultedCount: credit.defaultedCount,
          courtLostCount: credit.courtLostCount,
          unpaidJudgmentDebtYuan: credit.unpaidJudgmentDebtYuan,
          totalOutstandingDebtYuan: credit.totalOutstandingDebtYuan,
          hasDishonestRecord: credit.hasDishonestRecord,
        },
      };
    });
  const dishonestRegistry = buildPublicDishonestRegistry(state, input.manifest);
  return {
    topic: 'people',
    asOf: formatTownTime(w.clock.now, dayMsOf(input.policies)),
    total: people.length,
    people,
    ...(dishonestRegistry.length === 0 ? {} : { dishonestRegistry }),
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
    infrastructureProjects: buildInfrastructureProjectsView(state, input.manifest, actorId),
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
  const onlineCapacity = legalCapacityOf(state, actorId);
  const deliveryGigs = buildDeliveryGigs({
    state,
    manifest,
    actorId,
    ...(args.target === undefined ? {} : { target: args.target }),
    ...(args.place === undefined ? {} : { place: args.place }),
    mineOnly: args.scope === 'mine',
    canDeliver: onlineCapacity === 'full' || onlineCapacity === 'everyday-and-work',
    canPickup: onlineCapacity !== 'none',
  });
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
    deliveryGigs,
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
  const household = buildHouseholdLedgerSection({
    state,
    manifest: input.manifest,
    policies: input.policies,
    actorId,
  });
  return {
    topic: 'ledger',
    asOf: formatTownTime(w.clock.now, dayMs),
    myBalanceYuan,
    myFirms,
    household,
    treasuryYuan: centsToYuan(w.treasury ?? 0),
    entries,
  };
}
