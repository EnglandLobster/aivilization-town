/**
 * Published contract for the periodic Town Statistics Bulletin (`town-stats-bulletin-v1`).
 *
 * Pure data shapes for the observer API, fishbowl status bar, and runtime bulletin publication.
 * All money values are integer cents; rates and shares are basis points (100 bps = 1.00%);
 * CPI and PPI are base-100 indices (null when no qualifying transactions occurred in the period).
 */

export const TOWN_STATS_BULLETIN_VERSION = 'town-stats-bulletin-v1' as const;

export type TownStatsDelta = {
  readonly m0Cents?: number;
  readonly m1Cents?: number;
  readonly m2Cents?: number;
  readonly loanBalanceCents?: number;
  readonly newLoansCents?: number;
  readonly depositAnnualRateBps?: number;
  readonly loanAnnualRateBps?: number;
  readonly valueAddedCents?: number;
  readonly cpiIndex?: number;
  readonly ppiIndex?: number;
  readonly localRetailCents?: number;
  readonly zeroSaleRetailShops?: number;
  readonly unemploymentRateBps?: number;
  readonly unemployedCount?: number;
  readonly giniBps?: number;
  readonly populationTotal?: number;
  readonly fiscalRevenueCents?: number;
  readonly fiscalSpendingCents?: number;
  readonly fiscalBalanceCents?: number;
  readonly tradeBalanceCents?: number;
};

export type TownStatsBulletin = {
  readonly version: typeof TOWN_STATS_BULLETIN_VERSION;
  /** 1-based bulletin issue number (1 = Days 1–2, 2 = Days 3–4, ...). */
  readonly period: number;
  readonly periodDays: number;
  readonly periodStartAt: number;
  readonly periodEndAt: number;
  /** 1-based simulated days covered (inclusive). */
  readonly fromDay: number;
  readonly toDay: number;
  readonly monetary: {
    readonly residentCashCents: number;
    readonly enterpriseCashCents: number;
    /** M0 = residentCashCents + enterpriseCashCents (public non-bank cash). */
    readonly m0Cents: number;
    /** Demand deposits (town bank demand deposits + commercial bank demand deposits). */
    readonly demandDepositsCents: number;
    /** Term deposits (commercial bank term deposits; 0 when only town bank is active). */
    readonly termDepositsCents: number;
    /** M1 = m0Cents + demandDepositsCents. */
    readonly m1Cents: number;
    /** M2 = m1Cents + termDepositsCents (= cash + all deposits). */
    readonly m2Cents: number;
    readonly loanBalanceCents: number;
    readonly newLoansCents: number;
    readonly newLoanCount: number;
    /** Annualized rates in basis points (150 = 1.50%, 450 = 4.50%). */
    readonly depositAnnualRateBps: number;
    readonly loanAnnualRateBps: number;
    readonly reserveRatioBps: number;
  };
  readonly activity: {
    /** Gross output value minus intermediate raw-material input value (cents). */
    readonly valueAddedCents: number;
    readonly grossOutputCents: number;
    readonly intermediateInputCents: number;
    /** Consumer price index weighted by resident counter purchases (base 100.0); null if no trades. */
    readonly cpiIndex: number | null;
    /** Producer price index of inter-firm & enterprise-import trades (base 100.0); null if no trades. */
    readonly ppiIndex: number | null;
    readonly localRetailCents: number;
    readonly localRetailCount: number;
    readonly zeroSaleRetailShops: number;
    readonly totalRetailShops: number;
  };
  readonly livelihood: {
    readonly unemployedCount: number;
    readonly workingAgeCount: number;
    /** Unemployment rate in basis points (1000 = 10.0%). */
    readonly unemploymentRateBps: number;
    /** Gini coefficient of living adult+elder liquid wealth (cash + deposits), in bps (0..10000). */
    readonly giniBps: number;
    readonly population: {
      readonly total: number;
      readonly births: number;
      readonly deaths: number;
      readonly immigrants: number;
    };
  };
  readonly fiscal: {
    readonly revenueCents: number;
    readonly spendingCents: number;
    readonly balanceCents: number;
  };
  readonly external: {
    readonly exportsCents: number;
    readonly importsCents: number;
    /** exportsCents - importsCents (positive = trade surplus). */
    readonly tradeBalanceCents: number;
  };
  /** Period-over-period change vs the previous bulletin; absent on period 1. */
  readonly delta?: TownStatsDelta;
};

export type SocietyTownStatsLayer = {
  readonly version: typeof TOWN_STATS_BULLETIN_VERSION;
  readonly periodDays: number;
  readonly latest?: TownStatsBulletin;
  readonly bulletins: readonly TownStatsBulletin[];
};
