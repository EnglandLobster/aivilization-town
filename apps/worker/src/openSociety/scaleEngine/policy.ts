/**
 * The `scale-engine-v2` policy seam (RFC W4 §6 S8/S13, §10 E1–E6; block Ⅲ).
 *
 * `manifest.ts` calls `scaleEnginePolicyOf` once. A town gets `scaleEnginePolicy` only when its
 * manifest enabled `scale-engine-v2` (its definition carries `w4.brain.scaleEngine`, chosen at
 * founding); every other town keeps the W2a S2 engine and its manifest bytes. Every optimisation
 * the policy switches on leaves logs, snapshots and chain heads byte-identical: the engine changes
 * how often tables are copied and scanned, never what is committed.
 *
 * What is implemented (and so what each flag turns on):
 * - `lineageInPlaceWrites` (E1): the journal's lineage writes the per-resident world tables in
 *   place across commits (`LINEAGE_IN_PLACE_TABLES`), instead of one first-write copy per commit.
 * - `prefetchPreCommitReads` (E2): satisfied by construction for those tables: the post-apply
 *   readers of the pre-commit state (`recordPublicFacts`, `recordArchiveFacts`,
 *   `recordReviewFacts`, the presence and BoP folds) read only other slices or read them before the
 *   world loop. No extra prefetch code runs.
 * - `readOnlyPreviewOverlay` (E3), `wakeMinHeap` (E4), `partitionedPlaceIndex` (E5),
 *   `dueEntityCadences` (E6): recorded as requested; see `specs/SCALE_BENCHMARK_W4.md` for which
 *   were measured worth landing and which remain W4.F work.
 */
import type { ScaleEngineTerms, TownDefinition } from '@aivilization/world';
import { SCALE_ENGINE_V2_VERSION } from '@aivilization/world';
import type { W4FeatureKey } from '../featureRegistry';

export type ScaleEnginePolicy = ScaleEngineTerms;

export type ScaleEnginePolicyInput = {
  readonly enabledW4Features?: readonly W4FeatureKey[];
  readonly definition?: Pick<TownDefinition, 'w4'>;
};

/** Every optimisation on: the terms a definition states to run the whole scale-engine-v2. */
export const SCALE_ENGINE_V2_ALL_ON: ScaleEngineTerms = {
  version: SCALE_ENGINE_V2_VERSION,
  lineageInPlaceWrites: true,
  prefetchPreCommitReads: true,
  readOnlyPreviewOverlay: true,
  wakeMinHeap: true,
  partitionedPlaceIndex: true,
  dueEntityCadences: true,
};

export function scaleEnginePolicyOf(input: ScaleEnginePolicyInput): ScaleEnginePolicy | undefined {
  if (!(input.enabledW4Features ?? []).includes('scale-engine-v2')) return undefined;
  return input.definition?.w4?.brain?.scaleEngine;
}
