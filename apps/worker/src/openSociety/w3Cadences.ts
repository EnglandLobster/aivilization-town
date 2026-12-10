/**
 * The `live-cadences-v1` registry (W3.2 seam, RFC W3 §4 D3).
 *
 * Every periodic settlement is one entry with its period, its boundary rule and the feature that
 * owns the decision. Wave 0 registers the four W2b settlements that used to be callable only by
 * hand (hazard day-end, statistics month-end, mastery month-end and encounter recording) and the W3
 * cadences the blocks will fill. A cadence only enumerates boundaries and calls the owning domain
 * decision; it never carries a formula.
 *
 * Wave 0 implements nothing: `advanceW3Cadences` returns no effects, so every legacy town and every
 * newly founded county-v3 town replay byte-for-byte as before. A block fills its entry and its
 * decision; it does not add a second registry or a second runtime call point.
 */
import type { WorldEvent } from '@aivilization/world';
import { advanceBlockIICadences } from './property/cadences';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from './types';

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
    implemented: false,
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
    implemented: false,
  },
  {
    id: 'debt-service',
    feature: 'public-debt-v1',
    period: 'continuous',
    boundary: 'commit',
    description: 'Pay due coupons and principal from the treasury before discretionary spending.',
    implemented: false,
  },
  {
    id: 'insolvency-deadline',
    feature: 'insolvency-procedure-v1',
    period: 'day',
    boundary: 'midnight',
    description: 'Expire filing, voting and plan windows; close a stale case by the court limit.',
    implemented: false,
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
    implemented: false,
  },
  {
    id: 'transit-departure',
    feature: 'cross-district-transit-v1',
    period: 'continuous',
    boundary: 'commit',
    description: 'Depart a cross-district line when its headway boundary is reached.',
    implemented: false,
  },
  {
    id: 'district-series-month-end',
    feature: 'functional-districts-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Publish the monthly district series with k suppression.',
    implemented: false,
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
 * The one runtime call point. Wave 0 has no implementation, so this returns no effects whether the
 * scheduler is on or off; a later block fills its own entry and this function grows one dispatch
 * per implemented id. It never edits `state.ts` or `runtime.ts` again.
 */
export function advanceW3Cadences(input: W3CadenceAdvanceInput): OpenSocietyEffects | undefined {
  if (!liveCadencesEnabled(input.manifest)) return undefined;
  const events: WorldEvent[] = [];
  // Block Ⅱ: hazard day-end, mastery month-end, mortgage instalments, patent and sign expiry.
  events.push(...advanceBlockIICadences(input).events);
  return events.length === 0 ? undefined : { worldEvents: events };
}

/** The entries a manifest may run; an off scheduler runs none. */
export function dueW3Cadences(manifest: OpenSocietyManifest): readonly W3CadenceEntry[] {
  if (!liveCadencesEnabled(manifest)) return [];
  return W3_CADENCE_REGISTRY.filter((entry) => entry.implemented);
}
