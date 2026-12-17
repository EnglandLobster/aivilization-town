/**
 * `online-trade-v1` affordance provider + status lines.
 *
 * - 网购: buy port-traded goods online (item price from outside-port-v3 import pricing, shipping,
 *   delivery days, return terms, today's import depth fact), list own or enterprise goods for
 *   outside buyers (platform cut, packaging, shipping, today's outside willingness and sale time),
 *   withdraw a listing, return a received order within its window, and run a parcel-station
 *   enterprise (per-piece pickup/delivery fees, per-piece courier job).
 * - 职场: parcel-station courier jobs (a visible job; paid per delivered piece).
 * - 此地: pick up an order at the station or the county pickup place, start a delivery as the
 *   station owner or one of its couriers, and complete a delivery at the buyer's place.
 * - opening a station is offered at a free workplace (`foundingHere` in providers.ts).
 */
import { portDepthRemaining, portGoodOf } from '@aivilization/economy';
import {
  activeOnlineListings,
  activeOnlineStations,
  nearestOnlineStation,
  onlineExportWillingness,
  onlineImportUnitPrice,
  onlineOrderPhase,
  onlineOrderPickupTerms,
  onlineShippingFee,
  type OnlineOrder,
  type OnlineTradeTerms,
} from '@aivilization/world';
import { currentPortDepthUsage } from '../outsidePortV3Commands';
import { travelMinutesFrom } from './travelFacts';
import { timeText, yuanText } from '../units/humanUnits';
import {
  nameOf,
  type Affordance,
  type AffordanceContext,
  type AffordanceProvider,
} from './affordances';

const DAY_MS = 86_400_000;

const trade = (args: Readonly<Record<string, unknown>>) => ({
  name: 'world.online_trade',
  arguments: args,
});

function termsOf(c: AffordanceContext): OnlineTradeTerms | undefined {
  return c.manifest.townDefinition?.gen2?.onlineTrade;
}

function portTermsOf(c: AffordanceContext) {
  return c.manifest.townDefinition?.w1?.port;
}

function portSeedOf(c: AffordanceContext): string {
  return c.manifest.townDefinition?.id ?? c.manifest.seed;
}

function placeName(c: AffordanceContext, id: string | undefined): string {
  return id === undefined ? '未知地点' : (c.state.world.locations[id]?.name ?? id);
}

function walkText(c: AffordanceContext, destination: string): string {
  const minutes = travelMinutesFrom(c, destination);
  return minutes.walkMinutes === undefined
    ? ''
    : `；从你现在的位置走路约 ${minutes.walkMinutes} 分钟（按街道图）`;
}

function daysOf(ms: number): number {
  return Math.max(1, Math.round(ms / DAY_MS));
}

function orderStatusLine(
  c: AffordanceContext,
  terms: OnlineTradeTerms,
  order: OnlineOrder,
): string {
  const now = c.state.world.clock.now;
  const phase = onlineOrderPhase(order, now);
  const day = c.policies.calendar?.dayLengthMs ?? DAY_MS;
  const when = (at: number) => timeText(at, day);
  const where = placeName(c, order.pickupLocationId);
  const returnDays = daysOf(order.returnWindowMs);
  if (phase === 'in-transit')
    return `网购在途：${order.commodity} ×${order.quantity}，约 ${when(order.arrivesAt)} 到${order.stationEnterpriseId === undefined ? '县城取件点' : '快递驿站'}${where}（已付货款和运费共 ${yuanText(order.totalPaid)}；到后有 ${returnDays} 天退换期）。`;
  if (phase === 'ready') {
    if (order.delivery !== undefined) {
      if (order.delivery.status === 'requested')
        return `网购已到${where}：${order.commodity} ×${order.quantity} 已付送件费 ${yuanText(order.delivery.feeCents)}，等驿站或快递员取件送上门（送到 ${placeName(c, order.delivery.destinationLocationId)}）。`;
      if (order.delivery.status === 'in-transit')
        return `网购送件中：${order.commodity} ×${order.quantity} 由 ${nameOf(c, order.delivery.courierId ?? '')} 送往 ${placeName(c, order.delivery.destinationLocationId)}。`;
    }
    if (order.stationEnterpriseId === undefined)
      return `网购已到县城取件点${where}：${order.commodity} ×${order.quantity} 等你自取（镇上没有开着的快递驿站${walkText(c, where)}；到后有 ${returnDays} 天退换期）。`;
    return `网购已到快递驿站${where}：${order.commodity} ×${order.quantity}，自取代收每件 ${yuanText(order.pickupFeeCents)}；要送上门另付 ${yuanText(order.deliveryFeeCents)}（到后有 ${returnDays} 天退换期）。`;
  }
  if (phase === 'picked-up' || phase === 'delivered') {
    if (order.returnUntil !== undefined && now <= order.returnUntil)
      return `网购${phase === 'delivered' ? '已送上门' : '已取件'}：${order.commodity} ×${order.quantity}，${when(order.returnUntil)} 前可退换（退货运费 ${yuanText(order.returnShippingFeeCents)}，在「网购」里可退）。`;
    return `网购${phase === 'delivered' ? '已送上门' : '已取件'}：${order.commodity} ×${order.quantity}（退换期已过）。`;
  }
  return `网购已退货：${order.commodity} ×${order.quantity}。`;
}

