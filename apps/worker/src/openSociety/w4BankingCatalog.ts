/**
 * W4 block Ⅰ's operation catalog: the 22 banking names, the key that enables each and the help a
 * resident reads through `town feature` and `features.md` (W4 Wave 0, RFC W4 §6).
 *
 * A leaf module (types only), owned by block Ⅰ after Wave 0. The names are frozen by
 * `w4Seams.test.ts`; block Ⅰ may refine a description or payload line, never a name or its key.
 * Every `bank.*` operation names its commercial bank explicitly (`bankId`) and never resolves to
 * the public town bank, whose static `town bank` commands stay byte-for-byte (S18).
 */
import type { W4FeatureKey } from './featureRegistry';

export const W4_BANKING_FEATURE_OPERATION_KEYS = {
  'bank.charter': 'local-commercial-bank-v1',
  'bank.account.open': 'local-commercial-bank-v1',
  'bank.deposit': 'local-commercial-bank-v1',
  'bank.withdraw': 'local-commercial-bank-v1',
  'bank.transfer': 'local-commercial-bank-v1',
  'bank.term.open': 'local-commercial-bank-v1',
  'bank.term.close': 'local-commercial-bank-v1',
  'bank.rates.post': 'local-commercial-bank-v1',
  'bank.loan.offer': 'local-commercial-bank-v1',
  'bank.loan.accept': 'local-commercial-bank-v1',
  'bank.loan.repay': 'local-commercial-bank-v1',
  'bank.loan.writeoff': 'local-commercial-bank-v1',
  'bank.dividend': 'local-commercial-bank-v1',
  'bank.statement': 'local-commercial-bank-v1',
  'bank.sheet': 'local-commercial-bank-v1',
  'bank.interbank.offer': 'local-commercial-bank-v1',
  'bank.interbank.accept': 'local-commercial-bank-v1',
  'bank.window.draw': 'bank-liquidity-v1',
  'bank.window.repay': 'bank-liquidity-v1',
  'bank.insurance.status': 'deposit-insurance-v1',
  'bank.resolution.bid': 'bank-resolution-v1',
  'pledge.enforce': 'pledge-enforcement-v1',
} as const satisfies Readonly<Record<string, W4FeatureKey>>;
type W4BankingFeatureOperation = keyof typeof W4_BANKING_FEATURE_OPERATION_KEYS;

/** One line per operation: what it does, then its payload as a resident writes it. */
export const W4_BANKING_OPERATION_HELP: Readonly<
  Record<W4BankingFeatureOperation, readonly [string, string]>
> = {
  'bank.charter': [
    'Register a commercial bank: paid-in capital at the definition minimum, no open insolvency, eligible premises.',
    '{"enterpriseId": text, "name": text, "premisesId": text, "capitalCents": integer}',
  ],
  'bank.account.open': ['Open a demand deposit account at a commercial bank.', '{"bankId": text}'],
  'bank.deposit': [
    'Pay cash into your deposit account; the cash joins the bank’s reserves.',
    '{"bankId": text, "amountCents": integer}',
  ],
  'bank.withdraw': [
    'Withdraw from your deposit account; refused if the vault cannot pay (a default fact).',
    '{"bankId": text, "amountCents": integer}',
  ],
  'bank.transfer': [
    'Transfer from your deposit to another account; across banks the reserves move at once.',
    '{"bankId": text, "toBankId": text, "toAccountId": text, "amountCents": integer}',
  ],
  'bank.term.open': [
    'Move part of your deposit into a term deposit at the bank’s posted rate.',
    '{"bankId": text, "amountCents": integer, "termDays": integer}',
  ],
  'bank.term.close': [
    'Close a term deposit early or at maturity.',
    '{"bankId": text, "termId": text}',
  ],
  'bank.rates.post': [
    'As a bank officer, post the bank’s rates (no ceiling). The mechanism reads two products: "demand-deposit" (活期; interest on demand deposits) and "term-deposit" (定期; every new term deposit, any length); common names such as 活期存款 or 定期存款30天 map to them. Any other product is a public notice (a loan’s rate is the one in bank.loan.offer). Each post replaces the whole list.',
    '{"bankId": text, "rates": [{"product": text, "rateBps": integer}]}',
  ],
  'bank.loan.offer': [
    'As a bank officer, offer a loan or mortgage to a named borrower on your terms.',
    '{"bankId": text, "borrowerId": text, "principalCents": integer, "rateBps": integer, "termDays": integer, "kind"?: "loan"|"mortgage", "collateralRef"?: text}',
  ],
  'bank.loan.accept': [
    'Accept a loan offer: the principal is credited to your deposit at that bank.',
    '{"bankId": text, "offerId": text}',
  ],
  'bank.loan.repay': [
    'Repay a bank loan from your deposit or in cash.',
    '{"bankId": text, "loanId": text, "amountCents": integer}',
  ],
  'bank.loan.writeoff': [
    'As a bank officer, write off a loan: the loan and the bank’s equity fall together.',
    '{"bankId": text, "loanId": text}',
  ],
  'bank.dividend': [
    'As a bank officer, pay a dividend within the capital floor.',
    '{"bankId": text, "amountCents": integer}',
  ],
  'bank.statement': [
    'Read your own accounts, term deposits and loans at a bank.',
    '{"bankId": text}',
  ],
  'bank.sheet': [
    'Read a bank’s published monthly balance-sheet summary (one month late).',
    '{"bankId": text, "period"?: text}',
  ],
  'bank.interbank.offer': [
    'As a bank officer, offer an interbank loan settled in reserves.',
    '{"bankId": text, "toBankId": text, "principalCents": integer, "rateBps": integer, "termDays": integer}',
  ],
  'bank.interbank.accept': [
    'As a bank officer, accept an interbank offer to your bank.',
    '{"bankId": text, "offerId": text}',
  ],
  'bank.window.draw': [
    'As a bank officer, borrow from the outside liquidity window against eligible collateral (penalty rate, at most seven days).',
    '{"bankId": text, "amountCents": integer, "collateral": [{"kind": "public-bond"|"performing-mortgage", "instrumentId": text}], "termDays": integer}',
  ],
  'bank.window.repay': [
    'As a bank officer, repay a liquidity window draw with its penalty interest.',
    '{"bankId": text, "facilityId": text}',
  ],
  'bank.insurance.status': [
    'Read a bank’s deposit insurance: insured deposits, premiums paid and the coverage limit.',
    '{"bankId": text}',
  ],
  'bank.resolution.bid': [
    'As a bank officer, bid for a failed bank’s deposit book and assets at its resolution auction.',
    '{"bankId": text, "resolutionId": text, "bidCents": integer}',
  ],
  'pledge.enforce': [
    'As the secured party of a defaulted pledge, enforce it by the contract’s method.',
    '{"pledgeId": text, "method": "automatic-transfer"|"judicial-auction"}',
  ],
};
