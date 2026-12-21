/**
 * The `scale-engine-v3` policy seam (RFC W5 §7.1, E3–E6) and legacy definition `scaleEnginePolicy`
 * carrier. Every optimisation changes how often tables are copied and scanned, never what is
 * committed.
 */
import type { ScaleEngineTerms, TownDefinition } from '@aivilization/world';
import { SCALE_ENGINE_V3_POLICY_VERSION, type OpenAgentPolicy } from '@aivilization/agent-runtime';

export type ScaleEnginePolicy = ScaleEngineTerms;

type ScaleEnginePolicyInput = {
  readonly definition?: Pick<TownDefinition, 'w4'>;
};

export function scaleEnginePolicyOf(input: ScaleEnginePolicyInput): ScaleEnginePolicy | undefined {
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
/** The sole engine choice (`scale-engine-v3`). */
export type ScaleEngineChoice = 'scale-engine-v3';

/** The v3 switches in force: always on, with optional single-switch overrides for profiling. */
export function scaleEngineV3SwitchesOf(
  _policy: Pick<OpenAgentPolicy, 'scaleEngine'>,
  _engine: ScaleEngineChoice | undefined,
  switches?: Partial<ScaleEngineV3Switches>,
): ScaleEngineV3Switches {
  void SCALE_ENGINE_V3_POLICY_VERSION;
  return { ...SCALE_ENGINE_V3_ALL_ON, ...switches };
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
