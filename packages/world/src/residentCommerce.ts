import {
  orderConfirmationDueAt,
  settleExpiredDeliveredOrders,
  tradeFactsEqual,
  decideCommerce,
  type CommerceCommand,
  type CommerceEvent,
  type CommerceGuidance,
  type CommercePolicy,
  type CommercePorts,
  type CounterPolicy,
  type EnterpriseSellersPolicy,
  type MarketStreetPolicy,
  type Order,
  type OrderSettlementPolicy,
  type StockTransfer,
} from '@aivilization/commerce';
import {
  enterpriseInsider,
  enterpriseMayOperate,
  isEnterpriseOperational,
} from '@aivilization/enterprise';
import { economicAccount, type AccountingTransaction } from '@aivilization/economy';
import type { ControlAuthorizationPort } from '@aivilization/authority';
import { residentProduct } from '@aivilization/materials';
import {
  canonicalJsonDigest,
  createEventEnvelope,
  type RefusalReason,
} from '@aivilization/sim-core';
import { courtRecordKey } from '@aivilization/governance';
import { applyResidentCommerceProjection } from './projectionReducers/residentCommerce';
import type { WorldProjection } from './projection';
import type { WorldEvent } from './events';
import type { UseSpaceConfig } from '@aivilization/industry';
import { commoditySatietyRecovery } from './handlers/physiology';
import { industryStateOf } from './industryProjection';
import { mayOperateWorldPremises } from './premisesAccess';
import { isPickupPoint, shipmentReturned } from './residentLogistics';
import { stateOwnedRecordOf } from './stateOwned';
import { isAgentOnOutwork } from './outwork';
import { hasActiveMarketStall } from './marketCalendar';
import { resolveEnterpriseTradingPlaceId } from './townFacilities';
import { stateOwnedPriceRefusal } from './stateOwned';
const sanitizeOfferIdPart = (raw: string): string =>
  raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24) || 'item';

/**
 * Deterministic pure-ASCII offer ID for Circuit A auto-counters matching `packages/commerce`'s
 * ID regex (`/^[a-zA-Z0-9][a-zA-Z0-9_:-]{0,95}$/`). Stable per `(enterpriseId, commodity)` with
 * an optional `slotIndex` suffix only when reopening after an earlier offer already occupies the base ID.
 */
export function canonicalAutoCounterOfferId(
  enterpriseId: string,
  commodity: string,
  slotIndex?: number,
): string {
  const firmPart = sanitizeOfferIdPart(enterpriseId);
  const asciiGood = commodity
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 16);
  const digest = canonicalJsonDigest({ enterpriseId, commodity }).slice(0, 12);
  const base = `ac:${firmPart}:${asciiGood ? `${asciiGood}-` : ''}${digest}`;
  const full = slotIndex === undefined ? base : `${base}:${slotIndex}`;
  return full.slice(0, 96);
}

export type ResidentCommercePayload = {
  policyVersion: 'resident-commerce-v1';
  /** The resident whose command produced the events; absent on old records. */
  actorId?: string;
  events: readonly CommerceEvent[];
  transactions: readonly AccountingTransaction[];
  stockTransfers: readonly StockTransfer[];
};
/**
 * commerce-enterprise-sellers-v1: the enterprise facts the commerce rules read. Authorization is
 * the same exact-action port the enterprise handlers use; the package boundary stays one-way.
 */
