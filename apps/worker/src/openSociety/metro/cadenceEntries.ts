/**
 * W4 block Ⅱ's cadence entries and advance (W4 Wave 0 slots, RFC W4 §6 节拍).
 *
 * Five entries, frozen by id and order; block Ⅱ fills the advance and flips `implemented`. Wave 0
 * produces no fact. The registry (`w4Cadences.ts`) concatenates this file after block Ⅰ's and never
 * changes; block Ⅱ never edits the registry.
 */
import type { W4BlockCadenceAdvance, W4CadenceEntry } from '../w4CadenceTypes';

export const W4_METRO_CADENCE_ENTRIES = [
  {
    id: 'tax-assessment-month-start',
    block: 'metro',
    feature: 'tax-collection-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Assess every constitution tax base that has no per-transaction collector.',
    implemented: false,
  },
  {
    id: 'tax-due-day-end',
    block: 'metro',
    feature: 'tax-collection-v1',
    period: 'day',
    boundary: 'midnight',
    description: 'Withhold due assessments from cash; record the shortfall as arrears.',
    implemented: false,
  },
  {
    id: 'fiscal-revenue-month-end',
    block: 'metro',
    feature: 'tax-collection-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Roll the twelve-month committed revenue into a FiscalRevenueRolled fact.',
    implemented: false,
  },
  {
    id: 'district-budget-month-start',
    block: 'metro',
    feature: 'district-administration-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Appropriate each district office’s enacted budget from the treasury.',
    implemented: false,
  },
  {
    id: 'school-term-boundary',
    block: 'metro',
    feature: 'tiered-public-services-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Record enrolments and level completions on the definition’s school calendar.',
    implemented: false,
  },
] as const satisfies readonly W4CadenceEntry[];

/** Block Ⅱ's advance: no fact until block Ⅱ fills it. */
export const advanceW4MetroCadences: W4BlockCadenceAdvance = (input) => {
  void input;
  return [];
};
