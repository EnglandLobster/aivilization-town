import type { CommerceCommand, DeliveryMode } from '@aivilization/commerce';
import type { ControlAuthorizationPort } from '@aivilization/authority';
import {
  enterpriseMayOperate,
  isStateOwnedEnterprise,
  type EnterpriseOperatingPolicy,
  type EnterpriseSkuPolicy,
} from '@aivilization/enterprise';
import {
  handleSetEnterpriseOperatingPolicyCommand,
  quoteOutsideTrade,
  residentCommerceEvent,
  type WorldCommandPolicies,
  type WorldEvent,
} from '@aivilization/world';
import {
  booleanArg,
  stringArg,
  stringArrayArg,
  numberArg,
  pageItems,
  ToolRefusal,
} from './arguments';
import { applyOpenSocietyEffects } from './state';
import type { OpenSocietyState, OpenSocietyManifest } from './types';
import type { ToolExecution } from './informationTools';
import { digest } from './journal';
import { commerceLineById, completedOrderLine, executeRegistryTool } from './publicRegistries';
import { comparePrices } from './priceComparison';
import { executeMarketRead, marketOfferCatalog, offerFilter } from './marketStreet';
import { dispatchOpenWorldCommand } from './worldTools';
import { executeUnifiedOrderReview } from './reviews/reviewBridge';
export function executeCommerceTool(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  requestId: string,
  /** The world's rules, for what is eaten on site (market-street-v1); programs pay without it. */
  policies?: WorldCommandPolicies,
  /** commerce-enterprise-sellers-v1: a collective's exact decision for the actor, where one applies. */
  enterpriseAuthorization?: ControlAuthorizationPort,
): ToolExecution {
  const s = state.world.residentCommerce;
  if (!s) throw new ToolRefusal('commerce-not-enabled');
  // [STAGE2-T3-ANCHOR] attested-reviews-v1: the market's review commands write the one unified
  // record; with the policy off this returns undefined and the legacy path below is byte-identical.
  const unifiedReview = executeUnifiedOrderReview(state, actorId, name, args);
  if (unifiedReview) return unifiedReview;
  if (name === 'orders.review-reply')
    throw new ToolRefusal(
      state.attestedReviews ? 'review-not-found' : 'attested-reviews-not-enabled',
    );
  const id = stringArg(args, 'id'),
    expectedRevision = numberArg(args, 'expectedRevision');
  const result = (data: unknown): ToolExecution => ({ data, effects: {} });
  if (name === 'orders.registry') return executeRegistryTool(state, actorId, name, args);
  if (name === 'offers.storefront' || name === 'orders.reviews')
    return executeMarketRead(state, actorId, name, args);
  if (name === 'offers.list' && s.market) return result(marketOfferCatalog(state, args));
  if (name === 'market.compare') {
    const quantity = numberArg(args, 'quantity');
    return result(
      comparePrices({
        world: state.world,
        actorId,
        commodity: stringArg(args, 'commodity'),
        quantity,
        limit: typeof args.limit === 'number' ? args.limit : 10,
        ...(args.cursor === undefined ? {} : { cursor: stringArg(args, 'cursor') }),
        outsideQuote: (commodity, side, units) => {
          const quote = quoteOutsideTrade(state.world, { commodity, side, quantity: units });
          return quote === undefined
            ? undefined
            : {
                unitPrice: quote.unitPrice,
                total: quote.total,
                fee: quote.fee,
                corrective: quote.corrective,
              };
        },
      }),
    );
  }
  const [group, operation] = name.split('.');
  // An enterprise order concerns its current management, not only the resident who signed it.
  const operatesSeller = (o: (typeof s.orders)[string]) =>
    o.sellerAccount
      ? (() => {
          const e = state.world.enterprises[o.sellerAccount.id];
          return e !== undefined && enterpriseMayOperate(e, actorId, 'trade');
        })()
      : o.sellerId === actorId;
  if (operation === 'list' || operation === 'read') {
    const records =
      group === 'offers'
        ? Object.values(s.offers)
        : group === 'orders'
          ? Object.values(s.orders).filter((o) => o.buyerId === actorId || operatesSeller(o))
          : group === 'payments'
            ? Object.values(s.requests).filter(
                (r) => r.requesterId === actorId || r.payers.includes(actorId),
              )
            : Object.values(s.deposits).filter(
                (d) => d.payerId === actorId || d.beneficiaryId === actorId,
              );
    if (operation === 'list') {
      const keep = group === 'offers' ? offerFilter(args) : () => true;
      return result(
        pageItems(
          records.filter(
            (r) => (!('active' in r) || r.active) && (!('sellerId' in r) || keep(r as never)),
          ),
          args,
        ),
      );
    }
    const data = records.find((r) => r.id === id);
    if (!data) throw new ToolRefusal('record-not-found');
    return result(data);
  }
  // A payment matching a money obligation that fell due and was auto-settled at this same instant
  // must not be debited a second time (lr30: manual give at the exact due tick doubled A308.1).
  if (
    name === 'payments.transfer' &&
    state.agreements !== undefined &&
    typeof args.targetId === 'string' &&
    typeof args.amount === 'number'
  ) {
    const at = state.world.clock.now;
    const settled = Object.values(state.agreements.obligations).filter(
      (o) =>
        o.debtorId === actorId &&
        o.creditorId === args.targetId &&
        o.content.kind === 'money' &&
        o.content.amountCents === args.amount &&
        o.status === 'fulfilled' &&
        o.closedAt === at,
    );
    if (settled.length > 0) {
      return result({
        transferred: false,
        alreadySettled: true,
        obligation: settled[0]!.id,
        amount: args.amount,
        to: args.targetId,
        note: '该笔欠款已在到期时自动扣款结清，本次没有重复扣款',
      });
    }
  }
  let c: CommerceCommand;
  switch (name) {
    case 'offers.publish':
      c = {
        type: name,
        id,
        kind: stringArg(args, 'kind', args.commodity === 'service' ? 'service' : 'goods') as
          | 'goods'
          | 'service',
        ...(args.deliveryMode === undefined
          ? {}
          : { deliveryMode: stringArg(args, 'deliveryMode') as DeliveryMode }),
        commodity: stringArg(args, 'commodity'),
        description: stringArg(args, 'description'),
        unitPrice: numberArg(args, 'unitPrice'),
        maxQuantity: numberArg(args, 'maxQuantity'),
        ...(args.placeId === undefined ? {} : { placeId: stringArg(args, 'placeId') }),
        ...(args.servedOnSite === undefined
          ? {}
          : { servedOnSite: booleanArg(args, 'servedOnSite') }),
        ...(args.confirmationTimeoutMs === undefined
          ? {}
          : { confirmationTimeoutMs: numberArg(args, 'confirmationTimeoutMs') }),
        ...(args.asEnterpriseId === undefined
          ? {}
          : { asEnterpriseId: stringArg(args, 'asEnterpriseId') }),
        ...(args.counter === undefined ? {} : { counter: booleanArg(args, 'counter') }),
        ...(args.shelf === undefined ? {} : { shelf: numberArg(args, 'shelf') }),
      };
      break;
    case 'offers.restock':
      c = { type: name, id, quantity: numberArg(args, 'quantity') };
      break;
    case 'orders.buy-now':
      c = {
        type: name,
        id,
        offerId: stringArg(args, 'offerId'),
        offerRevision: numberArg(args, 'offerRevision'),
        quantity: numberArg(args, 'quantity'),
        ...(args.asEnterpriseId === undefined
          ? {}
          : { asEnterpriseId: stringArg(args, 'asEnterpriseId') }),
        ...(args.pickupPointId === undefined
          ? {}
          : { pickupPointId: stringArg(args, 'pickupPointId') }),
      };
      break;
    case 'offers.withdraw':
      c = { type: name, id, expectedRevision };
      break;
    case 'offers.reprice':
      c = { type: name, id, expectedRevision, unitPrice: numberArg(args, 'unitPrice') };
      break;
    case 'orders.create':
      c = {
        type: name,
        id,
        offerId: stringArg(args, 'offerId'),
        offerRevision: numberArg(args, 'offerRevision'),
        quantity: numberArg(args, 'quantity'),
        ...(args.pickupPointId === undefined
          ? {}
          : { pickupPointId: stringArg(args, 'pickupPointId') }),
      };
      break;
    case 'orders.accept':
    case 'orders.pay':
    case 'orders.deliver':
    case 'orders.confirm':
    case 'orders.cancel':
    case 'orders.dispute':
    case 'orders.refund':
    case 'orders.propose-settlement':
    case 'orders.respond-settlement':
      c = {
        type: name,
        id,
        expectedRevision,
        ...(args.content === undefined ? {} : { content: stringArg(args, 'content') }),
        ...(args.amount === undefined ? {} : { amount: numberArg(args, 'amount') }),
        ...(args.accept === undefined ? {} : { accept: args.accept === true }),
      };
      break;
    case 'payments.transfer': {
      const targetId = stringArg(args, 'targetId');
      if (
        state.childhood !== undefined &&
        state.lifeCourse?.residents[targetId]?.brain === 'none'
      ) {
        const wardLoc = state.world.agents[targetId]?.locationId;
        const locName =
          wardLoc !== null && wardLoc !== undefined
            ? (state.world.locations[wardLoc]?.name ?? wardLoc)
            : '未知地点';
        const where =
          wardLoc !== null && wardLoc !== undefined
            ? locName === wardLoc
              ? wardLoc
              : `${locName}（${wardLoc}）`
            : '未知地点';
        throw new ToolRefusal('ward-cannot-spend-money', {
          wardId: targetId,
          ...(wardLoc === null || wardLoc === undefined ? {} : { wardLocationId: wardLoc }),
          hint: `对方（${targetId}）是不会自己花钱买饭的婴幼儿，直接转钱孩子吃不上。孩子现在在 ${where}：请走到孩子身边把食物给孩子（give to=${targetId} commodity=… quantity=…），或在孩子身边由日常照料自动喂。`,
        });
      }
      c = {
        type: name,
        targetId,
        amount: numberArg(args, 'amount'),
        note: stringArg(args, 'note'),
        ...(typeof args.purpose === 'string' && args.purpose.trim() !== ''
          ? { purpose: args.purpose.trim() as never }
          : {}),
        ...(typeof args.ref === 'string' && args.ref.trim() !== '' ? { ref: args.ref.trim() } : {}),
        ...(typeof args.asEnterpriseId === 'string' && args.asEnterpriseId.trim() !== ''
          ? { asEnterpriseId: args.asEnterpriseId.trim() }
          : {}),
      };
      break;
    }
    case 'payments.request':
      c = {
        type: name,
        id,
        payers: stringArrayArg(args, 'payers'),
        amountEach: numberArg(args, 'amountEach'),
        description: stringArg(args, 'description'),
      };
      break;
    case 'payments.pay':
    case 'payments.cancel':
    case 'deposits.release':
    case 'deposits.settle':
      c = { type: name, id, expectedRevision };
      break;
    case 'deposits.lock':
      c = {
        type: name,
        id,
        beneficiaryId: stringArg(args, 'beneficiaryId'),
        amount: numberArg(args, 'amount'),
        purpose: stringArg(args, 'purpose'),
      };
      break;
    case 'orders.review': {
      const registries = state.publicRegistries;
      if (!s.market || !registries) throw new ToolRefusal('market-street-not-enabled');
      const orderId = stringArg(args, 'orderId');
      const order = s.orders[orderId];
      if (!order || order.buyerId !== actorId)
        throw new ToolRefusal('only-the-buyer-of-this-order-may-review-it');
      const line = completedOrderLine(registries, actorId, orderId);
      if (!line) throw new ToolRefusal('order-not-completed-in-the-register');
      c = {
        type: 'reviews.post',
        orderId,
        registerLineId: line.id,
        ...(args.stars === undefined ? {} : { stars: numberArg(args, 'stars') }),
        content: stringArg(args, 'content'),
      };
      break;
    }
    case 'orders.reply':
      c = {
        type: 'reviews.reply',
        reviewId: stringArg(args, 'reviewId'),
        content: stringArg(args, 'content'),
      };
      break;
    default:
      throw new ToolRefusal('unknown-commerce-command');
  }
  const d = residentCommerceEvent({
    projection: state.world,
    actorId,
    command: c,
    requestId: `commerce-${digest([actorId, requestId]).slice(0, 32)}`,
    simulationId: manifest.simulationId,
    nextSequence: state.worldSequence + 1,
    // commerce-enterprise-sellers-v1: internal relations follow the same charter membership the
    // office checks use; a management control held by a collective needs its own decision.
    memberCollectives: (residentId) =>
      Object.values(state.collectives?.charters ?? {})
        .filter((charter) => charter.members.includes(residentId))
        .map((charter) => charter.id),
    ...(enterpriseAuthorization ? { enterpriseAuthorization } : {}),
    ...(policies
      ? {
          satietyRecoveryByCommodity: policies.satietyRecoveryByCommodity,
          ...(policies.useSpace === undefined ? {} : { useSpace: policies.useSpace }),
        }
      : {}),
    ...(state.publicRegistries
      ? {
          registerLine: (lineId: string) => commerceLineById(state.publicRegistries!, lineId),
        }
      : {}),
  });
  if (!d.accepted)
    throw new ToolRefusal(
      d.reason,
      // order-settlement-v2: what would work instead of an in-person hand-over that cannot happen.
      d.guidance ? { guidance: d.guidance } : undefined,
    );
  let next = applyOpenSocietyEffects(state, { worldEvents: d.events });
  let worldEvents: readonly WorldEvent[] = d.events;
  // Single source of truth: when an enterprise counter offer is repriced or withdrawn, keep its
  // EnterpriseOperatingPolicy SKU in sync so the next 6h restock cadence does not revert it.
  if (name === 'offers.reprice' || name === 'offers.withdraw') {
    const updatedOffer = next.world.residentCommerce?.offers[id];
    const entId =
      updatedOffer?.counter === true && updatedOffer.sellerAccount?.kind === 'enterprise'
        ? updatedOffer.sellerAccount.id
        : undefined;
    const firm = entId === undefined ? undefined : next.world.enterprises[entId];
    const existingPolicy = firm?.operatingPolicy;
    if (
      updatedOffer !== undefined &&
      firm !== undefined &&
      existingPolicy !== undefined &&
      firm.status === 'active'
    ) {
      const existingSku = existingPolicy.skus[updatedOffer.commodity];
      let nextSku: EnterpriseSkuPolicy | undefined;
      if (name === 'offers.reprice') {
        if (existingSku !== undefined && existingSku.retailPriceCents !== updatedOffer.unitPrice) {
          nextSku = { ...existingSku, retailPriceCents: updatedOffer.unitPrice };
        }
      } else if (
        !isStateOwnedEnterprise(firm) &&
        existingSku !== undefined &&
        (existingSku.targetShelf ?? 0) > 0
      ) {
        nextSku = { ...existingSku, targetShelf: 0 };
      }
      if (nextSku !== undefined) {
        const nextPolicy: EnterpriseOperatingPolicy = {
          ...existingPolicy,
          skus: {
            ...existingPolicy.skus,
            [updatedOffer.commodity]: nextSku,
          },
        };
        const synced = handleSetEnterpriseOperatingPolicyCommand({
          projection: next.world,
          enterpriseId: firm.enterpriseId,
          actorId,
          policy: nextPolicy,
          simulationId: manifest.simulationId,
          requestId: `${requestId}:policy-sync`,
          nextSequence: next.worldSequence + 1,
          at: next.world.clock.now,
          ...(enterpriseAuthorization === undefined ? {} : { authorize: enterpriseAuthorization }),
        });
        if (synced.accepted) {
          worldEvents = [...worldEvents, synced.event];
          next = applyOpenSocietyEffects(next, { worldEvents: [synced.event] });
        }
      }
    }
  }
  // market-street-v1: a meal served on site is eaten there, at once, by the buyer who confirms it,
  // through the world's own eat rule; the goods never sit in their inventory.
  const confirmed = name === 'orders.confirm' ? next.world.residentCommerce!.orders[id] : undefined;
  if (confirmed?.servedOnSite && confirmed.kind === 'goods') {
    if (!policies) throw new ToolRefusal('served-meal-needs-the-world-rules');
    const meal = dispatchOpenWorldCommand({
      state: next,
      manifest,
      policies,
      actorId,
      requestId: `${requestId}:served-meal`,
      commandType: 'AgentEat',
      payload: { commodityName: confirmed.commodity, quantity: confirmed.quantity },
    });
    const refused = meal.find((e) => e.type === 'ActionRejected');
    if (refused) throw new ToolRefusal(`served-meal-not-eaten:${refused.payload.reason}`);
    worldEvents = [...worldEvents, ...meal];
    next = applyOpenSocietyEffects(next, { worldEvents: meal });
  }
  const after = next.world.residentCommerce!;
  const paymentReceipt =
    name === 'payments.transfer'
      ? after.receipts?.[`commerce-${digest([actorId, requestId]).slice(0, 32)}:receipt`]
      : undefined;
  const data =
    name === 'orders.review' || name === 'orders.reply'
      ? after.market!.reviews[
          name === 'orders.reply'
            ? stringArg(args, 'reviewId')
            : after.market!.reviewByOrder[stringArg(args, 'orderId')]!
        ]
      : group === 'offers'
        ? after.offers[id]
        : group === 'orders'
          ? after.orders[id]
          : group === 'deposits'
            ? after.deposits[id]
            : name === 'payments.transfer'
              ? {
                  transferred: true,
                  amount: args.amount,
                  to: args.targetId,
                  ...(typeof args.purpose === 'string' ? { purpose: args.purpose } : {}),
                  ...(typeof args.asEnterpriseId === 'string'
                    ? { asEnterpriseId: args.asEnterpriseId }
                    : {}),
                  ...(paymentReceipt === undefined ? {} : { receipt: paymentReceipt }),
                }
              : after.requests[id];
  // attested-reviews-v1: the buyer's own completed order is a fact they may review. The receipt
  // only points at it (no rating, no advice), and a town without the policy never sees the key.
  const settledOrder = group === 'orders' ? after.orders[id] : undefined;
  const reviewFact =
    state.attestedReviews !== undefined &&
    (name === 'orders.confirm' || name === 'orders.buy-now') &&
    settledOrder !== undefined &&
    settledOrder.status === 'completed' &&
    settledOrder.buyerId === actorId
      ? { kind: 'order' as const, sourceId: settledOrder.id, attachWith: 'reviews.attach' as const }
      : undefined;
  const base =
    confirmed?.servedOnSite && confirmed.kind === 'goods'
      ? { order: data, ate: { commodity: confirmed.commodity, quantity: confirmed.quantity } }
      : data;
  return {
    data:
      reviewFact === undefined
        ? base
        : { ...(base as Readonly<Record<string, unknown>>), reviewFact },
    effects: { worldEvents },
  };
}
