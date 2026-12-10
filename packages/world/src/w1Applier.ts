/**
 * The W1 world-event appliers (integration point).
 *
 * Wave 1b tracks froze their event payloads outside the `WorldEvent` union so an unhandled fact
 * could never enter a legacy town's replay. This module is the one place that joins them: every
 * implemented W1 event has exactly one branch here.
 *
 * Three families own projection state and apply it exactly:
 * - `PortTradeSettledV3` and `DefinitionTransferPosted` move inventory, an account and the money
 *   supply by the transaction their payload records;
 * - `ReportPeriodClosed` is a validated marker (the statements are folds of committed entries).
 *
 * The remaining W1 events are facts of aggregates that are not part of the world projection: the
 * qualification register, pledges and bilateral loans (`society`/`credit`), leases (`premises`),
 * standing orders (`commerce`) and dining/experience (`commerce`/`society`). Their handlers own
 * those ledgers; replaying the world projection must validate the fact, not create a second copy
 * of a ledger it does not own. A domestic balanced transaction carried by such an event (a
 * standing-order purchase, a sector-tax assessment, a lease premium, a loan's principal or a loan
 * repayment) is applied to the named accounts so a later event in the same journal sees the same
 * balances. A lease or loan fact committed before it carried its transaction stays fact-only.
 *
 * Every resident/enterprise table write goes through `cowSet`: a payload spread here would break
 * the commit draft's table identity and roll an earlier event's debit back (RFC W1 D15).
 */
import {
  addInventory,
  calculateCirculatingMoneyDelta,
  removeInventory,
  type AccountingTransaction,
  type EconomicAccountSector,
} from '@aivilization/economy';
import type { WorldProjection, W1DiningReservation } from './projection';
import { cowSet } from './projectionDraft';
import { applyDefinitionTransferPosted } from './handlers/definitionTransfers';
import { applyPortTradeSettledV3 } from './handlers/outsidePort';
import { applyDeliveryBatches } from './handlers/standingOrders';
import { applyReportPeriodClosed } from './handlers/reports';
import type { WorldEvent } from './events';
import { registerWorldEventApplier } from './applierRegistry';

const nonEmpty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

function applyDomesticTransaction(
  projection: WorldProjection,
  transaction: AccountingTransaction,
  eventType: string,
): WorldProjection {
  const delta = calculateCirculatingMoneyDelta(transaction);
  if (Math.abs(delta) > 1e-9) throw new Error(`w1-domestic-transaction-moves-supply:${eventType}`);
  let next = projection;
  for (const entry of transaction.entries) {
    if (entry.amount === 0) continue;
    const sector = entry.account.sector;
    const ownerId = entry.account.accountId.slice(sector.length + 1);
    if (!nonEmpty(ownerId)) throw new Error(`w1-transaction-account-missing:${eventType}`);
    next = creditAccount(next, sector, ownerId, entry.amount, eventType);
  }
  return next;
}

function creditAccount(
  projection: WorldProjection,
  sector: EconomicAccountSector,
  ownerId: string,
  amount: number,
  eventType: string,
): WorldProjection {
  if (sector === 'treasury') {
    const treasury = (projection.treasury ?? 0) + amount;
    if (treasury < -1e-9) throw new Error(`w1-treasury-overdrawn:${eventType}`);
    return { ...projection, treasury };
  }
  if (sector === 'agent') {
    const agent = projection.agents[ownerId];
    if (agent === undefined) throw new Error(`w1-unknown-agent:${eventType}:${ownerId}`);
    if (agent.balance + amount < -1e-9)
      throw new Error(`w1-agent-overdrawn:${eventType}:${ownerId}`);
    return {
      ...projection,
      agents: cowSet('agents', projection.agents, ownerId, {
        ...agent,
        balance: agent.balance + amount,
      }),
    };
  }
  if (sector === 'enterprise') {
    const enterprise = projection.enterprises[ownerId];
    if (enterprise === undefined) throw new Error(`w1-unknown-enterprise:${eventType}:${ownerId}`);
    if (enterprise.balance + amount < -1e-9)
      throw new Error(`w1-enterprise-overdrawn:${eventType}:${ownerId}`);
    return {
      ...projection,
      enterprises: cowSet('enterprises', projection.enterprises, ownerId, {
        ...enterprise,
        balance: enterprise.balance + amount,
      }),
    };
  }
  if (sector === 'collective') {
    const accounts = projection.commonAccounts;
    const account = accounts?.accounts[ownerId];
    if (accounts === undefined || account === undefined)
      throw new Error(`w1-unknown-collective:${eventType}:${ownerId}`);
    if (account.balance + amount < -1e-9)
      throw new Error(`w1-collective-overdrawn:${eventType}:${ownerId}`);
    return {
      ...projection,
      commonAccounts: {
        ...accounts,
        accounts: {
          ...accounts.accounts,
          [ownerId]: {
            ...account,
            balance: account.balance + amount,
            revision: account.revision + 1,
          },
        },
      },
    };
  }
  throw new Error(`w1-transaction-sector-unsupported:${eventType}:${sector}`);
}

