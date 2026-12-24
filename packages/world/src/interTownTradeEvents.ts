/**
 * What passes between towns in public: what each has open (its counters and its boards), and the
 * orders people place at the counters of another town. The one applier is `interTownTradeApplier.ts`.
 * An outbound fact carries its whole envelope(s), committed with the act itself (the outbox is the
 * town's journal); an inbound fact names the envelope it received and carries every fact a replay
 * needs, so a town replays without any other town's files. Money is integer cents.
 */
import type { CivEnvelope } from '@aivilization/sim-core';
import type { CounterElsewhere, InterTownOrder } from '@aivilization/commerce';
import type { AccountingTransaction } from '@aivilization/economy';
import type { MadeGood } from './industryProjection';
import type { InterTownParty } from './interTownAccounting';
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
  readonly at: number;
};
/** Buyer's town: the price goes along with the order, the freight to the carrier. */
export type InterTownOrderPlacedPayload = {
  readonly order: InterTownOrder;
  readonly transactions: readonly AccountingTransaction[];
  readonly envelope: CivEnvelope;
  readonly at: number;
};
/** Seller's town: served at the counter like anybody from outside, and sent with the next lorry. */
export type InterTownOrderSentPayload = {
  readonly order: InterTownOrder;
  readonly servings: PassersByServedPayload['servings'];
  readonly weightKg: number;
  readonly routeId: string;
  readonly departsAt: number;
  readonly arrivesAt: number;
  /** The road it uses, `<routeId>:<service day of the departure>`. */
  readonly capacityKey: string;
  readonly envelopeId: string;
  readonly envelope: CivEnvelope;
  readonly at: number;
};
/** Seller's town: the counter could not serve it; the money goes back. */
export type InterTownOrderRefusedPayload = {
  readonly orderId: string;
  readonly offerId: string;
  readonly reason: string;
  readonly envelopeId: string;
  readonly envelope: CivEnvelope;
  readonly at: number;
};
export type InterTownOrderArrivedPayload = {
  readonly envelopeId: string;
  readonly orderId: string;
  readonly fromTown: string;
  readonly commodity: string;
  readonly quantity: number;
  /** Whose stock it goes to; absent: neither the firm nor the person that bought it is here. */
  readonly receiver?: InterTownParty;
  readonly stationId: string;
  readonly at: number;
};
export type InterTownOrderRefundedPayload = {
  readonly envelopeId: string;
  readonly orderId: string;
  readonly fromTown: string;
  /** Why the counter could not serve it (a refusal code). */
  readonly why: string;
  readonly transactions: readonly AccountingTransaction[];
  readonly at: number;
};

export type InterTownTradeEventPayloadByType = {
  readonly TownPublicSent: TownPublicSentPayload;
  readonly TownPublicCame: TownPublicCamePayload;
  readonly InterTownOrderPlaced: InterTownOrderPlacedPayload;
  readonly InterTownOrderSent: InterTownOrderSentPayload;
  readonly InterTownOrderRefused: InterTownOrderRefusedPayload;
  readonly InterTownOrderArrived: InterTownOrderArrivedPayload;
  readonly InterTownOrderRefunded: InterTownOrderRefundedPayload;
};
export const INTER_TOWN_TRADE_EVENT_TYPES = [
  'TownPublicSent',
  'TownPublicCame',
  'InterTownOrderPlaced',
  'InterTownOrderSent',
  'InterTownOrderRefused',
  'InterTownOrderArrived',
  'InterTownOrderRefunded',
] as const satisfies readonly (keyof InterTownTradeEventPayloadByType)[];
export type InterTownTradeEventType = (typeof INTER_TOWN_TRADE_EVENT_TYPES)[number];
