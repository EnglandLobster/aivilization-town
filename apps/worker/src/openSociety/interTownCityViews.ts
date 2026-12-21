/**
 * The W5 city-app read views (W5 Wave 0, RFC W5 §6 S14): one table, filtered by the town's enabled
 * W5 keys. A view is a read over this town's own committed facts and the envelopes delivered here
 * (D11), never another town's state. Wave 0 lists the slots; a block fills the read behind its own.
 * `cityChannels.ts` re-exports `interTownCityViewsFor` (its one W5 line).
 */
import type { OpenSocietyManifest } from './types';

export type InterTownCityView = {
  readonly id: string;
  readonly feature: string;
  readonly title: string;
  readonly description: string;
};

export const INTER_TOWN_CITY_VIEWS: readonly InterTownCityView[] = [
  {
    id: 'trade-board',
    feature: 'inter-town-trade-v1',
    title: 'Trade board',
    description:
      'Offers received from neighbouring towns and this town’s open inter-town contracts.',
  },
  {
    id: 'neighbour-gazettes',
    feature: 'town-gazette-v1',
    title: 'Neighbour gazettes',
    description:
      'The latest gazette received from each neighbouring town, with the day it is true as of.',
  },
  {
    id: 'arrivals-departures',
    feature: 'inter-town-migration-v1',
    title: 'Arrivals and departures',
    description: 'People who settled, sojourn or returned, by town, as committed here.',
  },
];

/** The views a town's manifest enabled, in table order. */
export function interTownCityViewsFor(
  manifest: Pick<OpenSocietyManifest, 'townDefinition' | 'policy'>,
): readonly InterTownCityView[] {
  const civ = manifest.townDefinition?.civ;
  if (civ === undefined) return [];
  return INTER_TOWN_CITY_VIEWS.filter((view) => {
    if (view.feature === 'inter-town-trade-v2') return civ.trade?.trade !== undefined;
    if (view.feature === 'inter-town-migration-v1') return civ.migration?.migration !== undefined;
    if (view.feature === 'town-gazette-v1') return civ.migration?.gazette !== undefined;
    return civ.trade?.federation !== undefined;
  });
}