function requireName(value: unknown, field: string, eventType: string): void {
  if (!nonEmpty(value)) throw new Error(`w1-event-field-missing:${eventType}:${field}`);
}

/** The stock owner a standing-order delivery names: an enterprise when one exists, else an agent. */
type InventoryParty = {
  readonly kind: 'agent' | 'enterprise';
  readonly inventory: Readonly<Record<string, number>>;
};

function inventoryPartyOf(
  projection: WorldProjection,
  id: string,
  eventType: string,
): InventoryParty | undefined {
  const enterprise = projection.enterprises[id];
  if (enterprise !== undefined) return { kind: 'enterprise', inventory: enterprise.inventory };
  const agent = projection.agents[id];
  if (agent !== undefined) return { kind: 'agent', inventory: agent.inventory };
  throw new Error(`w1-unknown-inventory-party:${eventType}:${id}`);
}

function setInventoryParty(
  projection: WorldProjection,
  party: InventoryParty,
  id: string,
  inventory: Readonly<Record<string, number>>,
): WorldProjection {
  if (party.kind === 'enterprise') {
    const enterprise = projection.enterprises[id];
    if (enterprise === undefined) throw new Error(`w1-unknown-enterprise:inventory:${id}`);
    return {
      ...projection,
      enterprises: cowSet('enterprises', projection.enterprises, id, { ...enterprise, inventory }),
    };
  }
  const agent = projection.agents[id];
  if (agent === undefined) throw new Error(`w1-unknown-agent:inventory:${id}`);
  return {
    ...projection,
    agents: cowSet('agents', projection.agents, id, { ...agent, inventory }),
  };
}

/**
 * Move exactly the delivered quantity from the seller to the buyer in the same event as the cash.
 * A seller that never held the stock fails the replay instead of silently delivering goods it did
 * not have.
 */
function applyStandingOrderDelivery(
  projection: WorldProjection,
  delivery: NonNullable<
    Extract<WorldEvent, { type: 'StandingOrderExecuted' }>['payload']['delivery']
  >,
): WorldProjection {
  const { commodity, quantity, sellerId, buyerId } = delivery;
  if (!nonEmpty(commodity) || !Number.isFinite(quantity) || quantity <= 0)
    throw new Error('w1-standing-order-delivery-invalid');
  let next = projection;
  const movements = delivery.batchMovements ?? [];
  if (movements.length > 0) {
    // The seller's tracked batches move with the goods in the same event: a consumed batch
    // becomes the buyer's batch, a batch spoiled at the touch is the seller's extra loss. The
    // batch store and the inventory totals therefore never disagree after a delivery.
    const materials = next.materials;
    const state = materials?.processV2;
    if (materials === undefined || state === undefined)
      throw new Error('w1-standing-order-batches-without-process-state');
    let delivered = 0;
    let spoiled = 0;
    for (const movement of movements) {
      if (movement.ownerId !== sellerId) throw new Error('w1-standing-order-batch-owner-mismatch');
      if (!Number.isFinite(movement.quantity) || movement.quantity <= 0)
        throw new Error('w1-standing-order-batch-quantity-invalid');
      if (movement.type === 'BatchSpoiled') spoiled += movement.quantity;
      else delivered += movement.quantity;
    }
    if (delivered > quantity + 1e-9) throw new Error('w1-standing-order-batches-exceed-delivery');
    next = {
      ...next,
      materials: {
        ...materials,
        processV2: applyDeliveryBatches(state, movements, buyerId, commodity),
      },
    };
    if (spoiled > 0) {
      const loser = inventoryPartyOf(next, sellerId, 'StandingOrderExecuted');
      if (loser === undefined) throw new Error(`w1-unknown-inventory-party:${sellerId}`);
      next = setInventoryParty(
        next,
        loser,
        sellerId,
        removeInventory(loser.inventory, commodity, spoiled),
      );
    }
  }
  const seller = inventoryPartyOf(next, sellerId, 'StandingOrderExecuted');
  if (seller === undefined) throw new Error(`w1-unknown-inventory-party:${sellerId}`);
  if ((seller.inventory[commodity] ?? 0) < quantity - 1e-9)
    throw new Error(`w1-standing-order-seller-out-of-stock:${commodity}`);
  next = setInventoryParty(
    next,
    seller,
    sellerId,
    removeInventory(seller.inventory, commodity, quantity),
  );
  const buyer = inventoryPartyOf(next, buyerId, 'StandingOrderExecuted');
  if (buyer === undefined) throw new Error(`w1-unknown-inventory-party:${buyerId}`);
  next = setInventoryParty(
    next,
    buyer,
    buyerId,
    addInventory(buyer.inventory, commodity, quantity),
  );
  return next;
}

