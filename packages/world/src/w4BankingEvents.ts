/**
 * W4 block Ⅰ's event vocabulary: commercial banks, the liquidity window, deposit insurance, bank
 * resolution and pledge enforcement (W4 Wave 0, RFC W4 §5).
 *
 * 27 types, frozen in Wave 0; a block may only append optional fields afterwards. The one applier
 * is `w4BankingApplier.ts`. A payload carries every final fact a replay needs: amounts are integer
 * cents (D2), and a money movement carries its balanced `AccountingTransaction` (cents divided by
 * 100 there). A deposit is a ledger liability and never a money account, so issuing a loan, moving
 * a deposit inside one bank, accruing interest or assuming a deposit book carries no transaction
 * that changes M0 (BC1).
 *
 * Types and version constants only. No decision, no ledger and no state lives here.
 */
import type { EventEnvelope } from '@aivilization/sim-core';
import type { AccountingTransaction } from '@aivilization/economy';
import type {
  BankBalanceSheet,
  BankLoan,
  BankResolutionCase,
  InterbankPosition,
  LiquidityCollateral,
  LiquidityFacility,
  PledgeEnforcementMethod,
} from '@aivilization/credit';

export type BankCharteredPayload = {
  readonly bankId: string;
  readonly name: string;
  readonly enterpriseId: string;
  readonly headOfficePlaceId: string;
  readonly paidInCapitalCents: number;
  readonly officerIds: readonly string[];
  /** The founders' capital moving into the reserve account `bank:<bankId>`. */
  readonly transaction?: AccountingTransaction;
  readonly at: number;
  /** Block Ⅰ: the founder who paid the capital (absent on an opening bank, which is endowed). */
  readonly founderId?: string;
};
export type BankDepositAccountOpenedPayload = {
  readonly accountId: string;
  readonly bankId: string;
  readonly holderId: string;
  readonly at: number;
};
/** Cash into the reserve account (an M0 domestic transfer) and the deposit liability up by the same. */
export type BankDepositMovedPayload = {
  readonly accountId: string;
  readonly bankId: string;
  readonly holderId: string;
  readonly amountCents: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};
