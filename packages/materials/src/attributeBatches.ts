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

/** Default quantization grid per dimension; a definition may override it. */
export const DEFAULT_ATTRIBUTE_KEY_TIERS = 16;
/** Default finite quality tiers; the hidden tier is one of these integers. */
export const DEFAULT_QUALITY_TIERS = 8;
/** Hard memory guard: the quantized grid bounds the count, this only catches a runaway owner set. */
export const MAX_ATTRIBUTE_BATCH_ENTRIES = 4_096;

/** The shape the quantizer needs from a dimension; a narrower mirror keeps `materials` independent. */
export type AttributeBatchDimension = {
  readonly id: string;
  readonly min: number;
  readonly max: number;
};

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

export type AttributeBatchProducedInput = {
  readonly ownerId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly key: QuantifiedAttributeBatchKey;
  readonly producedAt: number;
  readonly placeId?: string;
  readonly processId?: string;
};

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const sortedEntries = (record: Readonly<Record<string, number>>): readonly [string, number][] =>
  Object.entries(record).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));

/** A fresh, empty ledger. */
export function emptyAttributeBatchLedger(): AttributeBatchLedger {
  return { version: ATTRIBUTE_BATCH_LEDGER_VERSION, entries: {} };
}

/**
 * Snap a key onto the finite grid: each coordinate to `1 / tiers` of its dimension span and the
 * quality tier to an integer in `[0, qualityTiers)`. Two keys that quantize equal are the same
 * batch for merging purposes.
 */
export function quantizeAttributeKey(
  key: QuantifiedAttributeBatchKey,
  dimensions: readonly AttributeBatchDimension[],
  options: { readonly tiers?: number; readonly qualityTiers?: number } = {},
): QuantifiedAttributeBatchKey {
  if (!isName(key.commodity)) throw new Error('invalid-attribute-batch:commodity');
  const tiers = options.tiers ?? DEFAULT_ATTRIBUTE_KEY_TIERS;
  const qualityTiers = options.qualityTiers ?? DEFAULT_QUALITY_TIERS;
  if (!Number.isSafeInteger(tiers) || tiers < 1) throw new Error('invalid-attribute-batch:tiers');
  if (!Number.isSafeInteger(qualityTiers) || qualityTiers < 1)
    throw new Error('invalid-attribute-batch:quality-tiers');
  const byDimension = new Map(dimensions.map((dimension) => [dimension.id, dimension]));
  const attributes: Record<string, number> = {};
  for (const [dimensionId, value] of sortedEntries(key.attributes)) {
    const dimension = byDimension.get(dimensionId);
    if (dimension === undefined)
      throw new Error(`invalid-attribute-batch:unknown-dimension:${dimensionId}`);
    if (!isFinite(value)) throw new Error(`invalid-attribute-batch:value:${dimensionId}`);
    const span = dimension.max - dimension.min;
    const clamped = Math.min(dimension.max, Math.max(dimension.min, value));
    const step = span <= 0 ? 0 : Math.round(((clamped - dimension.min) / span) * (tiers - 1));
    attributes[dimensionId] = dimension.min + (span <= 0 ? 0 : (step / (tiers - 1)) * span);
  }
  let qualityTier: number | undefined;
  if (key.qualityTier !== undefined) {
    if (!isFinite(key.qualityTier)) throw new Error('invalid-attribute-batch:quality-tier');
    qualityTier = Math.min(qualityTiers - 1, Math.max(0, Math.round(key.qualityTier)));
  }
  return {
    commodity: key.commodity,
    attributes,
    ...(qualityTier === undefined ? {} : { qualityTier }),
    ...(key.revealedAt === undefined ? {} : { revealedAt: key.revealedAt }),
  };
}

/** The canonical entry id: owner, commodity and the (already quantized) attributes in order. */
export function attributeBatchId(ownerId: string, key: QuantifiedAttributeBatchKey): string {
  if (!isName(ownerId)) throw new Error('invalid-attribute-batch:owner');
  const attributes = sortedEntries(key.attributes)
    .map(([dimensionId, value]) => `${dimensionId}=${value}`)
    .join(',');
  const quality = key.qualityTier === undefined ? '' : `#${key.qualityTier}`;
  return `${ownerId}|${key.commodity}|${attributes}${quality}`;
}

