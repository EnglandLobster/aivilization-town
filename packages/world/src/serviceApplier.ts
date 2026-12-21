/**
 * `service-orders-v1` applier: records service offers/orders/use rights/shipments/occupancies and
 * moves only the goods and fuel the facts name. A malformed journal (duplicate order, overdrawn
 * shipment, conflicting active right) throws rather than silently repairing state.
 */
import { normalizeInventoryQuantity } from '@aivilization/economy';
import {
  assertServiceOffer,
  assertServiceOrder,
  assertServiceUseRightGrant,
  conflictingUseRight,
} from '@aivilization/services';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';
import { industryStateOf, writeIndustryProjection } from './industryProjection';
import { partyInventoryOf, withPartyInventory } from './goodsAccounts';
import {
  serviceStateOf,
  writeServiceProjection,
  type ServiceProjectionState,
} from './serviceProjection';

function adjustHolderInventory(
  projection: WorldProjection,
  holderId: string,
  goods: readonly { readonly commodity: string; readonly quantity: number }[],
  sign: 1 | -1,
  eventType: string,
): WorldProjection {
  if (goods.length === 0) return projection;
  const current = partyInventoryOf(projection, holderId);
  if (current === undefined) throw new Error(`service-unknown-holder:${eventType}:${holderId}`);
  const inventory = { ...current };
  for (const line of goods) {
    const rawNext = (inventory[line.commodity] ?? 0) + sign * line.quantity;
    if (rawNext < -1e-9)
      throw new Error(`service-stock-short:${eventType}:${holderId}:${line.commodity}`);
    const next = normalizeInventoryQuantity(rawNext);
    if (next === 0) delete inventory[line.commodity];
    else inventory[line.commodity] = next;
  }
  const next = withPartyInventory(projection, holderId, inventory);
  if (next === undefined) throw new Error(`service-unknown-holder:${eventType}:${holderId}`);
  return next;
}

function update(
  projection: WorldProjection,
  change: (state: ServiceProjectionState) => ServiceProjectionState,
): WorldProjection {
  return writeServiceProjection(projection, change(serviceStateOf(projection)));
}

