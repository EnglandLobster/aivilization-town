/**
 * Commercial-freedom decisions (owner decision, W2b integration): open a custom venue, sell a seat
 * in it, publish a freely composed bundle, sell it, sell a prepaid use-card, redeem and refund it.
 *
 * Each handler reads committed state, asks the commerce aggregate to decide, and returns either a
 * stable refusal or the events one commit applies. The service label and the bundle text are free
 * text and never priced or classified by code; capacity, stock, money and card balances are.
 */
import {
  bookVenueSession,
  expirePrepaidCard,
  issuePrepaidCard,
  openCustomVenue,
  publishBundle,
  redeemPrepaidCard,
  refundPrepaidCard,
  sellBundle,
  BUNDLES_VERSION,
  type BundleItem,
  type BundleParty,
  type CustomVenue,
  type CustomVenueTerms,
  type PrepaidCard,
  type VenuePremisesHolding,
  type VenueTicket,
} from '@aivilization/commerce';
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import { createEventEnvelope, refusal, type RefusalReason } from '@aivilization/sim-core';
import type { WorldEvent } from '../events';
import { goodExists } from '../industryProjection';
import type { WorldProjection } from '../projection';
import {
  commerceFreedomStateOf,
  emptyCommerceFreedomState,
  partyInventory,
  sellerParty,
  type CommerceFreedomState,
} from '../w2bCommerceApplier';
import type { BundleCardOffer } from '../w2bCommerceEvents';
import type { BundleTerms } from '../w2bCommerceTerms';

export type CommerceFreedomCommand<TPayload> = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
  readonly payload: TPayload;
};

export type CommerceFreedomResult =
  | { readonly status: 'accepted'; readonly events: readonly WorldEvent[] }
  | { readonly status: 'rejected'; readonly reason: RefusalReason };

const rejected = (reason: RefusalReason) => ({ status: 'rejected' as const, reason });

function envelope(
  command: CommerceFreedomCommand<unknown>,
  type: string,
  payload: unknown,
  sequence: number,
): WorldEvent {
  // eslint-disable-next-line no-restricted-syntax -- the payload is one of the W2bCommerce payloads built and typed by the handler that names `type`.
  return createEventEnvelope({
    id: `${command.id}:${type}`,
    simulationId: command.simulationId,
    commandId: command.id,
    type,
    occurredAt: command.issuedAt,
    sequence,
    payload,
  }) as unknown as WorldEvent;
}

const accountOf = (party: BundleParty) =>
  economicAccount(party.kind === 'agent' ? 'agent' : 'enterprise', party.id);

export function handleOpenCustomVenue(input: {
  readonly command: CommerceFreedomCommand<{
    readonly venueId: string;
    readonly premisesId: string;
    readonly serviceLabel: string;
    readonly unitPrice: number;
    readonly stayMs: number;
  }>;
  readonly projection: WorldProjection;
  readonly terms: CustomVenueTerms;
  readonly holding: VenuePremisesHolding;
  readonly payee: BundleParty;
  readonly nextSequence: number;
}): CommerceFreedomResult {
  const { command } = input;
  const state = commerceFreedomStateOf(input.projection) ?? emptyCommerceFreedomState();
  const decided = openCustomVenue({
    state: state.venues,
    terms: input.terms,
    venue: {
      venueId: command.payload.venueId,
      ownerId: command.actorId,
      premisesId: command.payload.premisesId,
      serviceLabel: command.payload.serviceLabel,
      unitPrice: command.payload.unitPrice,
      stayMs: command.payload.stayMs,
      openedAt: command.issuedAt,
    },
    holding: input.holding,
  });
  if (!decided.accepted) return rejected(decided.reason);
  return {
    status: 'accepted',
    events: [
      envelope(
        command,
        'CustomVenueOpened',
        { venue: decided.value.venue, payee: input.payee },
        input.nextSequence,
      ),
    ],
  };
}