function enterpriseSellerPort(
  w: WorldProjection,
  authorize?: ControlAuthorizationPort,
  memberCollectives?: (agentId: string) => readonly string[],
): NonNullable<CommercePorts['enterprise']> {
  return {
    exists: (id) => Object.hasOwn(w.enterprises, id),
    operational: (id) => {
      const e = w.enterprises[id];
      return e !== undefined && isEnterpriseOperational(e);
    },
    mayAct: (actorId, id) => {
      const e = w.enterprises[id];
      return e !== undefined && enterpriseMayOperate(e, actorId, 'trade', authorize);
    },
    insider: (actorId, id) => {
      const e = w.enterprises[id];
      if (e === undefined) return false;
      // Ordinary non-owner, non-shareholder, non-controller employees buying from their employer's
      // independent corporate ledger with their own cash are legitimate real consumption (not
      // wash-trading self-dealing). Only owners, positive shareholders, and controllers (or
      // members of a controlling collective) are barred as insiders.
      const collectives = memberCollectives?.(actorId) ?? [];
      if (!enterpriseInsider(e, actorId, collectives)) return false;
      if (String(e.ownerAgentId) === actorId) return true;
      if ((e.ownershipShares?.[actorId] ?? 0) > 0) return true;
      const controller = e.control?.controller;
      if (controller?.kind === 'resident' && controller.id === actorId) return true;
      if (
        controller?.kind === 'collective' &&
        collectives.some((collectiveId) => collectiveId === controller.id)
      )
        return true;
      return false;
    },
    balance: (id) => w.enterprises[id]?.balance ?? 0,
    stock: (id, item) => w.enterprises[id]?.inventory[item] ?? 0,
    shop: (id, item) => {
      const e = w.enterprises[id];
      if (e === undefined) return {};
      const placeId = resolveEnterpriseTradingPlaceId(w, e);
      const unitPrice = e.operatingPolicy?.skus[item]?.retailPriceCents;
      return {
        ...(placeId === undefined ? {} : { placeId }),
        ...(unitPrice === undefined ? {} : { unitPrice }),
      };
    },
  };
}
/** Whether somebody could hand goods over now: in town, not on the way and not at anything. */
export const freeToHandOver = (w: WorldProjection, id: string): boolean =>
  w.agents[id] !== undefined &&
  w.transitByAgent?.[id] === undefined &&
  (w.activityTimeByAgent[id]?.availableAt ?? 0) <= w.clock.now;