/** D4: a withdrawal the vault cannot pay is refused; this is a default fact. */
export type BankPaymentRefusedPayload = {
  readonly bankId: string;
  readonly accountId: string;
  readonly holderId: string;
  readonly requestedCents: number;
  readonly reservesCents: number;
  readonly at: number;
};
/** Real-time gross settlement: a cross-bank transfer moves reserves (M0 domestic). */
export type BankTransferSettledPayload = {
  readonly transferId: string;
  readonly fromBankId: string;
  readonly fromAccountId: string;
  readonly toBankId: string;
  readonly toAccountId: string;
  readonly amountCents: number;
  /** Present only across banks: the reserve migration between the two vault accounts. */
  readonly reserveTransaction?: AccountingTransaction;
  readonly at: number;
};
export type BankTermDepositOpenedPayload = {
  readonly termId: string;
  readonly bankId: string;
  readonly holderId: string;
  readonly fromAccountId: string;
  readonly principalCents: number;
  readonly rateBps: number;
  readonly maturesAt: number;
  readonly at: number;
};
export type BankTermDepositClosedPayload = {
  readonly termId: string;
  readonly bankId: string;
  readonly holderId: string;
  readonly toAccountId: string;
  readonly principalCents: number;
  readonly interestCents: number;
  readonly reason: 'matured' | 'early';
  readonly at: number;
};
export type BankRatesPostedPayload = {
  readonly bankId: string;
  readonly officerId: string;
  /** Free products and rates the bank chose (D3: no rate ceiling, no product list). */
  readonly rates: readonly { readonly product: string; readonly rateBps: number }[];
  readonly at: number;
};
export type BankLoanOfferedPayload = {
  readonly offerId: string;
  readonly bankId: string;
  readonly officerId: string;
  readonly borrowerId: string;
  readonly kind: 'loan' | 'mortgage';
  readonly principalCents: number;
  readonly rateBps: number;
  readonly termDays: number;
  readonly collateralRef?: string;
  readonly validUntil: number;
  readonly at: number;
  /** Block Ⅰ: an interbank offer (the borrower is a chartered bank, settled in reserves). */
  readonly interbank?: true;
};
/** A loan credits the borrower's deposit: loans create deposits and M0 does not move (D2). */
export type BankLoanIssuedPayload = {
  readonly loan: BankLoan;
  readonly offerId?: string;
  readonly depositAccountId: string;
  readonly at: number;
};
export type BankLoanRepaidPayload = {
  readonly loanId: string;
  readonly bankId: string;
  readonly borrowerId: string;
  readonly principalCents: number;
  readonly interestCents: number;
  /** Paid from a deposit at the same bank (no M0 move) or in cash (a transfer into the vault). */
  readonly fromAccountId?: string;
  readonly transaction?: AccountingTransaction;
  readonly at: number;
};
/** BC5: loans and equity fall by the same amount; no money is created. */
export type BankLoanWrittenOffPayload = {
  readonly loanId: string;
  readonly bankId: string;
  readonly amountCents: number;
  readonly officerId?: string;
  readonly at: number;
};
/** Daily accrual with remainders carried forward; capitalised monthly (BC5). */
export type BankInterestAccruedPayload = {
  readonly bankId: string;
  readonly period: string;
  readonly depositInterestCents: number;
  readonly loanInterestCents: number;
  readonly capitalized: boolean;
  /** Sub-cent remainders carried per instrument (`cumulativeAllocation`). */
  readonly remainders?: Readonly<Record<string, number>>;
  readonly at: number;
  /** Block Ⅰ: the cents each instrument accrued this day (pending until capitalised). */
  readonly lines?: readonly BankInterestLine[];
  /** Block Ⅰ: the pending cents credited to balances at this month boundary. */
  readonly capitalizedLines?: readonly BankInterestLine[];
};

/** One instrument's interest in a `BankInterestAccrued` fact (block Ⅰ). */
export type BankInterestLine = {
  readonly instrumentId: string;
  readonly kind: 'deposit' | 'term' | 'loan';
  readonly cents: number;
};
/** A dividend is bounded by `CAR_min` like every risk asset (BC3). */
export type BankDividendPaidPayload = {
  readonly bankId: string;
  readonly amountCents: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};
/** The monthly summary, published one month late (D4): the only public signal. */
export type BankSheetPublishedPayload = {
  readonly sheet: BankBalanceSheet;
  readonly period: string;
  readonly at: number;
  /** W4.F (append-only): the risk-weighted assets at the regulator's weights, integer cents. */
  readonly riskWeightedAssetsCents?: number;
  /** W4.F (append-only): deposits within the insurance limit per holder, integer cents. */
  readonly insuredDepositsCents?: number;
};
/** A physical fact: reserves below `R_min`; new risk assets are barred, nothing is forced (BC3). */
export type BankReserveShortfallRecordedPayload = {
  readonly bankId: string;
  readonly reservesCents: number;
  readonly requiredCents: number;
  readonly at: number;
};
export type InterbankLoanSettledPayload = {
  readonly position: InterbankPosition;
  readonly transaction: AccountingTransaction;
  readonly at: number;
  /** Block Ⅰ: the interbank offer (a `BankLoanOffered` with `interbank`) this settles. */
  readonly offerId?: string;
};
export type InterbankLoanRepaidPayload = {
  readonly positionId: string;
  readonly lenderBankId: string;
  readonly borrowerBankId: string;
  readonly principalCents: number;
  readonly interestCents: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};
/** A financial-account inflow from the outside window, never minting (BC1). */
export type LiquidityWindowDrawnPayload = {
  readonly facility: LiquidityFacility;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};
