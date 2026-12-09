/**
 * `secured-credit-v1` world handler (W1 Track C): the application edge around the pure pledge and
 * bilateral-loan aggregates. It parses commands, attaches the one balanced money movement a loan
 * needs (from the lender's existing balance only) and returns the asset-transfer facts a default
 * clause produced. It never decides credit, valuation or default itself.
 *
 * A resident, an enterprise or a common account may lend; the same three may borrow. No currency is
 * created: every transaction moves an existing balance between two domestic accounts
 * (AGENTS.md §5, RFC §4 D10).
 */
import {
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
  type EconomicAccountSector,
} from '@aivilization/economy';
import {
  assertDueSchedule,
  assertExactRevisionConsent,
  type DueSchedule,
  type ExactRevisionConsent,
} from '@aivilization/authority';
import {
  SECURED_CREDIT_VERSION,
  decideBilateralLoanDue,
  decideBilateralLoanRepay,
  decideIssueBilateralLoan,
  decidePledgeDefault,
  decideRegisterPledge,
  decideReleasePledge,
  createPledgeLienPort,
  type BilateralLoanEvent,
  type BilateralLoanLedger,
  type BilateralLoanPolicy,
  type BilateralLoanTerms,
  type PledgeEvent,
  type PledgeLedger,
  type PledgeLienPort,
  type PledgeableAssetKind,
  type PledgeRegistration,
  type PledgeReleaseReason,
} from '@aivilization/credit';
import type { LienPort } from '../ports';

export type CreditAccountSector = 'agent' | 'enterprise' | 'collective';

export type SecuredCreditCommand = {
  readonly id: string;
  readonly issuedAt: number;
  readonly payload: unknown;
};

export type PledgeHandlerResult =
  | {
      readonly accepted: true;
      readonly events: readonly PledgeEvent[];
      readonly next: PledgeLedger;
    }
  | { readonly accepted: false; readonly reason: string };

