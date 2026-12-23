/**
 * `attribute-batches-v1`: quantified attribute batch keys and the bounded merge ledger.
 *
 * RFC §4 D3: a hidden quality tier is a finite tier on an attribute dimension, not a label on the
 * good. A batch is identified by its commodity plus a *quantized* attribute key, so two batches
 * with the same key merge and the number of distinct entries is bounded by the quantization grid
 * (`dimensions × tiers`, plus the finite quality tiers) instead of by production history.
 *
 * This ledger stores attribute keys and reveals. It is not a second commodity ledger: totals stay
 * in the materials process/inventory tables; this slice answers "what attributes does this batch
 * have, and who has learned them". A reveal is one of the frozen timings `on-use` / `on-inspection`
 * (see `@aivilization/society` for the co-location decision).
 */
import type { AttributeRevealTiming } from '@aivilization/economy';
import type { QuantifiedAttributeBatchKey } from './combinationLaws';

export const ATTRIBUTE_BATCH_LEDGER_VERSION = 'attribute-batches-v1' as const;
export type AttributeBatchLedgerVersion = typeof ATTRIBUTE_BATCH_LEDGER_VERSION;

export type AttributeBatchLedgerEntry = {
  /** Canonical, deterministic id: owner, commodity and the quantized key. */
  readonly batchId: string;
  readonly ownerId: string;
  readonly commodity: string;
  readonly attributes: Readonly<Record<string, number>>;
  readonly qualityTier?: number;
  readonly quantity: number;
  readonly producedAt: number;
  readonly placeId?: string;
  readonly processIds: readonly string[];
  readonly revealedAt?: AttributeRevealTiming;
  /** Who has learned the hidden value(s); never a public list. */
  readonly revealedToIds: readonly string[];
  readonly firstRevealedAt?: number;
};

export type AttributeBatchLedger = {
  readonly version: AttributeBatchLedgerVersion;
  readonly entries: Readonly<Record<string, AttributeBatchLedgerEntry>>;
};

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
