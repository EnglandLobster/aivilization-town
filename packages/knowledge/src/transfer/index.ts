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

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

const round6 = (value: number): number => Math.round(value * 1_000_000) / 1_000_000;

/** One bounded signed draw in [-1, 1] for one knob of one transfer. */
export function transferDraw(seed: string, transferEventId: string, knob: string): number {
  const random = createSeededRandom(`${seed}:${transferEventId}:${knob}`);
  return random.nextFloat() * 2 - 1;
}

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

export type TeachingCopyDecision =
  | { readonly accepted: true; readonly copy: KnowledgeCopy }
  | { readonly accepted: false; readonly reason: string };

/**
 * The largest share of a knob's range a copy may drift: the fidelity floor and the per-knob cap
 * are both honoured, so a high fidelity never exceeds the definition's maximum deviation.
 */
export function teachingDeviationShare(terms: KnowledgeTransferTerms): number {
  assertKnowledgeTransferTerms(terms);
  return (terms.maxDeviationBps / 10_000) * ((10_000 - terms.fidelityBps) / 10_000);
}

export function decideTeachingCopy(request: TeachingCopyRequest): TeachingCopyDecision {
  try {
    assertKnowledgeTransferTerms(request.terms);
  } catch (error) {
    return {
      accepted: false,
      reason: `invalid-terms:${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (request.copyId.trim() === '' || request.transferEventId.trim() === '')
    return { accepted: false, reason: 'missing-identity' };
  const share = teachingDeviationShare(request.terms);
  const technique: Record<string, number> = {};
  for (const knob of Object.keys(request.parentTechnique).sort()) {
    const parent = request.parentTechnique[knob];
    if (parent === undefined) continue;
    const draw = transferDraw(request.seed, request.transferEventId, knob);
    technique[knob] = round6(clamp01(parent + draw * share));
  }
  return {
    accepted: true,
    copy: {
      version: KNOWLEDGE_TRANSFER_VERSION,
      copyId: request.copyId,
      artifactId: request.artifactId,
      parentArtifactId: request.parentArtifactId,
      holderId: request.holderId,
      channel: 'teaching',
      technique,
      transferEventId: request.transferEventId,
      copiedAt: request.copiedAt,
    },
  };
}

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

/** The largest absolute deviation any knob of a copy carries from its parent. */
export function copyDeviation(
  copy: KnowledgeCopy,
  parentTechnique: ArtifactTechnique,
): { readonly maxAbs: number; readonly knobs: number } {
  let maxAbs = 0;
  let knobs = 0;
  for (const knob of Object.keys(parentTechnique)) {
    const parent = parentTechnique[knob];
    const value = copy.technique[knob];
    if (parent === undefined || value === undefined) continue;
    knobs += 1;
    maxAbs = Math.max(maxAbs, Math.abs(value - parent));
  }
  return { maxAbs, knobs };
}
