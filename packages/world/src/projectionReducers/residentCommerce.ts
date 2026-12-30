import { withEntrusted } from '../entrusted';
import { houseDoor, soldAt, trafficOf, withLoad } from '../traffic';
import { withFreight } from '../freight';
import { BUILDERS_FUND, settlementOf, withSettlementTrade, withSiteSupplied } from '../settlement';
import { movePublicServiceBalance } from '../publicServices';
import { withCustom } from '../customBook';
import { withFirmDaysClosed, withGoodsBought, withGoodsHanded } from '../firmBooks';
import {
  applyCommerceEvent,
  commerceEscrowBalance,
  commerceEscrowStock,
  decideCommerce,
  type CommerceCommand,
  type CommercePorts,
  type CommerceState,
  type Offer,
  type Order,
} from '@aivilization/commerce';
import { cowRecord } from '../projectionDraft';
import {
  addInventory,
  removeInventory,
  assertMoneySupplyDelta,
  roundCents,
} from '@aivilization/economy';
import { canonicalJsonDigest, refusalLine } from '@aivilization/sim-core';
import {
  applyEnterpriseCommerceCash,
  enterpriseMayOperate,
  isEnterpriseOperational,
} from '@aivilization/enterprise';
import type { WorldProjection } from '../projection';
import type { WorldEvent } from '../events';
import { recordMarketCrowd } from '../marketCalendar';
import { goodsLeftOnSale } from '../goodsOnSale';
export function applyResidentCommerceProjection(
  w: WorldProjection,
  e: WorldEvent,
  /** Internal: the court has already proved this ruling; its settlement is not a bilateral answer. */
  options?: { readonly verifiedCourtRuling?: boolean },
): WorldProjection | undefined {
  if (e.type === 'PassersByServed') return applyPassersByServed(w, e);
  if (e.type === 'GoodsSpoiled') return applyGoodsSpoiled(w, e);
  if (e.type === 'EnterpriseEquipmentValued') return applyEquipmentValued(w, e);
  if (e.type !== 'ResidentCommerceCommitted') return undefined;
  if (e.payload.policyVersion !== 'resident-commerce-v1')
    throw new Error('unsupported-commerce-policy');
  let state: CommerceState | undefined = w.residentCommerce;
  for (const event of e.payload.events) {
    if (event.type === 'OrderChanged') {
      const previous = state?.orders[event.order.id];
      const before = previous?.settlement;
      const after = event.order.settlement;
      const strictAccept =
        options?.verifiedCourtRuling !== true &&
        previous !== undefined &&
        before?.status === 'proposed' &&
        event.order.status === 'settled' &&
        (previous.sellerAccount !== undefined || before.proposedByRole !== undefined);
      if (strictAccept && state) {
        const actor = e.payload.actorId;
        if (actor === undefined) throw new Error('commerce-settlement-actor-required');
        const enterprisePort: NonNullable<CommercePorts['enterprise']> = {
          exists: (id) => Object.hasOwn(w.enterprises, id),
          operational: (id) => {
            const enterprise = w.enterprises[id];
            return enterprise !== undefined && isEnterpriseOperational(enterprise);
          },
          mayAct: (residentId, enterpriseId) => {
            const enterprise = w.enterprises[enterpriseId];
            return (
              enterprise !== undefined && enterpriseMayOperate(enterprise, residentId, 'trade')
            );
          },
          insider: () => false,
          balance: (id) => w.enterprises[id]?.balance ?? 0,
          stock: (id, commodity) => w.enterprises[id]?.inventory[commodity] ?? 0,
        };
        const ports: CommercePorts = {
          exists: (id) => Object.hasOwn(w.agents, id),
          balance: (id) => w.agents[id]?.balance ?? 0,
          stock: (id, commodity) => w.agents[id]?.inventory[commodity] ?? 0,
          coLocated: () => false,
          commodityExists: () => true,
          enterprise: enterprisePort,
        };
        const expected = decideCommerce(
          state,
          actor,
          e.occurredAt,
          {
            type: 'orders.respond-settlement',
            id: event.order.id,
            expectedRevision: previous.revision,
            accept: true,
          },
          ports,
          `${e.id}:settlement`,
        );
        if (!expected.accepted)
          throw new Error(`commerce-settlement-decision-refused:${refusalLine(expected.reason)}`);
        const expectedOrder = expected.events.find(
          (candidate): candidate is Extract<typeof candidate, { type: 'OrderChanged' }> =>
            candidate.type === 'OrderChanged',
        );
        if (
          !expectedOrder ||
          canonicalJsonDigest(expectedOrder.order) !== canonicalJsonDigest(event.order)
        )
          throw new Error('commerce-settlement-order-mismatch');
        const transactionShape = (
          transactions: readonly {
            entries: readonly { account: { accountId: string; sector: string }; amount: number }[];
          }[],
        ) =>
          transactions.map((transaction) =>
            transaction.entries.map((entry) => ({
              accountId: entry.account.accountId,
              sector: entry.account.sector,
              amount: entry.amount,
            })),
          );
        if (
          canonicalJsonDigest(transactionShape(expected.transactions)) !==
          canonicalJsonDigest(transactionShape(e.payload.transactions))
        )
          throw new Error('commerce-settlement-cash-endpoint-mismatch');
        if (
          canonicalJsonDigest(expected.stockTransfers) !==
          canonicalJsonDigest(e.payload.stockTransfers)
        )
          throw new Error('commerce-settlement-stock-endpoint-mismatch');
        state = applyCommerceEvent(state, event);
        continue;
      }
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
        // The accepted statement is the actor's own signature, and the money/goods endpoints
        // must be exactly the proposal's, never a third party.
        const statement = event.order.statements.at(-1);
        if (!statement || statement.kind !== 'settlement-accepted' || statement.authorId !== actor)
          throw new Error('commerce-settlement-statement-mismatch');
        const refund = before.refundAmount;
        const released = previous.escrow - refund;
        const sellerAvailable =
          previous.sellerAccount === undefined ||
          (() => {
            const seller = w.enterprises[previous.sellerAccount.id];
            return seller !== undefined && isEnterpriseOperational(seller);
          })();
        const sellerId = previous.sellerAccount ? previous.sellerAccount.id : previous.sellerId;
        const sellerKind = previous.sellerAccount ? ('enterprise' as const) : undefined;
        const expectedOrder = {
          ...previous,
          revision: previous.revision + 1,
          status: 'settled' as const,
          escrow: 0,
          stockHeld: 0,
          refunded: previous.refunded + refund,
          settlement: {
            ...before,
            status: 'accepted' as const,
            respondedBy: actor,
            respondedByRole: role,
          },
          statements: [
            ...previous.statements,
            {
              authorId: actor,
              kind: 'settlement-accepted',
              content: before.terms,
              at: statement.at,
            },
          ],
        };
        if (canonicalJsonDigest(expectedOrder) !== canonicalJsonDigest(event.order))
          throw new Error('commerce-settlement-order-mismatch');
        const buyerAccount = previous.buyerAccount
          ? `enterprise:${previous.buyerAccount.id}`
          : `agent:${previous.buyerId}`;
        const escrowAccount = 'public-service:resident-commerce';
        const expectedCash: { from: string; to: string; amount: number }[] = [];
        if (refund > 0)
          expectedCash.push({
            from: escrowAccount,
            to: buyerAccount,
            amount: refund,
          });
        if (released > 0)
          expectedCash.push({
            from: escrowAccount,
            to: sellerAvailable ? `${sellerKind ?? 'agent'}:${sellerId}` : buyerAccount,
            amount: released,
          });
        const actualCash = e.payload.transactions.map((transaction) => {
          const from = transaction.entries.filter((entry) => entry.amount < 0);
          const to = transaction.entries.filter((entry) => entry.amount > 0);
          if (from.length !== 1 || to.length !== 1)
            throw new Error('commerce-settlement-cash-endpoint-mismatch');
          return {
            from: from[0]!.account.accountId,
            to: to[0]!.account.accountId,
            amount: to[0]!.amount,
          };
        });
        const cashKey = (entry: { from: string; to: string; amount: number }) =>
          `${entry.from}|${entry.to}|${entry.amount}`;
        if (
          actualCash.length !== expectedCash.length ||
          actualCash.map(cashKey).sort().join('\n') !== expectedCash.map(cashKey).sort().join('\n')
        )
          throw new Error('commerce-settlement-cash-endpoint-mismatch');
        const expectedStock =
          previous.stockHeld > 0
            ? [
                {
                  from: 'escrow',
                  to: sellerId,
                  ...(sellerKind === undefined ? {} : { toKind: sellerKind }),
                  commodity: previous.commodity,
                  quantity: previous.stockHeld,
                },
              ]
            : [];
        const actualStock = e.payload.stockTransfers.map((transfer) => ({
          from: transfer.from,
          to: transfer.to,
          ...(transfer.toKind === undefined ? {} : { toKind: transfer.toKind }),
          commodity: transfer.commodity,
          quantity: transfer.quantity,
        }));
        const stockKey = (entry: {
          from: string;
          to: string;
          toKind?: string;
          commodity: string;
          quantity: number;
        }) =>
          `${entry.from}|${entry.to}|${entry.toKind ?? ''}|${entry.commodity}|${entry.quantity}`;
        if (
          actualStock.length !== expectedStock.length ||
          actualStock.map(stockKey).sort().join('\n') !==
            expectedStock.map(stockKey).sort().join('\n')
        )
          throw new Error('commerce-settlement-stock-endpoint-mismatch');
      }
    }
    state = applyCommerceEvent(state, event);
  }
  if (!state) throw new Error('missing-commerce-state');
  const agents = cowRecord('agents', w.agents);
  const enterprises = cowRecord('enterprises', w.enterprises);
  let enterprisesChanged = false;
  // The public account reads as zero when a town never recorded a treasury slice; a payment into
  // it must create that slice rather than reject a valid payee.
  let treasury = w.treasury ?? 0;
  let treasuryChanged = false;
  let escrowDelta = 0;
  // A firm that buys in this commit (a local wholesale purchase, `buyerAccount`): its cash out is
  // a purchase in its books (进货), a refund to it takes the purchase back. Any other firm in it
  // sells, except where money alone was handed over: nothing was bought with that.
  const buyingFirms = new Set(
    e.payload.events.flatMap((event) =>
      event.type === 'OrderChanged' && event.order.buyerAccount !== undefined
        ? [event.order.buyerAccount.id]
        : [],
    ),
  );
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
          enterprises[id] = applyEnterpriseCommerceCash(
            enterprise,
            entry.amount,
            t.reason === ('payments.transfer' satisfies CommerceCommand['type'])
              ? 'handed'
              : buyingFirms.has(id)
                ? 'purchase'
                : 'sale',
          );
        } catch {
          throw new Error('invalid-commerce-balance');
        }
        enterprisesChanged = true;
        continue;
      }
      if (entry.account.sector === 'treasury') {
        if (entry.account.accountId !== 'treasury:public-treasury' || treasury + entry.amount < 0)
          throw new Error('invalid-commerce-balance');
        treasury += entry.amount;
        treasuryChanged = true;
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
      // It is on the way to them, not in their stock.
      if (sign === 1 && t.drivenFrom !== undefined) continue;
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
  const projected: WorldProjection = {
    ...w,
    agents,
    ...(enterprisesChanged ? { enterprises } : {}),
    ...(treasuryChanged ? { treasury } : {}),
    residentCommerce: state,
  };
  // What a firm paid a piece, once it has the goods; a refund takes the lot back.
  const bought = e.payload.events.reduce((world, event) => {
    if (event.type !== 'OrderChanged' || event.order.buyerAccount === undefined) return world;
    const { id, buyerAccount, commodity, quantity, status, kind, total } = event.order;
    const paidBefore = hasGoods(w.residentCommerce?.orders[id]?.status);
    const sign = Number(hasGoods(status)) - Number(paidBefore);
    return kind !== 'goods' || sign === 0
      ? world
      : withGoodsBought(world, buyerAccount.id, commodity, sign * quantity, sign * total);
  }, projected);
  // Goods that change hands with no order and no money are somebody's own, brought in or taken out.
  const isHandOver = e.payload.events.length === 0 && e.payload.transactions.length === 0;
  const handed = (isHandOver ? e.payload.stockTransfers : []).reduce((world, one) => {
    const { from, fromKind, to, toKind, commodity: good, quantity } = one;
    const after =
      fromKind === 'enterprise' ? withGoodsHanded(world, from, { [good]: -quantity }) : world;
    return toKind === 'enterprise' ? withGoodsHanded(after, to, { [good]: quantity }) : after;
  }, bought);
  return e.payload.stockTransfers.reduce(
    (world, one, index) =>
      one.drivenFrom === undefined
        ? world
        : withFreight(world, {
            id: `${e.id}:${index}`,
            goods: one.commodity,
            quantity: one.quantity,
            for: { kind: 'enterprise', id: one.to, buyerId: one.buyerId ?? one.to },
            from: one.drivenFrom,
            orderedAt: e.occurredAt,
            readyAt: e.occurredAt,
          }),
    handed,
  );
}

