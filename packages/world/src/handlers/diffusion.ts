/**
 * `field-diffusion-v1` world handler (W3 block Ⅲ, RFC W3 §4 D12).
 *
 * The field's sources are committed facts only: each place's waste piles in the waste-stock ledger
 * and, when the town carries the place environment ledger, its committed readings. A node of the
 * diffusion graph is either a place or a district gateway area; a district node gathers the sources
 * of its places that are not nodes themselves, so no source is counted twice. The settlement runs
 * the premises step law on fixed step boundaries and returns the fact a commit records.
 */
import {
  diffusionNodes,
  diffusionStepMs,
  settleFieldDiffusion,
  type FieldDiffusionTerms,
} from '@aivilization/premises';
import type { WorldProjection } from '../projection';
import type { FieldDiffusedPayload } from '../w3Events';
import { readW3CityProjection } from './districts';

/** Committed source strength per diffusion node. */
export function diffusionSources(
  projection: WorldProjection,
  terms: FieldDiffusionTerms,
): Readonly<Record<string, number>> {
  const nodes = new Set(diffusionNodes(terms));
  const plan = readW3CityProjection(projection)?.districts;
  const perPlace: Record<string, number> = {};
  const waste = projection.premises?.wasteStock?.stocks ?? {};
  for (const [placeId, piles] of Object.entries(waste))
    for (const pile of Object.values(piles))
      perPlace[placeId] = (perPlace[placeId] ?? 0) + pile.quantity;
  for (const entry of Object.values(projection.premises?.environmentFields?.entries ?? {}))
    perPlace[entry.locationId] = (perPlace[entry.locationId] ?? 0) + entry.reading;
  const sources: Record<string, number> = {};
  for (const [placeId, amount] of Object.entries(perPlace)) {
    if (nodes.has(placeId)) {
      sources[placeId] = (sources[placeId] ?? 0) + amount;
      continue;
    }
    const districtId = plan?.placeDistricts[placeId];
    const areaId =
      districtId === undefined
        ? undefined
        : Object.entries(plan?.areaDistricts ?? {}).find(([, id]) => id === districtId)?.[0];
    if (areaId !== undefined && nodes.has(areaId))
      sources[areaId] = (sources[areaId] ?? 0) + amount;
  }
  return sources;
}

/** The settlement through `to`, or undefined when no step boundary is due. */
export function planFieldDiffusion(input: {
  readonly projection: WorldProjection;
  readonly terms: FieldDiffusionTerms;
  readonly to: number;
  readonly dayMs: number;
}): FieldDiffusedPayload | undefined {
  const state = readW3CityProjection(input.projection)?.diffusion;
  if (state === undefined) return undefined;
  const stepMs = diffusionStepMs(input.terms, input.dayMs);
  if (state.settledThrough + stepMs > input.to) return undefined;
  const settled = settleFieldDiffusion({
    terms: input.terms,
    state,
    to: input.to,
    dayMs: input.dayMs,
    sources: () => diffusionSources(input.projection, input.terms),
  });
  return {
    terms: input.terms,
    at: settled.state.settledThrough,
    readings: settled.state.readings,
    daySources: settled.state.daySources,
    settledThrough: settled.state.settledThrough,
    steps: settled.steps,
  };
}
