/**
 * The `scale-engine-v2` policy seam (W4 Wave 0 double, RFC W4 §6 S8/S13, §10 E1–E6).
 *
 * `manifest.ts` calls `scaleEnginePolicyOf` once. Wave 0 returns `undefined` for every town, so no
 * manifest gains `scaleEnginePolicy` and the engine runs exactly the W2a S2 path. Block Ⅲ fills the
 * body; every optimisation it switches on must leave logs, snapshots and chain heads byte-identical.
 */
import type { ScaleEngineTerms, TownDefinition } from '@aivilization/world';
import type { W4FeatureKey } from '../featureRegistry';

export type ScaleEnginePolicy = ScaleEngineTerms;

export type ScaleEnginePolicyInput = {
  readonly enabledW4Features?: readonly W4FeatureKey[];
  readonly definition?: Pick<TownDefinition, 'w4'>;
};

export function scaleEnginePolicyOf(input: ScaleEnginePolicyInput): ScaleEnginePolicy | undefined {
  void input;
  return undefined;
}
