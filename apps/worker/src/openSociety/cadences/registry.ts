/**
 * The domain-grouped cadence registry (W5 Wave 0, RFC W5 §6 S10, §7.4 H1).
 *
 * One table per domain (`trade/cadenceEntries.ts`, `migration/cadenceEntries.ts`), concatenated in
 * a fixed order. `runtime.ts` calls `advanceDomainCadences` once, right after the W4 call point
 * (order W3 → W4 → this registry). An entry runs only when `live-cadences-v1` and its own key are
 * both on and its domain has implemented it; each domain's facts are applied before the next domain
 * computes, so sequences relay contiguously. Block Ⅲ and W5.F fold the W3/W4 calls into this
 * registry; this dispatcher does not change during W5.
 */
import type { WorldEvent } from '@aivilization/world';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { liveCadencesEnabled } from '../w3Cadences';
import { advanceTradeCadences, TRADE_CADENCE_ENTRIES } from '../trade/cadenceEntries';
import { advanceMigrationCadences, MIGRATION_CADENCE_ENTRIES } from '../migration/cadenceEntries';
export {
  advanceEnterpriseRestockCadences,
  RESTOCK_CADENCE_INTERVAL_MS,
} from '../enterprise/restockCadence';
export { advanceOutsideWorldNodeCadence, OUTSIDE_NODE_CADENCE_INTERVAL_MS } from '../outsideNode';

export type DomainCadenceEntry = {
  readonly id: string;
  readonly domain: 'trade' | 'migration';
  /** The registry key that owns the decision. */
  readonly feature: string;
  readonly period: 'day';
  /** Minutes after midnight the entry falls due each day. */
  readonly atMinute: number;
  readonly description: string;
  /** Wave 0 registers the slot; the owning domain flips this when its implementation lands. */
  readonly implemented: boolean;
};

export type DomainCadenceInput = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly from: number;
  readonly now: number;
};

/** One domain's advance: its facts for `(from, now]`, in its own entry order. */
export type DomainCadenceAdvance = (input: DomainCadenceInput) => readonly WorldEvent[];

export const DOMAIN_CADENCE_REGISTRY: readonly DomainCadenceEntry[] = [
  ...TRADE_CADENCE_ENTRIES,
  ...MIGRATION_CADENCE_ENTRIES,
];

const DOMAINS: readonly {
  readonly domain: DomainCadenceEntry['domain'];
  readonly advance: DomainCadenceAdvance;
}[] = [
  { domain: 'trade', advance: advanceTradeCadences },
  { domain: 'migration', advance: advanceMigrationCadences },
];

/** The entries a manifest runs: implemented, with live cadences and the entry's key both on. */
export function dueDomainCadences(manifest: OpenSocietyManifest): readonly DomainCadenceEntry[] {
  if (!liveCadencesEnabled(manifest)) return [];
  const civ = manifest.townDefinition?.civ;
  return DOMAIN_CADENCE_REGISTRY.filter((entry) => {
    if (!entry.implemented) return false;
    if (entry.domain === 'trade') return civ?.trade?.trade !== undefined;
    if (entry.domain === 'migration') return civ?.migration?.migration !== undefined;
    return true;
  });
}

/** The one runtime call point: nothing while no entry is due. */
export function advanceDomainCadences(input: DomainCadenceInput): OpenSocietyEffects | undefined {
  const due = dueDomainCadences(input.manifest);
  if (due.length === 0) return undefined;
  const merged: WorldEvent[] = [];
  let state = input.state;
  for (const { domain, advance } of DOMAINS) {
    if (!due.some((entry) => entry.domain === domain)) continue;
    const produced = advance({ ...input, state });
    if (produced.length === 0) continue;
    for (const event of produced) merged.push(event);
    state = applyOpenSocietyEffects(state, { worldEvents: [...produced] });
  }
  return merged.length === 0 ? undefined : { worldEvents: merged };
}
