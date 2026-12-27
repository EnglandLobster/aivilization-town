/**
 * The `market` table.
 */
import { goodByAnotherName } from '../goodsCover';
import { portQuote as portQuoteOf, type PortQuote } from '@aivilization/economy';
import { isEnterpriseOwnerOrManager } from '@aivilization/enterprise';
import {
  civTownText,
  countersNextDoor,
  hasActiveMarketStall,
  publicInfraAddedCapacityOf,
  readInterTownTradeState,
  roadLeftTodayKg,
  sellerOf,
} from '@aivilization/world';
import { isUnderWay, type Offer } from '@aivilization/commerce';
import { customOfLate, customRows } from '../../enterprise/firmWhy';
import { madeGoodFacts } from '../../industry/ownRecipes';
import { buildFreightSupplyView } from '../../logistics/view';
import {
  buildBundleAndCardViews,
  buildCustomVenueRows,
  buildSellerReputationIndex,
  sellerReputationFor,
} from '../../marketReputation/view';
import { outsidePortOf } from '../../outside';
import { boughtYesterday, sitesLookFor } from '../../settlement';
import { liveOfferAvailable } from '../executors/shared';
import { onTheWayRows } from '../onTheWay';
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
  // What the asker wants to do: buy, from whoever sells; or sell, to whoever buys.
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
  /** What whoever came by bought of it lately, and what kept others: the same as in a shop's books. */
  const passersByAt = (offer: Offer) => {
    const row = customRows(customOfLate(state, sellerOf(offer))).find(
      ({ commodity }) => commodity === offer.commodity,
    );
    if (row === undefined) return {};
    const { commodity: _same, ...said } = row;
    void _same;
    return said;
  };
  const sellerNameOf = (offer: Offer): string =>
    offer.sellerAccount?.kind === 'enterprise'
      ? (w.enterprises[offer.sellerAccount.id]?.name ?? offer.sellerAccount.id)
      : residentNameOf(state, offer.sellerId, input.manifest);
  // A good by its name or its offer; where there is none of that name, whoever is called so.
  const isAskedFor = (offer: Offer) =>
    args.filter === undefined ||
    matchesText(offer.commodity, args.filter) ||
    offer.id === args.filter;
  const isOfSeller = (offer: Offer) =>
    matchesText(
      `${sellerNameOf(offer)} ${offer.sellerId} ${offer.sellerAccount?.id ?? ''}`,
      args.filter,
    );
  const asked = offers.some((offer) => offer.active && isAskedFor(offer)) ? isAskedFor : isOfSeller;
  for (const offer of offers) {
    if (!offer.active || !asked(offer)) continue;
    if (!matchesPlace(state, offer.placeId, args.place_id)) continue;
    const isMine =
      offer.sellerId === actorId ||
      (offer.sellerAccount?.kind === 'enterprise' &&
        (() => {
          const ent = w.enterprises[offer.sellerAccount.id];
          return ent !== undefined && isEnterpriseOwnerOrManager(ent, actorId);
        })());
    if (mineOnly && !isMine) continue;
    if (sideFilter === 'sell') continue;
    const channel =
      offer.counter === true
        ? 'counter'
        : offer.placeId !== undefined &&
            (offer.sellerAccount?.kind === 'enterprise' ||
              hasActiveMarketStall(w, offer.sellerId, offer.placeId, now))
          ? 'stall'
          : 'secondhand';
    const sellerId =
      offer.sellerAccount?.kind === 'enterprise'
        ? `enterprise:${offer.sellerAccount.id}`
        : offer.sellerId;
    const sellerName = sellerNameOf(offer);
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
      ...(mineOnly
        ? { availableNow: available, maxQuantity: offer.maxQuantity, ...passersByAt(offer) }
        : {}),
      isMine,
      reputation: sellerReputationFor(reputationIndex, sellerId),
    });
  }

  // Online import quotes (when online-trade-v1 enabled and not mineOnly).
  const onlineTerms = manifest.townDefinition?.gen2?.onlineTrade;
  if (!mineOnly && onlineTerms !== undefined && sideFilter !== 'sell') {
    const port = outsidePortOf(state, manifest);
    if (port !== undefined) {
      const commodities =
        args.filter !== undefined ? [args.filter] : port.terms.goods.map((g) => g.commodity);
      for (const commodity of commodities) {
        const quote = portQuoteOf(port, commodity, 'import', w.clock.now);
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
    const port = outsidePortOf(state, manifest);
    if (port !== undefined) {
      const row = (quote: PortQuote | undefined, side: 'buy_from_port' | 'sell_to_port') => {
        if (quote === undefined) return;
        const unitPriceYuan = centsToYuan(quote.unitPrice);
        const usualYuan = centsToYuan(quote.usualUnitPrice);
        rows.push({
          channel: 'port',
          commodity: quote.commodity,
          side,
          unitPriceYuan,
          ...(usualYuan === unitPriceYuan ? {} : { usualYuan }),
          remainingToday: Math.floor(quote.remaining),
          ...(quote.collected === undefined
            ? {}
            : {
                collectedBy: quote.collected.label,
                until: formatTownTime(quote.collected.until, dayMs),
              }),
        });
      };
      for (const { commodity } of port.terms.goods) {
        if (args.filter !== undefined && !matchesText(commodity, args.filter)) continue;
        if (sideFilter !== 'sell')
          row(portQuoteOf(port, commodity, 'import', w.clock.now), 'buy_from_port');
        if (sideFilter !== 'buy')
          row(portQuoteOf(port, commodity, 'export', w.clock.now), 'sell_to_port');
      }
    } else {
      const commodities = [...new Set(Object.values(w.marketPools).map((p) => p.commodity))].sort(
        (a, b) => a.localeCompare(b, 'zh'),
      );
      for (const commodity of commodities) {
        if (args.filter !== undefined && !matchesText(commodity, args.filter)) continue;
        const pool = outsidePoolForCommodity(c, commodity);
        if (pool === undefined) continue;
        if (sideFilter === 'all' || sideFilter === 'buy') {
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
        if (sideFilter === 'all' || sideFilter === 'sell') {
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

  // The counters of the other towns, as they last wrote, each with what it costs landed here.
  const definition = manifest.townDefinition;
  const elsewhere = readInterTownTradeState(w);
  const nextDoor =
    definition === undefined || mineOnly || args.place_id !== undefined
      ? []
      : countersNextDoor({ projection: w, definition }).filter(
          ({ id, counter }) =>
            args.filter === undefined ||
            matchesText(counter.commodity, args.filter) ||
            id === args.filter,
        );
  if (sideFilter !== 'sell')
    for (const { id, town, counter, left, quote } of nextDoor) {
      const one = quote(1);
      rows.push({
        channel: 'neighbour',
        offerId: id,
        commodity: counter.commodity,
        sellerId:
          counter.enterpriseId === undefined
            ? counter.sellerId
            : `enterprise:${counter.enterpriseId}`,
        sellerName: counter.sellerName,
        town: civTownText(w, town),
        side: 'sell',
        unitPriceYuan: centsToYuan(counter.unitPriceCents),
        freightYuan: centsToYuan(one.freightCents),
        landedYuan: centsToYuan(one.totalCents),
        arrivesAt: formatTownTime(one.arrivesAt, dayMs),
        available: left,
        ...madeGoodFacts(w, input.policies, counter.commodity),
        isMine: false,
      });
    }
  // Whoever wants to sell a good reads what the others ask for it, here and next door.
  const othersAsk =
    sideFilter !== 'sell' || args.filter === undefined || mineOnly
      ? []
      : [
          ...offers
            .filter(
              (offer) =>
                offer.sellerId !== actorId &&
                matchesText(offer.commodity, args.filter!) &&
                liveOfferAvailable(state, offer) > 0,
            )
            .map((offer) => ({
              commodity: offer.commodity,
              sellerName:
                offer.sellerAccount === undefined
                  ? residentNameOf(state, offer.sellerId, manifest)
                  : (w.enterprises[offer.sellerAccount.id]?.name ?? offer.sellerAccount.id),
              unitPriceYuan: centsToYuan(offer.unitPrice),
            })),
          ...nextDoor.map(({ town, counter }) => ({
            commodity: counter.commodity,
            sellerName: counter.sellerName,
            town: civTownText(w, town),
            unitPriceYuan: centsToYuan(counter.unitPriceCents),
          })),
        ].slice(0, 12);
  const roads = elsewhere?.federation.routes.map((route) => {
    const { goingKg, comingKg } = roadLeftTodayKg(w, route);
    return {
      toTown: civTownText(w, route.towns.find((town) => town !== elsewhere.townId)!),
      distanceKm: route.distanceKm,
      freightYuanPerKg: Math.round(route.freight.feePerKgKm * route.distanceKm) / 100,
      canStillSendThereTodayKg: Math.round(goingKg),
      canStillComeHereTodayKg: Math.round(comingKg),
    };
  });
  // Whose the order is: the resident's, or a firm's they run.
  const coming = [
    ...Object.values(elsewhere?.orders ?? {}).flatMap((order) =>
      order.side === 'buyer' &&
      isUnderWay(order) &&
      order.buyerWorksId === undefined &&
      (order.buyerId === actorId ||
        (order.buyerEnterpriseId !== undefined &&
          w.enterprises[order.buyerEnterpriseId] !== undefined &&
          isEnterpriseOwnerOrManager(w.enterprises[order.buyerEnterpriseId]!, actorId)))
        ? [
            {
              orderId: order.orderId,
              fromTown: civTownText(w, order.sellerTown),
              commodity: order.commodity,
              quantity: order.quantity,
              paidYuan: centsToYuan(order.goodsCents + order.freightCents),
              stands:
                order.status === 'sent' ? '已经装车' : '单子送过去了，等那边装车；办不了就全数退',
              arrivesAbout: formatTownTime(order.arrivesAt, dayMs),
              ...(order.buyerEnterpriseId === undefined
                ? {}
                : { forFirm: w.enterprises[order.buyerEnterpriseId]?.name }),
            },
          ]
        : [],
    ),
    ...onTheWayRows(w, { kind: 'agent', id: actorId }, dayMs),
    ...Object.values(w.enterprises)
      .filter((firm) => firm.status === 'active' && isEnterpriseOwnerOrManager(firm, actorId))
      .flatMap((firm) =>
        onTheWayRows(w, { kind: 'enterprise', id: firm.enterpriseId }, dayMs).map((one) => ({
          ...one,
          forFirm: firm.name,
        })),
      ),
  ];
  // What was sold to other towns and is on its way there: paid for, nothing more to do.
  const going = Object.values(elsewhere?.orders ?? {}).flatMap((order) => {
    const firm = w.enterprises[order.sellerEnterpriseId ?? ''];
    const isTheirs =
      firm === undefined ? order.sellerId === actorId : isEnterpriseOwnerOrManager(firm, actorId);
    return order.side === 'seller' && isTheirs && order.arrivesAt > now
      ? [
          {
            orderId: order.orderId,
            toTown: civTownText(w, order.buyerTown),
            commodity: order.commodity,
            quantity: order.quantity,
            receivedYuan: centsToYuan(order.goodsCents),
            arrivesAbout: formatTownTime(order.arrivesAt, dayMs),
          },
        ]
      : [];
  });

  const openOrders = openOrderRowsFor(input, {
    ...(args.filter === undefined ? {} : { target: args.filter }),
  });
  const freightSupply =
    !mineOnly &&
    (args.filter === undefined || matchesText('运输服务 货运 搬运 logistics', args.filter))
      ? buildFreightSupplyView(state)
      : undefined;
  const customVenues =
    sideFilter === 'sell'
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
    sideFilter === 'sell'
      ? { bundles: [], prepaidCards: [] }
      : buildBundleAndCardViews({
          state,
          manifest,
          policies: input.policies,
          actorId,
          ...(args.filter === undefined ? {} : { target: args.filter }),
        });

  // Ordinary households buy like anybody who comes by; what their building sites look for is asked
  // for in no shop, so it is told here.
  const wanted = mineOnly
    ? []
    : sitesLookFor(state, manifest).filter(
        ({ commodity }) => args.filter === undefined || matchesText(commodity, args.filter),
      );
  const otherName =
    args.filter === undefined || rows.length > 0 ? undefined : goodByAnotherName(c, args.filter);
  return {
    topic: 'market',
    ...(otherName === undefined ? {} : { whatItIsHere: otherName }),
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
    ...(othersAsk.length === 0 ? {} : { othersAsk }),
    ...(wanted.length === 0
      ? {}
      : {
          buildingSites: {
            lookFor: wanted.slice(0, 6),
            note: '普通住户盖楼的工地每天早上 08:30 到柜台和摊位买，价不高于表里写的才买，买不到就从外面拉。',
          },
        }),
    ...(mineOnly || args.filter !== undefined
      ? {}
      : { ordinaryHouseholdsSpentYesterdayYuan: centsToYuan(boughtYesterday(w)) }),
    ...(roads === undefined
      ? {}
      : {
          otherTowns: {
            roads,
            comingToMe: coming,
            ...(going.length === 0 ? {} : { soldAndOnTheWay: going }),
            note: '柜台上的货，邻镇的人也能买，运费他们付。',
          },
        }),
  };
}
