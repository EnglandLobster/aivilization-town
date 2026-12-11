/**
 * Block Ⅰ's `metro-town-2024-v4` clause: insolvency v2 and pledge enforcement (W4 block Ⅰ
 * calibration, RFC W4 §1 D8–D9).
 *
 * W4.F mounted the calibration below in the canonical definition.
 */
import type { W4BankingTerms } from '@aivilization/world';

export const METRO_V4_INSOLVENCY_CALIBRATION = {
  insolvencyV2: {
    version: 'insolvency-procedure-v2',
    tiers: [
      'procedure-costs',
      'secured',
      'wages',
      'tax',
      'depositors',
      'ordinary',
      'subordinated',
      'equity',
    ],
    lienedPropertyInEstate: true,
  },
  pledgeEnforcement: {
    version: 'pledge-enforcement-v1',
    methods: ['automatic-transfer', 'judicial-auction'],
    graceDays: 3,
  },
} as const satisfies Pick<W4BankingTerms, 'insolvencyV2' | 'pledgeEnforcement'>;

/** Mounted by W4.F in the canonical definition. */
export const METRO_V4_INSOLVENCY:
  | Pick<W4BankingTerms, 'insolvencyV2' | 'pledgeEnforcement'>
  | undefined = METRO_V4_INSOLVENCY_CALIBRATION;