export type LiquidityWindowRepaidPayload = {
  readonly facilityId: string;
  readonly bankId: string;
  readonly principalCents: number;
  readonly interestCents: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};
/** An unpaid draw: the window takes the collateral and files a resolution in the same commit. */
export type LiquidityCollateralSeizedPayload = {
  readonly facilityId: string;
  readonly bankId: string;
  readonly collateral: readonly LiquidityCollateral[];
  readonly resolutionId: string;
  readonly at: number;
  /** Block Ⅰ: book value of the seized collateral less the draw it extinguished (equity loss). */
  readonly bookValueCents?: number;
  /** Block Ⅰ: the draw's principal plus interest the seizure settled. */
  readonly settledCents?: number;
};
export type DepositInsurancePremiumPaidPayload = {
  readonly bankId: string;
  readonly period: string;
  readonly insuredDepositsCents: number;
  readonly premiumCents: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};
/** At most the coverage limit per depositor per bank; the fund then stands in their rank. */
export type DepositInsurancePaidPayload = {
  readonly resolutionId: string;
  readonly bankId: string;
  readonly payouts: readonly { readonly holderId: string; readonly amountCents: number }[];
  readonly totalCents: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
  /**
   * Block Ⅰ: the payout liquidation's division of the failed bank's reserves by the v2 order
   * (depositors with the subrogated fund, then ordinary, then the equity holders), in one balanced
   * transaction out of `bank:<bankId>`. Absent on a fact that only paid the insured.
   */
  readonly distribution?: BankReserveDistribution;
  /** Block Ⅰ: the W3 case this payout closes (the same commit carries `InsolvencyClosed`). */
  readonly closesCaseId?: string;
};

/** One payout-liquidation division of a failed bank's reserves (block Ⅰ). */
export type BankReserveDistribution = {
  readonly priorityVersion: 'v2';
  readonly lines: readonly {
    readonly partyId: string;
    /** `tax` (W4.F): a `TaxClaimPort` claim paid to the treasury before the depositors (D8). */
    readonly tier: 'tax' | 'depositors' | 'ordinary' | 'equity';
    readonly claimId: string;
    readonly amountCents: number;
  }[];
  readonly transaction?: AccountingTransaction;
};
export type BankResolutionFiledPayload = {
  readonly resolution: BankResolutionCase;
  readonly at: number;
};
/** Purchase and assumption: the deposit book and its assets move to the winning bank. */
export type BankDepositsAssumedPayload = {
  readonly resolutionId: string;
  readonly failedBankId: string;
  readonly acquiringBankId: string;
  readonly accounts: readonly {
    readonly accountId: string;
    readonly holderId: string;
    readonly amountCents: number;
  }[];
  readonly assetsCents: number;
  readonly insuredShortfallCents: number;
  readonly auctionId?: string;
  readonly transaction?: AccountingTransaction;
  readonly at: number;
  /** Block Ⅰ: the failed bank's reserves moving to the acquirer (an M0 domestic transfer). */
  readonly reserveTransaction?: AccountingTransaction;
  /** Block Ⅰ: the loans, term deposits and interbank assets handed over, by id. */
  readonly loanIds?: readonly string[];
  readonly termIds?: readonly string[];
  readonly interbankAssetIds?: readonly string[];
  /** Block Ⅰ: interbank loans the failed bank owed, written off at their lenders. */
  readonly writtenOffInterbank?: readonly {
    readonly positionId: string;
    readonly lenderBankId: string;
    readonly principalCents: number;
  }[];
  /** Block Ⅰ: the acquirer's bid (the part of the gap it absorbs). */
  readonly bidCents?: number;
  /** Block Ⅰ: the W3 case this assumption closes (the same commit carries `InsolvencyClosed`). */
  readonly closesCaseId?: string;
};
export type PledgeEnforcedPayload = {
  readonly pledgeId: string;
  readonly securedPartyId: string;
  readonly pledgorId: string;
  readonly method: PledgeEnforcementMethod;
  readonly defaultFactId: string;
  /** Where the collateral sat (`LocatedStockPort`). */
  readonly holderId: string;
  readonly lines?: readonly { readonly commodity: string; readonly quantity: number }[];
  readonly auctionId?: string;
  readonly at: number;
  /** Block Ⅰ: the loan contract whose default the enforcement rests on. */
  readonly contractId?: string;
};