export function residentCommerceEvent(input: {
  projection: WorldProjection;
  actorId: string;
  command: CommerceCommand;
  requestId: string;
  simulationId: string;
  nextSequence: number;
  /** market-street-v1: which goods are food (the world's eat table). */
  satietyRecoveryByCommodity?: Readonly<Record<string, number>>;
  /** use-space-v1: the seed profiles that decide food/use when present. */
  useSpace?: UseSpaceConfig;
  /** market-street-v1: the public commerce register, read by line id. */
  registerLine?: CommercePorts['registerLine'];
  /** enterprise-enterprise-sellers-v1: how the application authorizes an actor for an enterprise. */
  enterpriseAuthorization?: ControlAuthorizationPort;
  /** commerce-enterprise-sellers-v1: the collectives a resident belongs to (insider checks). */
  memberCollectives?: (agentId: string) => readonly string[];
  /**
   * Body-layer routine errand (daily meal / ward care): allows buying from a stocked local town
   * counter in the same town while idle and not on outwork. Direct resident tool calls leave this
   * unset and still require standing at the counter.
   */
  inTownCounterErrand?: boolean;
}):
  | { accepted: true; events: readonly WorldEvent[] }
  | { accepted: false; reason: RefusalReason; guidance?: CommerceGuidance } {
  const w = input.projection,
    s = w.residentCommerce;
  if (!s) return { accepted: false, reason: 'commerce-not-enabled' };
  if (input.command.type === 'offers.publish' && input.command.asEnterpriseId !== undefined) {
    const priceRefusal = stateOwnedPriceRefusal(
      w,
      input.command.asEnterpriseId,
      input.command.commodity,
      input.command.unitPrice,
    );
    if (priceRefusal !== undefined) return { accepted: false, reason: priceRefusal };
  } else if (input.command.type === 'offers.reprice') {
    const offer = s.offers[input.command.id];
    if (offer?.sellerAccount?.kind === 'enterprise') {
      const priceRefusal = stateOwnedPriceRefusal(
        w,
        offer.sellerAccount.id,
        offer.commodity,
        input.command.unitPrice,
      );
      if (priceRefusal !== undefined) return { accepted: false, reason: priceRefusal };
    }
  }
  const isGridUtilityOffer = (() => {
    if (input.command.type !== 'orders.buy-now') return false;
    const offer = s.offers[input.command.offerId];
    if (offer?.sellerAccount?.kind !== 'enterprise') return false;
    return stateOwnedRecordOf(w, offer.sellerAccount.id)?.commodity === offer.commodity;
  })();
  const isGridUtilityDelivery = (() => {
    if (input.command.type !== 'orders.deliver') return false;
    const order = s.orders[input.command.id];
    if (order?.sellerAccount?.kind !== 'enterprise') return false;
    return stateOwnedRecordOf(w, order.sellerAccount.id)?.commodity === order.commodity;
  })();
  const allowTownWideGrid = input.inTownCounterErrand === true || isGridUtilityOffer;
  const idle = (id: string) => freeToHandOver(w, id);
  const d = decideCommerce(
    s,
    input.actorId,
    w.clock.now,
    input.command,
    {
      exists: (id) => Object.hasOwn(w.agents, id),
      balance: (id) => w.agents[id]?.balance ?? 0,
      stock: (id, item) => w.agents[id]?.inventory[item] ?? 0,
      commodityExists: (name) => {
        if (
          Object.values(w.marketPools).some((pool) => pool.commodity === name) ||
          !!residentProduct(w.materials, name) ||
          // A good a seeded recipe makes or uses exists even where the outside market has no pool
          // for it (town-interdependent-v1 buys and sells raw materials only).
          !!w.materials?.policy.recipes.some(
            (r) => Object.hasOwn(r.inputs, name) || Object.hasOwn(r.outputs, name),
          )
        )
          return true;
        const industry = industryStateOf(w);
        return (
          industry.products.definitions[name] !== undefined ||
          Object.values(industry.batches).some((batch) => batch.definitionId === name)
        );
      },
      coLocated: (a, b) =>
        isGridUtilityDelivery ||
        (idle(a) &&
          idle(b) &&
          w.agents[a]?.locationId !== null &&
          w.agents[a]?.locationId === w.agents[b]?.locationId),
      ...(s.market
        ? {
            // A place of sale is one the seller may operate (a building they control or hold an
            // operator grant in, or a place without a building), or their registered home.
            placeOfSale: (actorId: string, placeId: string) =>
              !Object.hasOwn(w.locations, placeId)
                ? ('unknown-place' as const)
                : mayOperateWorldPremises(w, actorId, placeId) ||
                    w.agents[actorId]?.residenceLocationId === placeId ||
                    hasActiveMarketStall(w, actorId, placeId, w.clock.now)
                  ? undefined
                  : ('may-not-sell-here' as const),
            isAt: (id: string, placeId: string) =>
              (allowTownWideGrid
                ? w.agents[id]?.locationId !== null &&
                  !isAgentOnOutwork(w, id) &&
                  Object.hasOwn(w.locations, placeId)
                : w.agents[id]?.locationId === placeId) && w.transitByAgent?.[id] === undefined,
            edible: (commodity: string) =>
              (commoditySatietyRecovery(
                w,
                input.satietyRecoveryByCommodity ?? {},
                commodity,
                input.useSpace,
              ) ?? 0) > 0,
            ...(input.registerLine ? { registerLine: input.registerLine } : {}),
          }
        : {}),
      // town-logistics-v1: shipped delivery goes by parcel to a pickup point.
      ...(w.residentLogistics
        ? {
            pickupPoint: (placeId: string) => isPickupPoint(w, placeId),
            shipmentReturned: (order: Order) => shipmentReturned(w, order.parcelId),
          }
        : {}),
      ...(s.enterpriseSellers
        ? {
            enterprise: enterpriseSellerPort(
              w,
              input.enterpriseAuthorization,
              input.memberCollectives,
            ),
          }
        : {}),
      // Generic payment parties: residents, enterprises (`enterprise:<id>`) and the town public
      // account (`public`). Payments do not require the two sides to stand together.
      paymentParty: {
        exists: (partyId) => {
          if (partyId === 'public') return true;
          if (w.agents[partyId] !== undefined) return true;
          const prefixed = partyId.startsWith('enterprise:')
            ? partyId.slice('enterprise:'.length)
            : undefined;
          if (prefixed !== undefined)
            return (
              w.enterprises[prefixed] !== undefined && w.enterprises[prefixed].status !== 'closed'
            );
          return w.enterprises[partyId] !== undefined && w.enterprises[partyId].status !== 'closed';
        },
        canonicalId: (partyId) => {
          if (partyId === 'public') return 'public';
          if (w.agents[partyId] !== undefined) return partyId;
          if (partyId.startsWith('enterprise:')) return partyId;
          return w.enterprises[partyId] === undefined ? partyId : `enterprise:${partyId}`;
        },
        balance: (partyId) => {
          if (partyId === 'public') return w.treasury ?? 0;
          const agent = w.agents[partyId];
          if (agent !== undefined) return agent.balance;
          const enterpriseId = partyId.startsWith('enterprise:')
            ? partyId.slice('enterprise:'.length)
            : partyId;
          return w.enterprises[enterpriseId]?.balance ?? 0;
        },
        accountOf: (partyId) => {
          if (partyId === 'public') return economicAccount('treasury', 'public-treasury');
          if (w.agents[partyId] !== undefined) return economicAccount('agent', partyId);
          const enterpriseId = partyId.startsWith('enterprise:')
            ? partyId.slice('enterprise:'.length)
            : partyId;
          return economicAccount('enterprise', enterpriseId);
        },
        canActAsEnterprise: (actorId, enterpriseId) => {
          const enterprise = w.enterprises[enterpriseId];
          return (
            enterprise !== undefined &&
            enterprise.status === 'active' &&
            enterpriseMayOperate(enterprise, actorId, 'trade', input.enterpriseAuthorization)
          );
        },
      },
    },
    input.requestId,
  );
  if (!d.accepted) return d;
  // A party who died has no account and no hands: what they left is in estate custody.
  const accountMissing = (account: { sector: string; accountId: string }) =>
    account.sector === 'agent'
      ? !w.agents[account.accountId.slice('agent:'.length)]
      : account.sector === 'enterprise'
        ? !w.enterprises[account.accountId.slice('enterprise:'.length)]
        : account.sector === 'treasury'
          ? account.accountId !== 'treasury:public-treasury'
          : false;
  const endpointMissing = (id: string, kind: 'enterprise' | undefined) =>
    id === 'escrow' ? false : kind === 'enterprise' ? !w.enterprises[id] : !w.agents[id];
  if (
    d.transactions.some((t) => t.entries.some((x) => accountMissing(x.account))) ||
    d.stockTransfers.some(
      (t) => endpointMissing(t.from, t.fromKind) || endpointMissing(t.to, t.toKind),
    )
  )
    return { accepted: false, reason: 'commerce-party-not-in-town' };
  return {
    accepted: true,
    events: [
      createEventEnvelope({
        id: input.requestId + ':commerce',
        simulationId: input.simulationId,
        type: 'ResidentCommerceCommitted',
        sequence: input.nextSequence,
        occurredAt: w.clock.now,
        payload: {
          policyVersion: 'resident-commerce-v1' as const,
          // Only a settlement answer needs the responding actor on replay; keeping it off every
          // other commit leaves ordinary commerce records byte-for-byte unchanged.
          ...(d.events.some(
            (event) =>
              event.type === 'OrderChanged' &&
              event.order.settlement !== undefined &&
              event.order.settlement.status !== 'proposed',
          )
            ? { actorId: input.actorId }
            : {}),
          events: d.events,
          transactions: d.transactions,
          stockTransfers: d.stockTransfers,
        },
      }),
    ],
  };
}
export function enableResidentCommerceEvent(input: {
  simulationId: string;
  requestId: string;
  nextSequence: number;
  at: number;
  policy: CommercePolicy;
  /** commerce-enterprise-sellers-v1 / commerce-counter-v1: explicit enablement, recorded. */
  enterpriseSellers?: EnterpriseSellersPolicy;
  counter?: CounterPolicy;
  /** market-street-v1, needed by a counter; recorded with the enablement. */
  marketStreet?: MarketStreetPolicy;
  /** order-settlement-v2, recorded with the enablement. */
  orderSettlement?: OrderSettlementPolicy;
}): WorldEvent {
  return createEventEnvelope({
    id: input.requestId + ':commerce-enabled',
    simulationId: input.simulationId,
    type: 'ResidentCommerceCommitted',
    sequence: input.nextSequence,
    occurredAt: input.at,
    payload: {
      policyVersion: 'resident-commerce-v1' as const,
      events: [
        {
          type: 'CommerceEnabled' as const,
          policy: input.policy,
          ...(input.marketStreet ? { marketStreet: input.marketStreet } : {}),
          ...(input.orderSettlement ? { orderSettlement: input.orderSettlement } : {}),
          ...(input.enterpriseSellers ? { enterpriseSellers: input.enterpriseSellers } : {}),
          ...(input.counter ? { counter: input.counter } : {}),
        },
      ],
      transactions: [],
      stockTransfers: [],
    },
  });
}