export function handleBookCustomVenue(input: {
  readonly command: CommerceFreedomCommand<{
    readonly bookingId: string;
    readonly venueId: string;
    readonly seat: number;
    readonly stayMs: number;
    readonly slotStart?: number;
  }>;
  readonly projection: WorldProjection;
  readonly terms: CustomVenueTerms;
  /** Committed readings at the venue's premises, each in [0, 1]. */
  readonly buildingCondition: number;
  readonly comfort: number;
  /** Whose tickets they may use: their own, and those of the family they live with. */
  readonly ticketsOf: readonly string[];
  readonly nextSequence: number;
}): CommerceFreedomResult {
  const { command, projection } = input;
  const state = commerceFreedomStateOf(projection);
  const venue = state?.venues.venues[command.payload.venueId];
  if (state === undefined || venue?.active !== true)
    return rejected(refusal('custom-venue:unknown-venue'));
  const ticket = Object.values(state.venues.tickets)
    .filter((one) => one.venueId === venue.venueId && input.ticketsOf.includes(one.buyerId))
    .sort(
      (a, b) =>
        input.ticketsOf.indexOf(a.buyerId) - input.ticketsOf.indexOf(b.buyerId) ||
        a.boughtAt - b.boughtAt ||
        (a.ticketId < b.ticketId ? -1 : 1),
    )[0];
  const sale = ticket === undefined ? venueSale(command, projection, state, venue) : undefined;
  if (sale !== undefined && 'status' in sale) return sale;
  const decided = bookVenueSession({
    state: state.venues,
    terms: input.terms,
    booking: {
      bookingId: command.payload.bookingId,
      venueId: venue.venueId,
      customerId: command.actorId,
      seat: command.payload.seat,
      slotStart: command.payload.slotStart ?? command.issuedAt,
      stayMs: command.payload.stayMs,
      bookedAt: command.issuedAt,
    },
    buildingCondition: input.buildingCondition,
    comfort: input.comfort,
  });
  if (!decided.accepted) return rejected(decided.reason);
  return {
    status: 'accepted',
    events: [
      envelope(
        command,
        'CustomVenueSessionBooked',
        {
          booking: decided.value.booking,
          recovery: decided.value.recovery,
          ...(sale === undefined ? { ticketId: ticket!.ticketId } : sale),
        },
        input.nextSequence,
      ),
    ],
  };
}

/** The price of a session out of the buyer's pocket, or why it cannot be paid. */
function venueSale(
  command: CommerceFreedomCommand<unknown>,
  projection: WorldProjection,
  state: CommerceFreedomState,
  venue: CustomVenue,
) {
  const payee = state.venuePayees[venue.venueId] ?? { kind: 'agent' as const, id: venue.ownerId };
  if (payee.kind === 'agent' && payee.id === command.actorId)
    return rejected(refusal('custom-venue:own-venue'));
  const buyer = projection.agents[command.actorId];
  if (buyer === undefined) return rejected('custom-venue:unknown-customer');
  if (buyer.balance < venue.unitPrice) return rejected(refusal('custom-venue:insufficient-funds'));
  return {
    transaction: createMoneyTransfer({
      transactionId: `${command.id}:venue-session`,
      reason: 'custom-venue-session',
      from: economicAccount('agent', command.actorId),
      to: accountOf(payee),
      amount: venue.unitPrice,
    }),
  };
}

