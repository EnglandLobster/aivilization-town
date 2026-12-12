import {
  SECURED_CREDIT_VERSION,
  type BilateralLoanRecord,
  type BilateralLoanTerms,
} from '@aivilization/credit';
import type { OpeningObligation, TownDefinition } from '@aivilization/world';

/**
 * `opening-circumstances-v1`: the obligations a town opens with, as the ordinary bilateral loans
 * the credit aggregate keeps (`secured-credit-v1`). The principal moved before the town's records
 * begin, so no money moves at founding: the loan book starts with these records, exactly as the
 * lease book starts with the definition's leases. Each settles at its due instant like any loan
 * (`loan-due-settlement-v1`); a miss is a breach fact and the debt stays owed (two misses would be
 * needed to run the default clause, and a one-off due has one instant).
 */
export function openingObligationTerms(
  obligation: OpeningObligation,
  currency: string,
): BilateralLoanTerms {
  return {
    version: SECURED_CREDIT_VERSION,
    contract: {
      version: SECURED_CREDIT_VERSION,
      contractId: obligation.contractId,
      lenderId: obligation.creditorId,
      borrowerId: obligation.debtorId,
      principal: obligation.principal,
      currency,
      interestRateBps: obligation.interestRateBps,
      dueAt: obligation.dueAt,
      pledgeIds: [],
      defaultAfterMissed: 2,
    },
    due: {
      version: 'due-schedule-v1',
      cadence: 'one-off',
      firstDueAt: obligation.dueAt,
      graceMs: 0,
    },
    consent: {
      version: 'exact-revision-consent-v1',
      agreementId: obligation.contractId,
      revision: 1,
      partyIds: [obligation.creditorId, obligation.debtorId],
      consentedAt: [0, 0],
    },
  };
}

/** The opening loan records of a definition (none without opening circumstances). */
export function openingLoanRecords(
  definition: TownDefinition | undefined,
): Readonly<Record<string, BilateralLoanRecord>> {
  const obligations = definition?.gen2?.circumstances?.obligations ?? [];
  const currency = definition?.w1?.openingBalanceSheet.currency ?? 'CNY';
  return Object.fromEntries(
    obligations.map((obligation) => [
      obligation.contractId,
      {
        terms: openingObligationTerms(obligation, currency),
        status: 'active' as const,
        principalOutstanding: obligation.principal,
        accruedInterest: 0,
        interestPaid: 0,
        principalPaid: 0,
        missedMovements: 0,
        lastSettledAt: 0,
        issuedAt: 0,
      },
    ]),
  );
}