/** order-settlement-v2: delivered orders the town confirmed when their window passed. */
export type ResidentOrdersAutoConfirmedPayload = {
  readonly policyVersion: 'order-settlement-v2';
  readonly at: number;
  readonly orderIds: readonly string[];
  readonly commerce: ResidentCommercePayload;
};

/**
 * The next instant a delivered order confirms itself; undefined: none due (or v1). An order with an
 * open court case waits for the ruling or the lapse and is no boundary: the clock never stops at a
 * moment where nothing can settle.
 */
export function nextOrderConfirmationBoundary(w: WorldProjection): number | undefined {
  const commerce = w.residentCommerce;
  if (!commerce?.orderSettlement) return undefined;
  const cases = w.publicCourts?.openByRecord ?? {};
  let next: number | undefined;
  for (const order of Object.values(commerce.orders)) {
    const due = orderConfirmationDueAt(commerce, order);
    if (due === undefined || Object.hasOwn(cases, courtRecordKey({ kind: 'order', id: order.id })))
      continue;
    if (next === undefined || due < next) next = due;
  }
  return next;
}

function decideOrderAutoConfirmation(w: WorldProjection, transactionId: string) {
  const commerce = w.residentCommerce;
  if (!commerce) return undefined;
  // An order with an open court case waits for the ruling or the lapse.
  const cases = w.publicCourts?.openByRecord ?? {};
  return settleExpiredDeliveredOrders(commerce, w.clock.now, {
    hasOpenCase: (id) => Object.hasOwn(cases, courtRecordKey({ kind: 'order', id })),
    transactionId,
    enterprise: {
      operational: (id) => {
        const e = w.enterprises[id];
        return e !== undefined && isEnterpriseOperational(e);
      },
    },
  });
}