function stationForOrder(
  c: AffordanceContext,
  terms: OnlineTradeTerms,
  order: OnlineOrder,
): { readonly name: string; readonly ownerId: string; readonly wage: number } | undefined {
  if (order.stationEnterpriseId === undefined) return undefined;
  const enterprise = c.state.world.enterprises[order.stationEnterpriseId];
  const station = c.state.world.onlineTrade?.stations[order.stationEnterpriseId];
  if (enterprise === undefined || station === undefined) return undefined;
  return {
    name: enterprise.name,
    ownerId: enterprise.ownerAgentId,
    wage: station.courierPieceWageCents,
  };
}

export const onlineTradeProvider: AffordanceProvider = {
  id: 'online-trade',
  here: (c) => {
    const terms = termsOf(c);
    const state = c.state.world.onlineTrade;
    const agent = c.state.world.agents[c.actorId];
    if (terms === undefined || agent === undefined) return [];
    const now = c.state.world.clock.now;
    const place = agent.locationId;
    if (place === null) return [];
    const out: Affordance[] = [];
    const orders = Object.values(state?.orders ?? {}).sort((a, b) =>
      a.id.localeCompare(b.id, 'en'),
    );
    for (const order of orders) {
      if (order.buyerId !== c.actorId) continue;
      if (onlineOrderPhase(order, now) !== 'ready' || order.delivery !== undefined) continue;
      const pickup = onlineOrderPickupTerms(c.state.world, terms, order);
      if (pickup.locationId !== place) continue;
      out.push({
        identity: ['online-pickup', order.id],
        snapshot: [pickup.feeCents, order.arrivesAt],
        ...(pickup.feeCents > 0
          ? { unitPriceCents: pickup.feeCents, priceSide: 'pay' as const }
          : {}),
        label: `取快递 ${order.id}：${order.commodity} ×${order.quantity}（${pickup.feeCents > 0 ? `付驿站代收费 ${yuanText(pickup.feeCents)}，` : '县城取件点自取，'}${daysOf(order.returnWindowMs)} 天内可退换，退货运费 ${yuanText(order.returnShippingFeeCents)}）`,
        call: () => trade({ action: 'pickup', orderId: order.id }),
      });
    }
    for (const order of orders) {
      const stationId = order.stationEnterpriseId;
      if (stationId === undefined) continue;
      const station = stationForOrder(c, terms, order);
      if (station === undefined) continue;
      const delivery = order.delivery;
      const isOwner = station.ownerId === c.actorId;
      const couriers = state?.couriers[stationId] ?? [];
      if (
        order.stationPlaceId === place &&
        (isOwner || couriers.includes(c.actorId)) &&
        delivery !== undefined &&
        delivery.status === 'requested' &&
        onlineOrderPhase(order, now) === 'ready'
      ) {
        const destination = delivery.destinationLocationId;
        const minutes = travelMinutesFrom(c, destination).walkMinutes;
        out.push({
          identity: ['online-delivery-start', order.id],
          snapshot: [delivery.requestedAt, delivery.feeCents],
          label: `取件送快递 ${order.id}：送到 ${placeName(c, destination)}${minutes === undefined ? '' : `（走路约 ${minutes} 分钟）`}；${isOwner ? '店主自己送不另计件工钱' : `送到买家地点完成后驿站付你计件工钱 ${yuanText(station.wage)}`}`,
          call: () => trade({ action: 'start_delivery', orderId: order.id }),
        });
      }
      if (
        delivery !== undefined &&
        delivery.status === 'in-transit' &&
        delivery.courierId === c.actorId &&
        delivery.arrivesAt !== undefined &&
        now >= delivery.arrivesAt &&
        delivery.destinationLocationId === place
      ) {
        const wage = delivery.wageCents ?? 0;
        out.push({
          identity: ['online-delivery-complete', order.id],
          snapshot: [delivery.arrivesAt, wage],
          label: `送达快递 ${order.id} 给 ${nameOf(c, order.buyerId)}（${order.commodity} ×${order.quantity}；已到买家所在地点，完成后${wage > 0 ? `驿站付计件工钱 ${yuanText(wage)}` : '店主自送'}）`,
          call: () => trade({ action: 'complete_delivery', orderId: order.id }),
        });
      }
    }
    return out;
  },
  apps: {
    网购: (c) => {
      const terms = termsOf(c);
      const port = portTermsOf(c);
      const agent = c.state.world.agents[c.actorId];
      if (terms === undefined || port === undefined || agent === undefined) return [];
      const w = c.state.world;
      const now = w.clock.now;
      const seed = portSeedOf(c);
      const out: Affordance[] = [];

      // Buy lines: every port-traded good with today's landed item price, shipping and depth fact.
      for (const good of [...port.goods].sort((a, b) =>
        a.commodity.localeCompare(b.commodity, 'zh'),
      )) {
        const quote = outsideBuyQuote(c, terms, good.commodity, now);
        if (quote === undefined || quote.remaining < 1) continue;
        const station = nearestOnlineStation(
          w,
          terms,
          agent.locationId ?? agent.residenceLocationId ?? undefined,
        );
        const destination =
          station === undefined
            ? `无驿站，到县城取件点${placeName(c, terms.countyPickupLocationId)}自取${walkText(c, terms.countyPickupLocationId)}`
            : `到快递驿站${placeName(c, station.enterprise.placeId)}自取（自取代收 ${yuanText(station.station.pickupFeeCents)}/件）或送上门（${yuanText(station.station.deliveryFeeCents)}/件）`;
        const shipping = onlineShippingFee(terms, good, 1);
        out.push({
          identity: ['online-buy', good.commodity],
          snapshot: [Math.round(quote.unitPrice), shipping, terms.deliveryDays],
          unitPriceCents: Math.round(quote.unitPrice),
          priceSide: 'pay',
          label: `从网上买 ${good.commodity}（货价 ${yuanText(Math.round(quote.unitPrice))}/份，运费 ${yuanText(shipping)}/份（基础 ${yuanText(terms.deliveryBaseFeeCents)} + ${yuanText(terms.deliveryPerKgFeeCents)}/公斤），约 ${terms.deliveryDays} 天到${destination}；${daysOf(terms.returnWindowMs)} 天内可退换，退货运费 ${yuanText(terms.returnShippingFeeCents)}；今日还可进 ${Math.floor(quote.remaining)} 份）`,
          needs: 'quantity',
          call: ({ quantity }) => trade({ action: 'buy', commodity: good.commodity, quantity }),
        });
      }

      // Home-delivery request lines for arrived station orders.
      for (const order of Object.values(w.onlineTrade?.orders ?? {})
        .filter((entry) => entry.buyerId === c.actorId)
        .sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
        if (onlineOrderPhase(order, now) !== 'ready') continue;
        if (order.delivery !== undefined) continue;
        if (order.stationEnterpriseId === undefined || order.stationPlaceId === undefined) continue;
        if (order.deliveryFeeCents <= 0) continue;
        const enterprise = w.enterprises[order.stationEnterpriseId];
        if (
          enterprise === undefined ||
          enterprise.status !== 'active' ||
          w.onlineTrade?.stations[order.stationEnterpriseId] === undefined
        )
          continue;
        const destination = agent.locationId ?? agent.residenceLocationId;
        out.push({
          identity: ['online-request-delivery', order.id],
          snapshot: [order.deliveryFeeCents, order.arrivesAt],
          unitPriceCents: order.deliveryFeeCents,
          priceSide: 'pay',
          label: `付钱让人送网购订单 ${order.id}（${order.commodity} ×${order.quantity}）：付${enterprise.name}送件费 ${yuanText(order.deliveryFeeCents)}，送到你现在的位置${placeName(c, destination ?? undefined)}`,
          call: () => trade({ action: 'request_delivery', orderId: order.id }),
        });
      }

      // Return lines: received orders still inside the return window with the goods held.
      for (const order of Object.values(w.onlineTrade?.orders ?? {})
        .filter((entry) => entry.buyerId === c.actorId)
        .sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
        const phase = onlineOrderPhase(order, now);
        if (phase !== 'picked-up' && phase !== 'delivered') continue;
        if (order.returnUntil === undefined || now > order.returnUntil) continue;
        if ((agent.inventory[order.commodity] ?? 0) + 1e-9 < order.quantity) continue;
        if (order.itemTotal <= order.returnShippingFeeCents) continue;
        const refund = order.itemTotal - order.returnShippingFeeCents;
        out.push({
          identity: ['online-return', order.id],
          snapshot: [order.returnUntil, refund],
          label: `退网购订单 ${order.id}：${order.commodity} ×${order.quantity}（退货款 ${yuanText(order.itemTotal)}，扣退货运费 ${yuanText(order.returnShippingFeeCents)}，实退 ${yuanText(refund)}）`,
          call: () => trade({ action: 'return', orderId: order.id }),
        });
      }

      // Personal listings for outside buyers.
      const personalGoods = Object.entries(agent.inventory)
        .filter(
          ([commodity, quantity]) => quantity >= 1 && portGoodOf(port, commodity) !== undefined,
        )
        .sort(([a], [b]) => a.localeCompare(b, 'zh'));
      for (const [commodity, held] of personalGoods)
        out.push(...onlineSellLine(c, terms, port, seed, commodity, held, undefined, now));

      // Enterprise listings: goods of each firm the resident runs.
      for (const enterprise of Object.values(w.enterprises)
        .filter(
          (e) =>
            e.status === 'active' &&
            e.ownerAgentId === c.actorId &&
            e.industryTag !== terms.stationIndustryTag,
        )
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en')))
        for (const [commodity, held] of Object.entries(enterprise.inventory ?? {})
          .filter(([good, quantity]) => quantity >= 1 && portGoodOf(port, good) !== undefined)
          .sort(([a], [b]) => a.localeCompare(b, 'zh')))
          out.push(
            ...onlineSellLine(c, terms, port, seed, commodity, held, enterprise.enterpriseId, now),
          );

      // Withdraw active listings of this resident or the enterprises they own.
      for (const listing of activeOnlineListings(w.onlineTrade)) {
        const mine =
          listing.sellerId === c.actorId ||
          (listing.asEnterpriseId !== undefined &&
            w.enterprises[listing.asEnterpriseId]?.ownerAgentId === c.actorId);
        if (!mine) continue;
        out.push({
          identity: ['online-withdraw', listing.id],
          snapshot: [listing.remaining, listing.unitPrice],
          label: `撤回网上挂单 ${listing.id}：${listing.commodity} 剩 ${Math.round(listing.remaining * 100) / 100} 件（挂价 ${yuanText(listing.unitPrice)}/份，未卖出的货退回库存）`,
          call: () => trade({ action: 'withdraw_listing', listingId: listing.id }),
        });
      }

      // Parcel station owner controls.
      for (const enterprise of Object.values(w.enterprises)
        .filter(
          (e) =>
            e.status === 'active' &&
            e.ownerAgentId === c.actorId &&
            e.industryTag === terms.stationIndustryTag,
        )
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))) {
        const station = w.onlineTrade?.stations[enterprise.enterpriseId];
        const couriers = w.onlineTrade?.couriers[enterprise.enterpriseId] ?? [];
        const configured = station !== undefined;
        out.push({
          identity: ['online-station-pickup-fee', enterprise.enterpriseId],
          snapshot: [station?.pickupFeeCents ?? 0, enterprise.enterpriseId],
          label: configured
            ? `把${enterprise.name}代收每件收费设为 amount 元（现在每件 ${yuanText(station.pickupFeeCents)}，到站自取的收件人付）`
            : `启用${enterprise.name}并设定代收每件收费：amount=每件多少元（到站自取的收件人付；启用后网购的货会送到这里）`,
          needs: 'amount',
          call: ({ amountCents }) =>
            trade({
              action: 'set_pickup_fee',
              enterpriseId: enterprise.enterpriseId,
              amount: amountCents / 100,
            }),
        });
        if (configured)
          out.push({
            identity: ['online-station-delivery-fee', enterprise.enterpriseId],
            snapshot: [station.deliveryFeeCents],
            label: `把${enterprise.name}送件上门每件收费设为 amount 元（现在每件 ${yuanText(station.deliveryFeeCents)}，要送到的收件人付）`,
            needs: 'amount',
            call: ({ amountCents }) =>
              trade({
                action: 'set_delivery_fee',
                enterpriseId: enterprise.enterpriseId,
                amount: amountCents / 100,
              }),
          });
        const openSlots = configured ? Math.max(0, station.courierOpenSlots - couriers.length) : 0;
        out.push({
          identity: ['online-station-courier-job', enterprise.enterpriseId],
          snapshot: [station?.courierPieceWageCents ?? 0, openSlots],
          label: `${enterprise.name}招${terms.courierOccupationName}（计件）：amount=每送成一件工钱，元（现在每件 ${yuanText(station?.courierPieceWageCents ?? 0)}，还缺 ${openSlots} 人；在「职场」能看到并应聘）`,
          needs: 'amount',
          call: ({ amountCents }) =>
            trade({
              action: 'post_courier_job',
              enterpriseId: enterprise.enterpriseId,
              amount: amountCents / 100,
            }),
        });
        for (const courierId of couriers)
          out.push({
            identity: ['online-station-dismiss', enterprise.enterpriseId, courierId],
            snapshot: [],
            label: `辞退${enterprise.name}的${terms.courierOccupationName} ${nameOf(c, courierId)}（${courierId}）`,
            call: () =>
              trade({
                action: 'dismiss_courier',
                enterpriseId: enterprise.enterpriseId,
                courierId,
              }),
          });
      }
      return out;
    },
    职场: (c) => {
      const terms = termsOf(c);
      if (terms === undefined) return [];
      const w = c.state.world;
      const out: Affordance[] = [];
      for (const { enterprise, station } of activeOnlineStations(w, terms)) {
        if (station.courierOpenSlots <= 0) continue;
        const couriers = w.onlineTrade?.couriers[enterprise.enterpriseId] ?? [];
        if (enterprise.ownerAgentId === c.actorId || couriers.includes(c.actorId)) continue;
        const slotsLeft = station.courierOpenSlots - couriers.length;
        if (slotsLeft <= 0) continue;
        out.push({
          identity: ['online-courier-join', enterprise.enterpriseId],
          snapshot: [station.courierPieceWageCents, slotsLeft],
          label: `应聘 ${enterprise.name} 的${terms.courierOccupationName}（计件：每送成一件 ${yuanText(station.courierPieceWageCents)}；还缺 ${slotsLeft} 人；到驿站取件送到买家地点后完成）`,
          call: () => trade({ action: 'join_courier', enterpriseId: enterprise.enterpriseId }),
        });
      }
      return out;
    },
  },
};

