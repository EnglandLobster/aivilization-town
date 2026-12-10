/**
 * Block Ⅱ invention clause skeleton for `county-town-2024-v3` (W3 Wave 0).
 */
import { deepFreeze } from '../../deepFreeze';
import type { W3Terms } from '@aivilization/world';

const DAY = 86_400_000;

export const COUNTY_V3_COMPOSITE = deepFreeze({
  version: 'composite-invention-v1',
  maximumRecursiveDepth: 4,
  depthReturnFactor: 0.8,
  registrationFee: 50,
} satisfies NonNullable<W3Terms['composite']>);

export const COUNTY_V3_PATENTS = deepFreeze({
  version: 'patents-v1',
  maximumTermMs: 365 * DAY,
  filingFee: 100,
} satisfies NonNullable<W3Terms['patents']>);

export const COUNTY_V3_FRANCHISE = deepFreeze({
  version: 'franchise-v1',
  maximumRoyaltyBps: 2_000,
  maximumTermMs: 3 * 365 * DAY,
} satisfies NonNullable<W3Terms['franchise']>);