/** Pays for a session ahead; nobody has been to it yet. */
export function handleBuyVenueTicket(input: {
  readonly command: CommerceFreedomCommand<{ readonly ticketId: string; readonly venueId: string }>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): CommerceFreedomResult {
  const { command, projection } = input;
  const state = commerceFreedomStateOf(projection);
  const venue = state?.venues.venues[command.payload.venueId];
  if (state === undefined || venue?.active !== true)
    return rejected(refusal('custom-venue:unknown-venue'));
  const sale = venueSale(command, projection, state, venue);
  if ('status' in sale) return sale;
  const ticket: VenueTicket = {
    ticketId: command.payload.ticketId,
    venueId: venue.venueId,
    buyerId: command.actorId,
    paid: venue.unitPrice,
    boughtAt: command.issuedAt,
  };
  return {
    status: 'accepted',
    events: [envelope(command, 'CustomVenueTicketSold', { ticket, ...sale }, input.nextSequence)],
  };
}

/** Its owner offers it no longer; whoever paid ahead and has not been has their money back. */
export function handleCloseCustomVenue(input: {
  readonly command: CommerceFreedomCommand<{ readonly venueId: string }>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): CommerceFreedomResult {
  const { command, projection } = input;
  const state = commerceFreedomStateOf(projection);
  const venue = state?.venues.venues[command.payload.venueId];
  if (state === undefined || venue?.active !== true)
    return rejected(refusal('custom-venue:unknown-venue'));
  if (venue.ownerId !== command.actorId) return rejected(refusal('premises-not-held'));
  const payee = state.venuePayees[venue.venueId] ?? { kind: 'agent' as const, id: venue.ownerId };
  const tickets = Object.values(state.venues.tickets)
    .filter((one) => one.venueId === venue.venueId && projection.agents[one.buyerId] !== undefined)
    .sort((a, b) => (a.ticketId < b.ticketId ? -1 : 1));
  const owed = tickets.reduce((sum, one) => sum + one.paid, 0);
  const has = (payee.kind === 'agent' ? projection.agents : projection.enterprises)[payee.id];
  if ((has?.balance ?? 0) < owed)
    return rejected(refusal('custom-venue:owes-back', { cents: owed, tickets: tickets.length }));
  return {
    status: 'accepted',
    events: [
      envelope(
        command,
        'CustomVenueClosed',
        {
          venueId: venue.venueId,
          at: command.issuedAt,
          refunds: tickets.map((one) => ({
            ticketId: one.ticketId,
            transaction: createMoneyTransfer({
              transactionId: `${command.id}:venue-refund:${one.ticketId}`,
              reason: 'custom-venue-refund',
              from: accountOf(payee),
              to: economicAccount('agent', one.buyerId),
              amount: one.paid,
            }),
          })),
        },
        input.nextSequence,
      ),
    ],
  };
}

export function handlePublishBundle(input: {
  readonly command: CommerceFreedomCommand<{
    readonly bundleId: string;
    readonly items: readonly BundleItem[];
    readonly serviceText: string;
    readonly price: number;
    readonly card?: BundleCardOffer;
  }>;
  readonly projection: WorldProjection;
  readonly terms: BundleTerms;
  readonly seller: BundleParty;
  readonly nextSequence: number;
}): CommerceFreedomResult {
  const { command, terms } = input;
  const payload = command.payload;
  if (!Array.isArray(payload.items) || payload.items.length > terms.maxItems)
    return rejected(refusal('bundle:too-many-items'));
  if (payload.items.some((item) => !goodExists(input.projection, item.commodity)))
    return rejected(refusal('unknown-commodity'));
  const card = payload.card;
  if (card !== undefined) {
    if (
      !Number.isSafeInteger(card.totalUses) ||
      card.totalUses < 1 ||
      card.totalUses > terms.maxCardUses
    )
      return rejected('bundle:card-uses');
    if (!(Number.isFinite(card.price) && card.price > 0)) return rejected('bundle:card-price');
    if (
      !Number.isSafeInteger(card.validityMs) ||
      card.validityMs < 1 ||
      card.validityMs > terms.maxCardValidityMs
    )
      return rejected('bundle:card-validity');
  }
  const state = commerceFreedomStateOf(input.projection) ?? emptyCommerceFreedomState();
  const bundle = {
    version: BUNDLES_VERSION,
    bundleId: payload.bundleId,
    sellerId: command.actorId,
    ...(input.seller.kind === 'enterprise' ? { sellerAccount: input.seller } : {}),
    items: payload.items.map((item: BundleItem) => ({
      commodity: item.commodity,
      quantity: item.quantity,
    })),
    serviceText: typeof payload.serviceText === 'string' ? payload.serviceText : '',
    price: payload.price,
    at: command.issuedAt,
    active: true,
  };
  const decided = publishBundle(state.bundles, bundle);
  if (!decided.accepted) return rejected(decided.reason);
  return {
    status: 'accepted',
    events: [
      envelope(
        command,
        'BundlePublished',
        { bundle, ...(card === undefined ? {} : { card: { ...card } }) },
        input.nextSequence,
      ),
    ],
  };
}

export function handleBuyBundle(input: {
  readonly command: CommerceFreedomCommand<{
    readonly bundleId: string;
    readonly quantity: number;
  }>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): CommerceFreedomResult {
  const { command, projection } = input;
  const state = commerceFreedomStateOf(projection);
  if (state?.bundles.bundles[command.payload.bundleId] === undefined)
    return rejected(refusal('bundle:unknown'));
  const seller = sellerParty(state, command.payload.bundleId);
  if (
    seller.kind === 'enterprise' &&
    projection.enterprises[seller.id]?.ownerAgentId === command.actorId
  )
    return rejected(refusal('bundle:your-own'));
  const decided = sellBundle({
    state: state.bundles,
    bundleId: command.payload.bundleId,
    buyerId: command.actorId,
    quantity: command.payload.quantity,
    sellerInventory: partyInventory(projection, seller),
    transactionId: `${command.id}:bundle-sale`,
    at: command.issuedAt,
  });
  if (!decided.accepted) return rejected(decided.reason);
  if ((projection.agents[command.actorId]?.balance ?? 0) < decided.value.totalPrice)
    return rejected(refusal('bundle:insufficient-funds'));
  return {
    status: 'accepted',
    events: [
      envelope(
        command,
        'BundleSold',
        {
          saleId: command.id,
          bundleId: command.payload.bundleId,
          buyerId: command.actorId,
          quantity: command.payload.quantity,
          deliveries: decided.value.stockDeductions,
          serviceText: decided.value.serviceText,
          transaction: decided.value.transaction,
          at: command.issuedAt,
        },
        input.nextSequence,
      ),
    ],
  };
}

export function handleBuyPrepaidCard(input: {
  readonly command: CommerceFreedomCommand<{ readonly cardId: string; readonly bundleId: string }>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): CommerceFreedomResult {
  const { command, projection } = input;
  const state = commerceFreedomStateOf(projection);
  const bundle = state?.bundles.bundles[command.payload.bundleId];
  const offer = state?.cardOffers[command.payload.bundleId];
  if (state === undefined || bundle === undefined || !bundle.active)
    return rejected(refusal('bundle:unknown'));
  if (offer === undefined) return rejected(refusal('bundle:no-card'));
  const seller = sellerParty(state, bundle.bundleId);
  if (
    seller.kind === 'enterprise' &&
    projection.enterprises[seller.id]?.ownerAgentId === command.actorId
  )
    return rejected(refusal('bundle:your-own'));
  if ((projection.agents[command.actorId]?.balance ?? 0) < offer.price)
    return rejected(refusal('prepaid-card:insufficient-funds'));
  const card: PrepaidCard = {
    version: BUNDLES_VERSION,
    cardId: command.payload.cardId,
    sellerId: bundle.sellerId,
    buyerId: command.actorId,
    ...(bundle.sellerAccount === undefined ? {} : { sellerAccount: bundle.sellerAccount }),
    totalUses: offer.totalUses,
    remainingUses: offer.totalUses,
    price: offer.price,
    issuedAt: command.issuedAt,
    expiresAt: command.issuedAt + offer.validityMs,
    status: 'active',
  };
  const decided = issuePrepaidCard({
    state: state.bundles,
    card,
    transactionId: `${command.id}:card-issue`,
  });
  if (!decided.accepted) return rejected(decided.reason);
  return {
    status: 'accepted',
    events: [
      envelope(
        command,
        'PrepaidCardIssued',
        { card, bundleId: bundle.bundleId, transaction: decided.value.transaction },
        input.nextSequence,
      ),
    ],
  };
}

export function handleRedeemPrepaidCard(input: {
  readonly command: CommerceFreedomCommand<{
    readonly cardId: string;
    readonly uses: number;
    readonly redemptionId: string;
  }>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): CommerceFreedomResult {
  const { command, projection } = input;
  const state = commerceFreedomStateOf(projection);
  const card = state?.bundles.cards[command.payload.cardId];
  const bundleId = state?.cardBundles[command.payload.cardId];
  if (state === undefined || card === undefined || bundleId === undefined)
    return rejected(refusal('prepaid-card:unknown-card'));
  if (card.buyerId !== command.actorId) return rejected(refusal('prepaid-card:not-card-holder'));
  const redemption = {
    redemptionId: command.payload.redemptionId,
    cardId: card.cardId,
    uses: command.payload.uses,
    at: command.issuedAt,
  };
  const decided = redeemPrepaidCard({ state: state.bundles, cardId: card.cardId, redemption });
  if (!decided.accepted) return rejected(decided.reason);
  const bundle = state.bundles.bundles[bundleId]!;
  const deliveries = bundle.items.map((item) => ({
    commodity: item.commodity,
    quantity: item.quantity * redemption.uses,
  }));
  const inventory = partyInventory(projection, sellerParty(state, bundleId));
  for (const item of deliveries)
    if ((inventory[item.commodity] ?? 0) < item.quantity)
      return rejected(refusal('stock-short', { commodity: item.commodity }));
  return {
    status: 'accepted',
    events: [
      envelope(
        command,
        'PrepaidCardRedeemed',
        { redemption, bundleId, deliveries },
        input.nextSequence,
      ),
    ],
  };
}

export function handleRefundPrepaidCard(input: {
  readonly command: CommerceFreedomCommand<{ readonly cardId: string }>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): CommerceFreedomResult {
  const { command, projection } = input;
  const state = commerceFreedomStateOf(projection);
  const card = state?.bundles.cards[command.payload.cardId];
  if (state === undefined || card === undefined)
    return rejected(refusal('prepaid-card:unknown-card'));
  if (card.sellerId !== command.actorId)
    return rejected(refusal('prepaid-card:seller-refunds', { sellerId: card.sellerId }));
  const decided = refundPrepaidCard({
    state: state.bundles,
    cardId: card.cardId,
    transactionId: `${command.id}:card-refund`,
    at: command.issuedAt,
  });
  if (!decided.accepted) return rejected(decided.reason);
  const transaction = decided.value.transaction;
  if (transaction !== undefined) {
    const seller = card.sellerAccount ?? { kind: 'agent' as const, id: card.sellerId };
    const amount = transaction.entries.find((entry) => entry.amount > 0)?.amount ?? 0;
    const holds =
      seller.kind === 'agent'
        ? (projection.agents[seller.id]?.balance ?? 0)
        : (projection.enterprises[seller.id]?.balance ?? 0);
    if (holds < amount) return rejected(refusal('prepaid-card:seller-insufficient-funds'));
  }
  return {
    status: 'accepted',
    events: [
      envelope(
        command,
        'PrepaidCardRefunded',
        {
          cardId: card.cardId,
          at: command.issuedAt,
          ...(transaction === undefined ? {} : { transaction }),
        },
        input.nextSequence,
      ),
    ],
  };
}

/**
 * The prepaid-card expiry facts due in `(from, to]`: each active card whose `expiresAt + 1` falls
 * in `(from, to]` transitions to `'expired'` via `expirePrepaidCard`, recognising its unused value
 * as revenue with exact partition invariance across time advances.
 */
export function prepaidCardExpiryFacts(
  projection: WorldProjection,
  from: number,
  to: number,
): readonly {
  readonly type: 'PrepaidCardExpired';
  readonly payload: {
    readonly cardId: string;
    readonly bundleId: string;
    readonly at: number;
    readonly recognisedRevenue: number;
  };
}[] {
  const state = commerceFreedomStateOf(projection);
  if (state === undefined) return [];
  const facts: {
    readonly type: 'PrepaidCardExpired';
    readonly payload: {
      readonly cardId: string;
      readonly bundleId: string;
      readonly at: number;
      readonly recognisedRevenue: number;
    };
  }[] = [];
  const cards = Object.values(state.bundles.cards).sort((left, right) =>
    left.cardId.localeCompare(right.cardId, 'en'),
  );
  for (const card of cards) {
    if (card.status !== 'active') continue;
    const expireAt = card.expiresAt + 1;
    if (expireAt <= from || expireAt > to) continue;
    const decided = expirePrepaidCard(state.bundles, card.cardId, expireAt);
    if (!decided.accepted) continue;
    const bundleId = state.cardBundles[card.cardId] ?? '';
    facts.push({
      type: 'PrepaidCardExpired',
      payload: {
        cardId: card.cardId,
        bundleId,
        at: expireAt,
        recognisedRevenue: decided.value.recognisedRevenue,
      },
    });
  }
  return facts;
}