function outsideBuyQuote(
  c: AffordanceContext,
  terms: OnlineTradeTerms,
  commodity: string,
  at: number,
) {
  const port = portTermsOf(c);
  if (port === undefined) return undefined;
  const good = portGoodOf(port, commodity);
  if (good === undefined) return undefined;
  const unitPrice = onlineImportUnitPrice(port, good, portSeedOf(c), at);
  const remaining = portDepthRemaining(good, 'import', currentPortDepthUsage(c.state));
  return { unitPrice, remaining };
}

function onlineSellLine(
  c: AffordanceContext,
  terms: OnlineTradeTerms,
  port: NonNullable<ReturnType<typeof portTermsOf>>,
  seed: string,
  commodity: string,
  held: number,
  asEnterpriseId: string | undefined,
  at: number,
): Affordance[] {
  const good = portGoodOf(port, commodity);
  if (good === undefined) return [];
  const willingness = onlineExportWillingness(port, good, seed, at);
  const shipping = onlineShippingFee(terms, good, 1);
  const enterprise =
    asEnterpriseId === undefined ? undefined : c.state.world.enterprises[asEnterpriseId];
  const whose =
    asEnterpriseId === undefined
      ? '你个人'
      : `以${enterprise?.name ?? asEnterpriseId}（企业账户）名义`;
  return [
    {
      identity: ['online-list', asEnterpriseId ?? 'personal', commodity],
      snapshot: [Math.floor(held), Math.round(willingness), terms.saleAt],
      label: `把${whose}的 ${commodity} 挂到网上卖给外地（库存 ${Math.floor(held)}；amount=每份挂价，元，quantity=挂几件；平台抽成 ${terms.platformFeeBps / 100}%，包装 ${yuanText(terms.packagingFeeCents)}/单，寄件费基础 ${yuanText(terms.deliveryBaseFeeCents)}+每公斤 ${yuanText(terms.deliveryPerKgFeeCents)}（1 份约 ${yuanText(shipping)}）；今日外地收购价约 ${yuanText(Math.round(willingness))}/份，挂价不高于它且今日外地需求还有余量才卖得动；每天 ${terms.saleAt} 结算）`,
      needs: 'amount',
      call: ({ amountCents, quantity }) =>
        trade({
          action: 'list',
          commodity,
          quantity,
          unitPrice: amountCents / 100,
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
    },
  ];
}

/** Status lines for 网购, 职场 and the brief's place status; facts only. */
export function onlineTradeStatusLines(c: AffordanceContext, app: string | undefined): string[] {
  const terms = termsOf(c);
  const w = c.state.world;
  const online = w.onlineTrade;
  if (terms === undefined) return [];
  const now = w.clock.now;
  const lines: string[] = [];
  // A factual preview for the wake brief: arrived orders waiting at a pickup point are not
  // discoverable only by opening 网购, and show where they wait without telling anyone to go.
  if (app === undefined) {
    const ready = Object.values(online?.orders ?? {})
      .filter(
        (order) =>
          order.buyerId === c.actorId &&
          order.status !== 'returned' &&
          onlineOrderPhase(order, now) === 'ready' &&
          order.delivery === undefined,
      )
      .sort((a, b) => a.arrivesAt - b.arrivesAt || a.id.localeCompare(b.id, 'en'));
    if (ready.length > 0) {
      const byPlace = new Map<string, OnlineOrder[]>();
      for (const order of ready) {
        const entries = byPlace.get(order.pickupLocationId);
        if (entries === undefined) byPlace.set(order.pickupLocationId, [order]);
        else entries.push(order);
      }
      const places = [...byPlace.entries()].map(
        ([locationId, entries]) =>
          `${placeName(c, locationId)}：${entries
            .map((order) => `${order.commodity} ×${order.quantity}`)
            .join('、')}`,
      );
      lines.push(
        `网购到货待取 ${ready.length} 件：${places.join('；')}（订单详情看「网购」，到取件点或驿站看「此地」可取）。`,
      );
    }
  }
  if (app === '网购') {
    const orders = Object.values(online?.orders ?? {})
      .filter((order) => order.buyerId === c.actorId && order.status !== 'returned')
      .sort(
        (a, b) =>
          Number(onlineOrderPhase(b, now) === 'ready') -
            Number(onlineOrderPhase(a, now) === 'ready') ||
          b.orderedAt - a.orderedAt ||
          a.id.localeCompare(b.id, 'en'),
      );
    // Arrived orders lead and are never cut by newer in-transit ones; any remaining recent
    // orders fill up to three lines, and anything left over is counted with a true pointer.
    const ready = orders.filter((order) => onlineOrderPhase(order, now) === 'ready');
    const others = orders.filter((order) => onlineOrderPhase(order, now) !== 'ready');
    const shown = [...ready, ...others.slice(0, 3)];
    for (const order of shown) lines.push(orderStatusLine(c, terms, order));
    if (orders.length > shown.length)
      lines.push(
        `另有 ${orders.length - shown.length} 笔网购订单未展开（已到货待取的都在上方；退换在「网购」里办，取快递到取件点或驿站看「此地」）。`,
      );
    const stations = activeOnlineStations(w, terms);
    if (stations.length === 0)
      lines.push(
        `镇上眼下没有开着的快递驿站：网购的货到县城取件点${placeName(c, terms.countyPickupLocationId)}自取${walkText(c, terms.countyPickupLocationId)}。`,
      );
    else
      lines.push(
        `镇上快递驿站：${stations
          .map(
            ({ enterprise, station }) =>
              `${enterprise.name}（${placeName(c, enterprise.placeId)}；代收 ${yuanText(station.pickupFeeCents)}/件，送件 ${yuanText(station.deliveryFeeCents)}/件）`,
          )
          .join('；')}。`,
      );
    for (const { enterprise, station } of stations) {
      const couriers = online?.couriers[enterprise.enterpriseId] ?? [];
      if (couriers.includes(c.actorId))
        lines.push(
          `你在${enterprise.name}当${terms.courierOccupationName}（计件，每送成一件 ${yuanText(station.courierPieceWageCents)}）。`,
        );
      if (
        station.courierOpenSlots > couriers.length &&
        enterprise.ownerAgentId !== c.actorId &&
        !couriers.includes(c.actorId)
      )
        lines.push(
          `${enterprise.name}招${terms.courierOccupationName}：计件每件 ${yuanText(station.courierPieceWageCents)}，还缺 ${station.courierOpenSlots - couriers.length} 人。`,
        );
    }
    const myListings = activeOnlineListings(online).filter(
      (listing) =>
        listing.sellerId === c.actorId ||
        (listing.asEnterpriseId !== undefined &&
          w.enterprises[listing.asEnterpriseId]?.ownerAgentId === c.actorId),
    );
    if (myListings.length > 0)
      lines.push(
        `你有 ${myListings.length} 个网上挂单在卖（每天 ${terms.saleAt} 结算，卖成扣平台抽成、包装和寄件费后钱进你的账户）。`,
      );
  }
  if (app === '职场') {
    for (const { enterprise, station } of activeOnlineStations(w, terms)) {
      const couriers = online?.couriers[enterprise.enterpriseId] ?? [];
      if (station.courierOpenSlots > couriers.length)
        lines.push(
          `${enterprise.name}（${placeName(c, enterprise.placeId)}）招${terms.courierOccupationName}：计件每送成一件 ${yuanText(station.courierPieceWageCents)}，还缺 ${station.courierOpenSlots - couriers.length} 人。`,
        );
      if (couriers.includes(c.actorId))
        lines.push(
          `你现在是${enterprise.name}的${terms.courierOccupationName}（计件，每送成一件 ${yuanText(station.courierPieceWageCents)}）。`,
        );
    }
  }
  return lines;
}
