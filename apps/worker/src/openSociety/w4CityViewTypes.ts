/** One W4 city-app read view (W4 Wave 0, RFC W4 §6 S11). Types only. */
import type { W4FeatureKey } from './featureRegistry';

export type W4CityView = {
  readonly id: string;
  readonly feature: W4FeatureKey;
  readonly title: string;
  readonly description: string;
};