export type BilateralLoanHandlerResult =
  | {
      readonly accepted: true;
      readonly events: readonly BilateralLoanEvent[];
      readonly pledgeEvents: readonly PledgeEvent[];
      readonly next: BilateralLoanLedger;
      readonly nextPledges: PledgeLedger;
      readonly transaction?: AccountingTransaction;
    }
  | { readonly accepted: false; readonly reason: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const isAssetKind = (value: unknown): value is PledgeableAssetKind =>
  value === 'durable-batch' || value === 'inventory-batch' || value === 'lease';

const economicSector = (sector: CreditAccountSector): EconomicAccountSector => sector;

const refusePledge = (reason: string): PledgeHandlerResult => ({ accepted: false, reason });
const refuseLoan = (reason: string): BilateralLoanHandlerResult => ({ accepted: false, reason });

function parsePledge(payload: unknown, at: number): PledgeRegistration {
  if (!isRecord(payload)) throw new Error('pledge:shape');
  for (const key of ['pledgeId', 'assetId', 'debtorId', 'lenderId'] as const)
    if (!isName(payload[key])) throw new Error(`pledge:${key}`);
  if (!isAssetKind(payload.assetKind)) throw new Error('pledge:asset-kind');
  if (!isPositive(payload.value)) throw new Error('pledge:value');
  if (payload.version !== undefined && payload.version !== SECURED_CREDIT_VERSION)
    throw new Error('pledge:version');
  if (payload.status !== undefined && payload.status !== 'active') throw new Error('pledge:status');
  return {
    version: SECURED_CREDIT_VERSION,
    pledgeId: payload.pledgeId as string,
    assetId: payload.assetId as string,
    assetKind: payload.assetKind,
    debtorId: payload.debtorId as string,
    lenderId: payload.lenderId as string,
    value: payload.value,
    registeredAt: at,
    status: 'active',
  };
}

/** Register one lien through the pledge register; the double-pledge invariant is the register's. */
export function handleAgentRegisterPledgeCommand(input: {
  readonly command: SecuredCreditCommand;
  readonly ledger: PledgeLedger;
  readonly assetOwnerId?: string;
  readonly minPledgeValue?: number;
}): PledgeHandlerResult {
  let pledge: PledgeRegistration;
  try {
    pledge = parsePledge(input.command.payload, input.command.issuedAt);
  } catch (error) {
    return refusePledge(error instanceof Error ? error.message : String(error));
  }
  return decideRegisterPledge({
    ledger: input.ledger,
    pledge,
    ...(input.assetOwnerId === undefined ? {} : { assetOwnerId: input.assetOwnerId }),
    ...(input.minPledgeValue === undefined ? {} : { minPledgeValue: input.minPledgeValue }),
  });
}

/** Release one lien explicitly; a repaid loan does the same through the loan decision. */
export function handleAgentReleasePledgeCommand(input: {
  readonly ledger: PledgeLedger;
  readonly pledgeId: string;
  readonly at: number;
  readonly reason?: PledgeReleaseReason;
}): PledgeHandlerResult {
  return decideReleasePledge({
    ledger: input.ledger,
    pledgeId: input.pledgeId,
    at: input.at,
    reason: input.reason ?? 'manual',
  });
}

function parseContract(payload: Record<string, unknown>) {
  if (!isRecord(payload.contract)) throw new Error('bilateral-loan:contract-shape');
  const contract = payload.contract;
  for (const key of ['contractId', 'lenderId', 'borrowerId', 'currency'] as const)
    if (!isName(contract[key])) throw new Error(`bilateral-loan:${key}`);
  if (!isPositive(contract.principal)) throw new Error('bilateral-loan:principal');
  if (
    !Number.isSafeInteger(contract.interestRateBps) ||
    (contract.interestRateBps as number) < 0 ||
    (contract.interestRateBps as number) > 100_000
  )
    throw new Error('bilateral-loan:rate');
  if (!Number.isSafeInteger(contract.dueAt) || (contract.dueAt as number) < 0)
    throw new Error('bilateral-loan:due-at');
  if (!Array.isArray(contract.pledgeIds) || !contract.pledgeIds.every(isName))
    throw new Error('bilateral-loan:pledges');
  if (
    !Number.isSafeInteger(contract.defaultAfterMissed) ||
    (contract.defaultAfterMissed as number) < 1
  )
    throw new Error('bilateral-loan:default-after');
  if (!isRecord(payload.due)) throw new Error('bilateral-loan:due');
  if (!isRecord(payload.consent)) throw new Error('bilateral-loan:consent');
  // Validate the resident's clause against the shared agreement kernel before the pure loan
  // aggregate (which may not import `authority`) sees it.
  const due = structuredClone(payload.due) as DueSchedule;
  const consent = structuredClone(payload.consent) as ExactRevisionConsent;
  assertDueSchedule(due);
  assertExactRevisionConsent(consent);
  return {
    version: SECURED_CREDIT_VERSION,
    contract: {
      version: SECURED_CREDIT_VERSION,
      contractId: contract.contractId as string,
      lenderId: contract.lenderId as string,
      borrowerId: contract.borrowerId as string,
      principal: contract.principal,
      currency: contract.currency as string,
      interestRateBps: contract.interestRateBps as number,
      dueAt: contract.dueAt as number,
      pledgeIds: [...contract.pledgeIds],
      defaultAfterMissed: contract.defaultAfterMissed as number,
    },
    due,
    consent,
  } satisfies BilateralLoanTerms;
}

/**
 * Issue a bilateral loan. The lender's balance is the world's number; the principal moves as one
 * transfer from the lender to the borrower, so the circulating total is unchanged.
 */
export function handleAgentIssueBilateralLoanCommand(input: {
  readonly command: SecuredCreditCommand;
  readonly ledger: BilateralLoanLedger;
  readonly pledges: PledgeLedger;
  readonly policy: BilateralLoanPolicy;
  readonly lenderBalance: number;
  readonly lenderSector?: CreditAccountSector;
  readonly borrowerSector?: CreditAccountSector;
}): BilateralLoanHandlerResult {
  let terms: BilateralLoanTerms;
  try {
    if (!isRecord(input.command.payload)) throw new Error('bilateral-loan:shape');
    terms = parseContract(input.command.payload);
  } catch (error) {
    return refuseLoan(error instanceof Error ? error.message : String(error));
  }
  const decision = decideIssueBilateralLoan({
    ledger: input.ledger,
    pledges: input.pledges,
    terms,
    policy: input.policy,
    lenderBalance: input.lenderBalance,
    at: input.command.issuedAt,
  });
  if (!decision.accepted) return decision;
  const contract = terms.contract;
  const transaction = createMoneyTransfer({
    transactionId: `${input.command.id}:principal`,
    reason: 'bilateral-loan-principal',
    from: economicAccount(economicSector(input.lenderSector ?? 'agent'), contract.lenderId),
    to: economicAccount(economicSector(input.borrowerSector ?? 'agent'), contract.borrowerId),
    amount: contract.principal,
  });
  return {
    accepted: true,
    events: decision.events,
    pledgeEvents: decision.pledgeEvents,
    next: decision.next,
    nextPledges: decision.nextPledges,
    transaction,
  };
}

/** Settle one due instant; a miss records a breach and, after the contract's misses, defaults. */
export function handleBilateralLoanDueCommand(input: {
  readonly ledger: BilateralLoanLedger;
  readonly pledges: PledgeLedger;
  readonly contractId: string;
  readonly at: number;
  readonly payerBalance: number;
  readonly policy: BilateralLoanPolicy;
  readonly transactionId: string;
  readonly borrowerSector?: CreditAccountSector;
  readonly lenderSector?: CreditAccountSector;
}): BilateralLoanHandlerResult {
  const decision = decideBilateralLoanDue({
    ledger: input.ledger,
    pledges: input.pledges,
    contractId: input.contractId,
    at: input.at,
    payerBalance: input.payerBalance,
    policy: input.policy,
  });
  if (!decision.accepted) return decision;
  return withRepaymentTransaction(decision, input);
}

/** Repay early or partially; a full payoff releases every lien in the same commit. */
export function handleBilateralLoanRepayCommand(input: {
  readonly ledger: BilateralLoanLedger;
  readonly pledges: PledgeLedger;
  readonly contractId: string;
  readonly at: number;
  readonly amount: number;
  readonly payerBalance: number;
  readonly policy: BilateralLoanPolicy;
  readonly transactionId: string;
  readonly borrowerSector?: CreditAccountSector;
  readonly lenderSector?: CreditAccountSector;
}): BilateralLoanHandlerResult {
  const decision = decideBilateralLoanRepay({
    ledger: input.ledger,
    pledges: input.pledges,
    contractId: input.contractId,
    at: input.at,
    amount: input.amount,
    payerBalance: input.payerBalance,
    policy: input.policy,
  });
  if (!decision.accepted) return decision;
  return withRepaymentTransaction(decision, input);
}

function withRepaymentTransaction(
  decision: Extract<ReturnType<typeof decideBilateralLoanDue>, { readonly accepted: true }>,
  input: {
    readonly contractId: string;
    readonly transactionId: string;
    readonly borrowerSector?: CreditAccountSector;
    readonly lenderSector?: CreditAccountSector;
  },
): BilateralLoanHandlerResult {
  const movement = decision.money;
  const loan = decision.next.loans[input.contractId];
  if (movement === undefined || loan === undefined)
    return {
      accepted: true,
      events: decision.events,
      pledgeEvents: decision.pledgeEvents,
      next: decision.next,
      nextPledges: decision.nextPledges,
    };
  const contract = loan.terms.contract;
  const transaction = createMoneyTransfer({
    transactionId: input.transactionId,
    reason: 'bilateral-loan-repayment',
    from: economicAccount(economicSector(input.borrowerSector ?? 'agent'), contract.borrowerId),
    to: economicAccount(economicSector(input.lenderSector ?? 'agent'), contract.lenderId),
    amount: movement.amount,
  });
  return {
    accepted: true,
    events: decision.events,
    pledgeEvents: decision.pledgeEvents,
    next: decision.next,
    nextPledges: decision.nextPledges,
    transaction,
  };
}

/**
 * Run a default clause outside the due path (for example when the world already knows the borrower
 * cannot pay). The transfer list is exactly the contract's pledges.
 */
export function handlePledgeDefaultCommand(input: {
  readonly pledges: PledgeLedger;
  readonly loans: BilateralLoanLedger;
  readonly contractId: string;
  readonly at: number;
}): PledgeHandlerResult {
  const loan = input.loans.loans[input.contractId];
  if (loan === undefined) return refusePledge(`pledge:unknown-contract:${input.contractId}`);
  return decidePledgeDefault({
    ledger: input.pledges,
    contract: loan.terms.contract,
    at: input.at,
  });
}

/** The real lien port an asset's owning context uses; structurally the W1.2 `LienPort`. */
export function lienPortForPledgeLedger(ledger: PledgeLedger): LienPort {
  return createPledgeLienPort(ledger) satisfies PledgeLienPort;
}
