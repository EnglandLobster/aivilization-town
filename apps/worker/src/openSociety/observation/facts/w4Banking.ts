/**
 * W4 block Ⅰ's `observation-facts-v6` translator (RFC W4 §5, §6 S12).
 *
 * Every banking event becomes one neutral fact: who, which bank, what changed, how many cents.
 * The translator copies committed fields; it never evaluates a rule and never flows back into
 * resident context. Liquidity-window and deposit-insurance flows carry their BoP v4 financial
 * subject (`financial:lender-of-last-resort`, `financial:deposit-insurance`), kept apart from the
 * current account; the money movements themselves are read from each fact's transactions by the
 * shared money-flow reader. It observes only `W4_BANKING_EVENT_TYPES`.
 */
import { W4_BANKING_EVENT_TYPES } from '@aivilization/world';
import type { ObservationBankSheetV6 } from '@aivilization/observability';
import type { W4FactInput, W4TranslateInput, W4TranslateResult } from './w4Types';

export const W4_BANKING_OBSERVED_EVENT_TYPES: ReadonlySet<string> = new Set<string>(
  W4_BANKING_EVENT_TYPES,
);

export function isW4BankingObservedType(type: string): boolean {
  return W4_BANKING_OBSERVED_EVENT_TYPES.has(type);
}

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value : undefined;
const cents = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const rec = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

type Kind = W4FactInput['kind'];

/** One fact with only the present optional fields (the v6 parser rejects empty strings). */
function fact(
  kind: Kind,
  change: string,
  fields: {
    readonly bankId?: unknown;
    readonly residentId?: unknown;
    readonly accountId?: unknown;
    readonly subjectId?: unknown;
    readonly caseId?: unknown;
    readonly amountCents?: unknown;
    readonly period?: unknown;
    readonly status?: unknown;
    readonly flowSubject?: W4FactInput['flowSubject'];
    readonly sheet?: ObservationBankSheetV6;
  },
): W4FactInput {
  const out: Record<string, unknown> = { kind, change };
  for (const key of [
    'bankId',
    'residentId',
    'accountId',
    'subjectId',
    'caseId',
    'period',
    'status',
  ] as const) {
    const value = str(fields[key]);
    if (value !== undefined) out[key] = value;
  }
  const amount = cents(fields.amountCents);
  if (amount !== undefined) out['amountCents'] = amount;
  if (fields.flowSubject !== undefined) out['flowSubject'] = fields.flowSubject;
  if (fields.sheet !== undefined && Object.keys(fields.sheet).length > 0)
    out['sheet'] = fields.sheet;
  return out as W4FactInput;
}

const int = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;

/**
 * A published sheet's summary in integer cents (W4.F): reserves, deposits, equity (may be negative)
 * and the window balance from the sheet, risk-weighted and insured totals when the fact records them.
 */
function publishedSheet(
  sheet: Record<string, unknown>,
  payload: Record<string, unknown>,
): ObservationBankSheetV6 {
  const out: Record<string, number> = {};
  const put = (key: string, value: unknown) => {
    const n = int(value);
    if (n !== undefined) out[key] = n;
  };
  put('reservesCents', sheet['reservesCents']);
  put('demandDepositsCents', sheet['demandDepositsCents']);
  put('termDepositsCents', sheet['termDepositsCents']);
  put('equityCents', sheet['equityCents']);
  put('windowBalanceCents', sheet['lenderOfLastResortCents']);
  put('riskWeightedAssetsCents', payload['riskWeightedAssetsCents']);
  put('insuredDepositsCents', payload['insuredDepositsCents']);
  return out;
}

const LLR = 'financial:lender-of-last-resort' as const;
const FUND = 'financial:deposit-insurance' as const;

