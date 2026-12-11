/**
 * W4 block Ⅰ's cadence entries and advance (W4 Wave 0 slots, RFC W4 §6 节拍).
 *
 * Seven entries, frozen by id and order; block Ⅰ fills the advance and flips `implemented`. Wave 0
 * produces no fact. The registry (`w4Cadences.ts`) concatenates this file with block Ⅱ's and never
 * changes; block Ⅰ never edits the registry.
 */
import type { W4BlockCadenceAdvance, W4CadenceEntry } from '../w4CadenceTypes';

export const W4_BANKING_CADENCE_ENTRIES = [
  {
    id: 'bank-interest-day-end',
    block: 'banking',
    feature: 'local-commercial-bank-v1',
    period: 'day',
    boundary: 'midnight',
    description:
      'Accrue deposit and loan interest daily with carried remainders; capitalise monthly.',
    implemented: false,
  },
  {
    id: 'term-deposit-maturity',
    block: 'banking',
    feature: 'local-commercial-bank-v1',
    period: 'day',
    boundary: 'midnight',
    description: 'Turn a matured term deposit back into a demand deposit.',
    implemented: false,
  },
  {
    id: 'liquidity-window-maturity',
    block: 'banking',
    feature: 'bank-liquidity-v1',
    period: 'day',
    boundary: 'midnight',
    description:
      'Collect a due window draw; if unpaid, seize the collateral and file a resolution in the same commit.',
    implemented: false,
  },
  {
    id: 'pledge-default-day-end',
    block: 'banking',
    feature: 'pledge-enforcement-v1',
    period: 'day',
    boundary: 'midnight',
    description: 'Record a pledge default fact only; enforcement is the secured party’s act.',
    implemented: false,
  },
  {
    id: 'bank-sheet-month-end',
    block: 'banking',
    feature: 'local-commercial-bank-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Publish last month’s balance-sheet summary (one month late).',
    implemented: false,
  },
  {
    id: 'deposit-insurance-premium-month-end',
    block: 'banking',
    feature: 'deposit-insurance-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Pay the monthly premium on insured deposits to the outside fund.',
    implemented: false,
  },
  {
    id: 'bank-capital-month-end',
    block: 'banking',
    feature: 'local-commercial-bank-v1',
    period: 'month',
    boundary: 'month-start',
    description:
      'Measure CAR; below the resolution line or with negative equity the upper supervisor files.',
    implemented: false,
  },
] as const satisfies readonly W4CadenceEntry[];

/** Block Ⅰ's advance: no fact until block Ⅰ fills it. */
export const advanceW4BankingCadences: W4BlockCadenceAdvance = (input) => {
  void input;
  return [];
};