/** Apply one served-meal fact's seat and kitchen reservations to the committed calendar. */
function applyDiningReservation(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'DiningServiceServed' }>,
): WorldProjection {
  const payload = event.payload;
  requireName(payload.orderId, 'orderId', event.type);
  requireName(payload.customerId, 'customerId', event.type);
  requireName(payload.chefId, 'chefId', event.type);
  requireName(payload.seatStationId, 'seatStationId', event.type);
  requireName(payload.kitchenStationId, 'kitchenStationId', event.type);
  if (
    payload.from === undefined ||
    payload.to === undefined ||
    !Number.isSafeInteger(payload.from) ||
    !Number.isSafeInteger(payload.to) ||
    payload.from < 0 ||
    payload.to <= payload.from
  )
    // An old fact did not record its interval; nothing can be reconstructed from it, and replaying
    // it must not invent occupancy.
    return projection;
  if (!Number.isSafeInteger(payload.seatSlot) || payload.seatSlot < 0)
    throw new Error('w1-dining-seat-slot-invalid');
  if (!Number.isSafeInteger(payload.kitchenSlot) || payload.kitchenSlot < 0)
    throw new Error('w1-dining-kitchen-slot-invalid');
  const reservations: Record<string, W1DiningReservation> = {
    ...(projection.w1Dining?.reservations ?? {}),
  };
  const add = (lane: 'seat' | 'kitchen') => {
    const sessionId = `${payload.orderId}:${lane}`;
    if (reservations[sessionId] !== undefined)
      throw new Error(`w1-dining-duplicate-reservation:${sessionId}`);
    reservations[sessionId] = {
      sessionId,
      processId: payload.processId,
      stationId: lane === 'seat' ? payload.seatStationId : payload.kitchenStationId,
      actorId: lane === 'seat' ? payload.customerId : payload.chefId,
      slot: lane === 'seat' ? payload.seatSlot : payload.kitchenSlot,
      from: payload.from!,
      to: payload.to!,
    };
  };
  add('seat');
  add('kitchen');
  return { ...projection, w1Dining: { reservations } };
}

/** One W1 event applied to the projection; `undefined` means "not a W1 event". */
export function applyW1ProjectionEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  switch (event.type) {
    case 'PortTradeSettledV3':
      return applyPortTradeSettledV3(projection, event);
    case 'DefinitionTransferPosted':
      return applyDefinitionTransferPosted(projection, event);
    case 'ReportPeriodClosed':
      return applyReportPeriodClosed(projection, event);
    case 'StandingOrderExecuted': {
      const payload = event.payload;
      requireName(payload.orderId, 'orderId', event.type);
      if (payload.transaction === undefined) throw new Error('w1-event-field-missing:order-txn');
      const paid = applyDomesticTransaction(projection, payload.transaction, event.type);
      return payload.delivery === undefined
        ? paid
        : applyStandingOrderDelivery(paid, payload.delivery);
    }
    case 'DiningServiceServed':
      return applyDiningReservation(projection, event);
    case 'LeaseSigned':
    case 'BilateralLoanIssued':
    case 'BilateralLoanPaid': {
      // The owning aggregate keeps the lease or loan; the money it moved in the same commit is a
      // domestic balanced transaction the projection applies, so a later event sees the balances.
      const transaction = event.payload.transaction;
      return transaction === undefined
        ? projection
        : applyDomesticTransaction(projection, transaction, event.type);
    }
    case 'StandingOrderStopped':
    case 'StandingOrderChanged':
    case 'LeaseTransferred':
    case 'LeaseRentDue':
    case 'LeaseBreached':
    case 'PledgeRegistered':
    case 'PledgeReleased':
    case 'PledgeDefaultTransferred':
    case 'SkillTierPracticeRecorded':
    case 'SkillTierQualificationGranted':
    case 'SkillTierQualificationRevoked':
    case 'BilateralLoanBreached':
    case 'BilateralLoanDefaulted':
      // Fact-only for the world projection; the owning aggregate applies it in its own context.
      return projection;
    case 'SectorTaxCharged': {
      const payload = event.payload;
      if (payload.transaction === undefined) return projection;
      return applyDomesticTransaction(projection, payload.transaction, event.type);
    }
    default:
      return undefined;
  }
}

// W1 is the first registered family. Registration is a side effect of importing this module;
// `worldAppliers.ts` guarantees it is imported before the projection dispatches.
registerWorldEventApplier(applyW1ProjectionEvent);
