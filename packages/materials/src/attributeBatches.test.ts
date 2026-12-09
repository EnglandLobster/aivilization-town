import { describe, expect, test } from 'vitest';
import {
  ATTRIBUTE_BATCH_LEDGER_VERSION,
  attributeBatchCardinality,
  attributeBatchEntry,
  attributeBatchGridBound,
  attributeBatchId,
  emptyAttributeBatchLedger,
  mergeAttributeBatch,
  quantizeAttributeKey,
  revealAttributeBatch,
} from './attributeBatches';

const dimensions = [
  { id: 'mass', min: 0, max: 10 },
  { id: 'quality', min: 0, max: 1 },
];

const key = (qualityTier: number, mass = 5.123) => ({
  commodity: 'thing',
  attributes: { mass, quality: 0.55 },
  qualityTier,
});

describe('quantified attribute batches', () => {
  test('quantizes onto the finite grid and merges equal keys', () => {
    const one = quantizeAttributeKey(key(1), dimensions);
    const other = quantizeAttributeKey(key(1, 5.127), dimensions);
    expect(one).toEqual(other);
    let ledger = mergeAttributeBatch(emptyAttributeBatchLedger(), {
      ownerId: 'owner',
      commodity: 'thing',
      quantity: 3,
      key: one,
      producedAt: 10,
      processId: 'p1',
    });
    const batchId = attributeBatchId('owner', one);
    ledger = mergeAttributeBatch(ledger, {
      ownerId: 'owner',
      commodity: 'thing',
      quantity: 2,
      key: other,
      producedAt: 11,
      processId: 'p2',
    });
    expect(attributeBatchCardinality(ledger)).toBe(1);
    const entry = attributeBatchEntry(ledger, batchId);
    expect(entry?.quantity).toBe(5);
    expect(entry?.processIds).toEqual(['p1', 'p2']);
    expect(entry?.producedAt).toBe(10);
  });

  test('different quality tiers stay separate entries', () => {
    let ledger = emptyAttributeBatchLedger();
    for (const tier of [0, 1, 2, 3]) {
      ledger = mergeAttributeBatch(ledger, {
        ownerId: 'owner',
        commodity: 'thing',
        quantity: 1,
        key: quantizeAttributeKey(key(tier), dimensions),
        producedAt: tier,
      });
    }
    expect(attributeBatchCardinality(ledger)).toBe(4);
    expect(ledger.version).toBe(ATTRIBUTE_BATCH_LEDGER_VERSION);
  });

  test('quality tiers are finite and clamped', () => {
    expect(quantizeAttributeKey(key(99), dimensions, { qualityTiers: 5 }).qualityTier).toBe(4);
    expect(quantizeAttributeKey(key(-3), dimensions, { qualityTiers: 5 }).qualityTier).toBe(0);
    expect(attributeBatchGridBound({ commodities: 5, dimensions: 2 })).toBeGreaterThan(0);
  });

  test('cardinality is bounded by the quantization grid, not by production history', () => {
    let ledger = emptyAttributeBatchLedger();
    for (let index = 0; index < 500; index += 1) {
      ledger = mergeAttributeBatch(ledger, {
        ownerId: 'owner',
        commodity: 'thing',
        quantity: 1,
        key: quantizeAttributeKey(key(0, (index % 97) / 9.7), dimensions),
        producedAt: index,
      });
    }
    expect(attributeBatchCardinality(ledger)).toBeLessThanOrEqual(16);
    expect(attributeBatchCardinality(ledger)).toBeLessThanOrEqual(
      attributeBatchGridBound({ commodities: 1, dimensions: 2 }),
    );
  });

  test('reveals are idempotent per person and keep the earliest instant', () => {
    const quantized = quantizeAttributeKey(key(2), dimensions);
    const batchId = attributeBatchId('owner', quantized);
    let ledger = mergeAttributeBatch(emptyAttributeBatchLedger(), {
      ownerId: 'owner',
      commodity: 'thing',
      quantity: 1,
      key: quantized,
      producedAt: 1,
    });
    ledger = revealAttributeBatch(ledger, {
      batchId,
      timing: 'on-inspection',
      revealedToId: 'inspector',
      at: 5,
    });
    ledger = revealAttributeBatch(ledger, {
      batchId,
      timing: 'on-use',
      revealedToId: 'inspector',
      at: 9,
    });
    const entry = attributeBatchEntry(ledger, batchId);
    expect(entry?.revealedToIds).toEqual(['inspector']);
    expect(entry?.revealedAt).toBe('on-inspection');
    expect(entry?.firstRevealedAt).toBe(5);
  });

  test('rejects an unknown batch and invalid quantities', () => {
    const ledger = emptyAttributeBatchLedger();
    expect(() =>
      revealAttributeBatch(ledger, {
        batchId: 'missing',
        timing: 'on-use',
        revealedToId: 'a',
        at: 1,
      }),
    ).toThrow('attribute-reveal-unknown-batch');
    expect(() =>
      mergeAttributeBatch(ledger, {
        ownerId: 'owner',
        commodity: 'thing',
        quantity: 0,
        key: key(1),
        producedAt: 1,
      }),
    ).toThrow('invalid-attribute-batch:quantity');
  });
});
