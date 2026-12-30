/**
 * What passes between towns in public: what each has open (its counters and its boards), and the
 * orders people place at the counters of another town. The one applier is `interTownTradeApplier.ts`.
 * An outbound fact carries its whole envelope(s), committed with the act itself (the outbox is the
 * town's journal); an inbound fact names the envelope it received and carries every fact a replay
 * needs, so a town replays without any other town's files. Money is integer cents.
 */
import type { CivEnvelope, RefusalReason } from '@aivilization/sim-core';
import type { CounterElsewhere, InterTownOrder } from '@aivilization/commerce';
import type { AccountingTransaction } from '@aivilization/economy';
import type { MadeGood } from './industryProjection';
import type { InterTownParty } from './interTownAccounting';
import type { AgreementSettlementPayload } from './agreementSettlement';
import type { PassersByServedPayload } from './events';

/** A post on one of a town's online boards, as it stood when that town told of it. */
export type PostElsewhere = {
  readonly postId: string;
  readonly boardId: string;
  readonly title: string;
  readonly text: string;
  readonly authorId: string;
  readonly authorName: string;
  readonly postedAt: number;
};

/** What changed in what a town has open to everybody, since it last told. */
export type TownPublicChange = {
  readonly counters: readonly CounterElsewhere[];
  /** Counters that sell nothing now. */
  readonly countersGone: readonly string[];
  readonly posts: readonly PostElsewhere[];
  readonly postsGone: readonly string[];
  /** Kilograms taken on its lorries, by `<routeId>:<service day>`, from today on. */
  readonly roadUsedKg: Readonly<Record<string, number>>;
};
/** Which lorry has what somebody of the town written to ordered. */
export type OrderOnLorry = {
  readonly orderId: string;
  readonly departsAt: number;
  readonly arrivesAt: number;
};

export type TownPublicSentPayload = TownPublicChange & {
  readonly envelopes: readonly CivEnvelope[];
  readonly at: number;
};
export type TownPublicCamePayload = TownPublicChange & {
  readonly envelopeId: string;
  readonly fromTown: string;
  /** When they wrote it. */
  readonly saidAt: number;
  /** What the goods are, when somebody there made them: this town knows them from now on. */
  readonly made?: readonly MadeGood[];
  readonly onLorry?: readonly OrderOnLorry[];
  readonly at: number;
};
/** Buyer's town: the price goes along with the order, the freight to the carrier. */
export type InterTownOrderPlacedPayload = {
  readonly order: InterTownOrder;
  readonly transactions: readonly AccountingTransaction[];
  readonly envelope: CivEnvelope;
  readonly at: number;
};
/**
 * Seller's town: the order is here and has its place on a lorry. What the counter has not got yet is
 * kept for it as it comes onto the shelf, until that lorry leaves.
 */
export type InterTownOrderTakenPayload = {
  /** With the lorry's times. */
  readonly order: InterTownOrder;
  readonly weightKg: number;
  /** The road it uses, `<routeId>:<service day of the departure>`. */
  readonly capacityKey: string;
  readonly envelopeId: string;
  readonly at: number;
};
/** Seller's town: served like anybody from outside, and off to the buyer's. */
export type InterTownOrderSentPayload = {
  readonly order: InterTownOrder;
  /** Over a counter; for a deal, out of the seller's stock (`settled`). */
  readonly servings: PassersByServedPayload['servings'];
  readonly settled?: AgreementSettlementPayload;
  readonly envelope: CivEnvelope;
  readonly at: number;
};
/** Seller's town: so much of it could not be served; the money for that goes back. */
export type InterTownOrderRefusedPayload = {
  readonly orderId: string;
  readonly quantity: number;
  readonly reason: RefusalReason;
  /** The letter it answers at once; absent for an order that had been taken. */
  readonly envelopeId?: string;
  readonly envelope: CivEnvelope;
  readonly at: number;
};
export type InterTownOrderArrivedPayload = {
  readonly envelopeId: string;
  readonly orderId: string;
  readonly fromTown: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly stationId: string;
  readonly at: number;
};
export type InterTownOrderRefundedPayload = {
  readonly envelopeId: string;
  readonly orderId: string;
  readonly fromTown: string;
  /** What of the order is paid back, and what that is. */
  readonly quantity: number;
  readonly goodsCents: number;
  readonly freightCents: number;
  /** Why it could not be served (a refusal code). */
  readonly why: string;
  readonly transactions: readonly AccountingTransaction[];
  readonly at: number;
};

export type InterTownTradeEventPayloadByType = {
  readonly TownPublicSent: TownPublicSentPayload;
  readonly TownPublicCame: TownPublicCamePayload;
  readonly InterTownOrderPlaced: InterTownOrderPlacedPayload;
  readonly InterTownOrderTaken: InterTownOrderTakenPayload;
  readonly InterTownOrderSent: InterTownOrderSentPayload;
  readonly InterTownOrderRefused: InterTownOrderRefusedPayload;
  readonly InterTownOrderArrived: InterTownOrderArrivedPayload;
  readonly InterTownOrderRefunded: InterTownOrderRefundedPayload;
};
export const INTER_TOWN_TRADE_EVENT_TYPES = [
  'TownPublicSent',
  'TownPublicCame',
  'InterTownOrderPlaced',
  'InterTownOrderTaken',
  'InterTownOrderSent',
  'InterTownOrderRefused',
  'InterTownOrderArrived',
  'InterTownOrderRefunded',
] as const satisfies readonly (keyof InterTownTradeEventPayloadByType)[];
export type InterTownTradeEventType = (typeof INTER_TOWN_TRADE_EVENT_TYPES)[number];
