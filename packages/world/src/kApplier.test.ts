import { describe, expect, test } from 'vitest';
import type { AttributeSpaceTerms } from '@aivilization/economy';
import type { CombinationLaw, MaterialsPolicy } from '@aivilization/materials';
import { emptyMaterialsState } from '@aivilization/materials';
import {
  asAgentId,
  asLocationId,
  canonicalJsonDigest,
  createEventEnvelope,
} from '@aivilization/sim-core';
import { createWorldProjection, type WorldProjection } from './projection';
import { applyWorldEvent } from './projection';
import { applyAttributeProjectionEvent } from './kApplier';
import { handleAttributeBatchProducedCommand } from './handlers/attributes';
import type { W2AEventOf } from './w2aEvents';

const terms: AttributeSpaceTerms = {
  version: 'attribute-space-v1',
  dimensions: [
    { id: 'mass', kind: 'extensive', min: 0, max: 10 },
    { id: 'taste', kind: 'intensive', min: 0, max: 1 },
  ],
  points: [
    { commodity: 'ore', coordinates: { mass: 8, taste: 0.3 } },
    { commodity: 'powder', coordinates: { mass: 6, taste: 0.6 } },
  ],
};

const law: CombinationLaw = {
  version: 'combination-law-v1',
  lawId: 'grind',
  outputCommodity: 'powder',
  primitives: [{ kind: 'weighted', inputIds: ['ore'], weights: [1] }],
  extensiveAttributeIds: ['mass'],
  intensiveAttributeIds: ['taste'],
  technique: { knobId: 'grind', value: 0.5, min: 0, max: 1 },
  hiddenParameterSlot: 'definition-seed-v1',
  masterySlot: 'tier-nominal-v1',
};

const policy: MaterialsPolicy = {
  version: 'resident-materials-v2',
  control: { version: 'resource-control-v1', maxOfferHorizonMs: 1, maxTermsChars: 1 },
  maxStocksPerController: 1,
  maxStocks: 1,
  maxJobsPerStock: 1,
  maxJobs: 1,
  maxKinds: 1,
  maxQuantity: 100,
  maxBatch: 10,
  maxWorkers: 1,
  maxShiftMs: 1,
  settlementIntervalMs: 1,
  recipes: [
    {
      id: 'r1',
      version: 'v1',
      inputs: { ore: 1 },
      outputs: { powder: 1 },
      workMs: 1,
      energyCost: 0,
      satietyCost: 0,
      minResidentialTier: 1,
    },
  ],
};

const baseProjection = (): WorldProjection => {
  const projection = createWorldProjection({
    agents: [
      {
        agentId: asAgentId('owner'),
        locationId: asLocationId('shop'),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 10,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
    ],
    locations: [
      {
        locationId: asLocationId('shop'),
        name: 'shop',
        kind: 'production',
        activityAffinities: [],
        capacity: null,
      },
    ],
  });
  return { ...projection, materials: emptyMaterialsState(policy) };
};

const producedEvent = (): W2AEventOf<'AttributeBatchProduced'> => {
  const result = handleAttributeBatchProducedCommand({
    command: {
      id: 'cmd',
      simulationId: 'sim',
      issuedAt: 5,
      actorId: 'owner',
      payload: {
        ownerId: 'owner',
        commodity: 'powder',
        quantity: 2,
        lawId: 'grind',
        inputs: [{ commodity: 'ore', quantity: 2 }],
        placeId: 'shop',
        processId: 'p1',
        qualityTier: 2,
      },
    },
    terms,
    laws: [law],
    nextSequence: 1,
  });
  if (result.status !== 'accepted') throw new Error(result.reason);
  return result.event;
};

describe('attribute-space-v1 world applier', () => {
  test('a produced batch merges into the materials ledger by owner and key', () => {
    const event = producedEvent();
    const next = applyWorldEvent(baseProjection(), event);
    const ledger = next.materials?.attributeBatches;
    expect(ledger).toBeDefined();
    const entries = Object.values(ledger!.entries);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.ownerId).toBe('owner');
    expect(entries[0]?.quantity).toBe(2);
    expect(entries[0]?.qualityTier).toBe(2);
  });

  test('a reveal records the person and replay is byte-identical', () => {
    const produced = producedEvent();
    const batchId = produced.payload.batchId;
    const reveal: W2AEventOf<'AttributeRevealed'> = createEventEnvelope({
      id: 'reveal',
      simulationId: 'sim',
      type: 'AttributeRevealed',
      occurredAt: 6,
      sequence: 2,
      payload: {
        batchId,
        commodity: 'powder',
        at: 6,
        revealedTiming: 'on-use',
        revealedToId: 'owner',
      },
    });
    let live = baseProjection();
    for (const event of [produced, reveal]) live = applyWorldEvent(live, event);
    let replay = baseProjection();
    for (const event of [produced, reveal]) replay = applyWorldEvent(replay, event);
    expect(canonicalJsonDigest(live)).toBe(canonicalJsonDigest(replay));
    expect(JSON.stringify(live)).toBe(JSON.stringify(replay));
    const entry = Object.values(live.materials!.attributeBatches!.entries)[0];
    expect(entry?.revealedAt).toBe('on-use');
    expect(entry?.revealedToIds).toEqual(['owner']);
  });

  test('a reveal without a produced batch fails instead of inventing one', () => {
    const reveal: W2AEventOf<'AttributeRevealed'> = createEventEnvelope({
      id: 'reveal-missing',
      simulationId: 'sim',
      type: 'AttributeRevealed',
      occurredAt: 6,
      sequence: 2,
      payload: {
        batchId: 'missing',
        commodity: 'powder',
        at: 6,
        revealedTiming: 'on-use',
        revealedToId: 'owner',
      },
    });
    expect(() => applyWorldEvent(baseProjection(), reveal)).toThrow(
      'attribute-reveal-unknown-batch:missing',
    );
  });

  test('a produced fact with a non-canonical batch id fails', () => {
    const event = producedEvent();
    const forged: W2AEventOf<'AttributeBatchProduced'> = {
      ...event,
      payload: { ...event.payload, batchId: 'forged' },
    };
    expect(() => applyWorldEvent(baseProjection(), forged)).toThrow('attribute-batch:id-mismatch');
  });

  test('another family event is not claimed', () => {
    const projection = baseProjection();
    expect(applyAttributeProjectionEvent(projection, { type: 'NoSuchEvent' } as never)).toBe(
      undefined,
    );
  });

  test('an attribute fact without a materials slice fails loudly', () => {
    const projection = createWorldProjection({
      agents: [],
      locations: [],
    });
    expect(() => applyAttributeProjectionEvent(projection, producedEvent())).toThrow(
      'attribute-event-without-materials-state',
    );
  });
});
