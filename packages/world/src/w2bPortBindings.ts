/**
 * Real bindings for the artifact, holding and mastery ports (RFC W2b §7 W2b.2).
 *
 * The frozen port interfaces in `w2bPorts.ts` were delivered with deterministic doubles so a track
 * could code against them before the state existed. These bindings answer from the committed
 * projection slices instead: content lookup and parentage read the registry, holding reads a
 * committed holding fact, and the mastery reading is the resident's own value at the current clock.
 */
import type {
  ArtifactRegistryPort,
  KnowledgeHoldingPort,
  MasteryReadPort,
  W2bPorts,
} from './w2bPorts';
import type { WorldProjection } from './projection';
import { masteryLedgerOf } from './w2bMasteryApplier';
import { registryStateOf } from './w2bProjection';
import { ownMasteryReading } from '@aivilization/society';

/** The artifact registry port, answered by the committed registry slice. */
export function artifactRegistryPortOf(projection: WorldProjection): ArtifactRegistryPort {
  const registry = registryStateOf(projection)?.registry;
  return {
    findByContent: (contentHash) => registry?.byContent[contentHash],
    parentOf: (artifactId) => registry?.records[artifactId]?.spec.parentArtifactId,
  };
}

/** The knowledge-holding port; a public artifact is readable but only a holding fact is `holds`. */
export function knowledgeHoldingPortOf(projection: WorldProjection): KnowledgeHoldingPort {
  const registry = registryStateOf(projection)?.registry;
  return {
    holds: (holderId, artifactId) => registry?.holdings[`${holderId}/${artifactId}`] !== undefined,
    holderCount: (artifactId) =>
      Object.values(registry?.holdings ?? {}).filter((holding) => holding.artifactId === artifactId)
        .length,
  };
}

/** The mastery reading port; a missing reading is reported as undefined, never invented. */
export function masteryReadPortOf(projection: WorldProjection): MasteryReadPort {
  return {
    readingFor: (request) =>
      ownMasteryReading(
        masteryLedgerOf(projection),
        request.residentId,
        request.occupation,
        projection.clock.now,
      ),
  };
}

/** The three upstream ports this family owns, for a composition root that assembles `W2bPorts`. */
export function w2bUpstreamPortsOf(
  projection: WorldProjection,
): Pick<W2bPorts, 'artifacts' | 'holdings' | 'mastery'> {
  return {
    artifacts: artifactRegistryPortOf(projection),
    holdings: knowledgeHoldingPortOf(projection),
    mastery: masteryReadPortOf(projection),
  };
}