/**
 * Merge one produced batch into the ledger. Same owner, commodity and quantized key add quantity;
 * the first produced time, place and process provenance stay. Throws when the memory guard is hit.
 */
export function mergeAttributeBatch(
  ledger: AttributeBatchLedger,
  input: AttributeBatchProducedInput,
): AttributeBatchLedger {
  if (!isName(input.ownerId)) throw new Error('invalid-attribute-batch:owner');
  if (!isFinite(input.quantity) || input.quantity <= 0)
    throw new Error('invalid-attribute-batch:quantity');
  if (!Number.isSafeInteger(input.producedAt) || input.producedAt < 0)
    throw new Error('invalid-attribute-batch:produced-at');
  const batchId = attributeBatchId(input.ownerId, input.key);
  const existing = ledger.entries[batchId];
  if (existing !== undefined) {
    const processIds =
      input.processId === undefined || existing.processIds.includes(input.processId)
        ? existing.processIds
        : [...existing.processIds, input.processId].sort();
    return {
      ...ledger,
      entries: {
        ...ledger.entries,
        [batchId]: { ...existing, quantity: existing.quantity + input.quantity, processIds },
      },
    };
  }
  if (Object.keys(ledger.entries).length >= MAX_ATTRIBUTE_BATCH_ENTRIES)
    throw new Error('attribute-batch-cardinality-exceeded');
  const entry: AttributeBatchLedgerEntry = {
    batchId,
    ownerId: input.ownerId,
    commodity: input.commodity,
    attributes: input.key.attributes,
    ...(input.key.qualityTier === undefined ? {} : { qualityTier: input.key.qualityTier }),
    quantity: input.quantity,
    producedAt: input.producedAt,
    ...(input.placeId === undefined ? {} : { placeId: input.placeId }),
    processIds: input.processId === undefined ? [] : [input.processId],
    revealedToIds: [],
  };
  return { ...ledger, entries: { ...ledger.entries, [batchId]: entry } };
}

/**
 * Record that a person learned a batch's hidden value. Idempotent per person; the earliest reveal
 * instant and the first timing are kept so replaying a duplicate fact changes nothing.
 */
export function revealAttributeBatch(
  ledger: AttributeBatchLedger,
  input: {
    readonly batchId: string;
    readonly timing: AttributeRevealTiming;
    readonly revealedToId: string;
    readonly at: number;
  },
): AttributeBatchLedger {
  if (!isName(input.revealedToId)) throw new Error('invalid-attribute-reveal:person');
  if (!Number.isSafeInteger(input.at) || input.at < 0)
    throw new Error('invalid-attribute-reveal:at');
  const existing = ledger.entries[input.batchId];
  if (existing === undefined) throw new Error(`attribute-reveal-unknown-batch:${input.batchId}`);
  const revealedToIds = existing.revealedToIds.includes(input.revealedToId)
    ? existing.revealedToIds
    : [...existing.revealedToIds, input.revealedToId].sort();
  const firstRevealedAt =
    existing.firstRevealedAt === undefined
      ? input.at
      : Math.min(existing.firstRevealedAt, input.at);
  return {
    ...ledger,
    entries: {
      ...ledger.entries,
      [input.batchId]: {
        ...existing,
        revealedAt: existing.revealedAt ?? input.timing,
        revealedToIds,
        firstRevealedAt,
      },
    },
  };
}

/** The number of distinct quantized entries; bounded by the grid, not by history. */
export function attributeBatchCardinality(ledger: AttributeBatchLedger): number {
  return Object.keys(ledger.entries).length;
}

/** Deterministic lookup by canonical id. */
export function attributeBatchEntry(
  ledger: AttributeBatchLedger,
  batchId: string,
): AttributeBatchLedgerEntry | undefined {
  return ledger.entries[batchId];
}

/**
 * The theoretical upper bound of the quantized grid: commodities × (tiers ^ dimensions) × quality
 * tiers. The golden-town test pins that real cardinality never exceeds this.
 */
export function attributeBatchGridBound(input: {
  readonly commodities: number;
  readonly dimensions: number;
  readonly tiers?: number;
  readonly qualityTiers?: number;
}): number {
  const tiers = input.tiers ?? DEFAULT_ATTRIBUTE_KEY_TIERS;
  const qualityTiers = input.qualityTiers ?? DEFAULT_QUALITY_TIERS;
  return input.commodities * Math.pow(tiers, input.dimensions) * qualityTiers;
}
