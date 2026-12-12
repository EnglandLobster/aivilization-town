/**
 * The civilization ledger (W5 block Ⅰ, RFC W5 D4, §6 S12): `civilization-ledger-v1` over the
 * `sim-core` JSONL store and `canonicalJsonDigest`. Envelope records are appended idempotently (by
 * envelope id) at each epoch barrier in `(sentAt, fromTown, channelSeq)` order, then one epoch
 * checkpoint. The chain starts at `genesis:<civilization digest>`; every reader can verify it
 * (`civLedgerChainFailures`) and rebuild it from the towns' own journals, because each envelope is
 * a copy of a committed outbox fact.
 */
import {
  AppendOnlyJsonLinesFile,
  civLedgerChainFailures,
  compareCivSend,
  linkCivLedgerRecord,
  type CivEnvelope,
  type CivLedgerEpochRecord,
  type CivLedgerRecord,
} from '@aivilization/sim-core';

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

/**
 * A ledger in memory, or backed by `path` (one JSON record per line, appended before it is
 * visible). Opening an existing file verifies its chain and refuses a broken one by name.
 */
export function openCivLedger(input: {
  readonly genesisHash: string;
  readonly path?: string;
}): CivLedger {
  const file =
    input.path === undefined ? undefined : new AppendOnlyJsonLinesFile<CivLedgerRecord>(input.path);
  const records: CivLedgerRecord[] = [...(file?.read() ?? [])];
  const failures = civLedgerChainFailures(records, input.genesisHash);
  if (failures.length > 0) throw new Error(`civ-ledger-corrupt:${failures[0]}`);
  const recorded = new Set(
    records.flatMap((record) => (record.kind === 'envelope' ? [record.envelope.envelopeId] : [])),
  );
  const append = (record: CivLedgerRecord): void => {
    file?.append([record]);
    records.push(record);
  };
  return {
    records: () => records,
    head: () => records.at(-1)?.hash ?? input.genesisHash,
    appendEnvelopes(envelopes) {
      const fresh = [...envelopes]
        .filter((envelope, index, all) => {
          if (recorded.has(envelope.envelopeId)) return false;
          return all.findIndex((other) => other.envelopeId === envelope.envelopeId) === index;
        })
        .sort(compareCivSend);
      for (const envelope of fresh) {
        append(
          linkCivLedgerRecord({ kind: 'envelope', envelope }, records.at(-1), input.genesisHash),
        );
        recorded.add(envelope.envelopeId);
      }
      return fresh;
    },
    appendCheckpoint(checkpoint) {
      const record = linkCivLedgerRecord(
        { kind: 'epoch', ...checkpoint },
        records.at(-1),
        input.genesisHash,
      ) as CivLedgerEpochRecord;
      append(record);
      return record;
    },
  };
}

/** The envelopes a ledger holds, in ledger order. */
export function civLedgerEnvelopes(records: readonly CivLedgerRecord[]): CivEnvelope[] {
  return records.flatMap((record) => (record.kind === 'envelope' ? [record.envelope] : []));
}
