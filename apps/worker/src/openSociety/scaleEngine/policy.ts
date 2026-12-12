/**
 * The `scale-engine-v2` policy seam (RFC W4 §6 S8/S13, §10 E1–E6; block Ⅲ) and `scale-engine-v3`
 * (RFC W5 §7.1, E3–E6).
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
import { SCALE_ENGINE_V2_VERSION, setEngineShadow } from '@aivilization/world';
import { SCALE_ENGINE_V3_POLICY_VERSION, type OpenAgentPolicy } from '@aivilization/agent-runtime';
import type { W4FeatureKey } from '../featureRegistry';

export type ScaleEnginePolicy = ScaleEngineTerms;

type ScaleEnginePolicyInput = {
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

/**
 * `scale-engine-v3` (RFC W5 §7.1): four switches, each A/B-able on its own, none changing a
 * committed byte. A town founded with `--engine scale-engine-v3` (`policy.scaleEngine`) runs all
 * four, plus E1 (v3 contains v2's in-place lineage). The operator may force an engine for one
 * process (`OpenSocietyJournalStorage.engine` / `engineSwitches`); that choice is never persisted.
 *
 * - `previewScope` (E3): a command's decision and the preview of its effects (provenance,
 *   interrupt detection, care) run in overlay drafts (`withOverlayDrafts`): a table they write is
 *   read through an overlay of its committed version instead of being copied whole.
 * - `preciseBatchNarrowing` (E4): `WorldEventBatch` applies every resident-keyed event type the
 *   declared table names (`RESIDENT_KEYED_EVENTS`) to a narrowed view, and writes the changed
 *   entries back into the batch's (or the commit draft's) table.
 * - `incrementalPresenceIndex` (E5): the nearby presence index follows the commit's touched actors
 *   instead of being rebuilt from every resident on every commit.
 * - `dueIndexes` (E6): interrupt detection reads only the actors a commit touched, and the daily
 *   reflection scan reads a per-day queue ordered by reflection point.
 */
export type ScaleEngineV3Switches = {
  readonly previewScope: boolean;
  readonly preciseBatchNarrowing: boolean;
  readonly incrementalPresenceIndex: boolean;
  readonly dueIndexes: boolean;
};
export const SCALE_ENGINE_V3_ALL_ON: ScaleEngineV3Switches = {
  previewScope: true,
  preciseBatchNarrowing: true,
  incrementalPresenceIndex: true,
  dueIndexes: true,
};
/** The engine an operator may force for one process (never persisted). */
export type ScaleEngineChoice = 'w2a-s2' | 'scale-engine-v2' | 'scale-engine-v3';

/** The v3 switches in force: the operator's choice, else the town's founding policy. */
export function scaleEngineV3SwitchesOf(
  policy: Pick<OpenAgentPolicy, 'scaleEngine'>,
  engine: ScaleEngineChoice | undefined,
  switches?: Partial<ScaleEngineV3Switches>,
): ScaleEngineV3Switches | undefined {
  const v3 =
    engine === 'scale-engine-v3' ||
    (engine === undefined && policy.scaleEngine?.version === SCALE_ENGINE_V3_POLICY_VERSION);
  return v3 ? { ...SCALE_ENGINE_V3_ALL_ON, ...switches } : undefined;
}

const inForce: (ScaleEngineV3Switches | undefined)[] = [];
/**
 * Runs `run` with `switches` in force for the worker-level parts of v3 (E5 in the state reducer,
 * read through `engineV3Switch`). The journal sets it around every commit it applies, the runtime
 * around the work of a command or an advance.
 */
export function withEngineV3<T>(switches: ScaleEngineV3Switches | undefined, run: () => T): T {
  inForce.push(switches);
  try {
    return run();
  } finally {
    inForce.pop();
  }
}
/** Whether one v3 switch is in force now. */
export function engineV3Switch(name: keyof ScaleEngineV3Switches): boolean {
  return inForce.at(-1)?.[name] === true;
}

/**
 * `AIVILIZATION_ENGINE_SHADOW=1`: verification runs check every narrowed event (E4) and every
 * incremental presence index (E5) against the full computation, throwing
 * `engine-shadow-diverged:<what>` on the first difference.
 */
export const ENGINE_SHADOW = process.env.AIVILIZATION_ENGINE_SHADOW === '1';
setEngineShadow(ENGINE_SHADOW);