export function applyServiceEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  const type = event.type as string;
  const payload = event.payload as unknown;
  switch (type) {
    case 'ServiceOfferPublished': {
      const p = payload as Extract<WorldEvent, { type: 'ServiceOfferPublished' }>['payload'];
      assertServiceOffer(p.offer);
      return update(projection, (state) => {
        if (state.offers[p.offer.offerId] !== undefined)
          throw new Error(`service-offer-duplicate:${p.offer.offerId}`);
        return { ...state, offers: { ...state.offers, [p.offer.offerId]: p.offer } };
      });
    }
    case 'ServiceOrderChanged': {
      const p = payload as Extract<WorldEvent, { type: 'ServiceOrderChanged' }>['payload'];
      assertServiceOrder(p.order);
      return update(projection, (state) => {
        const before = state.orders[p.order.orderId];
        if (before !== undefined && p.order.revision !== before.revision + 1)
          throw new Error(`service-order-revision:${p.order.orderId}`);
        if (before === undefined && p.order.revision !== 1)
          throw new Error(`service-order-revision:${p.order.orderId}`);
        return { ...state, orders: { ...state.orders, [p.order.orderId]: p.order } };
      });
    }
    case 'ServiceUseRightGranted': {
      const p = payload as Extract<WorldEvent, { type: 'ServiceUseRightGranted' }>['payload'];
      assertServiceUseRightGrant(p.grant);
      return update(projection, (state) => {
        if (state.useRights[p.grant.grantId] !== undefined)
          throw new Error(`service-use-right-duplicate:${p.grant.grantId}`);
        const conflict = conflictingUseRight(Object.values(state.useRights), p.grant);
        if (conflict !== undefined)
          throw new Error(`service-use-right-conflict:${p.grant.asset.id}:${conflict.grantId}`);
        return {
          ...state,
          useRights: { ...state.useRights, [p.grant.grantId]: p.grant },
        };
      });
    }
    case 'ServiceUseRightExpired': {
      const p = payload as Extract<WorldEvent, { type: 'ServiceUseRightExpired' }>['payload'];
      return update(projection, (state) => {
        const grant = state.useRights[p.grantId];
        if (grant === undefined) throw new Error(`service-use-right-unknown:${p.grantId}`);
        if (grant.status !== 'active') return state;
        return {
          ...state,
          useRights: {
            ...state.useRights,
            [p.grantId]: { ...grant, status: 'expired' },
          },
        };
      });
    }
    case 'ServiceUseRecorded': {
      const p = payload as Extract<WorldEvent, { type: 'ServiceUseRecorded' }>['payload'];
      return update(projection, (state) => {
        if (state.uses[p.use.useId] !== undefined)
          throw new Error(`service-use-duplicate:${p.use.useId}`);
        return { ...state, uses: { ...state.uses, [p.use.useId]: p.use } };
      });
    }
    case 'ServiceOccupancyRecorded': {
      const p = payload as Extract<WorldEvent, { type: 'ServiceOccupancyRecorded' }>['payload'];
      return update(projection, (state) => {
        if (state.occupancies[p.occupancy.occupancyId] !== undefined)
          throw new Error(`service-occupancy-duplicate:${p.occupancy.occupancyId}`);
        return {
          ...state,
          occupancies: { ...state.occupancies, [p.occupancy.occupancyId]: p.occupancy },
        };
      });
    }
    case 'ServiceShipmentStarted': {
      const p = payload as Extract<WorldEvent, { type: 'ServiceShipmentStarted' }>['payload'];
      const shipment = p.shipment;
      const state = serviceStateOf(projection);
      if (state.shipments[shipment.shipmentId] !== undefined)
        throw new Error(`service-shipment-duplicate:${shipment.shipmentId}`);
      let next = adjustHolderInventory(projection, shipment.customerId, shipment.goods, -1, type);
      next = adjustHolderInventory(
        next,
        shipment.carrierId,
        [{ commodity: shipment.fuel.commodity, quantity: shipment.fuel.quantity }],
        -1,
        type,
      );
      return writeServiceProjection(next, {
        ...serviceStateOf(next),
        shipments: {
          ...serviceStateOf(next).shipments,
          [shipment.shipmentId]: shipment,
        },
      });
    }
    case 'ServiceShipmentDelivered': {
      const p = payload as Extract<WorldEvent, { type: 'ServiceShipmentDelivered' }>['payload'];
      const state = serviceStateOf(projection);
      const shipment = state.shipments[p.shipmentId];
      if (shipment === undefined) throw new Error(`service-shipment-unknown:${p.shipmentId}`);
      if (shipment.status !== 'in-transit')
        throw new Error(`service-shipment-not-in-transit:${p.shipmentId}`);
      const next = adjustHolderInventory(projection, shipment.recipientId, shipment.goods, 1, type);
      const updated = { ...shipment, status: 'delivered' as const, deliveredAt: p.at };
      const nextState = serviceStateOf(next);
      return writeServiceProjection(next, {
        ...nextState,
        shipments: { ...nextState.shipments, [p.shipmentId]: updated },
      });
    }
    case 'ServiceEquipmentRestored': {
      const p = payload as Extract<WorldEvent, { type: 'ServiceEquipmentRestored' }>['payload'];
      const current = industryStateOf(projection);
      const batch = current.batches[p.batchId];
      const before = current.toolDurability[p.batchId] ?? batch?.coordinates['durability'];
      if (before === undefined) throw new Error(`service-tool-unknown:${p.batchId}`);
      if (!(p.restored > 0) || Math.abs(before + p.restored - p.durability) > 1e-9)
        throw new Error(`service-tool-restore-mismatch:${p.batchId}`);
      return writeIndustryProjection(projection, {
        ...current,
        toolDurability: { ...current.toolDurability, [p.batchId]: p.durability },
      });
    }
    case 'ServiceEquipmentWorn': {
      const p = payload as Extract<WorldEvent, { type: 'ServiceEquipmentWorn' }>['payload'];
      const current = industryStateOf(projection);
      const batch = current.batches[p.batchId];
      if (batch === undefined) throw new Error(`service-tool-unknown:${p.batchId}`);
      if (!(p.wear > 0) || p.durability < -1e-9)
        throw new Error(`service-tool-wear-invalid:${p.batchId}`);
      const before = current.toolDurability[p.batchId] ?? batch.coordinates['durability'] ?? 1;
      if (Math.abs(before - p.wear - p.durability) > 1e-9)
        throw new Error(`service-tool-wear-mismatch:${p.batchId}`);
      return writeIndustryProjection(projection, {
        ...current,
        toolDurability: { ...current.toolDurability, [p.batchId]: p.durability },
      });
    }
    default:
      return undefined;
  }
}

registerWorldEventApplier(applyServiceEvent);
