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
import { canonicalJsonDigest } from './canonicalJson';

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

// --- block Ⅰ: the hash chain (pure) ------------------------------------------------------------

/** `hash = digest(record without hash)`: the same digest every reader recomputes. */
export function civLedgerRecordHash(record: Omit<CivLedgerRecord, 'hash'>): string {
  return canonicalJsonDigest(record);
}

/** Link one unhashed record after `previous` (or after the genesis hash for the first record). */
export function linkCivLedgerRecord<
  TRecord extends
    | Omit<CivLedgerEnvelopeRecord, 'version' | 'index' | 'previousHash' | 'hash'>
    | Omit<CivLedgerEpochRecord, 'version' | 'index' | 'previousHash' | 'hash'>,
>(
  body: TRecord,
  previous: { readonly index: number; readonly hash: string } | undefined,
  genesisHash: string,
): CivLedgerRecord {
  const unhashed = {
    ...body,
    version: CIVILIZATION_LEDGER_VERSION,
    index: previous === undefined ? 0 : previous.index + 1,
    previousHash: previous === undefined ? genesisHash : previous.hash,
  } as Omit<CivLedgerRecord, 'hash'>;
  return { ...unhashed, hash: civLedgerRecordHash(unhashed) } as CivLedgerRecord;
}

/**
 * Every chain failure, as `civ-ledger:<detail>`; empty when each record links to the previous one,
 * its hash is its own digest, and no envelope id appears twice.
 */
export function civLedgerChainFailures(
  records: readonly CivLedgerRecord[],
  genesisHash: string,
): string[] {
  const failures: string[] = [];
  const seen = new Set<string>();
  let previousHash = genesisHash;
  records.forEach((record, index) => {
    if (record.version !== CIVILIZATION_LEDGER_VERSION)
      failures.push(`civ-ledger:version:${index}`);
    if (record.index !== index) failures.push(`civ-ledger:index:${index}`);
    if (record.previousHash !== previousHash) failures.push(`civ-ledger:link:${index}`);
    const { hash, ...unhashed } = record;
    if (civLedgerRecordHash(unhashed) !== hash) failures.push(`civ-ledger:hash:${index}`);
    if (record.kind === 'envelope') {
      if (seen.has(record.envelope.envelopeId))
        failures.push(`civ-ledger:duplicate:${record.envelope.envelopeId}`);
      seen.add(record.envelope.envelopeId);
    }
    previousHash = hash;
  });
  return failures;
}