/**
 * What people from outside the town bought, each serving off a counter's shelf or off a stall out of
 * the seller's stock, never under the price asked. The money comes from outside into the seller's
 * account (a firm's, as its sales, or the resident's), so the money supply grows by what they paid.
 */
export function soldToOutsiders(
  w: WorldProjection,
  servings: Extract<WorldEvent, { type: 'PassersByServed' }>['payload']['servings'],
  /** An account of the town that pays, in place of somebody outside. */
  fund?: string,
): WorldProjection {
  const state = w.residentCommerce;
  if (state === undefined) throw new Error('passers-by-without-commerce');
  const offers: Record<string, Offer> = { ...state.offers };
  const agents = cowRecord('agents', w.agents);
  const enterprises = cowRecord('enterprises', w.enterprises);
  const onSale = goodsLeftOnSale(w);
  let total = 0;
  for (const s of servings) {
    const offer = state.offers[s.offerId];
    if (
      offer === undefined ||
      !offer.active ||
      offer.revision !== s.offerRevision ||
      offer.commodity !== s.commodity ||
      !(s.unitPrice >= offer.unitPrice) ||
      !Number.isSafeInteger(s.quantity) ||
      s.quantity < 1 ||
      onSale.left(offer) < s.quantity ||
      s.amount !== roundCents(s.unitPrice * s.quantity)
    )
      throw new Error('passers-by-serving-mismatch');
    onSale.take(offer, s.quantity);
    const [paidBy, paidTo] = s.transaction.entries;
    assertMoneySupplyDelta({
      transaction: s.transaction,
      moneySupplyDelta: fund === undefined ? s.amount : 0,
    });
    if (
      (fund === undefined
        ? paidBy?.account.sector !== 'external'
        : paidBy?.account.accountId !== `public-service:${fund}`) ||
      paidTo?.account.accountId !==
        (offer.sellerAccount?.kind === 'enterprise'
          ? `enterprise:${offer.sellerAccount.id}`
          : `agent:${offer.sellerId}`)
    )
      throw new Error('passers-by-payment-mismatch');
    const fromStall = offer.counter !== true;
    const before = offers[s.offerId]!;
    const remaining = before.maxQuantity - s.quantity;
    // The revision names the terms, and the terms stay: the next visit finds the same offer.
    offers[s.offerId] = fromStall
      ? { ...before, maxQuantity: remaining, active: remaining > 0 }
      : { ...before, shelf: (before.shelf ?? 0) - s.quantity };
    if (offer.sellerAccount?.kind === 'enterprise') {
      const firm = enterprises[offer.sellerAccount.id];
      if (!firm) throw new Error('passers-by-unknown-seller');
      const paid = applyEnterpriseCommerceCash(firm, s.amount, 'sale');
      enterprises[offer.sellerAccount.id] = fromStall
        ? { ...paid, inventory: removeInventory(paid.inventory, s.commodity, s.quantity) }
        : paid;
    } else {
      const agent = agents[offer.sellerId];
      if (!agent) throw new Error('passers-by-unknown-seller');
      agents[offer.sellerId] = {
        ...agent,
        balance: agent.balance + s.amount,
        ...(fromStall
          ? { inventory: removeInventory(agent.inventory, s.commodity, s.quantity) }
          : {}),
      };
    }
    total += s.amount;
  }
  const sold = { ...w, agents, enterprises, residentCommerce: { ...state, offers } };
  return fund === undefined
    ? { ...sold, moneySupply: w.moneySupply + total }
    : movePublicServiceBalance(sold, fund, -total);
}

