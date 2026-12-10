import { describe, expect, test } from 'vitest';
import {
  assertArtifactHolding,
  assertArtifactSpec,
  assertInventionRecord,
  type ArtifactSpec,
  type InventionRecord,
} from './inventionRegistry';
import {
  assertKnowledgeCopy,
  assertKnowledgeTransferTerms,
  type KnowledgeCopy,
} from './knowledgeTransfer';

const spec = (): ArtifactSpec => ({
  version: 'invention-registry-v1',
  parentArtifactId: 'recipe-root',
  lawId: 'cook-noodles',
  technique: { heat: 0.6 },
  substitutions: [{ commodity: 'buckwheat', quantity: 2 }],
});

const record = (): InventionRecord => ({
  version: 'invention-registry-v1',
  artifactId: 'artifact-1',
  contentHash: 'hash-1',
  kind: 'recipe-variant',
  spec: spec(),
  registrantId: 'r-a',
  trialFactId: 'trial-1',
  secrecy: 'public',
  registeredAt: 10,
  publishedHash: 'hash-1',
});

const copy = (): KnowledgeCopy => ({
  version: 'knowledge-transfer-v1',
  copyId: 'copy-1',
  artifactId: 'artifact-1',
  parentArtifactId: 'recipe-root',
  holderId: 'r-b',
  channel: 'teaching',
  technique: { heat: 0.55 },
  transferEventId: 'transfer-1',
  copiedAt: 20,
});

describe('knowledge contracts', () => {
  test('accepts the frozen artifact, record, holding, copy and terms shapes', () => {
    expect(() => assertArtifactSpec(spec())).not.toThrow();
    expect(() => assertInventionRecord(record())).not.toThrow();
    expect(() =>
      assertArtifactHolding({
        version: 'invention-registry-v1',
        holderId: 'r-a',
        artifactId: 'artifact-1',
        acquiredVia: 'invention',
        acquiredAt: 10,
        sourceFactId: 'trial-1',
      }),
    ).not.toThrow();
    expect(() => assertKnowledgeCopy(copy())).not.toThrow();
    expect(() =>
      assertKnowledgeTransferTerms({
        version: 'knowledge-transfer-v1',
        fidelityBps: 9_500,
        maxDeviationBps: 500,
        teachingHours: 8,
      }),
    ).not.toThrow();
  });

  test('rejects a duplicate substitution, an unbounded knob and an unknown source', () => {
    expect(() =>
      assertArtifactSpec({
        ...spec(),
        substitutions: [
          { commodity: 'buckwheat', quantity: 1 },
          { commodity: 'buckwheat', quantity: 2 },
        ],
      }),
    ).toThrow('duplicate');
    expect(() => assertArtifactSpec({ ...spec(), technique: { heat: 2 } })).toThrow('technique');
    expect(() =>
      assertArtifactHolding({
        version: 'invention-registry-v1',
        holderId: 'r-a',
        artifactId: 'artifact-1',
        acquiredVia: 'theft' as never,
        acquiredAt: 10,
        sourceFactId: 'x',
      }),
    ).toThrow('source');
  });
});
