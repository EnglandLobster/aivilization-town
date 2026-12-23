/**
 * Unified read-model builders for crowdsourced local delivery gigs (`deliveryGigs`) and local
 * freight-capacity supply (`freightSupply`). Pure read side: never mutates state.
 */
import { refusal } from '@aivilization/sim-core';
import { netOpenJobSlots } from '@aivilization/enterprise';
import {
  onlineOrderPhase,
  onlineOrderPickupTerms,
  pickupTravelSeconds,
  readOnlineTrade,
} from '@aivilization/world';
import { parcelPhase } from '@aivilization/society';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { centsToYuan, placeNameOf, residentNameOf } from '../aiNative/selfHeal';

export type DeliveryGigRow = {
  readonly id: string;
  readonly kind: 'parcel' | 'online';
  readonly orderId?: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly pickupPlaceId: string;
  readonly pickupPlaceName: string;
  readonly destinationPlaceId: string;
  readonly destinationPlaceName: string;
  readonly recipientId: string;
  readonly recipientName: string;
  readonly estimatedMinutes: number;
  readonly rewardYuan: number;
  readonly fundingSource: 'seller-bounty' | 'station-wage' | 'unfunded';
  readonly canAccept: boolean;
  readonly eligible?: boolean;
  readonly reason?: string;
  readonly actionHint: string;
};

export type FreightSupplyFirmRow = {
  readonly enterpriseId: string;
  readonly name: string;
  readonly placeId: string | null;
  readonly placeName: string;
  readonly warehouseStock: number;
  readonly shelfStock: number;
  readonly activeOfferId: string | null;
  readonly unitPriceYuan: number | null;
  readonly openJobSlots: number;
  readonly wageOfferYuan: number;
  readonly hint: string;
};

export type FreightSupplyView = {
  readonly commodity: '运输服务';
  readonly totalWarehouseStock: number;
  readonly totalShelfStock: number;
  readonly firms: readonly FreightSupplyFirmRow[];
  readonly hint: string;
};

/** Resolve an `item` string to a `town-logistics-v1` parcel ID (accepts `parcel-*` or orderId). */
export function resolveOpenParcelId(
  state: OpenSocietyState,
  item: string | undefined,
): string | undefined {
  if (item === undefined || item === '') return undefined;
  const logistics = state.world.residentLogistics;
  if (logistics === undefined) return undefined;
  if (Object.hasOwn(logistics.parcels, item)) return item;
  const order = state.world.residentCommerce?.orders[item];
  if (order?.parcelId !== undefined && Object.hasOwn(logistics.parcels, order.parcelId)) {
    return order.parcelId;
  }
  return undefined;
}

const minutesBetween = (
  state: OpenSocietyState,
  fromId: string | null | undefined,
  originId: string,
  destinationId: string,
): number => {
  const leg1 =
    fromId === null || fromId === undefined || fromId === originId
      ? 0
      : (pickupTravelSeconds(state.world, fromId, originId) ?? 0);
  const leg2 =
    originId === destinationId
      ? 0
      : (pickupTravelSeconds(state.world, originId, destinationId) ?? 0);
  return Math.max(1, Math.round((leg1 + leg2) / 60));
};

/**
 * List all open local parcel deliveries and arrived online orders as crowdsourced delivery gigs.
 * Sorted by highest reward first, then shortest estimated minutes, then ID.
 */
