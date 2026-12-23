/**
 * W5 block Ⅰ's event vocabulary: federation membership and inter-town trade (W5 Wave 0, RFC W5 §5).
 *
 * 11 types, frozen in Wave 0; block Ⅰ may only append optional fields. The one applier is
 * `interTownTradeApplier.ts`. An outbound fact carries its whole envelope(s), committed with the act
 * itself (D4: the outbox is the town's journal); an inbound fact names the envelope it received and
 * carries every fact a replay needs, so a town replays without any other town's files (D5).
 * Money is integer cents.
 *
 * Types and frozen constants only.
 */
import type { CivEnvelope, EventEnvelope } from '@aivilization/sim-core';
import type { InterTownContract, InterTownOffer } from '@aivilization/commerce';
import type { AccountingTransaction } from '@aivilization/economy';
import type { InterTownParty } from './interTownAccounting';

export type FederationJoinedPayload = {
  readonly civilizationId: string;
  readonly civilizationDigest: string;
  readonly townId: string;
  readonly epochMs: number;
  readonly at: number;
};
export type InterTownOfferPostedPayload = {
  readonly offer: InterTownOffer;
  readonly envelopes: readonly CivEnvelope[];
  readonly at: number;
};
export type InterTownOfferWithdrawnPayload = {
  readonly offerId: string;
  readonly sellerId: string;
  /** Seller side: one `trade.offer-withdrawn` per town the offer went to; receiver side: none. */
  readonly envelopes: readonly CivEnvelope[];
  /** Receiver side: the envelope that brought the withdrawal. */
  readonly envelopeId?: string;
  readonly at: number;
};
export type InterTownOfferReceivedPayload = {
  readonly envelopeId: string;
  readonly offer: InterTownOffer;
  readonly at: number;
};
export type InterTownContractAcceptedPayload = {
  /** `buyer`: the price left the buyer for escrow; `seller`: the acceptance arrived. */
  readonly side: 'buyer' | 'seller';
  readonly contract: InterTownContract;
  /** Buyer side: the price and the freight leaving the buyer (`interTownAccounting.ts`). */
  readonly transactions?: readonly AccountingTransaction[];
  readonly envelopeId?: string;
  readonly envelope?: CivEnvelope;
  readonly at: number;
};
export type InterTownContractRefusedPayload = {
  readonly contractId: string;
  readonly offerId: string;
  readonly reason: string;
  readonly envelopeId?: string;
  readonly envelope?: CivEnvelope;
  readonly at: number;
};
export type InterTownShipmentDispatchedPayload = {
  readonly contractId: string;
  readonly shipmentId: string;
  readonly sellerId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly weightKg: number;
  readonly routeId: string;
  /** When the lorry that takes it leaves, and when it is there. */
  readonly departsAt: number;
  readonly arrivesAt: number;
  readonly envelope: CivEnvelope;
  /** Block Ⅰ (optional): the capacity it uses, `<routeId>:<service day of the departure>`. */
  readonly capacityKey?: string;
  readonly at: number;
};
export type InterTownShipmentArrivedPayload = {
  readonly envelopeId: string;
  readonly contractId: string;
  readonly shipmentId: string;
  readonly buyerId: string;
  readonly commodity: string;
  readonly quantity: number;
  /** Whose stock it goes to; absent: neither the firm nor the person that bought it is here. */
  readonly receiver?: InterTownParty;
  /** This town's freight station. */
  readonly stationId: string;
  /** The `trade.settlement` envelope releasing escrow to the seller. */
  readonly envelope?: CivEnvelope;
  /** Block Ⅰ (optional): the seller's town. */
  readonly counterpartyTown?: string;
  readonly at: number;
};
export type InterTownSettlementReceivedPayload = {
  readonly envelopeId: string;
  readonly contractId: string;
  readonly sellerId: string;
  readonly amountCents: number;
  readonly transactions: readonly AccountingTransaction[];
  /** Block Ⅰ (optional): the buyer's town the settlement came from (BoP v5 counterparty). */
  readonly counterpartyTown?: string;
  readonly at: number;
};
export type InterTownContractDefaultedPayload = {
  readonly contractId: string;
  readonly sellerId: string;
  readonly shipBy: number;
  readonly envelope: CivEnvelope;
  readonly at: number;
};
export type InterTownEscrowRefundedPayload = {
  readonly envelopeId: string;
  readonly contractId: string;
  readonly buyerId: string;
  readonly amountCents: number;
  readonly reason: 'refused' | 'default';
  /** Why the seller's town would not send it (a refusal code). */
  readonly why?: string;
  readonly transactions: readonly AccountingTransaction[];
  /** Block Ⅰ (optional): the seller's town the refund came from (BoP v5 counterparty). */
  readonly counterpartyTown?: string;
  readonly at: number;
};

export const INTER_TOWN_TRADE_EVENT_TYPES = [
  'FederationJoined',
  'InterTownOfferPosted',
  'InterTownOfferWithdrawn',
  'InterTownOfferReceived',
  'InterTownContractAccepted',
  'InterTownContractRefused',
  'InterTownShipmentDispatched',
  'InterTownShipmentArrived',
  'InterTownSettlementReceived',
  'InterTownContractDefaulted',
  'InterTownEscrowRefunded',
] as const;
export type InterTownTradeEventType = (typeof INTER_TOWN_TRADE_EVENT_TYPES)[number];

export type InterTownTradeEventPayloadByType = {
  readonly FederationJoined: FederationJoinedPayload;
  readonly InterTownOfferPosted: InterTownOfferPostedPayload;
  readonly InterTownOfferWithdrawn: InterTownOfferWithdrawnPayload;
  readonly InterTownOfferReceived: InterTownOfferReceivedPayload;
  readonly InterTownContractAccepted: InterTownContractAcceptedPayload;
  readonly InterTownContractRefused: InterTownContractRefusedPayload;
  readonly InterTownShipmentDispatched: InterTownShipmentDispatchedPayload;
  readonly InterTownShipmentArrived: InterTownShipmentArrivedPayload;
  readonly InterTownSettlementReceived: InterTownSettlementReceivedPayload;
  readonly InterTownContractDefaulted: InterTownContractDefaultedPayload;
  readonly InterTownEscrowRefunded: InterTownEscrowRefundedPayload;
};
