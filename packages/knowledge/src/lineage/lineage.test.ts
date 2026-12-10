import { describe, expect, test } from 'vitest';
import type { ArtifactSpec } from '../inventionRegistry';
import type { InventionRegistryState } from '../registry';
import { artifactDepth, artifactLineage, lineageIsIntact } from './index';
import { emptyInventionRegistry } from '../registry';

const record = (id: string, parent: string) => ({
  version: 'invention-registry-v1' as const,
  artifactId: id,
  contentHash: `hash-${id}`,
  kind: 'recipe-variant' as const,
  spec: {
    version: 'invention-registry-v1' as const,
    parentArtifactId: parent,
    lawId: 'law:noodle',
    technique: { technique: 0.5 },
    substitutions: [] as ArtifactSpec['substitutions'],
  },
  registrantId: 'r-a',
  trialFactId: `trial-${id}`,
  secrecy: 'public' as const,
  registeredAt: 1,
  publishedHash: `hash-${id}`,
});

const stateWith = (records: InventionRegistryState['records']): InventionRegistryState => ({
  ...emptyInventionRegistry(),
  records,
});

describe('artifact lineage', () => {
  test('a chain ends at a definition recipe and reports its depth', () => {
    const state = stateWith({
      'artifact:b': record('artifact:b', 'recipe:noodles'),
      'artifact:c': record('artifact:c', 'artifact:b'),
    });
    const lineage = { records: state.records, rootArtifactIds: new Set(['recipe:noodles']) };
    expect(artifactLineage(lineage, 'artifact:c')).toEqual(['artifact:c', 'artifact:b']);
    expect(artifactDepth(lineage, 'artifact:c')).toBe(2);
    expect(lineageIsIntact(lineage)).toBe(true);
  });

  test('an orphan is a defect, not a root', () => {
    const state = stateWith({ 'artifact:c': record('artifact:c', 'artifact:missing') });
    const lineage = { records: state.records, rootArtifactIds: new Set(['recipe:noodles']) };
    expect(() => artifactLineage(lineage, 'artifact:c')).toThrow('lineage-orphan');
    expect(lineageIsIntact(lineage)).toBe(false);
  });

  test('a cycle is detected instead of looping', () => {
    const state = stateWith({
      'artifact:a': record('artifact:a', 'artifact:b'),
      'artifact:b': record('artifact:b', 'artifact:a'),
    });
    const lineage = { records: state.records, rootArtifactIds: new Set<string>() };
    expect(() => artifactLineage(lineage, 'artifact:a')).toThrow('lineage-cycle');
  });
});