export function buildDeliveryGigs(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly target?: string;
  readonly place?: string;
  readonly mineOnly?: boolean;
  readonly canDeliver?: boolean;
  readonly canPickup?: boolean;
  readonly paidOnly?: boolean;
  readonly hideIneligible?: boolean;
}): DeliveryGigRow[] {
  const { state, manifest, actorId } = input;
  const canDeliverActor = input.canDeliver ?? true;
  const canPickupActor = input.canPickup ?? true;
  const paidOnly = input.paidOnly === true;
  const hideIneligible = input.hideIneligible === true;
  const w = state.world;
  const now = w.clock.now;
  const actorLoc = w.agents[actorId]?.locationId ?? undefined;
  const needle = input.target?.trim().toLowerCase();
  const placeFilter = input.place?.trim().toLowerCase();
  const matchesFilter = (row: DeliveryGigRow): boolean => {
    if (needle !== undefined && needle !== '') {
      const hit =
        row.id.toLowerCase().includes(needle) ||
        (row.orderId?.toLowerCase().includes(needle) ?? false) ||
        row.commodity.toLowerCase().includes(needle) ||
        '跑腿配送快递'.includes(needle) ||
        'delivery'.includes(needle);
      if (!hit) return false;
    }
    if (placeFilter !== undefined && placeFilter !== '') {
      const hit =
        row.pickupPlaceId.toLowerCase().includes(placeFilter) ||
        row.pickupPlaceName.toLowerCase().includes(placeFilter) ||
        row.destinationPlaceId.toLowerCase().includes(placeFilter) ||
        row.destinationPlaceName.toLowerCase().includes(placeFilter);
      if (!hit) return false;
    }
    if (input.mineOnly === true) {
      return row.recipientId === actorId;
    }
    return true;
  };

  const rows: DeliveryGigRow[] = [];

  // 1. Open town-logistics-v1 parcels (in-transit or waiting at pickup point).
  const logistics = w.residentLogistics;
  if (logistics !== undefined) {
    for (const parcel of Object.values(logistics.parcels)) {
      const phase = parcelPhase(parcel, now);
      if (phase !== 'in-transit' && phase !== 'waiting') continue;
      const bounty =
        parcel.bountyHeld !== undefined && parcel.bountyHeld > 0 ? parcel.bountyHeld : 0;
      const isRecipient = parcel.recipientId === actorId;
      if (!isRecipient && input.mineOnly !== true) {
        if (paidOnly && bounty <= 0) continue;
        if (hideIneligible && !canDeliverActor) continue;
      }
      const canAccept = !isRecipient && canDeliverActor;
      const row: DeliveryGigRow = {
        id: parcel.id,
        kind: 'parcel',
        ...(parcel.orderId === undefined ? {} : { orderId: parcel.orderId }),
        commodity: parcel.commodity,
        quantity: parcel.quantity,
        pickupPlaceId: parcel.originId,
        pickupPlaceName: placeNameOf(state, parcel.originId),
        destinationPlaceId: parcel.destinationId,
        destinationPlaceName: placeNameOf(state, parcel.destinationId),
        recipientId: parcel.recipientId,
        recipientName: residentNameOf(state, parcel.recipientId, manifest),
        estimatedMinutes: minutesBetween(state, actorLoc, parcel.originId, parcel.destinationId),
        rewardYuan: centsToYuan(bounty),
        fundingSource: bounty > 0 ? 'seller-bounty' : 'unfunded',
        canAccept,
        ...(!isRecipient && !canDeliverActor
          ? { eligible: false, reason: refusal('no-legal-capacity') }
          : { eligible: true }),
        actionHint: isRecipient
          ? canPickupActor
            ? `这是你的包裹，请用 fulfill_order(action="collect_parcel", order_id="${parcel.id}") 自提`
            : '当前身份暂无自提权限'
          : !canDeliverActor
            ? '当前年龄段暂无法接单跑腿'
            : bounty > 0
              ? `fulfill_order(action="deliver_gig", order_id="${parcel.id}")`
              : `fulfill_order(action="deliver_gig", order_id="${parcel.id}")（无赏金：当前报酬 0 元）`,
      };
      if (matchesFilter(row)) rows.push(row);
    }
  }

  // 2. Arrived online-trade-v1 orders not yet delivered.
  const online = readOnlineTrade(w);
  const onlineTerms = manifest.townDefinition?.gen2?.onlineTrade;
  if (online !== undefined && onlineTerms !== undefined) {
    for (const order of Object.values(online.orders)) {
      if (onlineOrderPhase(order, now) !== 'ready') continue;
      if (order.delivery?.status === 'delivered') continue;
      const pickup = onlineOrderPickupTerms(w, onlineTerms, order);
      const buyer = w.agents[order.buyerId];
      const destinationId =
        order.delivery?.destinationLocationId ??
        buyer?.locationId ??
        buyer?.residenceLocationId ??
        pickup.locationId;
      const stationEnterprise =
        pickup.stationEnterpriseId === undefined
          ? undefined
          : w.enterprises[pickup.stationEnterpriseId];
      const station =
        pickup.stationEnterpriseId === undefined
          ? undefined
          : online.stations[pickup.stationEnterpriseId];
      const activeStation =
        stationEnterprise !== undefined &&
        station !== undefined &&
        stationEnterprise.status === 'active' &&
        stationEnterprise.industryTag === onlineTerms.stationIndustryTag;
      const preferredWage = !activeStation
        ? 0
        : station.courierPieceWageCents > 0
          ? station.courierPieceWageCents
          : (order.delivery?.feeCents ?? 0);
      const wageCents =
        activeStation && preferredWage > 0
          ? Math.max(0, Math.min(preferredWage, stationEnterprise.balance))
          : 0;
      const isRecipient = order.buyerId === actorId;
      if (!isRecipient && input.mineOnly !== true) {
        if (paidOnly && wageCents <= 0) continue;
        if (hideIneligible && !canDeliverActor) continue;
      }
      const canAccept = !isRecipient && canDeliverActor;
      const row: DeliveryGigRow = {
        id: order.id,
        kind: 'online',
        orderId: order.id,
        commodity: order.commodity,
        quantity: order.quantity,
        pickupPlaceId: pickup.locationId,
        pickupPlaceName: placeNameOf(state, pickup.locationId),
        destinationPlaceId: destinationId,
        destinationPlaceName: placeNameOf(state, destinationId),
        recipientId: order.buyerId,
        recipientName: residentNameOf(state, order.buyerId, manifest),
        estimatedMinutes: minutesBetween(state, actorLoc, pickup.locationId, destinationId),
        rewardYuan: centsToYuan(wageCents),
        fundingSource: wageCents > 0 ? 'station-wage' : 'unfunded',
        canAccept,
        ...(!isRecipient && !canDeliverActor
          ? { eligible: false, reason: refusal('no-legal-capacity') }
          : { eligible: true }),
        actionHint: isRecipient
          ? canPickupActor
            ? `这是你的网购包裹，请用 fulfill_order(action="collect_parcel", order_id="${order.id}") 自提`
            : '当前身份暂无自提权限'
          : !canDeliverActor
            ? '当前年龄段暂无法接单跑腿'
            : wageCents > 0
              ? `fulfill_order(action="deliver_gig", order_id="${order.id}")`
              : `fulfill_order(action="deliver_gig", order_id="${order.id}")（无赏金：当前无驿站运费，送达报酬 0 元）`,
      };
      if (matchesFilter(row)) rows.push(row);
    }
  }

  return rows.sort(
    (a, b) =>
      b.rewardYuan - a.rewardYuan ||
      a.estimatedMinutes - b.estimatedMinutes ||
      a.id.localeCompare(b.id, 'en'),
  );
}

