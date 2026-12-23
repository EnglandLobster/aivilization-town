/** Open residents own their interpretations, never the source world facts. */
import { refusal } from '@aivilization/sim-core';
export const CONTINUOUS_COGNITION_VERSION = 'resident-cognition-v2';
export type CognitiveEntry = {
  readonly ownerId: string;
  readonly key: string;
  readonly kind: 'belief' | 'goal' | 'note' | 'self';
  readonly statement: string;
  readonly confidence: number;
  readonly evidenceIds: readonly string[];
  readonly revision: number;
  readonly updatedAt: number;
  readonly active: boolean;
  readonly pinned?: boolean;
  readonly people?: readonly string[];
};
export type CognitiveState = Readonly<Record<string, CognitiveEntry>>;
export type CognitiveEvent = {
  readonly type: 'PersonalCognitionUpdated';
  readonly entry: CognitiveEntry;
};
export function applyCognitiveEvent(state: CognitiveState, event: CognitiveEvent): CognitiveState {
  return { ...state, [event.entry.key]: event.entry };
}
