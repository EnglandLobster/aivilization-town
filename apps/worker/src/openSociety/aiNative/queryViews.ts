/**
 * The 15 tables of `query_table`.
 *
 * Every topic returns a complete compact structured table in human units (Yuan numbers,
 * `"第 N 天 HH:MM"` timestamps, real stable IDs, walk minutes). There is NO 7/10/20-row cap, NO
 * 2,850-character cap, and NO `[handle]` anywhere in the output.
 *
 * Pure read model: reuses `sourcing.ts` and `travelFacts.ts` directly without mutating state.
 */
import { partyIdsFor } from '../agreements/agreementPolicy';
import { agreementParties, isBetweenSeveral } from '@aivilization/agreements';
import { attended, termsText, waitingForText } from '../agreements/agreementViews';
import { practiceText, tradesText } from '../workPractice';
import { useRightIsLive } from '@aivilization/services';
import {
  activeDelegatedManagerIds,
  activePayrollReserveCents,
  earnedPayrollArrears,
  enterpriseMayOperate,
  isDelegatedManager,
  isEnterpriseOwnerOrManager,
  maxDividendCashCents,
  hiredAs,
  netOpenJobSlots,
  unpaidEarnedCents,
} from '@aivilization/enterprise';
import { officeChecksOf, officePaidWithinDay } from '@aivilization/governance';
import { canReadSpace } from '@aivilization/information';
import { landAuctionAsk, parcelRightHolder, workLeftMs } from '@aivilization/premises';
import {
  mayVote,
  firmRecipeUnitsInStock,
  interTownV2BoardView,
  interTownV2ContractsView,
  landAuctionSettings,
  maxAvailableLaborSeconds,
  onlineOrderPhase,
  freeToHandOver,
  outworkFareShort,
  outworkPhaseEtaAt,
  propertyRegistryOf,
  serviceStateOf,
  publicInfraAddedCapacityOf,
  publicInfraSpentWithinDay,
  readCivMigration,
  readEnterpriseDelegatedAuditFor,
  readInterTownTradeState,
  marketCalendarScheduleOf,
  marketDayFactsAt,
  publicPostPlaces,
  publicPostVacancies,
  readMarketDayState,
  readOnlineTrade,
  readOutworkByAgent,
  readStateOwnedState,
  readW4BankingState,
  resolveEnterpriseTradingPlaceId,
  builtPlaces,
  hasActiveFormalEmployment,
  siteHands,
  siteOwner,
  enterpriseWorkRoom,
  firmAt,
  listedParcels,
  vacantShopfronts,
  workRoomAt,
  unplacedStartupFallbackPlace,
  utilityNetworkLedgerOf,
  w3PropertyStateOf,
  wasteStockLedgerOf,
  type WorldCommandPolicies,
  type WorldProjection,
  productRecordOf,
} from '@aivilization/world';
import { madeGoodFacts, recipesKnownTo } from '../industry/ownRecipes';
import { portDepthRemaining } from '@aivilization/economy';
import { ageDaysOf, legalCapacityOf } from '../lifeCourse/legalCapacity';
import { ledgerMoneyEntries } from '../ledger/ledger';
import { buildDeliveryGigs, buildFreightSupplyView } from '../logistics/view';
import { outsideWorldGovView, outsideWorldMarketView } from '../outsideNode';
import { buildInfrastructureProjectsView, holdsPayOffice } from '../publicInfra';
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
import { buildNeeds, goingDailyWageCents, materialOffers } from '../property/buildCost';
import { officeHolder } from '../property/context';
import { outsidePoolForCommodity, portQuote } from './sourcing';
import { travelMinutesFrom } from './travelFacts';
import { onTheWay, presentAtPlace } from '../nearby/nearbyIndex';
import { homesWithRoom } from '../newcomers/townOpenings';
import { seenAs } from '../household/family';
import { publicPostDecision, recruitmentCycleNow } from '../publicPostDecision';
import { restockHint } from './restockHint';
import { votingFactsOf } from '../newcomers/votingStandings';
import type { QueryContext } from './queryContext';
import type { OpenSocietyState } from '../types';
import type { ToolArgs } from './toolContract';
import { publicPolicies } from './publicPolicies';
import {
  aiOk,
  centsToYuan,
  DAY_MS_DEFAULT,
  formatTownTime,
  placeNameOf,
  residentNameOf,
  type AiToolResult,
} from './selfHeal';
import {
  canContributeEnterpriseInventory,
  liveOfferAvailable,
  type ToolInput,
} from './executors/shared';

type AiQueryArgs = ToolArgs<'query_table'> &
  Required<Pick<ToolArgs<'query_table'>, 'side' | 'scope'>>;
type AiQueryInput = QueryContext;

const dayMsOf = (policies: WorldCommandPolicies): number =>
  policies.calendar?.dayLengthMs ?? DAY_MS_DEFAULT;