/**
 * Summarize local `运输服务` supply from logistics/freight enterprises so merchants exporting
 * or trading across towns immediately see where to buy capacity or work a freight shift.
 */
export function buildFreightSupplyView(state: OpenSocietyState): FreightSupplyView | undefined {
  const w = state.world;
  const offers = Object.values(w.residentCommerce?.offers ?? {}).filter(
    (o) => o.active && o.commodity === '运输服务',
  );
  const logisticsFirms = Object.values(w.enterprises)
    .filter((e) => e.status === 'active' && e.industryTag === 'logistics')
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
  if (logisticsFirms.length === 0 && offers.length === 0) return undefined;

  let totalWarehouseStock = 0;
  let totalShelfStock = 0;
  const firms: FreightSupplyFirmRow[] = logisticsFirms.map((firm) => {
    const warehouseStock = Math.max(0, firm.inventory['运输服务'] ?? 0);
    const offer = offers
      .filter(
        (o) => o.sellerAccount?.kind === 'enterprise' && o.sellerAccount.id === firm.enterpriseId,
      )
      .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'))[0];
    const shelfStock =
      offer === undefined ? 0 : offer.counter === true ? (offer.shelf ?? 0) : offer.maxQuantity;
    totalWarehouseStock += warehouseStock;
    totalShelfStock += shelfStock;
    const hint =
      shelfStock > 0 && offer !== undefined
        ? `柜台上有现货（${centsToYuan(offer.unitPrice)} 元/份），先 go_to(destination= "${firm.placeId ?? firm.enterpriseId}")，到了按 active_offer_id 买`
        : warehouseStock > 0
          ? `仓库已有 ${warehouseStock} 份「运输服务」但尚未上架；店主可用 set_shop_policy() 或 market_sell(action="list", commodity= "运输服务", as_enterprise_id= "${firm.enterpriseId}", ...) 上架`
          : `当前运力已售空；可应聘货运岗位或调用 work_shift(action="start") 生产「运输服务」（配方 haul-freight）`;
    return {
      enterpriseId: firm.enterpriseId,
      name: firm.name,
      placeId: firm.placeId ?? null,
      placeName: placeNameOf(state, firm.placeId),
      warehouseStock,
      shelfStock,
      activeOfferId: offer?.id ?? null,
      unitPriceYuan: offer === undefined ? null : centsToYuan(offer.unitPrice),
      openJobSlots: netOpenJobSlots(firm),
      wageOfferYuan: centsToYuan(firm.jobPosting?.wageOffer ?? 0),
      hint,
    };
  });

  const hint =
    totalShelfStock > 0
      ? `本镇现货在售「运输服务」共 ${totalShelfStock} 份；跨镇/出口或企业生产可直接向运输队采购。`
      : totalWarehouseStock > 0
        ? `本镇运输队仓库有 ${totalWarehouseStock} 份「运输服务」待上架；店主上架后可供全镇购买。`
        : '本镇「运输服务」库存不足；可前往运输队应聘/排班（haul-freight），或暂用 port_or_intertown_trade(action="import", commodity= "运输服务", quantity= ...) 应急。';

  return {
    commodity: '运输服务',
    totalWarehouseStock,
    totalShelfStock,
    firms,
    hint,
  };
}
