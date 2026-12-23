/**
 * `knowledge-transfer-v1` decisions (RFC W2b §4 D12, §9 invariant 12).
 *
 * A teaching copy is a lossy copy with a bounded per-knob deviation. The deviation is drawn once
 * from `(definition seed, transfer event id)` and written into the event; a replay reads the value
 * and never draws again. A licence and a public-registry read copy the parent exactly.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import type { ArtifactTechnique } from '../inventionRegistry';
import {
  KNOWLEDGE_TRANSFER_VERSION,
  assertKnowledgeTransferTerms,
  type KnowledgeCopy,
  type KnowledgeTransferTerms,
} from '../knowledgeTransfer';

export type TeachingCopyRequest = {
  readonly copyId: string;
  readonly artifactId: string;
  readonly parentArtifactId: string;
  readonly holderId: string;
  readonly parentTechnique: ArtifactTechnique;
  readonly terms: KnowledgeTransferTerms;
  readonly seed: string;
  /** The id of the transfer fact this copy is written by; the deviation is keyed on it. */
  readonly transferEventId: string;
  readonly copiedAt: number;
};

export type ExactCopyRequest = Omit<TeachingCopyRequest, 'terms' | 'seed'> & {
  readonly channel: 'license' | 'registry';
};

/** A licence or a public-registry read copies the parent with zero deviation. */
export function decideExactCopy(request: ExactCopyRequest): KnowledgeCopy {
  return {
    version: KNOWLEDGE_TRANSFER_VERSION,
    copyId: request.copyId,
    artifactId: request.artifactId,
    parentArtifactId: request.parentArtifactId,
    holderId: request.holderId,
    channel: request.channel,
    technique: { ...request.parentTechnique },
    transferEventId: request.transferEventId,
    copiedAt: request.copiedAt,
  };
}
