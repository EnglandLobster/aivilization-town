/**
 * What ground is worth in a county town, and what makes it so. Levels: 100 元 a square metre for a
 * home's ground, 180 元 for a shop site, 30 元 for a workshop's; 1.5 元 a month for a square metre of
 * shop and 0.7 元 for one of a workshop or its yard, in the usual spot. How much each thing about a
 * spot weighs is reasoned, not measured. Data only; the rules are `packages/premises/src/landPrice.ts`.
 */
import type { LandPriceTerms } from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';

export const COUNTY_LAND_PRICES: LandPriceTerms = deepFreeze({
  version: 'land-price-v1',
  everyDays: 3,
  step: 0.35,
  usualPassers: 500,
  usualEmpty: 0.08,
  dustM: 140,
  emptyWithinM: 130,
  lorryWidthM: 5,
  least: 0.25,
  most: 4,
  homeSpotShare: 0.6,
  uses: {
    home: {
      saleCentsPerSqm: 10_000,
      rentCentsPerSqm: 700,
      near: {
        market: { worth: 1.5, minutes: 18 },
        shop: { worth: 0.35, minutes: 8 },
        work: { worth: 0.2, minutes: 10 },
        school: { worth: 0.5, minutes: 20 },
        clinic: { worth: 0.25, minutes: 20 },
      },
      passers: -0.07,
      emptiness: 1.2,
      dust: 0.8,
      narrow: 0,
      usual: 1.2,
    },
    shop: {
      saleCentsPerSqm: 18_000,
      rentCentsPerSqm: 150,
      near: { market: { worth: 1.1, minutes: 9 }, work: { worth: 0.1, minutes: 5 } },
      passers: 0.4,
      emptiness: 0.6,
      dust: 0.4,
      narrow: 0.1,
      usual: 0.25,
    },
    work: {
      saleCentsPerSqm: 3_000,
      rentCentsPerSqm: 70,
      near: {
        gate: { worth: 1.6, minutes: 14 },
        market: { worth: 0.3, minutes: 9 },
        work: { worth: 0.1, minutes: 5 },
      },
      passers: 0.05,
      emptiness: 0.5,
      dust: 0,
      narrow: 0.25,
      usual: 0.75,
    },
  },
});
