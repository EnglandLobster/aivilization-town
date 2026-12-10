/**
 * Artifact lineage (RFC W2b §4 D11, §9 invariant 11): every artifact names one existing parent and
 * a chain always ends at a definition recipe. An orphan or a cycle is a defect, never a fact.
 */
import type { InventionRegistryState } from '../registry';

export type LineageState = Pick<InventionRegistryState, 'records'> & {
  readonly rootArtifactIds: ReadonlySet<string>;
};

/** The chain from an artifact to its root, nearest ancestor first, root last. */
export function artifactLineage(state: LineageState, artifactId: string): readonly string[] {
  const chain: string[] = [];
  const seen = new Set<string>();
  let current = artifactId;
  for (;;) {
    if (seen.has(current)) throw new Error(`lineage-cycle:${current}`);
    seen.add(current);
    const record = state.records[current];
    if (record === undefined) {
      if (state.rootArtifactIds.has(current)) return chain;
      throw new Error(`lineage-orphan:${current}`);
    }
    chain.push(current);
    current = record.spec.parentArtifactId;
  }
}

/** The number of edges from the artifact to its root (a root itself is depth 0). */
export function artifactDepth(state: LineageState, artifactId: string): number {
  return state.records[artifactId] === undefined ? 0 : artifactLineage(state, artifactId).length;
}

/** True when every committed record resolves to a root without a cycle. */
export function lineageIsIntact(state: LineageState): boolean {
  try {
    for (const artifactId of Object.keys(state.records)) artifactLineage(state, artifactId);
    return true;
  } catch {
    return false;
  }
}

/** Every ancestor of an artifact, nearest first (the root is included). */
export function ancestorsOf(state: LineageState, artifactId: string): readonly string[] {
  return artifactLineage(state, artifactId);
}
