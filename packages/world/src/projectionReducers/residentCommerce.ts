import {
  applyCommerceEvent,
  commerceEscrowBalance,
  commerceEscrowStock,
  type CommerceState,
} from '@aivilization/commerce';
import { addInventory, removeInventory, assertMoneySupplyDelta } from '@aivilization/economy';
import { applyEnterpriseCommerceCash, enterpriseMayOperate } from '@aivilization/enterprise';
import type { WorldProjection } from '../projection';
import type { WorldEvent } from '../events';
import { recordTownPrices } from '../outsideTrader';
export function applyResidentCommerceProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'ResidentCommerceCommitted') return undefined;
  if (e.payload.policyVersion !== 'resident-commerce-v1')
    throw new Error('unsupported-commerce-policy');
  let state: CommerceState | undefined = w.residentCommerce;
  for (const event of e.payload.events) {
    if (event.type === 'OrderChanged') {
      const previous = state?.orders[event.order.id];
      const before = previous?.settlement;
      const after = event.order.settlement;
      if (previous && before && after?.status === 'accepted') {
        const strict =
          previous.sellerAccount !== undefined ||
          before.proposedByRole !== undefined ||
          after.respondedByRole !== undefined ||
          after.respondedBy !== undefined;
        const actor = e.payload.actorId;
        if (strict && actor === undefined) throw new Error('commerce-settlement-actor-required');
        if (actor === undefined) {
          state = applyCommerceEvent(state, event);
          continue;
        }
        const seller =
          previous.sellerAccount === undefined
            ? previous.sellerId === actor
            : (() => {
                const enterprise = w.enterprises[previous.sellerAccount.id];
                return enterprise !== undefined && enterpriseMayOperate(enterprise, actor, 'trade');
              })();
        const role =
          actor === previous.buyerId
            ? 'buyer'
            : actor !== previous.buyerId && seller
              ? 'seller'
              : undefined;
        const proposedBy =
          before.proposedByRole ?? (before.authorId === previous.buyerId ? 'buyer' : 'seller');
        if (
          role === undefined ||
          (strict && after.respondedBy !== actor) ||
          (strict && after.respondedByRole !== role) ||
          (after.respondedBy !== undefined && after.respondedBy !== actor) ||
          (after.respondedByRole !== undefined && after.respondedByRole !== role) ||
          role === proposedBy
        )
          throw new Error('commerce-settlement-counterparty-required');
      }
    }
    state = applyCommerceEvent(state, event);
  }
  if (!state) throw new Error('missing-commerce-state');
  const agents = { ...w.agents };
  const enterprises = { ...w.enterprises };
  let enterprisesChanged = false;
  let escrowDelta = 0;
  for (const t of e.payload.transactions) {
    assertMoneySupplyDelta({ transaction: t, moneySupplyDelta: 0 });
    for (const entry of t.entries) {
      if (entry.account.accountId === 'public-service:resident-commerce') {
        escrowDelta += entry.amount;
        continue;
      }
      if (
        entry.account.sector === 'enterprise' &&
        entry.account.accountId.startsWith('enterprise:')
      ) {
        const id = entry.account.accountId.slice('enterprise:'.length),
          enterprise = enterprises[id];
        if (!enterprise) throw new Error('invalid-commerce-balance');
        try {
          enterprises[id] = applyEnterpriseCommerceCash(enterprise, entry.amount);
        } catch {
          throw new Error('invalid-commerce-balance');
        }
        enterprisesChanged = true;
        continue;
      }
      if (entry.account.sector !== 'agent' || !entry.account.accountId.startsWith('agent:'))
        throw new Error('invalid-commerce-account');
      const id = entry.account.accountId.slice(6),
        agent = agents[id];
      if (!agent || agent.balance + entry.amount < 0) throw new Error('invalid-commerce-balance');
      agents[id] = { ...agent, balance: agent.balance + entry.amount };
    }
  }
  const before = w.residentCommerce ? commerceEscrowBalance(w.residentCommerce) : 0;
  if (Math.abs(commerceEscrowBalance(state) - before - escrowDelta) > 1e-8)
    throw new Error('commerce-escrow-mismatch');
  const stockDelta: Record<string, number> = {};
  for (const t of e.payload.stockTransfers) {
    if (!Number.isFinite(t.quantity) || t.quantity <= 0 || t.from === t.to)
      throw new Error('invalid-stock-transfer');
    for (const [id, kind, sign] of [
      [t.from, t.fromKind, -1],
      [t.to, t.toKind, 1],
    ] as const) {
      if (id === 'escrow') {
        stockDelta[t.commodity] = (stockDelta[t.commodity] ?? 0) + sign * t.quantity;
        continue;
      }
      if (kind === 'enterprise') {
        const enterprise = enterprises[id];
        if (!enterprise) throw new Error('unknown-stock-owner');
        enterprises[id] = {
          ...enterprise,
          inventory:
            sign < 0
              ? removeInventory(enterprise.inventory, t.commodity, t.quantity)
              : addInventory(enterprise.inventory, t.commodity, t.quantity),
        };
        enterprisesChanged = true;
        continue;
      }
      const agent = agents[id];
      if (!agent) throw new Error('unknown-stock-owner');
      agents[id] = {
        ...agent,
        inventory:
          sign < 0
            ? removeInventory(agent.inventory, t.commodity, t.quantity)
            : addInventory(agent.inventory, t.commodity, t.quantity),
      };
    }
  }
  const previous = commerceEscrowStock(w.residentCommerce),
    next = commerceEscrowStock(state);
  for (const item of new Set([
    ...Object.keys(previous),
    ...Object.keys(next),
    ...Object.keys(stockDelta),
  ]))
    if (Math.abs((next[item] ?? 0) - (previous[item] ?? 0) - (stockDelta[item] ?? 0)) > 1e-8)
      throw new Error('commerce-stock-mismatch');
  return {
    ...w,
    agents,
    ...(enterprisesChanged ? { enterprises } : {}),
    residentCommerce: state,
    // outside-market-trader-v1: completed orders enter the public price record.
    ...(w.outsideTrader
      ? {
          outsideTrader: recordTownPrices(
            w.outsideTrader,
            w.residentCommerce,
            e.payload.events,
            e.occurredAt,
          ),
        }
      : {}),
  };
}
