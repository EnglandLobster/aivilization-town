/**
 * The shape of one golden-federation beat (W5 Wave 0, RFC W5 §9). Types only.
 *
 * Each block writes its beats in its own file (`tradeBeats.ts`, `migrationBeats.ts`,
 * `engineBeats.ts`): at least one success path and one named refusal per key it owns, with CV1–CV5
 * checked at every epoch checkpoint the beat crosses.
 */
import type { W5FeatureKey } from '../featureRegistry';

export type CivScenarioBeat = {
  readonly beat: string;
  readonly feature: W5FeatureKey;
  readonly kind: 'success' | 'refusal';
  readonly summary: string;
  /** For a refusal: the reason the block must reproduce by name. */
  readonly refusal?: string;
  readonly trace: Readonly<Record<string, string | number | boolean>>;
};
