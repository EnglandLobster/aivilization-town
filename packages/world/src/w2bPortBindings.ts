/**
 * Real bindings for the W2b ports (RFC W2b §7: each track supplies its own binding and never edits
 * another track's port).
 *
 * `world` may import `authority`, `premises`, `economy` and `society`; it may not import
 * `information` (RFC §3 rejects that edge), so the attestation and member-scope bindings take the
 * resolved data shapes the worker keeps, not the information aggregate itself. The artifact,
 * holding and mastery bindings answer from the committed projection slices instead of the
 * deterministic doubles delivered with the frozen ports.
 */
import {
  adjudicationDecisionOf,
  isAdjudicationFrozen,
  type AdjudicationLedger,
} from '@aivilization/authority';
import type { NaturalStockLedger } from '@aivilization/premises';
import { ownMasteryReading } from '@aivilization/society';
import type { WorldProjection } from './projection';
import { masteryLedgerOf } from './w2bMasteryApplier';
import type {
  AdjudicationPort,
  ArtifactRegistryPort,
  AttestationPort,
  AttestationResolution,
  KnowledgeHoldingPort,
  MasteryReadPort,
  MemberScopePort,
  NaturalStockPort,
  W2bPorts,
} from './w2bPorts';
import { registryStateOf } from './w2bProjection';

/** The private adjudication's decisions and frozen flags, read from the committed ledger. */
export function adjudicationPortForLedger(ledger: AdjudicationLedger): AdjudicationPort {
  return {
    decisionFor: (adjudicationId) => adjudicationDecisionOf(ledger, adjudicationId),
    isFrozen: (adjudicationId) => {
      const record = ledger[adjudicationId];
      return record !== undefined && isAdjudicationFrozen(record);
    },
  };
}

/** Natural stock and its law id, read from the premises ledger. */
export function naturalStockPortForLedger(ledger: NaturalStockLedger): NaturalStockPort {
  return {
    stockAt: (parcelId, commodity) => Math.max(0, ledger[`${parcelId}/${commodity}`]?.stock ?? 0),
    lawFor: (parcelId, commodity) => ledger[`${parcelId}/${commodity}`]?.lawId,
  };
}

/**
 * Attestation resolution from the worker's folded records. A revoked statement stays resolvable
 * (the caller sees `revoked: true`); an unknown id resolves to `undefined`.
 */
export function attestationPortForRecords(
  records: Readonly<Record<string, AttestationResolution>>,
): AttestationPort {
  return { resolve: (attestationId) => records[attestationId] };
}

/** Membership at the moment of reading, from a committed subject -> residents table. */
export function memberScopePortForTable(
  members: Readonly<Record<string, readonly string[]>>,
): MemberScopePort {
  return {
    isMember: (request) => (members[request.subjectId] ?? []).includes(request.residentId),
  };
}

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