/** The 27 banking types, frozen (RFC W4 §5). */
export const W4_BANKING_EVENT_TYPES = [
  'BankChartered',
  'BankDepositAccountOpened',
  'BankDepositMade',
  'BankWithdrawalPaid',
  'BankPaymentRefused',
  'BankTransferSettled',
  'BankTermDepositOpened',
  'BankTermDepositClosed',
  'BankRatesPosted',
  'BankLoanOffered',
  'BankLoanIssued',
  'BankLoanRepaid',
  'BankLoanWrittenOff',
  'BankInterestAccrued',
  'BankDividendPaid',
  'BankSheetPublished',
  'BankReserveShortfallRecorded',
  'InterbankLoanSettled',
  'InterbankLoanRepaid',
  'LiquidityWindowDrawn',
  'LiquidityWindowRepaid',
  'LiquidityCollateralSeized',
  'DepositInsurancePremiumPaid',
  'DepositInsurancePaid',
  'BankResolutionFiled',
  'BankDepositsAssumed',
  'PledgeEnforced',
] as const;
export type W4BankingEventType = (typeof W4_BANKING_EVENT_TYPES)[number];

export type W4BankingEventPayloadByType = {
  readonly BankChartered: BankCharteredPayload;
  readonly BankDepositAccountOpened: BankDepositAccountOpenedPayload;
  readonly BankDepositMade: BankDepositMovedPayload;
  readonly BankWithdrawalPaid: BankDepositMovedPayload;
  readonly BankPaymentRefused: BankPaymentRefusedPayload;
  readonly BankTransferSettled: BankTransferSettledPayload;
  readonly BankTermDepositOpened: BankTermDepositOpenedPayload;
  readonly BankTermDepositClosed: BankTermDepositClosedPayload;
  readonly BankRatesPosted: BankRatesPostedPayload;
  readonly BankLoanOffered: BankLoanOfferedPayload;
  readonly BankLoanIssued: BankLoanIssuedPayload;
  readonly BankLoanRepaid: BankLoanRepaidPayload;
  readonly BankLoanWrittenOff: BankLoanWrittenOffPayload;
  readonly BankInterestAccrued: BankInterestAccruedPayload;
  readonly BankDividendPaid: BankDividendPaidPayload;
  readonly BankSheetPublished: BankSheetPublishedPayload;
  readonly BankReserveShortfallRecorded: BankReserveShortfallRecordedPayload;
  readonly InterbankLoanSettled: InterbankLoanSettledPayload;
  readonly InterbankLoanRepaid: InterbankLoanRepaidPayload;
  readonly LiquidityWindowDrawn: LiquidityWindowDrawnPayload;
  readonly LiquidityWindowRepaid: LiquidityWindowRepaidPayload;
  readonly LiquidityCollateralSeized: LiquidityCollateralSeizedPayload;
  readonly DepositInsurancePremiumPaid: DepositInsurancePremiumPaidPayload;
  readonly DepositInsurancePaid: DepositInsurancePaidPayload;
  readonly BankResolutionFiled: BankResolutionFiledPayload;
  readonly BankDepositsAssumed: BankDepositsAssumedPayload;
  readonly PledgeEnforced: PledgeEnforcedPayload;
};

export type W4BankingEventOf<TType extends W4BankingEventType> = EventEnvelope<
  TType,
  W4BankingEventPayloadByType[TType]
>;