/** The facts of one banking event (exhaustive over the 27 types). */
export function bankingFactsOf(type: string, payload: Record<string, unknown>): W4FactInput[] {
  const p = payload;
  switch (type) {
    case 'BankChartered':
      return [
        fact('bank-sheet', 'chartered', {
          bankId: p['bankId'],
          residentId: p['founderId'],
          subjectId: p['enterpriseId'],
          amountCents: p['paidInCapitalCents'],
        }),
      ];
    case 'BankDepositAccountOpened':
      return [
        fact('bank-account', 'opened', {
          bankId: p['bankId'],
          residentId: p['holderId'],
          accountId: p['accountId'],
        }),
      ];
    case 'BankDepositMade':
    case 'BankWithdrawalPaid':
      return [
        fact('bank-deposit-flow', type === 'BankDepositMade' ? 'deposit' : 'withdrawal', {
          bankId: p['bankId'],
          residentId: p['holderId'],
          accountId: p['accountId'],
          amountCents: p['amountCents'],
        }),
      ];
    case 'BankPaymentRefused':
      return [
        fact('bank-deposit-flow', 'refused', {
          bankId: p['bankId'],
          residentId: p['holderId'],
          accountId: p['accountId'],
          amountCents: p['requestedCents'],
          status: 'refused',
        }),
      ];
    case 'BankTransferSettled':
      return [
        fact('bank-transfer', p['fromBankId'] === p['toBankId'] ? 'within-bank' : 'across-banks', {
          bankId: p['fromBankId'],
          accountId: p['fromAccountId'],
          subjectId: p['toAccountId'],
          amountCents: p['amountCents'],
        }),
      ];
    case 'BankTermDepositOpened':
      return [
        fact('bank-account', 'term-opened', {
          bankId: p['bankId'],
          residentId: p['holderId'],
          accountId: p['termId'],
          amountCents: p['principalCents'],
        }),
      ];
    case 'BankTermDepositClosed':
      return [
        fact('bank-account', 'term-closed', {
          bankId: p['bankId'],
          residentId: p['holderId'],
          accountId: p['termId'],
          amountCents: (cents(p['principalCents']) ?? 0) + (cents(p['interestCents']) ?? 0),
          status: p['reason'],
        }),
      ];
    case 'BankRatesPosted':
      return [
        fact('bank-credit', 'rates-posted', { bankId: p['bankId'], residentId: p['officerId'] }),
      ];
    case 'BankLoanOffered':
      return [
        fact('bank-credit', p['interbank'] === true ? 'interbank-offered' : 'loan-offered', {
          bankId: p['bankId'],
          residentId: p['borrowerId'],
          subjectId: p['offerId'],
          amountCents: p['principalCents'],
          status: p['kind'],
        }),
      ];
    case 'BankLoanIssued': {
      const loan = rec(p['loan']);
      return [
        fact('bank-credit', 'loan-issued', {
          bankId: loan['bankId'],
          residentId: loan['borrowerId'],
          subjectId: loan['loanId'],
          accountId: p['depositAccountId'],
          amountCents: loan['principalCents'],
          status: loan['insider'] === true ? 'insider' : loan['kind'],
        }),
      ];
    }
    case 'BankLoanRepaid':
      return [
        fact('bank-credit', 'loan-repaid', {
          bankId: p['bankId'],
          residentId: p['borrowerId'],
          subjectId: p['loanId'],
          amountCents: (cents(p['principalCents']) ?? 0) + (cents(p['interestCents']) ?? 0),
          status: p['fromAccountId'] === undefined ? 'cash' : 'deposit',
        }),
      ];
    case 'BankLoanWrittenOff':
      return [
        fact('bank-credit', 'loan-written-off', {
          bankId: p['bankId'],
          subjectId: p['loanId'],
          amountCents: p['amountCents'],
        }),
      ];
    case 'BankInterestAccrued':
      return [
        fact('bank-credit', 'interest-accrued', {
          bankId: p['bankId'],
          period: p['period'],
          amountCents:
            (cents(p['depositInterestCents']) ?? 0) + (cents(p['loanInterestCents']) ?? 0),
          status: p['capitalized'] === true ? 'capitalized' : 'pending',
        }),
      ];
    case 'BankDividendPaid':
      return [
        fact('bank-sheet', 'dividend', { bankId: p['bankId'], amountCents: p['amountCents'] }),
      ];
    case 'BankSheetPublished': {
      const sheet = rec(p['sheet']);
      const equity = typeof sheet['equityCents'] === 'number' ? sheet['equityCents'] : 0;
      return [
        fact('bank-sheet', 'published', {
          bankId: sheet['bankId'],
          period: p['period'],
          amountCents: sheet['reservesCents'],
          status: equity < 0 ? 'equity-negative' : 'equity-positive',
          // W4.F: the published summary the money panel reads (only recorded figures).
          sheet: publishedSheet(sheet, p),
        }),
      ];
    }
    case 'BankReserveShortfallRecorded':
      return [
        fact('bank-sheet', 'reserve-shortfall', {
          bankId: p['bankId'],
          amountCents: p['requiredCents'],
        }),
      ];
    case 'InterbankLoanSettled': {
      const position = rec(p['position']);
      return [
        fact('bank-credit', 'interbank-settled', {
          bankId: position['lenderBankId'],
          subjectId: position['borrowerBankId'],
          accountId: position['positionId'],
          amountCents: position['principalCents'],
        }),
      ];
    }
    case 'InterbankLoanRepaid':
      return [
        fact('bank-credit', 'interbank-repaid', {
          bankId: p['lenderBankId'],
          subjectId: p['borrowerBankId'],
          accountId: p['positionId'],
          amountCents: (cents(p['principalCents']) ?? 0) + (cents(p['interestCents']) ?? 0),
        }),
      ];
    case 'LiquidityWindowDrawn': {
      const facility = rec(p['facility']);
      return [
        fact('bank-liquidity', 'drawn', {
          bankId: facility['bankId'],
          subjectId: facility['facilityId'],
          amountCents: facility['principalCents'],
          flowSubject: LLR,
        }),
      ];
    }
    case 'LiquidityWindowRepaid':
      return [
        fact('bank-liquidity', 'repaid', {
          bankId: p['bankId'],
          subjectId: p['facilityId'],
          amountCents: (cents(p['principalCents']) ?? 0) + (cents(p['interestCents']) ?? 0),
          flowSubject: LLR,
        }),
      ];
    case 'LiquidityCollateralSeized':
      return [
        fact('bank-liquidity', 'collateral-seized', {
          bankId: p['bankId'],
          subjectId: p['facilityId'],
          caseId: p['resolutionId'],
          amountCents: p['bookValueCents'],
          flowSubject: LLR,
        }),
      ];
    case 'DepositInsurancePremiumPaid':
      return [
        fact('deposit-insurance', 'premium', {
          bankId: p['bankId'],
          period: p['period'],
          amountCents: p['premiumCents'],
          flowSubject: FUND,
        }),
      ];
    case 'DepositInsurancePaid': {
      const out: W4FactInput[] = [
        fact('deposit-insurance', 'payout', {
          bankId: p['bankId'],
          caseId: p['resolutionId'],
          amountCents: p['totalCents'],
          flowSubject: FUND,
        }),
      ];
      const distribution = rec(p['distribution']);
      const lines = Array.isArray(distribution['lines'])
        ? (distribution['lines'] as unknown[])
        : [];
      for (const raw of lines) {
        const line = rec(raw);
        out.push(
          fact('bank-resolution', 'distribution', {
            bankId: p['bankId'],
            caseId: p['resolutionId'],
            residentId: line['partyId'],
            subjectId: line['claimId'],
            amountCents: line['amountCents'],
            status: line['tier'],
          }),
        );
      }
      return out;
    }
    case 'BankResolutionFiled': {
      const resolution = rec(p['resolution']);
      return [
        fact('bank-resolution', 'filed', {
          bankId: resolution['bankId'],
          caseId: resolution['resolutionId'],
          subjectId: resolution['insolvencyCaseId'],
          status: resolution['trigger'],
        }),
      ];
    }
    case 'BankDepositsAssumed':
      return [
        fact('bank-resolution', 'assumed', {
          bankId: p['failedBankId'],
          subjectId: p['acquiringBankId'],
          caseId: p['resolutionId'],
          amountCents: p['insuredShortfallCents'],
          status: 'purchase-and-assumption',
        }),
      ];
    case 'PledgeEnforced':
      return [
        fact('pledge-enforcement', 'enforced', {
          residentId: p['securedPartyId'],
          subjectId: p['pledgeId'],
          accountId: p['holderId'],
          status: p['method'],
        }),
      ];
    default:
      return [];
  }
}

export function translateW4BankingFact(input: W4TranslateInput): W4TranslateResult | undefined {
  if (!isW4BankingObservedType(input.type)) return undefined;
  return { recognized: true, facts: bankingFactsOf(input.type, input.payload) };
}