/**
 * order-settlement-v2, at a clock instant: every delivered order whose confirmation window has
 * passed and that no court case is open on is confirmed as the buyer's confirmation would: escrow
 * to the seller, held goods to the buyer. Undefined when nothing is due. Replay recomputes it.
 */
export function residentOrdersAutoConfirmedEvent(input: {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): WorldEvent | undefined {
  const w = input.projection;
  const decided = decideOrderAutoConfirmation(w, input.requestId);
  if (!decided || !w.residentCommerce?.orderSettlement) return undefined;
  return createEventEnvelope({
    id: input.requestId,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: w.clock.now,
    type: 'ResidentOrdersAutoConfirmed' as const,
    payload: {
      policyVersion: w.residentCommerce.orderSettlement.version,
      at: w.clock.now,
      orderIds: decided.orderIds,
      commerce: {
        policyVersion: 'resident-commerce-v1',
        events: decided.events,
        transactions: decided.transactions,
        stockTransfers: decided.stockTransfers,
      },
    } satisfies ResidentOrdersAutoConfirmedPayload,
  });
}

/** Replays an auto-confirmation only when the world decides exactly the same now. */
export function applyResidentOrdersAutoConfirmedProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'ResidentOrdersAutoConfirmed') return undefined;
  const p = e.payload;
  const decided = decideOrderAutoConfirmation(w, e.id);
  if (
    !decided ||
    p.at !== w.clock.now ||
    e.occurredAt !== w.clock.now ||
    p.policyVersion !== w.residentCommerce?.orderSettlement?.version ||
    !tradeFactsEqual(
      { orderIds: p.orderIds, ...p.commerce },
      {
        orderIds: decided.orderIds,
        policyVersion: 'resident-commerce-v1',
        events: decided.events,
        transactions: decided.transactions,
        stockTransfers: decided.stockTransfers,
      },
    )
  )
    throw new Error('order-auto-confirmation-mismatch');
  const next = applyResidentCommerceProjection(w, {
    ...e,
    type: 'ResidentCommerceCommitted',
    payload: p.commerce,
  });
  if (!next) throw new Error('order-auto-confirmation-mismatch');
  return next;
}
