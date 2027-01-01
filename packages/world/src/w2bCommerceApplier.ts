/**
 * The commercial-freedom projection slice and its applier (owner decision, W2b integration).
 *
 * A slice exists only after its first committed fact (`w2bCommerce`), so every town without these
 * facts serializes byte-for-byte as before; `projection.ts` is not edited. Goods move from a named
 * holder to a named holder (`removeInventory` refuses to go below zero) and money moves only as the
 * payload's balanced transaction (`applyW2bTransfer` refuses one that mints, burns or overdraws).
 */
import { refusalLine } from '@aivilization/sim-core';
import {
  applyVenueBooking,
  expirePrepaidCard,
  redeemPrepaidCard,
  refundPrepaidCard,
  EMPTY_BUNDLE_STATE,
  EMPTY_CUSTOM_VENUE_STATE,
  type BundleItem,
  type BundleParty,
  type BundleState,
  type CustomVenueState,
} from '@aivilization/commerce';
import { addInventory, removeInventory } from '@aivilization/economy';
import { registerWorldEventApplier } from './applierRegistry';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { cowSet } from './projectionDraft';
import { applyW2bTransfer } from './w2bAccounts';
import type { BundleCardOffer } from './w2bCommerceEvents';

export type CommerceFreedomState = {
  readonly venues: CustomVenueState;
  readonly venuePayees: Readonly<Record<string, BundleParty>>;
  readonly bundles: BundleState;
  readonly cardOffers: Readonly<Record<string, BundleCardOffer>>;
  readonly cardBundles: Readonly<Record<string, string>>;
  readonly sales: Readonly<Record<string, { readonly bundleId: string; readonly at: number }>>;
};

type WithCommerce = WorldProjection & { readonly w2bCommerce?: CommerceFreedomState };

export const emptyCommerceFreedomState = (): CommerceFreedomState => ({
  venues: EMPTY_CUSTOM_VENUE_STATE,
  venuePayees: {},
  bundles: EMPTY_BUNDLE_STATE,
  cardOffers: {},
  cardBundles: {},
  sales: {},
});

/** The slice, or undefined on every town that never committed a commerce-freedom fact. */
export function commerceFreedomStateOf(
  projection: WorldProjection,
): CommerceFreedomState | undefined {
  return (projection as WithCommerce).w2bCommerce;
}

function withCommerce(projection: WorldProjection, state: CommerceFreedomState): WorldProjection {
  return { ...projection, w2bCommerce: state } as WithCommerce;
}

/** The town once a firm is closed: what it had to offer over its counter goes with it. */
export function withoutServicesOf(projection: WorldProjection, firmId: string): WorldProjection {
  const state = commerceFreedomStateOf(projection);
  if (state === undefined) return projection;
  const isTheirs = (party: BundleParty | undefined) =>
    party?.kind === 'enterprise' && party.id === firmId;
  const venues = Object.values(state.venues.venues).filter(
    ({ active, venueId }) => active && isTheirs(state.venuePayees[venueId]),
  );
  const bundles = Object.values(state.bundles.bundles).filter(
    ({ active, sellerAccount }) => active && isTheirs(sellerAccount),
  );
  if (venues.length + bundles.length === 0) return projection;
  return withCommerce(projection, {
    ...state,
    venues: {
      ...state.venues,
      venues: {
        ...state.venues.venues,
        ...Object.fromEntries(venues.map((one) => [one.venueId, { ...one, active: false }])),
      },
    },
    bundles: {
      ...state.bundles,
      bundles: {
        ...state.bundles.bundles,
        ...Object.fromEntries(bundles.map((one) => [one.bundleId, { ...one, active: false }])),
      },
    },
  });
}

/** A party's inventory, read for a decision; an unknown holder holds nothing. */
export function partyInventory(
  projection: WorldProjection,
  party: BundleParty,
): Readonly<Record<string, number>> {
  return party.kind === 'agent'
    ? (projection.agents[party.id]?.inventory ?? {})
    : (projection.enterprises[party.id]?.inventory ?? {});
}

/** Move goods between two holders; throws when the source does not hold them. */
function moveGoods(
  projection: WorldProjection,
  from: BundleParty,
  toAgentId: string,
  items: readonly BundleItem[],
  eventType: string,
): WorldProjection {
  let next = projection;
  for (const item of items) {
    if (!(item.quantity > 0)) continue;
    if (from.kind === 'agent') {
      const agent = next.agents[from.id];
      if (agent === undefined) throw new Error(`${eventType}:unknown-seller:${from.id}`);
      next = {
        ...next,
        agents: cowSet('agents', next.agents, from.id, {
          ...agent,
          inventory: removeInventory(agent.inventory, item.commodity, item.quantity),
        }),
      };
    } else {
      const enterprise = next.enterprises[from.id];
      if (enterprise === undefined) throw new Error(`${eventType}:unknown-seller:${from.id}`);
      next = {
        ...next,
        enterprises: cowSet('enterprises', next.enterprises, from.id, {
          ...enterprise,
          inventory: removeInventory(enterprise.inventory, item.commodity, item.quantity),
        }),
      };
    }
    const buyer = next.agents[toAgentId];
    if (buyer === undefined) throw new Error(`${eventType}:unknown-buyer:${toAgentId}`);
    next = {
      ...next,
      agents: cowSet('agents', next.agents, toAgentId, {
        ...buyer,
        inventory: addInventory(buyer.inventory, item.commodity, item.quantity),
      }),
    };
  }
  return next;
}

