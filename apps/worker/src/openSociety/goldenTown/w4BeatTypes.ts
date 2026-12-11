/**
 * The shape of one golden-town v5 script beat (W4 Wave 0, RFC W4 §9). Types only.
 *
 * Each block writes its beats in its own file (`w4BankingBeats.ts`, `w4MetroBeats.ts`,
 * `w4BrainBeats.ts`): at least one success path and one named refusal per key it owns.
 */
import type { W4FeatureKey } from '../featureRegistry';

export type W4ScenarioBeat = {
  readonly beat: string;
  readonly feature: W4FeatureKey;
  readonly kind: 'success' | 'refusal';
  readonly summary: string;
  /** For a refusal: the reason the block must reproduce by name. */
  readonly refusal?: string;
  readonly trace: Readonly<Record<string, string | number | boolean>>;
};