const hasGoods = (status: Order['status'] | undefined): boolean =>
  status === 'delivered' || status === 'completed' || status === 'settled';

/** passers-by-v1: whoever came by at one meal time, market day or festival. */
function applyPassersByServed(
  w: WorldProjection,
  e: Extract<WorldEvent, { type: 'PassersByServed' }>,
): WorldProjection {
  const state = w.residentCommerce;
  if (state === undefined) throw new Error('passers-by-without-commerce');
  const p = e.payload;
  if (
    !Number.isSafeInteger(p.at) ||
    p.at < 0 ||
    p.at > w.clock.now ||
    (state.passersByServedAt !== undefined && p.at < state.passersByServedAt)
  )
    throw new Error('passers-by-instant');
  if (p.channel !== undefined) {
    if (
      (p.channel !== 'market-day' && p.channel !== 'festival') ||
      !Number.isSafeInteger(p.dayIndex) ||
      p.dayIndex === undefined ||
      p.dayIndex < 0 ||
      !Number.isSafeInteger(p.expectedBuyers) ||
      p.expectedBuyers === undefined ||
      p.expectedBuyers < 0 ||
      (p.festivalId !== undefined && typeof p.festivalId !== 'string') ||
      (p.demandMultiplierBps !== undefined &&
        (!Number.isSafeInteger(p.demandMultiplierBps) || p.demandMultiplierBps <= 0))
    )
      throw new Error('passers-by-market-fields');
  } else if (
    p.dayIndex !== undefined ||
    p.expectedBuyers !== undefined ||
    p.festivalId !== undefined ||
    p.demandMultiplierBps !== undefined
  ) {
    throw new Error('passers-by-market-fields-without-channel');
  }
  const paid = p.servings.reduce((sum, serving) => sum + serving.amount, 0);
  const sold =
    p.forHouse === undefined
      ? p.households === true
        ? withSettlementTrade(soldToOutsiders(w, p.servings), p.at, { households: paid })
        : soldToOutsiders(w, p.servings)
      : withSettlementTrade(
          withSiteSupplied(soldToOutsiders(w, p.servings, BUILDERS_FUND), p.forHouse, p.servings),
          p.at,
          { builders: paid },
        );
  const house = p.forHouse === undefined ? undefined : settlementOf(w)?.town.houses[p.forHouse];
  const streets = trafficOf(w)?.terms;
  const driven =
    house === undefined || streets === undefined
      ? sold
      : p.servings.reduce(
          (world, { offerId, commodity, quantity }) =>
            withFreight(world, {
              id: `${e.id}:${offerId}`,
              goods: commodity,
              quantity,
              for: { kind: 'house', id: house.houseId },
              from: soldAt(w, offerId).from ?? streets.gate,
              orderedAt: p.at,
              readyAt: p.at,
            }),
          sold,
        );
  let projected: WorldProjection = {
    ...withCustom(driven, p),
    residentCommerce: {
      ...sold.residentCommerce!,
      passersByServedAt: p.at,
      passersByRecent: [
        ...(state.passersByRecent ?? []).filter((sale) => sale.at > p.at - 7 * 86_400_000),
        ...p.servings.map((s) => ({ at: p.at, offerId: s.offerId, quantity: s.quantity })),
      ],
    },
  };
  if (p.channel !== undefined)
    projected = recordMarketCrowd(projected, {
      dayIndex: p.dayIndex!,
      at: p.at,
      channel: p.channel,
      expectedBuyers: p.expectedBuyers!,
      servedQuantity: p.servings.reduce((sum, serving) => sum + serving.quantity, 0),
      ...(p.festivalId === undefined ? {} : { festivalId: p.festivalId }),
      ...(p.demandMultiplierBps === undefined
        ? {}
        : { demandMultiplierBps: p.demandMultiplierBps }),
    }) as WorldProjection;
  return projected;
}

