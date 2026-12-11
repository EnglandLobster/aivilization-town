/**
 * `civilization-ledger-v1`: the record shapes of a civilization's hash-chained ledger (W5 Wave 0,
 * RFC W5 D4). Types and frozen constants only; block Ⅰ implements the chain over the existing JSONL
 * stores and `canonicalJsonDigest`.
 *
 * The ledger is rebuildable from the towns' own journals: an `envelope` record copies a committed
 * outbox envelope (appended at the epoch barrier in `(sentAt, fromTown, channelSeq)` order), and an
 * `epoch` checkpoint states each town's world sequence and chain head, the civilization custody
 * (escrow, travel cash, goods in transit, people in journey) and population. Recovery starts at the
 * last checkpoint, rescans the outboxes and deduplicates by the receivers' watermarks.
 */
import type { CivEnvelope } from './causalEnvelope';

export const CIVILIZATION_LEDGER_VERSION = 'civilization-ledger-v1' as const;
export const CIV_LEDGER_RECORD_KINDS = ['envelope', 'epoch'] as const;
export type CivLedgerRecordKind = (typeof CIV_LEDGER_RECORD_KINDS)[number];

/** The chain link every record carries: `hash = digest(record without hash)`. */
export type CivLedgerLink = {
  readonly version: typeof CIVILIZATION_LEDGER_VERSION;
  /** 0-based position in the ledger. */
  readonly index: number;
  /** The previous record's hash; the genesis record's is `genesis:<civilization digest>`. */
  readonly previousHash: string;
  readonly hash: string;
};

export type CivLedgerEnvelopeRecord = CivLedgerLink & {
  readonly kind: 'envelope';
  readonly envelope: CivEnvelope;
};

/** Money in civilization custody, in integer cents; goods in transit by commodity. */
export type CivCustodySnapshot = {
  readonly escrowCents: number;
  readonly travelCents: number;
  readonly transit: Readonly<Record<string, number>>;
  readonly inJourney: readonly string[];
};

export type CivTownCheckpoint = {
  readonly worldSequence: number;
  readonly chainHead: string;
  /** The outbox cursor: the last journal sequence scanned at this barrier. */
  readonly outboxCursor: number;
  readonly present: number;
  readonly sojourning: number;
};

export type CivLedgerEpochRecord = CivLedgerLink & {
  readonly kind: 'epoch';
  readonly epoch: number;
  readonly endsAt: number;
  readonly towns: Readonly<Record<string, CivTownCheckpoint>>;
  readonly custody: CivCustodySnapshot;
};

export type CivLedgerRecord = CivLedgerEnvelopeRecord | CivLedgerEpochRecord;

export const EMPTY_CIV_CUSTODY: CivCustodySnapshot = {
  escrowCents: 0,
  travelCents: 0,
  transit: {},
  inJourney: [],
};
