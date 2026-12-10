/**
 * Block Ⅱ mortgage clause skeleton for `county-town-2024-v3` (W3 Wave 0).
 */
import { deepFreeze } from '../../deepFreeze';
import type { W3Terms } from '@aivilization/world';

export const COUNTY_V3_MORTGAGE = deepFreeze({
  version: 'mortgage-v1',
  minimumEquityBps: 2_000,
  annualRateBps: 500,
  termMonths: 240,
  installmentCount: 240,
  maximumLoanToValueBps: 8_000,
} satisfies NonNullable<W3Terms['mortgage']>);
