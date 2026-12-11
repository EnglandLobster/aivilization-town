/**
 * The civilization ledger port (W5 Wave 0, RFC W5 D4, §6 S12). Block Ⅰ implements it over the
 * `sim-core` JSONL store and `canonicalJsonDigest`: envelope records appended idempotently at each
 * epoch barrier in `(sentAt, fromTown, channelSeq)` order, then one epoch checkpoint. The chain
 * starts at `genesis:<civilization digest>`.
 */
import type { CivEnvelope, CivLedgerEpochRecord, CivLedgerRecord } from '@aivilization/sim-core';

export type CivLedger = {
  /** Every record, in ledger order. */
  records(): readonly CivLedgerRecord[];
  /** The last record's hash, or the genesis hash for an empty ledger. */
  head(): string;
  /** Append the envelopes not yet recorded (by id); returns the ones appended. */
  appendEnvelopes(envelopes: readonly CivEnvelope[]): readonly CivEnvelope[];
  appendCheckpoint(
    checkpoint: Omit<CivLedgerEpochRecord, 'version' | 'kind' | 'index' | 'previousHash' | 'hash'>,
  ): CivLedgerEpochRecord;
};

export function civLedgerGenesisHash(civilizationDigest: string): string {
  return `genesis:${civilizationDigest}`;
}