const walkMinOf = (c: QueryContext, placeId: string | undefined): number | undefined => {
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

/** Reads one table whole; showing the messages table marks what it shows as read. */
export function runQueryTable(input: ToolInput<'query_table'>): AiToolResult {
  const args: AiQueryArgs = { side: 'all', scope: 'all', ...input.args };
  const data = queryTopic(input, args);
  if (args.topic === 'messages') markShownMessagesRead(input, data);
  return aiOk(data);
}

function markShownMessagesRead(input: ToolInput<'query_table'>, data: unknown): void {
  const unread = new Set(input.state.residents[input.actorId]?.unreadMessageIds ?? []);
  const shown = (data as ReturnType<typeof queryMessages>).direct;
  const messageIds = shown
    .filter((message) => message.to === input.actorId && unread.has(message.id))
    .map((message) => message.id);
  if (messageIds.length > 0)
    input.hooks.onMarkMessagesRead({
      actorId: input.actorId,
      messageIds,
      requestId: input.requestId,
    });
}

function queryTopic(input: AiQueryInput, args: AiQueryArgs): unknown {
  switch (args.topic) {
    case 'market':
      return queryMarket(input, args);
    case 'jobs':
      return queryJobs(input, args);
    case 'business':
      return queryBusiness(input, args);
    case 'property':
      return queryProperty(input, args);
    case 'gov':
      return queryGov(input, args);
    case 'bank':
      return queryBank(input, args);
    case 'agreements':
      return queryAgreements(input, args);
    case 'messages':
      return queryMessages(input, args);
    case 'board':
      return queryBoard(input, args);
    case 'people':
      return queryPeople(input, args);
    case 'places':
      return queryPlaces(input, args);
    case 'utilities':
      return queryUtilities(input, args);
    case 'online':
      return queryOnline(input, args);
    case 'calendar':
      return queryCalendar(input);
    case 'ledger':
      return queryLedger(input, args);
  }
}

/** Build compact actionable order views with in-person handover locations and counterparty hints. */
function openOrderRowsFor(
  input: AiQueryInput,
  options?: { readonly target?: string; readonly enterpriseId?: string },
): Record<string, unknown>[] {
  const { state, actorId, manifest } = input;
  const c = input;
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
      const isBuyer = o.buyerId === actorId || actsFor(o.buyerAccount?.id);
      const isSeller = o.sellerId === actorId || actsFor(o.sellerAccount?.id);
      if (!isBuyer && !isSeller) return false;
      if (options?.enterpriseId !== undefined) {
        return (
          o.buyerAccount?.id === options.enterpriseId ||
          o.sellerAccount?.id === options.enterpriseId
        );
      }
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
      // Only a paid order is still to be handed over; what the others wait for is said instead.
      const handoverHint =
        o.status === 'delivered'
          ? isSeller
            ? '货已交出，等买家确认收货，钱就到卖家账上。'
            : `货已交到，没问题就确认收货：fulfill_order(action="confirm_receipt", order_id="${o.id}")。`
          : o.status === 'shipped'
            ? '包裹已寄出，等送到或去取件。'
            : o.status !== 'paid'
              ? '还没有付款，现在不能交货。'
              : isInPerson
                ? colocated
                  ? !freeToHandOver(w, actorId) || !freeToHandOver(w, counterpartyId)
                    ? `双方都在 ${placeNameOf(state, actorPlaceId)}，但有一方手头还忙着，忙完才能交货。`
                    : `双方已在 ${placeNameOf(state, actorPlaceId)} 碰头，可${isSeller ? `调用 fulfill_order(action="deliver", order_id="${o.id}")` : '等待卖家交货'}。`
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
  const c = input;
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
      args.filter !== undefined &&
      !matchesText(offer.commodity, args.filter) &&
      offer.id !== args.filter
    )
      continue;
    if (!matchesPlace(state, offer.placeId, args.place_id)) continue;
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
        : residentNameOf(state, offer.sellerId, input.manifest);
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
      ...madeGoodFacts(w, input.policies, offer.commodity),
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
      args.filter !== undefined ? [args.filter] : (portTerms?.goods ?? []).map((g) => g.commodity);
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
        if (args.filter !== undefined && !matchesText(good.commodity, args.filter)) continue;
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
        if (args.filter !== undefined && !matchesText(commodity, args.filter)) continue;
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
          args.filter !== undefined &&
          !matchesText(offer.commodity, args.filter) &&
          offer.offerId !== args.filter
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
          (args.filter === undefined ||
            matchesText(rec.offer.commodity, args.filter) ||
            rec.offer.offerId === args.filter),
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
    ...(args.filter === undefined ? {} : { target: args.filter }),
  });
  const freightSupply =
    !mineOnly &&
    (args.filter === undefined || matchesText('运输服务 货运 搬运 logistics', args.filter))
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
          ...(args.filter === undefined ? {} : { target: args.filter }),
          ...(args.place_id === undefined ? {} : { place: args.place_id }),
        });
  const { bundles, prepaidCards } =
    sideFilter === 'buy'
      ? { bundles: [], prepaidCards: [] }
      : buildBundleAndCardViews({
          state,
          manifest,
          policies: input.policies,
          actorId,
          ...(args.filter === undefined ? {} : { target: args.filter }),
        });

  return {
    topic: 'market',
    ...(args.filter === undefined ? {} : { commodity: args.filter }),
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
  const c = input;
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const me = w.agents[actorId];
  const publicPosts: Record<string, unknown>[] = [];
  const enterpriseJobs: Record<string, unknown>[] = [];

  const labor = w.publicLabor?.configuration;
  const decision = publicPostDecision(w, recruitmentCycleNow(w), dayMs);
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
    for (const [occ, wage] of Object.entries(labor.occupationWages)) {
      const places = publicPostPlaces(labor, occ);
      if (args.filter !== undefined && !matchesText(occ, args.filter)) continue;
      if (args.place_id !== undefined && !places.some((p) => matchesPlace(state, p, args.place_id)))
        continue;
      const open = publicPostVacancies(w, occ);
      // Full posts are left out while browsing, so nobody applies in vain.
      if (args.filter === undefined && open !== undefined && open <= 0) continue;
      const eligibility = eligibilityForOccupation(occ);
      // So are posts this resident may not hold (heavy work for minors).
      if (args.scope === 'open' && args.filter === undefined && !eligibility.eligible) continue;
      publicPosts.push({
        publicPost: occ,
        // Paid for this many hours of work (the pay policy's reference shift).
        wageYuan: centsToYuan(wage),
        forHours: labor.pay.referenceSeconds / 3600,
        seats: labor.occupationSeats?.[occ] ?? null,
        open: open ?? null,
        ...(decision === undefined ? {} : { decidedAt: decision.at, decidedHow: decision.how }),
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

  for (const firm of Object.values(w.enterprises).sort((a, b) =>
    a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
  )) {
    if (firm.status !== 'active') continue;
    const isEmployee = (firm.employeeAgentIds as readonly string[]).includes(actorId);
    const isOwner = firm.ownerAgentId === actorId;
    const isMine = isOwner || isEmployee;
    if (args.scope === 'mine' && !isMine) continue;
    if (
      args.filter !== undefined &&
      !matchesText(firm.name, args.filter) &&
      !matchesText(firm.enterpriseId, args.filter) &&
      !matchesText(firm.industryTag, args.filter)
    )
      continue;
    if (!matchesPlace(state, firm.placeId, args.place_id)) continue;
    const posting = firm.jobPosting;
    const openSlots = netOpenJobSlots(firm);
    // Only show genuinely joinable positions (`netOpenJobSlots`)
    // unless inspecting own firm or querying a specific target explicitly.
    if (openSlots <= 0 && !isMine && (args.scope !== 'all' || args.filter === undefined)) continue;
    if (openSlots > 0 || isMine || args.scope === 'all') {
      const eligibility = eligibilityForOccupation(firm.occupationName);
      // Hide ineligible jobs (e.g. heavy work for minors) during open browsing so residents see
      // only jobs they can actually apply to; explicit target/all queries still show the reason.
      if (!isMine && args.scope === 'open' && args.filter === undefined && !eligibility.eligible) {
        continue;
      }
      const fallbackPlaceId = unplacedStartupFallbackPlace(w, firm.enterpriseId);
      enterpriseJobs.push({
        enterpriseId: firm.enterpriseId,
        enterpriseName: firm.name,
        industryTag: firm.industryTag ?? null,
        ownerId: firm.ownerAgentId,
        placeId: firm.placeId ?? null,
        placeName: firm.placeId === undefined ? '没有铺面' : placeNameOf(state, firm.placeId),
        walkMin: walkMinOf(c, firm.placeId) ?? null,
        ...(fallbackPlaceId === undefined
          ? {}
          : {
              effectiveWorkplaceId: fallbackPlaceId,
              effectiveWorkplaceName: placeNameOf(state, fallbackPlaceId),
            }),
        openSlots,
        job: hiredAs(firm),
        wageOfferYuan: centsToYuan(posting?.wageOffer ?? 0),
        employeeCount: firm.employeeAgentIds.length,
        workplaceHolds: enterpriseWorkRoom(w, firm) ?? null,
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
    (args.scope === 'open' && args.filter === undefined && !canOutwork)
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
                ? `你正在外地打工，离镇期间不能申请镇内岗位；${(outworkFareShort(w, actorId)?.toReturn ?? 0) === 0 ? '提前回镇可调 outwork_trip(action="return")，或' : '提前回镇的路费还不够，'}用 wait_until 等期满。`
                : '你正在外出务工往返途中，暂不能申请镇内岗位；请用 wait_until 等待抵达。',
        };

  const canDeliverGigs = actorCapacity === 'full' || actorCapacity === 'everyday-and-work';
  const canPickupParcels = actorCapacity !== 'none';
  const isOpenBrowse = args.scope === 'open' && args.filter === undefined;
  const deliveryGigs = buildDeliveryGigs({
    state,
    manifest: input.manifest,
    actorId,
    ...(args.filter === undefined ? {} : { target: args.filter }),
    ...(args.place_id === undefined ? {} : { place: args.place_id }),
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
    myPractice: tradesText(w, input.manifest.townDefinition, actorId),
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
  const c = input;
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
        args.filter !== undefined &&
        e.enterpriseId !== args.filter &&
        !matchesText(e.name, args.filter) &&
        !matchesText(e.industryTag, args.filter)
      )
        return false;
      if (!matchesPlace(state, e.placeId, args.place_id)) return false;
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
        firm.productionRecipeId !== undefined &&
        activeRecipe === undefined &&
        productRecordOf(w, firm.productionRecipeId) === undefined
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
        firm.status === 'active' &&
        canContributeEnterpriseInventory(w, firm, actorId) &&
        recipeShortages.length > 0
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
                actorName: residentNameOf(state, c.actorId, input.manifest),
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
        actorName: residentNameOf(state, entry.actorId, input.manifest),
        action: entry.action,
        detail: entry.detail,
      }));
      return {
        enterpriseId: firm.enterpriseId,
        name: firm.name,
        status: firm.status,
        myRole,
        ownerId: firm.ownerAgentId,
        ownerName: residentNameOf(state, firm.ownerAgentId, input.manifest),
        ...(activeManagerIds.length === 0
          ? {}
          : {
              managers: activeManagerIds.map((id) => ({
                id,
                name: residentNameOf(state, id, input.manifest),
              })),
            }),
        ...(firm.operatingPolicy?.pieceBonusPerBatchCents === undefined
          ? {}
          : { pieceBonusYuan: centsToYuan(firm.operatingPolicy.pieceBonusPerBatchCents) }),
        ...(delegatedAudit.length === 0 ? {} : { delegatedAudit }),
        industryTag: firm.industryTag ?? null,
        placeId: firm.placeId ?? null,
        placeName: firm.placeId === undefined ? '没有铺面' : placeNameOf(state, firm.placeId),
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
        productionRecipeId:
          staleServiceRecipe === undefined ? (firm.productionRecipeId ?? null) : null,
        availableRecipes: availableRecipes.map((r) => ({
          recipeId: r.id,
          outputs: r.outputs,
          inputs: r.inputs,
          workMinutes: Math.max(1, Math.round(r.workMs / 60_000)),
        })),
        // How to run a firm is for whoever runs it.
        ...(firm.status !== 'active' || (myRole !== 'owner' && myRole !== 'manager')
          ? {}
          : staleServiceRecipe === undefined
            ? isUntaggedStartup && availableRecipes.length > 0
              ? {
                  productionNote:
                    '该初创企业尚未绑定行业；直接调用 manage_enterprise(action="set_line", firm_id="' +
                    firm.enterpriseId +
                    '", recipe_id="<配方ID>") 选定任意合法配方即可自动绑定对应行业并启用产线。',
                }
              : {}
            : {
                productionNote:
                  '零售和服务店没有配方：卖货用 set_shop_policy 定价上架，服务靠服务约定。',
              }),
        ...(firm.status === 'active' &&
        firm.operatingPolicy?.autoRestock === true &&
        recipeShortages.length > 0 &&
        (myRole === 'owner' || myRole === 'manager')
          ? {
              restockNote: `auto_restock 仅补齐 skus 中的零售柜台商品，不自动采购产线原料；产线缺料以企业名义采购：${restockHint(c, firm, recipeShortages[0]!.commodity, 10)}。也可以用 transfer_pay(to_account="enterprise:${firm.enterpriseId}", commodity="${recipeShortages[0]!.commodity}", quantity=<N>) 将随身原料补入仓。`,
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
          name: residentNameOf(state, id, input.manifest),
          wageYuan: centsToYuan(firm.employeeWageOffers?.[id] ?? firm.jobPosting?.wageOffer ?? 0),
          ...(firm.industryTag === undefined
            ? {}
            : {
                workedInTrade: practiceText(w, input.manifest.townDefinition, id, firm.industryTag),
              }),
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
    // Recipes are their holder's own business: asked for by what is mine.
    ...(args.scope === 'mine'
      ? {
          ownRecipes: recipesKnownTo(w, actorId)
            .filter((one) => matchesText(one.name, args.filter) || one.recipeId === args.filter)
            .map(({ registrantId, ...one }) => ({
              ...one,
              registeredBy: one.registered
                ? registrantId === actorId
                  ? '我'
                  : residentNameOf(state, registrantId, input.manifest)
                : '还没登记',
            })),
        }
      : {}),
  };
}

/* -------------------------------------------------------------------------- */
/* 4. property                                                                */
/* -------------------------------------------------------------------------- */

/** Somebody rents it, whole or a bed of it: it cannot be let as a shop now. */
const hasTenant = (w: WorldProjection, placeId: string): boolean =>
  Object.values(serviceStateOf(w).useRights).some(
    (right) => right.locationId === placeId && useRightIsLive(right, w.clock.now),
  );

/** Shops nobody is in: the town's, at their rent, and residents' buildings, by agreement. */
function shopsToLet(c: QueryContext) {
  const w = c.state.world;
  const row = (placeId: string) => ({
    placeId,
    placeName: placeNameOf(c.state, placeId),
    holds: workRoomAt(w, placeId) ?? null,
    // An inn has beds to let.
    beds: w.locations[placeId]?.kind === 'residence' ? w.locations[placeId]!.capacity : null,
    walkMin: walkMinOf(c, placeId) ?? null,
  });
  const built = builtPlaces(w).flatMap(({ parcelId, locationId }) => {
    const holderId = parcelRightHolder(propertyRegistryOf(w), parcelId, 'building-title');
    return holderId === undefined ||
      !w.locations[locationId]?.activityAffinities.includes('work') ||
      firmAt(w, locationId) !== undefined ||
      hasTenant(w, locationId)
      ? []
      : [
          {
            ...row(locationId),
            landlordId: holderId,
            landlordName: residentNameOf(c.state, holderId, c.manifest),
            monthlyRentYuan: null,
          },
        ];
  });
  return [
    ...built,
    ...vacantShopfronts(w, c.policies.shopfronts ?? []).map(({ placeId, rentPerPeriod }) => ({
      ...row(placeId),
      landlordId: 'public',
      landlordName: '镇上',
      monthlyRentYuan: centsToYuan(rentPerPeriod),
    })),
  ];
}

function queryProperty(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const p = w3PropertyStateOf(w);

  const grants = Object.values(p.landGrants ?? {})
    .filter((entry) => {
      if (args.scope === 'mine' && entry.granteeId !== actorId) return false;
      if (
        args.filter !== undefined &&
        !matchesText(entry.parcelId, args.filter) &&
        !matchesText(entry.grantId, args.filter)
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
        args.filter !== undefined &&
        !matchesText(entry.permitId, args.filter) &&
        !matchesText(entry.parcelId, args.filter)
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
        args.filter !== undefined &&
        !matchesText(entry.propertyId, args.filter) &&
        !matchesText(entry.parcelId, args.filter)
      )
        return false;
      return true;
    })
    .sort((a, b) => a.propertyId.localeCompare(b.propertyId, 'en'))
    .map((entry) => ({
      propertyId: entry.propertyId,
      parcelId: entry.parcelId,
      holderId: entry.holderId,
      holderName:
        w.enterprises[entry.holderId]?.name ??
        residentNameOf(state, entry.holderId, input.manifest),
      rightKind: entry.rightKind,
      liens: entry.liens.map((l) => ({
        lienId: l.lienId,
        holderId: l.holderId,
        securedAmountYuan: centsToYuan(l.amount),
      })),
    }));

  const openConstructions = Object.entries(p.construction?.open ?? {})
    .filter(([id, proj]) => {
      const builderId = w.enterprises[proj.enterpriseId]?.ownerAgentId;
      if (args.scope === 'mine' && siteOwner(w, proj) !== actorId && builderId !== actorId)
        return false;
      if (
        args.filter !== undefined &&
        !matchesText(id, args.filter) &&
        !matchesText(proj.parcelId, args.filter)
      )
        return false;
      return true;
    })
    .map(([id, proj]) => ({
      processId: id,
      parcelId: proj.parcelId,
      ownerId: siteOwner(w, proj),
      specId: proj.specId,
      floorAreaSqm: proj.floors.reduce((sum, f) => sum + f.areaM2, 0),
      status: 'under-construction',
      uses: [...new Set(proj.floors.map((f) => f.use))],
      startedAt: formatTownTime(proj.at, dayMs),
      placeId: proj.place.locationId,
      builderFirmId: proj.enterpriseId,
      builtPercent: Math.floor((proj.workedMs / proj.workMs) * 100),
      workHoursLeft: Math.round(workLeftMs(proj) / 3_600_000),
      handsNow: siteHands(w, proj).length,
      ...(proj.dueAt === undefined ? {} : { dueAt: formatTownTime(proj.dueAt, dayMs) }),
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
  const c = input;
  const approverId =
    landTerms === undefined ? undefined : officeHolder(w, landTerms.grantOfficeIds);
  const auctionCfg = landTerms === undefined ? undefined : landAuctionSettings(landTerms);
  const availableParcels =
    landTerms === undefined || auctionCfg === undefined
      ? []
      : listedParcels(w, landTerms)
          .filter((parcel) => grantedMap[parcel.parcelId] === undefined)
          .filter((parcel) => landTerms.methods.includes(parcel.method))
          .filter(
            (parcel) =>
              args.filter === undefined ||
              matchesText(parcel.parcelId, args.filter) ||
              matchesText(parcel.districtId, args.filter) ||
              matchesText(parcel.use, args.filter),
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
                    approverOfficeHolderName: residentNameOf(state, approverId, input.manifest),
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

  const specs = input.manifest.townDefinition?.w2?.builtStock?.specs ?? [];
  const buildSpecs = specs.map((spec) => ({
    specId: spec.specId,
    maxFloors: spec.maxFloors,
    maxFloorAreaM2: spec.maxFloorAreaM2,
    estimates: [40, 60, 100]
      .filter((sqm) => sqm >= minFloorAreaSqm - 1e-6 && sqm <= spec.maxFloorAreaM2 * spec.maxFloors)
      .map((areaSqm) => ({ areaSqm, ...buildNeeds(c, spec, areaSqm) })),
  }));
  const cents = (value: number | undefined) => (value === undefined ? null : centsToYuan(value));
  const buildMaterials = [...new Set(specs.flatMap((spec) => Object.keys(spec.materialCosts)))]
    .sort((a, b) => a.localeCompare(b, 'zh'))
    .map((good) => {
      const { commodity, townCents, townStock, portCents, portLeftToday } = materialOffers(c, good);
      return {
        commodity,
        townPriceYuan: cents(townCents),
        townStock,
        portPriceYuan: cents(portCents),
        portLeftToday: portLeftToday ?? null,
      };
    });
  /** Who could build it: people without a job here, and what those with one are paid. */
  const buildHands = {
    peopleWithoutJob: Object.keys(w.agents).filter(
      (id) => legalCapacityOf(state, id) === 'full' && !hasActiveFormalEmployment(w, id),
    ).length,
    goingDailyWageYuan: cents(goingDailyWageCents(w)),
  };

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
    homesWithRoom: homesWithRoom(state, input.manifest.townDefinition).map((home) => ({
      placeId: home.placeId,
      placeName: placeNameOf(state, home.placeId),
      holders: home.holderIds.map((id) => ({
        id,
        name: residentNameOf(state, id, input.manifest),
      })),
      freeBeds: home.beds,
      lastMonthlyRentYuan:
        home.lastMonthlyRentCents === undefined ? null : centsToYuan(home.lastMonthlyRentCents),
      lastRentFor: home.lastRentFor ?? null,
    })),
    myResidentialTier,
    mortgagePlans,
    availableParcels,
    heldUnbuiltParcels,
    buildSpecs,
    buildMaterials,
    buildHands,
    grants,
    permits,
    properties,
    openConstructions,
    ...(args.scope === 'mine' ? {} : { shopsToLet: shopsToLet(input) }),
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
      if (args.filter !== undefined && kase.id !== args.filter) return false;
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
  const proposalsRaw = gov?.authority.proposals ?? {};
  const proposals = Object.values(proposalsRaw)
    .filter((prop) => {
      if (args.scope === 'open' && prop.status !== 'voting') return false;
      if (args.scope === 'mine' && prop.authorId !== actorId) return false;
      if (args.filter !== undefined && prop.id !== args.filter) return false;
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
        billId: prop.id,
        proposerId: prop.authorId,
        text: prop.text,
        status: prop.status,
        yesCount: counts.yes,
        noCount: counts.no,
        abstainCount: counts.abstain,
        myVote: votes[actorId]?.choice ?? null,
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
          ...(dailyCapCents === undefined
            ? {}
            : {
                dailyPayShare: payChecks!.maxDailyPayShare,
                dailyCapYuan: centsToYuan(dailyCapCents),
                paidTodayYuan: centsToYuan(paidTodayCents),
                remainingCapYuan: centsToYuan(Math.max(0, dailyCapCents - paidTodayCents)),
              }),
          ...(holdsPayOffice(state, actorId)
            ? {
                usage:
                  'civic_governance(action="public_spend", to_account="<居民或企业ID>", amount_yuan=<元>, text="<用途>")',
              }
            : {}),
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

  // Somebody who moved here reads what their vote still waits for.
  const votingTerms = input.manifest.townDefinition?.w3?.votingQualification;
  const votingFacts = votingFactsOf(state, actorId, input.policies);
  const officeActs = Object.values(gov?.authority.offices?.acts ?? {})
    .sort((a, b) => b.at - a.at || b.id.localeCompare(a.id, 'en'))
    .slice(0, 10)
    .map((act) => ({
      decisionId: act.id,
      office: act.officeId,
      holderId: act.holderId,
      text: act.text ?? act.action.kind,
      status: act.status,
      effectiveAt: act.tookEffectAt ?? act.effectiveAt ?? act.at,
    }));
  const policies = publicPolicies(input).map(({ key, name, value, unit, allowed, changedBy }) => ({
    policyKey: key,
    name,
    value,
    unit,
    allowed,
    changedBy,
  }));

  return {
    topic: 'gov',
    asOf: formatTownTime(w.clock.now, dayMs),
    treasuryBalanceYuan: centsToYuan(treasuryCents),
    ...(publicSpend === undefined ? {} : { publicSpend }),
    ...(relief === undefined ? {} : { relief }),
    ...(votingFacts === undefined || votingTerms === undefined
      ? {}
      : {
          myVotingRight: {
            canVote: mayVote(w, actorId),
            daysHere: votingFacts.residentDays,
            daysHereNeeded: votingTerms.minimumResidentDays,
            daysEmployed: votingFacts.employedDays,
            daysEmployedNeeded: votingTerms.minimumEmployedDays,
            hasHome: votingFacts.hasHome,
            daysInArrears: votingFacts.arrearsDays,
            daysInArrearsAllowed: votingTerms.maximumArrearsDays,
          },
        }),
    offices,
    proposals,
    policies,
    officeActs,
    cases,
    dishonestRegistry: buildPublicDishonestRegistry(state, input.manifest),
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
        args.filter === undefined ||
        matchesText(b.bankId, args.filter) ||
        matchesText(b.name, args.filter),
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
    args.filter !== undefined && args.filter !== actorId && w.agents[args.filter] !== undefined
      ? computeActorCreditFacts(state, args.filter)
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
  const mine = partyIdsFor(state, actorId);
  const mineOrAll = (parties: readonly string[]) =>
    args.scope === 'mine' || args.scope === 'open' ? parties.some((id) => mine.includes(id)) : true;
  const agreements = Object.values(ag.agreements)
    .filter((a) => {
      if (!mineOrAll(agreementParties(a))) return false;
      if (args.scope === 'open' && a.status !== 'open' && a.status !== 'accepted') return false;
      if (args.filter !== undefined && a.id !== args.filter) return false;
      return true;
    })
    .sort((a, b) => b.proposedAt - a.proposedAt)
    .map((a) => {
      // One other's record says something about the deal; of several, each is read on their own.
      const counterpartyId = isBetweenSeveral(a)
        ? undefined
        : a.proposerId === actorId
          ? a.counterpartyIds[0]
          : a.proposerId;
      const cpCredit =
        counterpartyId === undefined || state.world.agents[counterpartyId] === undefined
          ? undefined
          : computeActorCreditFacts(state, counterpartyId);
      return {
        id: a.id,
        status: a.status === 'ended' ? '终止：一方已不在镇上' : a.status,
        from: a.proposerId,
        fromName: residentNameOf(state, a.proposerId, input.manifest),
        to: a.counterpartyIds.join('、'),
        toName: a.counterpartyIds.map((id) => residentNameOf(state, id, input.manifest)).join('、'),
        text: a.text,
        terms: termsText(state, input.manifest, input.policies, a, actorId),
        ...(isBetweenSeveral(a) && a.status === 'open'
          ? { waitingFor: waitingForText(state, input.manifest, a, actorId) }
          : {}),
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
      if (args.filter !== undefined && o.id !== args.filter && o.source.id !== args.filter)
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
          : o.content.kind === 'wages'
            ? {
                kind: 'wages',
                enterpriseId: o.content.enterpriseId,
                everyDays: o.content.everyMs / dayMs,
                until: formatTownTime(o.content.until, dayMs),
              }
            : o.content,
      ...(o.priceCents === undefined ? {} : { priceYuan: centsToYuan(o.priceCents) }),
      dueAt: formatTownTime(o.dueAt, dayMs),
      ...attended(state, input.manifest, o, actorId, dayMs),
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
        args.filter === undefined ||
        m.senderId === args.filter ||
        m.recipientId === args.filter ||
        matchesText(residentNameOf(state, m.senderId, input.manifest), args.filter) ||
        matchesText(residentNameOf(state, m.recipientId, input.manifest), args.filter),
    )
    .sort((a, b) => b.sentAt - a.sentAt)
    .map((m) => ({
      id: m.id,
      from: m.senderId,
      fromName: residentNameOf(state, m.senderId, input.manifest),
      to: m.recipientId,
      toName: residentNameOf(state, m.recipientId, input.manifest),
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
          authorName: residentNameOf(state, m.authorId, input.manifest),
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
      (s) => args.filter === undefined || s.id === args.filter || matchesText(s.title, args.filter),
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
        args.filter === undefined ||
        d.spaceId === args.filter ||
        d.id === args.filter ||
        matchesText(d.title, args.filter) ||
        matchesText(d.content, args.filter),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((d) => ({
      id: d.id,
      spaceId: d.spaceId,
      title: d.title ?? null,
      authorId: d.authorId,
      authorName: residentNameOf(state, d.authorId, input.manifest),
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
  const c = input;
  const w = state.world;
  const me = w.agents[actorId];
  const seen = seenAs(state, actorId);
  const hereWithMe = (id: string) =>
    typeof me?.locationId === 'string' && presentAtPlace(state, id, me.locationId);
  // Somebody on the way is listed where they are going, with the time they get there.
  const placeOf = (id: string) => onTheWay(state, id)?.to ?? w.agents[id]?.locationId ?? undefined;
  const people = Object.values(w.agents)
    .filter((a) => {
      if (args.scope === 'mine' && !hereWithMe(a.agentId)) return false;
      if (
        args.filter !== undefined &&
        a.agentId !== args.filter &&
        !matchesText(residentNameOf(state, a.agentId, input.manifest), args.filter) &&
        !matchesText(a.job ?? undefined, args.filter)
      )
        return false;
      if (!matchesPlace(state, placeOf(a.agentId), args.place_id)) return false;
      return true;
    })
    .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'))
    .map((a) => {
      const credit = computeActorCreditFacts(state, a.agentId);
      const trip = onTheWay(state, a.agentId);
      return {
        id: a.agentId,
        name: residentNameOf(state, a.agentId, input.manifest),
        ...(a.agentId === actorId || seen(a.agentId) === undefined
          ? {}
          : { seenAs: seen(a.agentId) }),
        placeId: placeOf(a.agentId) ?? null,
        placeName: placeNameOf(state, placeOf(a.agentId)),
        here: hereWithMe(a.agentId),
        ...(trip === undefined
          ? {}
          : { onTheWayUntil: formatTownTime(trip.arrivesAt, dayMsOf(input.policies)) }),
        walkMin: walkMinOf(c, placeOf(a.agentId)) ?? null,
        job: a.job ?? null,
        practised: tradesText(w, input.manifest.townDefinition, a.agentId),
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
  const c = input;
  const w = state.world;
  const places = Object.values(w.locations)
    .filter(
      (l) =>
        (args.filter === undefined ||
          matchesText(l.name, args.filter) ||
          matchesText(l.locationId, args.filter)) &&
        matchesPlace(state, l.locationId, args.place_id),
    )
    .sort((a, b) => a.locationId.localeCompare(b.locationId, 'en'))
    .map((l) => {
      const travel = travelMinutesFrom(c, l.locationId);
      const occupantCount = Object.values(w.agents).filter(
        (a) =>
          a.locationId === l.locationId &&
          w.transitByAgent?.[a.agentId] === undefined &&
          state.residents[a.agentId]?.gone === undefined,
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
    .filter((l) => args.filter === undefined || matchesText(l.commodity, args.filter))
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
        args.filter === undefined || o.id === args.filter || matchesText(o.commodity, args.filter),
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
    ...(args.filter === undefined ? {} : { target: args.filter }),
    ...(args.place_id === undefined ? {} : { place: args.place_id }),
    mineOnly: args.scope === 'mine',
    canDeliver: onlineCapacity === 'full' || onlineCapacity === 'everyday-and-work',
    canPickup: onlineCapacity !== 'none',
  });
  return {
    topic: 'online',
    asOf: formatTownTime(w.clock.now, dayMs),
    note: '能网购的商品在 query_table(topic="market") 里，channel 为 online；下单用 market_buy(item_or_offer_id="<商品名>", online=true)。',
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
  const now = w.clock.now;
  const schedule = marketCalendarScheduleOf(input.manifest.townDefinition, w);
  const facts = schedule === undefined ? undefined : marketDayFactsAt(schedule, now, dayMs);
  return {
    topic: 'calendar',
    asOf: formatTownTime(now, dayMs),
    ...(schedule === undefined || facts === undefined
      ? {}
      : {
          today: `第 ${facts.dayNumber} 天，${facts.solarDate}，农历${facts.lunarText}`,
          marketDays: `农历逢 ${schedule.rules.marketLunarDays.join('、')} 是集日`,
          isMarketDay: facts.isMarketDay,
          ...(facts.nextMarketDay === undefined
            ? {}
            : {
                nextMarketDay: `第 ${facts.nextMarketDay.dayNumber} 天（农历${facts.nextMarketDay.lunarText}）`,
              }),
          stallPlaces: facts.marketPlaces.map((id) => ({ id, name: placeNameOf(state, id) })),
          stallFeeYuan: centsToYuan(facts.stallFeeCents),
          openStalls: Object.values(readMarketDayState(w)?.stalls ?? {}).filter(
            (stall) => stall.openedAt <= now && now < stall.validUntil,
          ).length,
          ...(facts.festival.next === undefined
            ? {}
            : {
                nextFestival: `${facts.festival.next.name}，还有 ${facts.festival.next.daysUntil} 天`,
              }),
        }),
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
