/**
 * Block Ⅰ's `metro-town-2024-v4` clause: regulator, bank charter, liquidity window, deposit
 * insurance and resolution (W4 block Ⅰ calibration, RFC W4 §9; evidence grade "empirical
 * magnitude": research A §5.3 and the 2024 PBoC/NFRA public parameters).
 *
 * `METRO_V4_BANKING` stays `undefined`: the skeleton definition mounts a part only when a clause is
 * set, and the Wave 0 seam pins the metro skeleton with every W3/W4 key off (block Ⅲ load-tests it).
 * The calibrated terms are published here as data; W4.F mounts them (one line,
 * `METRO_V4_BANKING = METRO_V4_BANKING_CALIBRATION`) together with block Ⅱ's W3 adaptation, which
 * resolution and insolvency v2 need, and that is a new definition digest.
 *
 * All amounts are integer cents; rates are basis points. The central bank stays outside: these are
 * definition data no constitution component can reach (D1).
 */
import type { W4BankingTerms } from '@aivilization/world';

/** The outside regulator (D1): LPR 1y 3.0% / 5y+ 3.5%, R_min ≈ 6.2%, CAR_min 10.5%, CAR_res 4%. */
export const METRO_V4_REGULATOR = {
  version: 'bank-regulator-v1',
  reserveRequirementBps: 620,
  minimumCapitalRatioBps: 1_050,
  resolutionCapitalRatioBps: 400,
  loanPrimeRateOneYearBps: 300,
  loanPrimeRateFiveYearBps: 350,
  riskWeightsBps: {
    loan: 10_000,
    mortgage: 5_000,
    'public-bond': 0,
    interbank: 2_000,
    reserves: 0,
  },
} as const satisfies NonNullable<W4BankingTerms['regulator']>;

/** The calibrated banking clauses (charter, window, insurance, resolution). */
export const METRO_V4_BANKING_CALIBRATION = {
  regulator: METRO_V4_REGULATOR,
  bank: {
    version: 'local-commercial-bank-v1',
    // 500 000 yuan paid in at least; premises a bank may operate from (location kinds, data).
    minimumPaidInCapitalCents: 50_000_000,
    eligiblePremisesTypes: ['market', 'social', 'production'],
    sheetLagMonths: 1,
  },
  liquidity: {
    version: 'bank-liquidity-v1',
    // Penalty = LPR 1y + 100 bp; at most seven days; public bonds −5%, performing mortgages −30%.
    penaltySpreadBps: 100,
    maximumTermMs: 7 * 86_400_000,
    haircutsBps: { 'public-bond': 500, 'performing-mortgage': 3_000 },
  },
  depositInsurance: {
    version: 'deposit-insurance-v1',
    // 500 000 yuan per depositor per bank; BK2 floor = 0.5% × 40% = 20 bp, premium set at 25 bp.
    coverageLimitCents: 50_000_000,
    annualPremiumBps: 25,
    expectedDefaultBps: 50,
    lossGivenDefaultBps: 4_000,
  },
  bankResolution: {
    version: 'bank-resolution-v1',
    tools: ['purchase-and-assumption', 'payout-liquidation'],
    supervisorId: 'outside:bank-supervisor',
    auctionWindowDays: 7,
  },
} as const satisfies W4BankingTerms;

export const METRO_V4_BANKING: W4BankingTerms | undefined = undefined;
