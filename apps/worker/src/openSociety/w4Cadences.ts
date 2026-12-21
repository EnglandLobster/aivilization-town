/**
 * The W4 cadence registry (W4 Wave 0, RFC W4 §6 S9).
 *
 * The registry is the concatenation of the two block entry files (`banking/cadenceEntries.ts`,
 * `metro/cadenceEntries.ts`); block Ⅲ has no world cadence (a tier is computed at wake planning).
 * `runtime.ts` calls `advanceW4Cadences` once, right after the W3 call point. An entry runs only
 * when `live-cadences-v1` and the entry's own key are both on, and each block's facts are applied
 * before the next block computes, so a later block sees an earlier block's facts and sequences
 * relay contiguously. This file and the runtime call point do not change during W4.
 */
import type { WorldEvent } from '@aivilization/world';
import { applyOpenSocietyEffects } from './state';
import type { OpenSocietyEffects, OpenSocietyManifest } from './types';
import { liveCadencesEnabled } from './w3Cadences';
import { advanceW4BankingCadences, W4_BANKING_CADENCE_ENTRIES } from './banking/cadenceEntries';
import { advanceW4MetroCadences, W4_METRO_CADENCE_ENTRIES } from './metro/cadenceEntries';
import type {
  W4BlockCadenceAdvance,
  W4CadenceAdvanceInput,
  W4CadenceEntry,
} from './w4CadenceTypes';

/** Block Ⅰ's seven entries, then block Ⅱ's five, in a fixed order. */
export const W4_CADENCE_REGISTRY: readonly W4CadenceEntry[] = [
  ...W4_BANKING_CADENCE_ENTRIES,
  ...W4_METRO_CADENCE_ENTRIES,
];

const BLOCKS: readonly {
  readonly block: W4CadenceEntry['block'];
  readonly advance: W4BlockCadenceAdvance;
}[] = [
  { block: 'banking', advance: advanceW4BankingCadences },
  { block: 'metro', advance: advanceW4MetroCadences },
];

/** The entries a manifest runs: implemented, with live cadences and the entry's key both on. */
export function dueW4Cadences(manifest: OpenSocietyManifest): readonly W4CadenceEntry[] {
  if (!liveCadencesEnabled(manifest)) return [];
  const w4 = manifest.townDefinition?.w4;
  if (w4 === undefined) return [];
  return W4_CADENCE_REGISTRY.filter((entry) => {
    if (!entry.implemented) return false;
    if (entry.block === 'banking') return w4.banking !== undefined;
    if (entry.block === 'metro') return w4.metro !== undefined;
    return true;
  });
}

/** The one runtime call point: nothing while no entry is due. */
export function advanceW4Cadences(input: W4CadenceAdvanceInput): OpenSocietyEffects | undefined {
  const due = dueW4Cadences(input.manifest);
  if (due.length === 0) return undefined;
  const merged: WorldEvent[] = [];
  let state = input.state;
  for (const { block, advance } of BLOCKS) {
    if (!due.some((entry) => entry.block === block)) continue;
    const produced = advance({ ...input, state });
    if (produced.length === 0) continue;
    for (const event of produced) merged.push(event);
    state = applyOpenSocietyEffects(state, { worldEvents: [...produced] });
  }
  return merged.length === 0 ? undefined : { worldEvents: merged };
}