/** perishable-loss-v1: spoiled goods leave their holder's stock (no money moves). */
function applyGoodsSpoiled(
  w: WorldProjection,
  e: Extract<WorldEvent, { type: 'GoodsSpoiled' }>,
): WorldProjection {
  const agents = cowRecord('agents', w.agents);
  const enterprises = cowRecord('enterprises', w.enterprises);
  const state = w.residentCommerce;
  const offers: Record<string, Offer> = { ...(state?.offers ?? {}) };
  const tolerance = 1e-9;
  if (state === undefined || e.payload.at <= (state.spoiledAt ?? -1))
    throw new Error('spoilage-instant');
  let held = w;
  for (const item of e.payload.items) {
    if (!(Number.isFinite(item.quantity) && item.quantity > 0)) throw new Error('spoiled-quantity');
    if (item.holder === 'entrusted') {
      const { id: holderId, ownerId = '', commodity, quantity } = item;
      const next = withEntrusted(held, { holderId, ownerId }, commodity, 'spoiled', quantity);
      if (next === undefined) throw new Error('spoiled-holder-mismatch');
      held = next;
      continue;
    }
    if (item.holder === 'agent') {
      const agent = agents[item.id];
      if (!agent || (agent.inventory[item.commodity] ?? 0) + tolerance < item.quantity)
        throw new Error('spoiled-holder-mismatch');
      agents[item.id] = {
        ...agent,
        inventory: removeInventory(
          agent.inventory,
          item.commodity,
          Math.min(item.quantity, agent.inventory[item.commodity] ?? 0),
        ),
      };
    } else if (item.holder === 'enterprise') {
      const firm = enterprises[item.id];
      if (!firm || (firm.inventory[item.commodity] ?? 0) + tolerance < item.quantity)
        throw new Error('spoiled-holder-mismatch');
      enterprises[item.id] = {
        ...firm,
        inventory: removeInventory(
          firm.inventory,
          item.commodity,
          Math.min(item.quantity, firm.inventory[item.commodity] ?? 0),
        ),
      };
    } else {
      const offer = offers[item.id];
      if (
        !offer ||
        offer.commodity !== item.commodity ||
        !Number.isSafeInteger(item.quantity) ||
        (offer.shelf ?? 0) < item.quantity
      )
        throw new Error('spoiled-holder-mismatch');
      offers[item.id] = { ...offer, shelf: (offer.shelf ?? 0) - item.quantity };
    }
  }
  const projected: WorldProjection = {
    ...held,
    agents,
    enterprises,
    residentCommerce: { ...state, offers, spoiledAt: e.payload.at },
  };
  return withFirmDaysClosed(projected, e.payload);
}

