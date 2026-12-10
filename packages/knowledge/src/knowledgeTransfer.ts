/**
 * `knowledge-transfer-v1`: the frozen contract for copies of an artifact and the fidelity a
 * transfer may lose (RFC W2b §3, D12).
 *
 * A transfer writes its copy values into the event; a replay reads them, it never draws again.
 * This file is types, version constants and structural validators only.
 */

import type { ArtifactTechnique } from './inventionRegistry';

export const KNOWLEDGE_TRANSFER_VERSION = 'knowledge-transfer-v1' as const;
export type KnowledgeTransferVersion = typeof KNOWLEDGE_TRANSFER_VERSION;

/** The first phase opens three paths; presence-watching and reverse engineering stay in W3. */
export const KNOWLEDGE_TRANSFER_CHANNELS = ['teaching', 'license', 'registry'] as const;
export type KnowledgeTransferChannel = (typeof KNOWLEDGE_TRANSFER_CHANNELS)[number];

/** One holder's copy of a parent artifact; its values are fixed facts, never re-drawn on replay. */
export type KnowledgeCopy = {
  readonly version: typeof KNOWLEDGE_TRANSFER_VERSION;
  readonly copyId: string;
  readonly artifactId: string;
  readonly parentArtifactId: string;
  readonly holderId: string;
  readonly channel: KnowledgeTransferChannel;
  readonly technique: ArtifactTechnique;
  /** The draw that fixed this copy's deviation, recorded by event id. */
  readonly transferEventId: string;
  readonly copiedAt: number;
};

/** Fidelity parameters: the distance a teaching copy may drift from its parent. */
export type KnowledgeTransferTerms = {
  readonly version: typeof KNOWLEDGE_TRANSFER_VERSION;
  /** A teaching copy keeps at least this share of the parent's precision, in basis points. */
  readonly fidelityBps: number;
  /** The largest per-knob deviation a copy may carry, in basis points of the knob's range. */
  readonly maxDeviationBps: number;
  /** Teaching is a real process: the learner is present for this many hours. */
  readonly teachingHours: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;

const isBounded = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

function assertTechnique(value: unknown): asserts value is ArtifactTechnique {
  if (!isRecord(value)) throw new Error('technique');
  for (const [knob, setting] of Object.entries(value)) {
    if (knob.trim() === '') throw new Error(`technique-knob:${knob}`);
    if (!isBounded(setting)) throw new Error(`technique-value:${knob}`);
  }
}

/** Throws `invalid-knowledge-copy:<detail>`. */
export function assertKnowledgeCopy(copy: KnowledgeCopy): void {
  if (!isRecord(copy)) throw new Error('invalid-knowledge-copy:shape');
  if (copy.version !== KNOWLEDGE_TRANSFER_VERSION)
    throw new Error('invalid-knowledge-copy:version');
  for (const [field, value] of [
    ['copy', copy.copyId],
    ['artifact', copy.artifactId],
    ['parent', copy.parentArtifactId],
    ['holder', copy.holderId],
    ['transfer-event', copy.transferEventId],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-knowledge-copy:${field}`);
  if (!(KNOWLEDGE_TRANSFER_CHANNELS as readonly string[]).includes(copy.channel))
    throw new Error('invalid-knowledge-copy:channel');
  if (
    typeof copy.copiedAt !== 'number' ||
    !Number.isSafeInteger(copy.copiedAt) ||
    copy.copiedAt < 0
  )
    throw new Error('invalid-knowledge-copy:copied-at');
  try {
    assertTechnique(copy.technique);
  } catch (error) {
    throw new Error(
      `invalid-knowledge-copy:${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Throws `invalid-knowledge-transfer-terms:<detail>`. */
export function assertKnowledgeTransferTerms(terms: KnowledgeTransferTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-knowledge-transfer-terms:shape');
  if (terms.version !== KNOWLEDGE_TRANSFER_VERSION)
    throw new Error('invalid-knowledge-transfer-terms:version');
  if (!isBps(terms.fidelityBps)) throw new Error('invalid-knowledge-transfer-terms:fidelity');
  if (!isBps(terms.maxDeviationBps))
    throw new Error('invalid-knowledge-transfer-terms:max-deviation');
  if (
    typeof terms.teachingHours !== 'number' ||
    !Number.isFinite(terms.teachingHours) ||
    terms.teachingHours <= 0
  )
    throw new Error('invalid-knowledge-transfer-terms:teaching-hours');
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
