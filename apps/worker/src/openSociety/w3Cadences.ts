/**
 * The `live-cadences-v1` registry (W3.2 seam, RFC W3 §4 D3).
 *
 * Every periodic settlement is one entry with its period, its boundary rule and the feature that
 * owns the decision. Wave 0 registers the four W2b settlements that used to be callable only by
 * hand (hazard day-end, statistics month-end, mastery month-end and encounter recording) and the W3
 * cadences the blocks will fill. A cadence only enumerates boundaries and calls the owning domain
 * decision; it never carries a formula.
 *
 * Blocks Ⅰ–Ⅲ implement every entry. They produce facts only in a town whose manifest enables the
 * scheduler and the owning key, so every legacy town replays byte-for-byte as before. A block fills
 * its entry and its decision; it does not add a second registry or a second runtime call point.
 */
import type { WorldEvent } from '@aivilization/world';
import { advanceBlockIICadences } from './property/cadences';
import { applyOpenSocietyEffects } from './state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from './types';
import { advanceW3CityCadences } from './city/cadences';
import {
  advanceDebtServiceCadence,
  advanceInsolvencyDeadlineCadence,
} from './institutions/cadences';

/** True when the manifest turned the scheduler on. */
export function liveCadencesEnabled(manifest: OpenSocietyManifest): boolean {
  return manifest.enabledW3Features?.includes('live-cadences-v1') ?? false;
}

type W3CadenceAdvanceInput = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly from: number;
  readonly now: number;
};

/**
 * The one runtime call point: one dispatch per implemented id, nothing while the scheduler is off.
 * It never edits `state.ts` or `runtime.ts` again.
 */
export function advanceW3Cadences(input: W3CadenceAdvanceInput): OpenSocietyEffects | undefined {
  if (!liveCadencesEnabled(input.manifest)) return undefined;
  // Every block's entries run in one fixed order, each on the state the previous block's facts
  // produced: its events are applied before the next block computes, so sequences relay strictly
  // and contiguously after the committed one and a later block sees an earlier block's facts.
  // Block Ⅰ: debt service first (the treasury's first call), then the procedure deadlines.
  // Block Ⅱ: hazard day-end, mastery month-end, mortgage instalments, patent and sign expiry.
  // Block Ⅲ (city): transit departures, diffusion, statistics and district series, encounters.
  const blocks: readonly ((input: W3CadenceAdvanceInput) => readonly WorldEvent[])[] = [
    (step) => advanceDebtServiceCadence(step)?.worldEvents ?? [],
    (step) => advanceInsolvencyDeadlineCadence(step)?.worldEvents ?? [],
    (step) => advanceBlockIICadences(step).events,
    (step) => advanceW3CityCadences(step)?.worldEvents ?? [],
  ];
  const merged: WorldEvent[] = [];
  let state = input.state;
  for (const block of blocks) {
    const produced = block({ ...input, state });
    if (produced.length === 0) continue;
    for (const event of produced) merged.push(event);
    state = applyOpenSocietyEffects(state, { worldEvents: [...produced] });
  }
  return merged.length === 0 ? undefined : { worldEvents: merged };
}