/** equipment-depreciation-v1: a value set at founding, or a day's wear booked as a cost. */
function applyEquipmentValued(
  w: WorldProjection,
  e: Extract<WorldEvent, { type: 'EnterpriseEquipmentValued' }>,
): WorldProjection {
  const enterprises = cowRecord('enterprises', w.enterprises);
  for (const item of e.payload.items) {
    const firm = enterprises[item.enterpriseId];
    if (firm === undefined) throw new Error('equipment-firm-missing');
    if (
      !Number.isSafeInteger(item.value) ||
      !Number.isSafeInteger(item.depreciated) ||
      item.value < 0 ||
      item.depreciated < 0
    )
      throw new Error('equipment-amount');
    if (firm.equipmentValuedAt !== undefined && e.payload.at <= firm.equipmentValuedAt)
      throw new Error('equipment-instant');
    if (
      firm.equipmentValue === undefined
        ? item.depreciated !== 0
        : firm.equipmentValue - item.depreciated !== item.value
    )
      throw new Error('equipment-value-mismatch');
    enterprises[item.enterpriseId] = {
      ...firm,
      equipmentValue: item.value,
      equipmentDepreciation: (firm.equipmentDepreciation ?? 0) + item.depreciated,
      equipmentValuedAt: e.payload.at,
      ...(item.depreciated === 0
        ? {}
        : { retainedEarnings: (firm.retainedEarnings ?? 0) - item.depreciated }),
    };
  }
  return { ...w, enterprises };
}
