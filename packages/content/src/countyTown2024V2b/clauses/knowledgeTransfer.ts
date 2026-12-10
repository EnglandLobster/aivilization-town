import type { W2bTerms } from '@aivilization/world';

/**
 * `knowledge-transfer-v1` for `county-town-2024-v2b`: a teaching copy keeps 90% of the parent's
 * precision and may deviate at most 5% of a knob's range; teaching costs twelve present hours.
 */
export const KNOWLEDGE_TRANSFER_CLAUSE: NonNullable<W2bTerms['knowledgeTransfer']> = {
  version: 'knowledge-transfer-v1',
  fidelityBps: 9_000,
  maxDeviationBps: 500,
  teachingHours: 12,
};