export function sellerParty(state: CommerceFreedomState, bundleId: string): BundleParty {
  const bundle = state.bundles.bundles[bundleId];
  if (bundle === undefined) throw new Error(`unknown-bundle:${bundleId}`);
  return bundle.sellerAccount ?? { kind: 'agent', id: bundle.sellerId };
}

function withoutTickets(state: CustomVenueState, used: readonly string[]): CustomVenueState {
  const tickets = { ...state.tickets };
  for (const id of used) {
    if (tickets[id] === undefined) throw new Error(`custom-venue-ticket-unknown:${id}`);
    delete tickets[id];
  }
  return { ...state, tickets };
}

export function applyW2bCommerceEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  switch (event.type) {
    case 'CustomVenueOpened': {
      const state = commerceFreedomStateOf(projection) ?? emptyCommerceFreedomState();
      const venue = event.payload.venue;
      if (state.venues.venues[venue.venueId] !== undefined)
        throw new Error(`custom-venue-duplicate:${venue.venueId}`);
      return withCommerce(projection, {
        ...state,
        venues: {
          ...state.venues,
          venues: { ...state.venues.venues, [venue.venueId]: structuredClone(venue) },
        },
        venuePayees: { ...state.venuePayees, [venue.venueId]: { ...event.payload.payee } },
      });
    }
    case 'ShopOfferingChanged': {
      const change = event.payload;
      const { id, unitPrice } = change;
      const state = commerceFreedomStateOf(projection);
      if (change.kind === 'venue') {
        const venue = state?.venues.venues[id];
        if (venue === undefined) throw new Error(`custom-venue-unknown:${id}`);
        return withCommerce(projection, {
          ...state!,
          venues: {
            ...state!.venues,
            venues: {
              ...state!.venues.venues,
              [id]: {
                ...venue,
                active: true,
                unitPrice: change.unitPrice,
                stayMs: change.stayMs ?? venue.stayMs,
              },
            },
          },
        });
      }
      const bundle = state?.bundles.bundles[id];
      if (bundle === undefined) throw new Error(`bundle-unknown:${id}`);
      return withCommerce(projection, {
        ...state!,
        bundles: {
          ...state!.bundles,
          bundles: {
            ...state!.bundles.bundles,
            [id]: {
              ...bundle,
              active: unitPrice !== undefined,
              ...(unitPrice === undefined ? {} : { price: unitPrice }),
            },
          },
        },
      });
    }
    case 'CustomVenueSessionBooked': {
      const state = commerceFreedomStateOf(projection);
      const booking = event.payload.booking;
      if (state?.venues.venues[booking.venueId] === undefined)
        throw new Error(`custom-venue-unknown:${booking.venueId}`);
      const venues = applyVenueBooking(state.venues, booking);
      if (venues === state.venues)
        throw new Error(`custom-venue-booking-duplicate:${booking.bookingId}`);
      if ('transaction' in event.payload)
        return applyW2bTransfer(
          withCommerce(projection, { ...state, venues }),
          event.payload.transaction,
          event.type,
        );
      return withCommerce(projection, {
        ...state,
        venues: withoutTickets(venues, [event.payload.ticketId]),
      });
    }
    case 'CustomVenueTicketSold': {
      const { ticket, transaction } = event.payload;
      const state = commerceFreedomStateOf(projection);
      if (state?.venues.venues[ticket.venueId]?.active !== true)
        throw new Error(`custom-venue-unknown:${ticket.venueId}`);
      if (state.venues.tickets[ticket.ticketId] !== undefined)
        throw new Error(`custom-venue-ticket-duplicate:${ticket.ticketId}`);
      const tickets = { ...state.venues.tickets, [ticket.ticketId]: { ...ticket } };
      return applyW2bTransfer(
        withCommerce(projection, { ...state, venues: { ...state.venues, tickets } }),
        transaction,
        event.type,
      );
    }
    case 'CustomVenueClosed': {
      const { venueId, refunds } = event.payload;
      const state = commerceFreedomStateOf(projection);
      const venue = state?.venues.venues[venueId];
      if (state === undefined || venue?.active !== true)
        throw new Error(`custom-venue-unknown:${venueId}`);
      const venues = withoutTickets(
        {
          ...state.venues,
          venues: { ...state.venues.venues, [venueId]: { ...venue, active: false } },
        },
        refunds.map(({ ticketId }) => ticketId),
      );
      return refunds.reduce(
        (world, { transaction }) => applyW2bTransfer(world, transaction, event.type),
        withCommerce(projection, { ...state, venues }),
      );
    }
    case 'BundlePublished': {
      const state = commerceFreedomStateOf(projection) ?? emptyCommerceFreedomState();
      const bundle = event.payload.bundle;
      if (state.bundles.bundles[bundle.bundleId] !== undefined)
        throw new Error(`bundle-duplicate:${bundle.bundleId}`);
      return withCommerce(projection, {
        ...state,
        bundles: {
          ...state.bundles,
          bundles: { ...state.bundles.bundles, [bundle.bundleId]: structuredClone(bundle) },
        },
        cardOffers:
          event.payload.card === undefined
            ? state.cardOffers
            : { ...state.cardOffers, [bundle.bundleId]: { ...event.payload.card } },
      });
    }
    case 'BundleSold': {
      const state = commerceFreedomStateOf(projection);
      const payload = event.payload;
      if (state === undefined) throw new Error(`bundle-unknown:${payload.bundleId}`);
      if (state.sales[payload.saleId] !== undefined)
        throw new Error(`bundle-sale-duplicate:${payload.saleId}`);
      const moved = moveGoods(
        projection,
        sellerParty(state, payload.bundleId),
        payload.buyerId,
        payload.deliveries,
        event.type,
      );
      const next = withCommerce(moved, {
        ...state,
        sales: { ...state.sales, [payload.saleId]: { bundleId: payload.bundleId, at: payload.at } },
      });
      return applyW2bTransfer(next, payload.transaction, event.type);
    }
    case 'PrepaidCardIssued': {
      const state = commerceFreedomStateOf(projection);
      const card = event.payload.card;
      if (state?.bundles.bundles[event.payload.bundleId] === undefined)
        throw new Error(`prepaid-card-unknown-bundle:${event.payload.bundleId}`);
      if (state.bundles.cards[card.cardId] !== undefined)
        throw new Error(`prepaid-card-duplicate:${card.cardId}`);
      const next = withCommerce(projection, {
        ...state,
        bundles: {
          ...state.bundles,
          cards: { ...state.bundles.cards, [card.cardId]: structuredClone(card) },
        },
        cardBundles: { ...state.cardBundles, [card.cardId]: event.payload.bundleId },
      });
      return applyW2bTransfer(next, event.payload.transaction, event.type);
    }
    case 'PrepaidCardRedeemed': {
      const state = commerceFreedomStateOf(projection);
      const payload = event.payload;
      if (state === undefined) throw new Error(`prepaid-card-unknown:${payload.redemption.cardId}`);
      const decided = redeemPrepaidCard({
        state: state.bundles,
        cardId: payload.redemption.cardId,
        redemption: payload.redemption,
      });
      if (!decided.accepted) throw new Error(`prepaid-card-redeem:${refusalLine(decided.reason)}`);
      const card = decided.value.card;
      const moved = moveGoods(
        projection,
        sellerParty(state, payload.bundleId),
        card.buyerId,
        payload.deliveries,
        event.type,
      );
      return withCommerce(moved, { ...state, bundles: decided.value.state });
    }
    case 'PrepaidCardRefunded': {
      const state = commerceFreedomStateOf(projection);
      const payload = event.payload;
      if (state === undefined) throw new Error(`prepaid-card-unknown:${payload.cardId}`);
      const decided = refundPrepaidCard({
        state: state.bundles,
        cardId: payload.cardId,
        transactionId: payload.transaction?.transactionId ?? `${payload.cardId}:refund`,
        at: payload.at,
      });
      if (!decided.accepted) throw new Error(`prepaid-card-refund:${refusalLine(decided.reason)}`);
      if ((decided.value.transaction === undefined) !== (payload.transaction === undefined))
        throw new Error(`prepaid-card-refund:amount-mismatch:${payload.cardId}`);
      const next = withCommerce(projection, { ...state, bundles: decided.value.state });
      return payload.transaction === undefined
        ? next
        : applyW2bTransfer(next, payload.transaction, event.type);
    }
    case 'PrepaidCardExpired': {
      const state = commerceFreedomStateOf(projection);
      const payload = event.payload;
      if (state === undefined) throw new Error(`prepaid-card-unknown:${payload.cardId}`);
      const decided = expirePrepaidCard(state.bundles, payload.cardId, payload.at);
      if (!decided.accepted) throw new Error(`prepaid-card-expire:${refusalLine(decided.reason)}`);
      return withCommerce(projection, { ...state, bundles: decided.value.state });
    }
    default:
      return undefined;
  }
}

registerWorldEventApplier(applyW2bCommerceEvent);
