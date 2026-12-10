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

/** The period a cadence settles on. */
export type W3CadencePeriod = 'day' | 'month' | 'continuous';

export type W3CadenceEntry = {
  readonly id: string;
  /** The registry key that owns the decision (`live-cadences-v1` itself is the scheduler). */
  readonly feature: string;
  readonly period: W3CadencePeriod;
  readonly boundary: 'midnight' | 'month-start' | 'commit';
  readonly description: string;
  /** Wave 0 registers the slot; the owning block flips this when its implementation lands. */
  readonly implemented: boolean;
};

/** The 1 W0 + four W2b base debts + W3 cadences, in a stable order. */
export const W3_CADENCE_REGISTRY = [
  {
    id: 'hazard-day-end',
    feature: 'hazard-physics-v1',
    period: 'day',
    boundary: 'midnight',
    description: 'Settle the committed hazard inputs once per day (W2b base debt).',
    implemented: true,
  },
  {
    id: 'statistics-month-end',
    feature: 'public-statistics-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Publish the monthly statistics with their lag (W2b base debt).',
    implemented: true,
  },
  {
    id: 'mastery-month-end',
    feature: 'craft-mastery-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Settle mastery decay and promotions once per month (W2b base debt).',
    implemented: true,
  },
  {
    id: 'encounter-realtime',
    feature: 'encounter-recall-v1',
    period: 'continuous',
    boundary: 'commit',
    description: 'Record a bounded encounter when two residents share a place (W2b base debt).',
    implemented: true,
  },
  {
    id: 'debt-service',
    feature: 'public-debt-v1',
    period: 'continuous',
    boundary: 'commit',
    description: 'Pay due coupons and principal from the treasury before discretionary spending.',
    implemented: true,
  },
  {
    id: 'insolvency-deadline',
    feature: 'insolvency-procedure-v1',
    period: 'day',
    boundary: 'midnight',
    description:
      'Expire filing, voting and plan windows by midnight; step judicial auction ladders at their window ends.',
    implemented: true,
  },
  {
    id: 'mortgage-installment',
    feature: 'mortgage-v1',
    period: 'day',
    boundary: 'midnight',
    description: 'Collect each due instalment and record a default fact when it cannot be paid.',
    implemented: true,
  },
  {
    id: 'patent-expiry',
    feature: 'patents-v1',
    period: 'day',
    boundary: 'midnight',
    description:
      'Move an expired patent to the public domain; take down an expired franchise sign.',
    implemented: true,
  },
  {
    id: 'diffusion-day-end',
    feature: 'field-diffusion-v1',
    period: 'day',
    boundary: 'midnight',
    description: 'Settle one diffusion day as the same sequence of segment settlements.',
    implemented: true,
  },
  {
    id: 'transit-departure',
    feature: 'cross-district-transit-v1',
    period: 'continuous',
    boundary: 'commit',
    description: 'Depart a cross-district line when its headway boundary is reached.',
    implemented: true,
  },
  {
    id: 'district-series-month-end',
    feature: 'functional-districts-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Publish the monthly district series with k suppression.',
    implemented: true,
  },
] as const satisfies readonly W3CadenceEntry[];

/** True when the manifest turned the scheduler on. */
export function liveCadencesEnabled(manifest: OpenSocietyManifest): boolean {
  return manifest.enabledW3Features?.includes('live-cadences-v1') ?? false;
}

export type W3CadenceAdvanceInput = {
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

/** The entries a manifest may run; an off scheduler runs none. */
export function dueW3Cadences(manifest: OpenSocietyManifest): readonly W3CadenceEntry[] {
  if (!liveCadencesEnabled(manifest)) return [];
  return W3_CADENCE_REGISTRY.filter((entry) => entry.implemented);
}
