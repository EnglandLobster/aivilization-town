/**
 * W4 block Ⅰ's city-app read views (RFC W4 §6 S11). `w4CityViews.ts` concatenates this table with
 * the other block's and lists a view only where the town enabled its key.
 */
import type { W4CityView } from '../w4CityViewTypes';

export const W4_BANKING_CITY_VIEWS: readonly W4CityView[] = [
  {
    id: 'bank-sheets',
    feature: 'local-commercial-bank-v1',
    title: 'Bank sheets',
    description:
      'Each commercial bank’s published monthly summary (one month late): reserves, loans, deposits and equity.',
  },
  {
    id: 'bank-liquidity-window',
    feature: 'bank-liquidity-v1',
    title: 'Liquidity window',
    description:
      'Open draws on the outside window: principal, penalty rate, collateral and due date.',
  },
  {
    id: 'deposit-insurance',
    feature: 'deposit-insurance-v1',
    title: 'Deposit insurance',
    description:
      'Insured deposits, premiums paid and payouts per bank; the coverage limit per depositor.',
  },
];
