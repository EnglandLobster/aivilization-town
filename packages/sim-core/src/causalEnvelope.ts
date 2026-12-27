/**
 * `civ-envelope-v1`: the one message shape between towns of a civilization (W5 Wave 0, RFC W5 D3).
 *
 * A town never reads another town's files. What crosses is an envelope the sending town committed
 * in its own journal (the outbox, D4), stamped with simulated send and delivery instants. The id is
 * `<civId>:<from>><to>:<channelSeq>`, numbered monotonically per ordered town pair (the channel).
 * Delivery order is `(deliverAt, fromTown, channelSeq)`; a receiving town deduplicates with a low
 * watermark plus a sparse set per channel, so every envelope is received exactly once. Channels are
 * not FIFO: causality comes from `deliverAt > sentAt` and each journal being monotone in time.
 *
 * The kind set is closed: trade owns `town.public` and the `trade.*` kinds, migration the
 * gazette and the journey (a return is a `migration.journey` with `returning: true`).
 */

export const CIV_ENVELOPE_VERSION = 'civ-envelope-v1' as const;

export const CIV_TRADE_ENVELOPE_KINDS = [
  // What is open to everybody there: the counters and the boards.
  'town.public',
  'trade.order',
  'trade.refused',
  'trade.shipment',
] as const;
export const CIV_MIGRATION_ENVELOPE_KINDS = ['gazette.issue', 'migration.journey'] as const;
/** What passes about people: money for them, a letter, what they left open, that they are gone. */
export const CIV_PEOPLE_ENVELOPE_KINDS = [
  'people.money',
  'people.letter',
  'people.affairs',
  // What they say to an offer or a deal there, and what came of saying it.
  'people.answer',
  'people.answered',
  'people.gone',
] as const;
export const CIV_ENVELOPE_KINDS = [
  ...CIV_TRADE_ENVELOPE_KINDS,
  ...CIV_MIGRATION_ENVELOPE_KINDS,
  ...CIV_PEOPLE_ENVELOPE_KINDS,
] as const;
export type CivEnvelopeKind = (typeof CIV_ENVELOPE_KINDS)[number];

/** Which handler family receives a kind (one handler per kind, RFC W5 §5). */
export function civEnvelopeFamily(kind: CivEnvelopeKind): 'trade' | 'migration' | 'people' {
  if ((CIV_TRADE_ENVELOPE_KINDS as readonly string[]).includes(kind)) return 'trade';
  return (CIV_PEOPLE_ENVELOPE_KINDS as readonly string[]).includes(kind) ? 'people' : 'migration';
}

export type CivEnvelope<TPayload = Readonly<Record<string, unknown>>> = {
  readonly version: typeof CIV_ENVELOPE_VERSION;
  readonly envelopeId: string;
  readonly civilizationId: string;
  readonly kind: CivEnvelopeKind;
  readonly fromTown: string;
  readonly toTown: string;
  /** 1-based, monotone per ordered pair `(fromTown, toTown)`. */
  readonly channelSeq: number;
  readonly sentAt: number;
  /** `sentAt + L(kind, route)`; strictly later than `sentAt`. */
  readonly deliverAt: number;
  /** Every fact the receiver needs: a town replays alone (CV5). */
  readonly payload: TPayload;
};

export function civEnvelopeId(
  civilizationId: string,
  fromTown: string,
  toTown: string,
  channelSeq: number,
): string {
  return `${civilizationId}:${fromTown}>${toTown}:${channelSeq}`;
}

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

/** Delivery order: `(deliverAt, fromTown, channelSeq)`, then the receiver as a final tie. */
export function compareCivDelivery(
  left: CivEnvelope<unknown>,
  right: CivEnvelope<unknown>,
): number {
  return (
    left.deliverAt - right.deliverAt ||
    compareText(left.fromTown, right.fromTown) ||
    left.channelSeq - right.channelSeq ||
    compareText(left.toTown, right.toTown)
  );
}

/** Ledger order at an epoch barrier: `(sentAt, fromTown, channelSeq)`, then the receiver. */
export function compareCivSend(left: CivEnvelope<unknown>, right: CivEnvelope<unknown>): number {
  return (
    left.sentAt - right.sentAt ||
    compareText(left.fromTown, right.fromTown) ||
    left.channelSeq - right.channelSeq ||
    compareText(left.toTown, right.toTown)
  );
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.trim() === value;

/** Throws `invalid-civ-envelope:<detail>`; structure only. */
export function assertCivEnvelope(envelope: CivEnvelope<unknown>): void {
  if (envelope === null || typeof envelope !== 'object')
    throw new Error('invalid-civ-envelope:shape');
  if (envelope.version !== CIV_ENVELOPE_VERSION) throw new Error('invalid-civ-envelope:version');
  if (!(CIV_ENVELOPE_KINDS as readonly string[]).includes(envelope.kind))
    throw new Error('invalid-civ-envelope:kind');
  for (const field of ['civilizationId', 'fromTown', 'toTown'] as const)
    if (!isName(envelope[field])) throw new Error(`invalid-civ-envelope:${field}`);
  if (envelope.fromTown === envelope.toTown) throw new Error('invalid-civ-envelope:self');
  if (!Number.isSafeInteger(envelope.channelSeq) || envelope.channelSeq < 1)
    throw new Error('invalid-civ-envelope:channel-seq');
  if (!Number.isSafeInteger(envelope.sentAt) || envelope.sentAt < 0)
    throw new Error('invalid-civ-envelope:sent-at');
  if (!Number.isSafeInteger(envelope.deliverAt) || envelope.deliverAt <= envelope.sentAt)
    throw new Error('invalid-civ-envelope:deliver-at');
  const expected = civEnvelopeId(
    envelope.civilizationId,
    envelope.fromTown,
    envelope.toTown,
    envelope.channelSeq,
  );
  if (envelope.envelopeId !== expected) throw new Error('invalid-civ-envelope:id');
}

/**
 * The receiver's dedup state for one channel: every seq `<= low` was received, and `above` lists
 * the received seqs beyond it (sorted, sparse). Exactly-once: a seq already covered is refused.
 */
export type CivReceiptWatermark = {
  readonly low: number;
  readonly above: readonly number[];
};

export const EMPTY_CIV_WATERMARK: CivReceiptWatermark = { low: 0, above: [] };

export function civWatermarkHas(watermark: CivReceiptWatermark, channelSeq: number): boolean {
  return channelSeq <= watermark.low || watermark.above.includes(channelSeq);
}

/** Record one received seq; `low` advances over every contiguous seq. Throws on a duplicate. */
export function civWatermarkAdd(
  watermark: CivReceiptWatermark,
  channelSeq: number,
): CivReceiptWatermark {
  if (!Number.isSafeInteger(channelSeq) || channelSeq < 1)
    throw new Error('invalid-civ-watermark:seq');
  if (civWatermarkHas(watermark, channelSeq))
    throw new Error(`civ-envelope-duplicate:${channelSeq}`);
  const above = [...watermark.above, channelSeq].sort((left, right) => left - right);
  let low = watermark.low;
  while (above[0] === low + 1) {
    low += 1;
    above.shift();
  }
  return { low, above };
}
