/**
 * The `market` table.
 */
import { portDepthRemaining } from '@aivilization/economy';
import { isEnterpriseOwnerOrManager } from '@aivilization/enterprise';
import {
  interTownV2BoardView,
  interTownV2ContractsView,
  publicInfraAddedCapacityOf,
  readCivMigration,
  readInterTownTradeState,
} from '@aivilization/world';
import { madeGoodFacts } from '../../industry/ownRecipes';
import { buildFreightSupplyView } from '../../logistics/view';
import {
  buildBundleAndCardViews,
  buildCustomVenueRows,
  buildSellerReputationIndex,
  sellerReputationFor,
} from '../../marketReputation/view';
import { outsideWorldMarketView } from '../../outsideNode';
import {
  currentPortDepthUsage,
  outsidePortDisplayQuote,
  outsidePortSeedOf,
  outsidePortTermsOf,
} from '../../outsidePortCommands';
import { liveOfferAvailable } from '../executors/shared';
import { centsToYuan, formatTownTime, placeNameOf, residentNameOf } from '../selfHeal';
import { outsidePoolForCommodity, portQuote } from '../sourcing';
import { openOrderRowsFor } from './orders';
import {
  type AiQueryArgs,
  type AiQueryInput,
  dayMsOf,
  matchesPlace,
  matchesText,
  walkMinOf,
} from './shared';

export function queryMarket(input: AiQueryInput, args: AiQueryArgs) {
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
