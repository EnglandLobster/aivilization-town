/**
 * The W4 city-app views index (W4 Wave 0, RFC W4 §6 S11).
 *
 * One index over the two block tables (`banking/cityViews.ts`, `metro/cityViews.ts`), filtered by
 * the town's enabled W4 keys. Both tables are empty in Wave 0, so every town reads exactly what it
 * read before. `cityChannels.ts` re-exports `w4CityViewsFor` (its one W4 line); this file does not
 * change during W4.
 */
import type { OpenSocietyManifest } from './types';
import type { W4CityView } from './w4CityViewTypes';
import { W4_BANKING_CITY_VIEWS } from './banking/cityViews';
import { W4_METRO_CITY_VIEWS } from './metro/cityViews';

export const W4_CITY_VIEWS: readonly W4CityView[] = [
  ...W4_BANKING_CITY_VIEWS,
  ...W4_METRO_CITY_VIEWS,
];

/** The views a town's manifest enabled, in block order. */
export function w4CityViewsFor(
  manifest: Pick<OpenSocietyManifest, 'townDefinition' | 'policy'>,
): readonly W4CityView[] {
  const w4 = manifest.townDefinition?.w4;
  if (w4 === undefined) return [];
  return W4_CITY_VIEWS.filter((view) => {
    if (view.feature.includes('bank') || view.feature.includes('deposit'))
      return w4.banking !== undefined;
    if (view.feature === 'heterogeneous-brain-v1' || view.feature === 'scale-engine-v2')
      return w4.brain !== undefined;
    return w4.metro !== undefined;
  });
}
