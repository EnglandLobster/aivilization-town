/**
 * Orders under way: those of the market, and the `online` table.
 */
import { endTimeText } from '../../units/humanUnits';
import { isUnderWay, keptAtShop } from '@aivilization/commerce';
import { enterpriseMayOperate, isEnterpriseOwnerOrManager } from '@aivilization/enterprise';
import {
  canHandOver,
  civTownText,
  freightFor,
  readInterTownTradeState,
  readOnlineTrade,
  type InterTownOrderRecord,
} from '@aivilization/world';
import { legalCapacityOf } from '../../lifeCourse/legalCapacity';
import { buildDeliveryGigs } from '../../logistics/view';
import { NOT_SENT } from '../../toldResults';
import {
  centsToYuan,
  DAY_MS_DEFAULT,
  formatTownTime,
  placeNameOf,
  residentNameOf,
} from '../selfHeal';
import { type AiQueryArgs, type AiQueryInput, dayMsOf, matchesText, walkMinOf } from './shared';

/** Build compact actionable order views with in-person handover locations and counterparty hints. */
export function openOrderRowsFor(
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
              : keptAtShop(o)
                ? isSeller
                  ? `货已留给买家到店自取；也可以给送去：买家在 ${placeNameOf(state, counterpartyPlaceId)}（${counterpartyPlaceId ?? '位置未知'}），fulfill_order(action="deliver", order_id="${o.id}")。`
                  : `货留在 ${placeNameOf(state, o.placeId)}（${o.placeId}），到了那里 fulfill_order(action="confirm_receipt", order_id="${o.id}") 就取走，不用等卖家。`
                : isInPerson
                  ? colocated
                    ? !canHandOver(w, actorId) || !canHandOver(w, counterpartyId)
                      ? `双方都在 ${placeNameOf(state, actorPlaceId)}，但有一方还睡着或在路上，等一等才能交货。`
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

/** How long an order that is over is still told of. */
const TOLD_FOR_DAYS = 3;

/** Where an order that somebody placed in another town stands, in words. */
export function orderStands(order: InterTownOrderRecord, dayMs: number): string {
  const { paidBack: back } = order;
  const returned =
    back === undefined
      ? ''
      : `${back.quantity} 份没有发货（${NOT_SENT[back.why] ?? '对方办不了'}），连运费 ${centsToYuan(back.cents)} 元 ${formatTownTime(back.at, dayMs)} 已退回付钱的账上`;
  const rest = {
    ordered: '单子送过去了：那边柜台上的货先留给它，发车时有多少发多少，不够的退钱',
    sent: '已经装车',
    arrived: '到镇上了，货运站的车送过来，或已经送到',
    refunded: '',
  }[order.status];
  return [rest, returned].filter((one) => one !== '').join('；');
}

/** What somebody, or a firm they run, ordered in other towns: under way, or over of late. */
export function orderedInOtherTowns(input: AiQueryInput, filter?: string) {
  const { state, actorId } = input;
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const since = w.clock.now - TOLD_FOR_DAYS * dayMs;
  return Object.values(readInterTownTradeState(w)?.orders ?? {})
    .filter((order) => {
      if (order.side !== 'buyer' || order.buyerWorksId !== undefined) return false;
      if (!isUnderWay(order) && (order.paidBack?.at ?? order.arrivesAt) < since) return false;
      const firm =
        order.buyerEnterpriseId === undefined ? undefined : w.enterprises[order.buyerEnterpriseId];
      return (
        order.buyerId === actorId ||
        (firm !== undefined && isEnterpriseOwnerOrManager(firm, actorId))
      );
    })
    .filter(
      ({ orderId, commodity }) =>
        filter === undefined || orderId.endsWith(filter) || matchesText(commodity, filter),
    )
    .sort((a, b) => b.orderedAt - a.orderedAt)
    .slice(0, 20)
    .map((order) => ({
      orderId: order.orderId,
      fromTown: civTownText(w, order.sellerTown),
      commodity: order.commodity,
      quantity: order.quantity,
      paidYuan: centsToYuan(order.goodsCents + order.freightCents),
      orderedAt: formatTownTime(order.orderedAt, dayMs),
      stands: orderStands(order, dayMs),
      ...(isUnderWay(order) ? { arrivesAbout: formatTownTime(order.arrivesAt, dayMs) } : {}),
      ...(order.buyerEnterpriseId === undefined
        ? {}
        : { forFirm: w.enterprises[order.buyerEnterpriseId]?.name }),
    }));
}

/** What other towns ordered of somebody, or of a firm they run: waiting for goods, or on its way. */
export function orderedByOtherTowns(input: AiQueryInput) {
  const { state, actorId } = input;
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  return Object.values(readInterTownTradeState(w)?.orders ?? {}).flatMap((order) => {
    const firm = w.enterprises[order.sellerEnterpriseId ?? ''];
    const isTheirs =
      firm === undefined ? order.sellerId === actorId : isEnterpriseOwnerOrManager(firm, actorId);
    if (order.side !== 'seller' || !isTheirs || order.arrivesAt <= w.clock.now) return [];
    const waits = order.status === 'ordered';
    if (!waits && order.status !== 'sent') return [];
    return [
      {
        orderId: order.orderId,
        toTown: civTownText(w, order.buyerTown),
        commodity: order.commodity,
        quantity: order.quantity,
        ...(waits
          ? {
              stands: `柜台上不够，有的和补上来的先留给它；${formatTownTime(order.departsAt ?? order.arrivesAt, dayMs)} 发车，有多少发多少，发走才收到钱`,
              worthYuan: centsToYuan(order.goodsCents),
            }
          : { stands: '已经装车', receivedYuan: centsToYuan(order.goodsCents) }),
        arrivesAbout: formatTownTime(order.arrivesAt, dayMs),
      },
    ];
  });
}

export function queryOnline(input: AiQueryInput, args: AiQueryArgs) {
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
    .filter((o) => {
      const firm = o.asEnterpriseId === undefined ? undefined : w.enterprises[o.asEnterpriseId];
      return (
        args.scope !== 'mine' ||
        o.buyerId === actorId ||
        (firm !== undefined && enterpriseMayOperate(firm, actorId, 'import'))
      );
    })
    .filter(
      (o) =>
        args.filter === undefined || o.id === args.filter || matchesText(o.commodity, args.filter),
    )
    .map((o) => ({
      orderId: o.id,
      buyerId: o.buyerId,
      ...(o.asEnterpriseId === undefined ? {} : { forFirmId: o.asEnterpriseId }),
      commodity: o.commodity,
      quantity: o.quantity,
      phase: o.status,
      totalPaidYuan: centsToYuan(o.totalPaid),
      arrivesAt: endTimeText(
        o.readyAt ?? freightFor(w, { kind: 'online-order', id: o.id })[0]?.expectedAt ?? o.gateAt,
        dayMs,
      ),
      pickupLocationId: o.pickupLocationId,
      pickupPlaceName: placeNameOf(state, o.pickupLocationId),
    }));
  const fromOtherTowns = orderedInOtherTowns(input, args.filter);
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
    ...(fromOtherTowns.length === 0 ? {} : { fromOtherTowns }),
    deliveryGigs,
  };
}
