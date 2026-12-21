/**
 * Block Ⅱ invention clauses for `county-town-2024-v3` (W3 block Ⅱ).
 *
 * - Composites: at most four levels of recursion, each level keeping 80% of the intensive
 *   attributes above their floor (diminishing returns), and a 50 yuan registration fee.
 * - Patents: at most one year, a 100 yuan filing fee; infringement goes to the town's judge as a case.
 * - Franchise: royalties up to 20% of committed takings, agreements up to three years.
 */
import { deepFreeze } from '../../../../deepFreeze';
import type { W3Terms } from '@aivilization/world';

const DAY = 86_400_000;

export const COUNTY_V3_COMPOSITE = deepFreeze({
  version: 'composite-invention-v1',
  maximumRecursiveDepth: 4,
  depthReturnFactor: 0.8,
  registrationFee: 5000,
} satisfies NonNullable<W3Terms['composite']>);

export const COUNTY_V3_PATENTS = deepFreeze({
  version: 'patents-v1',
  maximumTermMs: 365 * DAY,
  filingFee: 10_000,
  courtOfficeIds: ['judge', 'office-judge'],
} satisfies NonNullable<W3Terms['patents']>);

export const COUNTY_V3_FRANCHISE = deepFreeze({
  version: 'franchise-v1',
  maximumRoyaltyBps: 2_000,
  maximumTermMs: 3 * 365 * DAY,
} satisfies NonNullable<W3Terms['franchise']>);
