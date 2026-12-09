/**
 * The `secured-credit-v1` bilateral loan aggregate (W1 Track C): two named parties, a principal that
 * moves only from the lender's existing balance, an agreed due schedule and a default clause that
 * transfers only the assets the contract pledged.
 *
 * The aggregate reuses the shared agreement kernel (`DueSchedule`, `ExactRevisionConsent`,
 * `AgreementBreachFact`) so a due date and a breach mean the same thing here as in a lease. It does
 * not move money: a balanced `AccountingTransaction` belongs to the application layer because
 * `credit` may not import `@aivilization/economy` (AGENTS.md §5).
 *
 * No I/O, no wall clock, no randomness.
 */
import {
  SECURED_CREDIT_VERSION,
  assertBilateralLoanContract,
  type BilateralLoanContract,
} from '../securedCredit';
import {
  applyPledgeEvent,
  bindContractPledges,
  decidePledgeDefault,
  decidePledgeSecurity,
  decideReleasePledge,
  releaseContractBindings,
  type PledgeEvent,
  type PledgeLedger,
} from './pledgeRegister';

/** How often a loan movement falls due; mirrors the shared agreement kernel's closed set. */
export const BILATERAL_LOAN_CADENCES = ['one-off', 'daily', 'monthly', 'on-event'] as const;
export type BilateralLoanCadence = (typeof BILATERAL_LOAN_CADENCES)[number];

/** The closed set of reasons a loan clause records; the same meanings as the agreement kernel. */
export const BILATERAL_LOAN_STOP_REASONS = [
  'out-of-stock',
  'price-above-limit',
  'seller-closed',
  'budget-exhausted',
  'qualification-missing',
  'tool-missing',
  'expired',
  'cancelled',
  'breached',
] as const;
export type BilateralLoanStopReason = (typeof BILATERAL_LOAN_STOP_REASONS)[number];

/**
 * The shared due clause, mirrored here because `credit` may not import `authority`
 * (WORKSPACE_LAYERS). The world handler validates the resident's clause against the authority
 * kernel before it reaches this aggregate, so both sides still mean exactly one thing.
 */
export type BilateralLoanDueSchedule = {
  readonly version: 'due-schedule-v1';
  readonly cadence: BilateralLoanCadence;
  readonly firstDueAt: number;
  readonly graceMs: number;
};

/** The exact revision consent, mirrored for the same dependency direction. */
export type BilateralLoanConsent = {
  readonly version: 'exact-revision-consent-v1';
  readonly agreementId: string;
  readonly revision: number;
  readonly partyIds: readonly string[];
  readonly consentedAt: readonly number[];
};

/** A breach fact, mirrored for the same dependency direction. */
export type BilateralLoanBreachFact = {
  readonly version: 'agreement-breach-fact-v1';
  readonly agreementId: string;
  readonly revision: number;
  readonly partyId: string;
  readonly reason: BilateralLoanStopReason;
  readonly at: number;
  readonly amount?: number;
};

/** The mechanism's town-wide calibration. `yearMs` turns an annualised rate into elapsed interest. */
export type BilateralLoanPolicy = {
  readonly version: typeof SECURED_CREDIT_VERSION;
  /** Maximum loan-to-value in basis points for a secured loan. */
  readonly maxLtvBps: number;
  readonly minPledgeValue: number;
  /** Simulation milliseconds in the rate's year; a calibration, not a content value. */
  readonly yearMs: number;
};

/** A loan contract plus the shared agreement clauses it runs under. */
export type BilateralLoanTerms = {
  readonly version: typeof SECURED_CREDIT_VERSION;
  readonly contract: BilateralLoanContract;
  readonly due: BilateralLoanDueSchedule;
  readonly consent: BilateralLoanConsent;
};

export type BilateralLoanStatus = 'active' | 'repaid' | 'defaulted';

/** One loan as the ledger holds it; the contract is immutable and the counters are facts. */
export type BilateralLoanRecord = {
  readonly terms: BilateralLoanTerms;
  readonly status: BilateralLoanStatus;
  readonly principalOutstanding: number;
  /** Interest charged at due moments but not yet paid. */
  readonly accruedInterest: number;
  readonly interestPaid: number;
  readonly principalPaid: number;
  readonly missedMovements: number;
  readonly lastSettledAt: number;
  readonly issuedAt: number;
};

/** One repayment, as a replayable fact. */
export type BilateralLoanPaymentFact = {
  readonly contractId: string;
  readonly at: number;
  readonly amount: number;
  readonly interestPaid: number;
  readonly principalPaid: number;
  readonly status: BilateralLoanStatus;
};

/** The loan state a commit applies to. */
export type BilateralLoanLedger = {
  readonly loans: Readonly<Record<string, BilateralLoanRecord>>;
  readonly breaches: readonly BilateralLoanBreachFact[];
  readonly payments: readonly BilateralLoanPaymentFact[];
};

/** A loan fact a handler can commit without re-deciding anything. */
export type BilateralLoanEvent =
  | { readonly type: 'BilateralLoanIssued'; readonly loan: BilateralLoanRecord }
  | {
      readonly type: 'BilateralLoanPaid';
      readonly contractId: string;
      readonly at: number;
      readonly amount: number;
      readonly interestPaid: number;
      readonly principalPaid: number;
      readonly status: BilateralLoanStatus;
      readonly releasedPledgeIds: readonly string[];
    }
  | {
      readonly type: 'BilateralLoanBreached';
      readonly contractId: string;
      readonly breach: BilateralLoanBreachFact;
      readonly missedMovements: number;
      /** Interest charged at this due instant and still unpaid, so replay folds the same state. */
      readonly accruedInterest: number;
    }
  | {
      readonly type: 'BilateralLoanDefaulted';
      readonly contractId: string;
      readonly at: number;
      readonly missedMovements: number;
      readonly transfers: readonly {
        readonly pledgeId: string;
        readonly assetId: string;
        readonly fromId: string;
        readonly toId: string;
      }[];
    };

/** The one money movement the application layer must book, if any. */
export type BilateralLoanMoneyMovement = {
  readonly direction: 'lender-to-borrower' | 'borrower-to-lender';
  readonly kind: 'principal' | 'repayment';
  readonly amount: number;
};

export type BilateralLoanAcceptance = {
  readonly accepted: true;
  readonly events: readonly BilateralLoanEvent[];
  readonly pledgeEvents: readonly PledgeEvent[];
  readonly next: BilateralLoanLedger;
  readonly nextPledges: PledgeLedger;
  readonly money?: BilateralLoanMoneyMovement;
};

export type BilateralLoanRefusal = { readonly accepted: false; readonly reason: string };

export type BilateralLoanDecision = BilateralLoanAcceptance | BilateralLoanRefusal;

/** The cadence step in simulation milliseconds, shared by every agreement. */
export const AGREEMENT_CADENCE_MS = {
  'one-off': undefined,
  daily: 86_400_000,
  monthly: 30 * 86_400_000,
  'on-event': undefined,
} as const satisfies Readonly<Record<BilateralLoanCadence, number | undefined>>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const refuse = (reason: string): BilateralLoanRefusal => ({ accepted: false, reason });

const invalid = (error: unknown): BilateralLoanRefusal =>
  refuse(`invalid:${error instanceof Error ? error.message : String(error)}`);

/** The empty loan book. */
export function createBilateralLoanLedger(): BilateralLoanLedger {
  return { loans: {}, breaches: [], payments: [] };
}

/** Throws `invalid-bilateral-loan-policy:<detail>`. */
export function assertBilateralLoanPolicy(policy: BilateralLoanPolicy): void {
  if (!isRecord(policy)) throw new Error('invalid-bilateral-loan-policy:shape');
  if (policy.version !== SECURED_CREDIT_VERSION)
    throw new Error(`invalid-bilateral-loan-policy:version:${String(policy.version)}`);
  if (!Number.isSafeInteger(policy.maxLtvBps) || policy.maxLtvBps < 0 || policy.maxLtvBps > 10_000)
    throw new Error('invalid-bilateral-loan-policy:ltv');
  if (!isNonNegative(policy.minPledgeValue))
    throw new Error('invalid-bilateral-loan-policy:min-value');
  if (!Number.isSafeInteger(policy.yearMs) || policy.yearMs < 1)
    throw new Error('invalid-bilateral-loan-policy:year');
}

/** Throws `invalid-bilateral-loan-due:<detail>`. */
export function assertBilateralLoanDueSchedule(due: BilateralLoanDueSchedule): void {
  if (!isRecord(due)) throw new Error('invalid-bilateral-loan-due:shape');
  if (due.version !== 'due-schedule-v1')
    throw new Error(`invalid-bilateral-loan-due:version:${String(due.version)}`);
  if (!(BILATERAL_LOAN_CADENCES as readonly unknown[]).includes(due.cadence))
    throw new Error(`invalid-bilateral-loan-due:cadence:${String(due.cadence)}`);
  if (!isTime(due.firstDueAt)) throw new Error('invalid-bilateral-loan-due:first-due-at');
  if (!isTime(due.graceMs)) throw new Error('invalid-bilateral-loan-due:grace');
}

/** Throws `invalid-bilateral-loan-consent:<detail>`. */
export function assertBilateralLoanConsent(consent: BilateralLoanConsent): void {
  if (!isRecord(consent)) throw new Error('invalid-bilateral-loan-consent:shape');
  if (consent.version !== 'exact-revision-consent-v1')
    throw new Error(`invalid-bilateral-loan-consent:version:${String(consent.version)}`);
  if (typeof consent.agreementId !== 'string' || consent.agreementId.trim() === '')
    throw new Error('invalid-bilateral-loan-consent:agreement');
  if (!Number.isSafeInteger(consent.revision) || consent.revision < 1)
    throw new Error('invalid-bilateral-loan-consent:revision');
  if (!Array.isArray(consent.partyIds) || consent.partyIds.length === 0)
    throw new Error('invalid-bilateral-loan-consent:parties');
  if (new Set(consent.partyIds).size !== consent.partyIds.length)
    throw new Error('invalid-bilateral-loan-consent:duplicate-party');
  if (!consent.partyIds.every((party) => typeof party === 'string' && party.trim() !== ''))
    throw new Error('invalid-bilateral-loan-consent:party');
  if (!Array.isArray(consent.consentedAt) || consent.consentedAt.length !== consent.partyIds.length)
    throw new Error('invalid-bilateral-loan-consent:consent-times');
  if (!consent.consentedAt.every(isTime))
    throw new Error('invalid-bilateral-loan-consent:consent-time');
}

/** Throws `invalid-bilateral-loan-breach:<detail>`. */
export function assertBilateralLoanBreachFact(breach: BilateralLoanBreachFact): void {
  if (!isRecord(breach)) throw new Error('invalid-bilateral-loan-breach:shape');
  if (breach.version !== 'agreement-breach-fact-v1')
    throw new Error(`invalid-bilateral-loan-breach:version:${String(breach.version)}`);
  if (typeof breach.agreementId !== 'string' || breach.agreementId.trim() === '')
    throw new Error('invalid-bilateral-loan-breach:agreement');
  if (!Number.isSafeInteger(breach.revision) || breach.revision < 1)
    throw new Error('invalid-bilateral-loan-breach:revision');
  if (typeof breach.partyId !== 'string' || breach.partyId.trim() === '')
    throw new Error('invalid-bilateral-loan-breach:party');
  if (!(BILATERAL_LOAN_STOP_REASONS as readonly unknown[]).includes(breach.reason))
    throw new Error(`invalid-bilateral-loan-breach:reason:${String(breach.reason)}`);
  if (!isTime(breach.at)) throw new Error('invalid-bilateral-loan-breach:at');
  if (breach.amount !== undefined && (!Number.isFinite(breach.amount) || breach.amount < 0))
    throw new Error('invalid-bilateral-loan-breach:amount');
}

/** Throws `invalid-bilateral-loan-terms:<detail>`. */
export function assertBilateralLoanTerms(terms: BilateralLoanTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-bilateral-loan-terms:shape');
  if (terms.version !== SECURED_CREDIT_VERSION)
    throw new Error(`invalid-bilateral-loan-terms:version:${String(terms.version)}`);
  assertBilateralLoanContract(terms.contract);
  assertBilateralLoanDueSchedule(terms.due);
  assertBilateralLoanConsent(terms.consent);
  if (terms.consent.agreementId !== terms.contract.contractId)
    throw new Error('invalid-bilateral-loan-terms:consent-agreement');
  const parties = new Set(terms.consent.partyIds);
  if (!parties.has(terms.contract.lenderId) || !parties.has(terms.contract.borrowerId))
    throw new Error('invalid-bilateral-loan-terms:consent-parties');
  if (terms.due.cadence !== 'on-event' && terms.due.firstDueAt > terms.contract.dueAt)
    throw new Error('invalid-bilateral-loan-terms:first-due-after-maturity');
}

/** True when `at` is exactly one of the loan's due instants. Every boundary is checked. */
export function loanDueAt(due: BilateralLoanDueSchedule, at: number): boolean {
  const start = due.firstDueAt;
  if (at < start) return false;
  const step = AGREEMENT_CADENCE_MS[due.cadence];
  if (step === undefined) return due.cadence === 'one-off' && at === start;
  return (at - start) % step === 0;
}

/** Simple interest on the outstanding principal over one interval, in money units. */
export function interestBetween(input: {
  readonly principal: number;
  readonly interestRateBps: number;
  readonly from: number;
  readonly to: number;
  readonly yearMs: number;
}): number {
  if (input.to <= input.from) return 0;
  return (
    input.principal * (input.interestRateBps / 10_000) * ((input.to - input.from) / input.yearMs)
  );
}

/**
 * Issue a bilateral loan. The principal must be covered by the lender's existing balance; the
 * contract's pledges must be active, belong to the borrower and respect the LTV and value floors.
 */
export function decideIssueBilateralLoan(input: {
  readonly ledger: BilateralLoanLedger;
  readonly pledges: PledgeLedger;
  readonly terms: BilateralLoanTerms;
  readonly policy: BilateralLoanPolicy;
  readonly lenderBalance: number;
  readonly at: number;
}): BilateralLoanDecision {
  try {
    assertBilateralLoanTerms(input.terms);
    assertBilateralLoanPolicy(input.policy);
  } catch (error) {
    return invalid(error);
  }
  const contract = input.terms.contract;
  if (!isTime(input.at)) return refuse('bilateral-loan:invalid-time');
  if (input.ledger.loans[contract.contractId] !== undefined)
    return refuse(`bilateral-loan:duplicate:${contract.contractId}`);
  if (input.at >= contract.dueAt) return refuse('bilateral-loan:already-matured');
  if (!isNonNegative(input.lenderBalance)) return refuse('bilateral-loan:invalid-lender-balance');
  if (input.lenderBalance < contract.principal)
    return refuse('bilateral-loan:insufficient-lender-balance');
  if (input.terms.consent.consentedAt.some((time) => time > input.at))
    return refuse('bilateral-loan:consent-in-future');
  const security = decidePledgeSecurity({
    pledges: input.pledges,
    contract,
    policy: input.policy,
  });
  if (!security.accepted) return refuse(security.reason);
  const bound = bindContractPledges({
    ledger: input.pledges,
    contractId: contract.contractId,
    pledgeIds: contract.pledgeIds,
  });
  if (!bound.ok) return refuse(bound.reason);
  const record: BilateralLoanRecord = {
    terms: structuredClone(input.terms),
    status: 'active',
    principalOutstanding: contract.principal,
    accruedInterest: 0,
    interestPaid: 0,
    principalPaid: 0,
    missedMovements: 0,
    lastSettledAt: input.at,
    issuedAt: input.at,
  };
  const event: BilateralLoanEvent = { type: 'BilateralLoanIssued', loan: record };
  return {
    accepted: true,
    events: [event],
    pledgeEvents: [],
    next: applyBilateralLoanEvent(input.ledger, event),
    nextPledges: bound.next,
    money: {
      direction: 'lender-to-borrower',
      kind: 'principal',
      amount: contract.principal,
    },
  };
}

function stillActive(
  ledger: BilateralLoanLedger,
  contractId: string,
): BilateralLoanRecord | BilateralLoanRefusal {
  const loan = ledger.loans[contractId];
  if (loan === undefined) return refuse(`bilateral-loan:unknown:${contractId}`);
  if (loan.status !== 'active') return refuse(`bilateral-loan:not-active:${contractId}`);
  return loan;
}

const isRefusal = (
  value: BilateralLoanRecord | BilateralLoanRefusal,
): value is BilateralLoanRefusal => 'accepted' in value && value.accepted === false;

function releaseContractPledges(
  pledges: PledgeLedger,
  contract: BilateralLoanContract,
  at: number,
):
  | { readonly ok: true; readonly next: PledgeLedger; readonly events: readonly PledgeEvent[] }
  | { readonly ok: false; readonly reason: string } {
  let next = pledges;
  const events: PledgeEvent[] = [];
  for (const pledgeId of contract.pledgeIds) {
    const pledge = next.pledges[pledgeId];
    if (pledge === undefined || pledge.status !== 'active') continue;
    const released = decideReleasePledge({
      ledger: next,
      pledgeId,
      at,
      reason: 'repaid',
      contractId: contract.contractId,
    });
    if (!released.accepted) return { ok: false, reason: released.reason };
    next = released.next;
    events.push(...released.events);
  }
  return { ok: true, next, events };
}

/**
 * Settle one due instant. With enough balance the interest plus any principal due at maturity is
 * paid in one movement; otherwise the loan records an honest breach fact and, after the contract's
 * consecutive misses, defaults and transfers exactly the pledged assets.
 */
export function decideBilateralLoanDue(input: {
  readonly ledger: BilateralLoanLedger;
  readonly pledges: PledgeLedger;
  readonly contractId: string;
  readonly at: number;
  readonly payerBalance: number;
  readonly policy: BilateralLoanPolicy;
}): BilateralLoanDecision {
  try {
    assertBilateralLoanPolicy(input.policy);
  } catch (error) {
    return invalid(error);
  }
  const loan = stillActive(input.ledger, input.contractId);
  if (isRefusal(loan)) return loan;
  const terms = loan.terms;
  if (!isTime(input.at)) return refuse('bilateral-loan:invalid-time');
  if (input.at < loan.lastSettledAt) return refuse('bilateral-loan:time-regression');
  if (!loanDueAt(terms.due, input.at)) return refuse('bilateral-loan:not-due');
  if (!isNonNegative(input.payerBalance)) return refuse('bilateral-loan:invalid-payer-balance');
  const interest =
    loan.accruedInterest +
    interestBetween({
      principal: loan.principalOutstanding,
      interestRateBps: terms.contract.interestRateBps,
      from: loan.lastSettledAt,
      to: input.at,
      yearMs: input.policy.yearMs,
    });
  const principalDue = input.at >= terms.contract.dueAt ? loan.principalOutstanding : 0;
  const amountDue = interest + principalDue;
  if (amountDue <= 0) return refuse('bilateral-loan:nothing-due');
  if (input.payerBalance < amountDue) {
    const missedMovements = loan.missedMovements + 1;
    const breach: BilateralLoanBreachFact = {
      version: 'agreement-breach-fact-v1',
      agreementId: terms.contract.contractId,
      revision: terms.consent.revision,
      partyId: terms.contract.borrowerId,
      reason: 'breached',
      at: input.at,
      amount: amountDue,
    };
    try {
      assertBilateralLoanBreachFact(breach);
    } catch (error) {
      return invalid(error);
    }
    let next: BilateralLoanLedger = {
      ...input.ledger,
      loans: {
        ...input.ledger.loans,
        [input.contractId]: {
          ...loan,
          accruedInterest: interest,
          lastSettledAt: input.at,
          missedMovements,
        },
      },
      breaches: [...input.ledger.breaches, breach],
    };
    const events: BilateralLoanEvent[] = [
      {
        type: 'BilateralLoanBreached',
        contractId: input.contractId,
        breach,
        missedMovements,
        accruedInterest: interest,
      },
    ];
    let nextPledges = input.pledges;
    const pledgeEvents: PledgeEvent[] = [];
    if (missedMovements >= terms.contract.defaultAfterMissed) {
      const defaulted = decidePledgeDefault({
        ledger: input.pledges,
        contract: terms.contract,
        at: input.at,
      });
      if (!defaulted.accepted) return defaulted;
      nextPledges = defaulted.next;
      pledgeEvents.push(...defaulted.events);
      const transfers = defaulted.events.map((event) =>
        event.type === 'PledgeDefaultTransferred'
          ? {
              pledgeId: event.transfer.pledgeId,
              assetId: event.transfer.assetId,
              fromId: event.transfer.fromId,
              toId: event.transfer.toId,
            }
          : {
              pledgeId: '',
              assetId: '',
              fromId: '',
              toId: '',
            },
      );
      events.push({
        type: 'BilateralLoanDefaulted',
        contractId: input.contractId,
        at: input.at,
        missedMovements,
        transfers,
      });
      next = {
        ...next,
        loans: {
          ...next.loans,
          [input.contractId]: { ...next.loans[input.contractId]!, status: 'defaulted' },
        },
      };
    }
    return {
      accepted: true,
      events,
      pledgeEvents,
      next,
      nextPledges,
    };
  }
  const interestPaid = interest;
  const principalPaid = principalDue;
  const status: BilateralLoanStatus =
    loan.principalOutstanding - principalPaid === 0 ? 'repaid' : 'active';
  const released =
    status === 'repaid'
      ? releaseContractPledges(input.pledges, terms.contract, input.at)
      : undefined;
  if (released !== undefined && !released.ok) return refuse(released.reason);
  const event: BilateralLoanEvent = {
    type: 'BilateralLoanPaid',
    contractId: input.contractId,
    at: input.at,
    amount: amountDue,
    interestPaid,
    principalPaid,
    status,
    releasedPledgeIds: released?.ok ? terms.contract.pledgeIds : [],
  };
  const nextLoan: BilateralLoanRecord = {
    ...loan,
    status,
    principalOutstanding: loan.principalOutstanding - principalPaid,
    accruedInterest: 0,
    interestPaid: loan.interestPaid + interestPaid,
    principalPaid: loan.principalPaid + principalPaid,
    missedMovements: 0,
    lastSettledAt: input.at,
  };
  return {
    accepted: true,
    events: [event],
    pledgeEvents: released?.ok ? released.events : [],
    next: applyBilateralLoanEvent(input.ledger, event, nextLoan),
    nextPledges: released?.ok ? released.next : input.pledges,
    money: { direction: 'borrower-to-lender', kind: 'repayment', amount: amountDue },
  };
}

/**
 * Repay early or partially. The payment applies interest-first, then principal; paying the whole
 * outstanding balance closes the contract and releases its liens in the same commit.
 */
export function decideBilateralLoanRepay(input: {
  readonly ledger: BilateralLoanLedger;
  readonly pledges: PledgeLedger;
  readonly contractId: string;
  readonly at: number;
  readonly amount: number;
  readonly payerBalance: number;
  readonly policy: BilateralLoanPolicy;
}): BilateralLoanDecision {
  try {
    assertBilateralLoanPolicy(input.policy);
  } catch (error) {
    return invalid(error);
  }
  const loan = stillActive(input.ledger, input.contractId);
  if (isRefusal(loan)) return loan;
  if (!isTime(input.at)) return refuse('bilateral-loan:invalid-time');
  if (input.at < loan.lastSettledAt) return refuse('bilateral-loan:time-regression');
  if (!isPositive(input.amount)) return refuse('bilateral-loan:invalid-amount');
  if (!isNonNegative(input.payerBalance)) return refuse('bilateral-loan:invalid-payer-balance');
  if (input.payerBalance < input.amount) return refuse('bilateral-loan:insufficient-payer-balance');
  const interest =
    loan.accruedInterest +
    interestBetween({
      principal: loan.principalOutstanding,
      interestRateBps: loan.terms.contract.interestRateBps,
      from: loan.lastSettledAt,
      to: input.at,
      yearMs: input.policy.yearMs,
    });
  const outstanding = interest + loan.principalOutstanding;
  const paid = Math.min(input.amount, outstanding);
  if (paid <= 0) return refuse('bilateral-loan:nothing-due');
  const interestPaid = Math.min(paid, interest);
  const principalPaid = Math.min(paid - interestPaid, loan.principalOutstanding);
  const status: BilateralLoanStatus =
    loan.principalOutstanding - principalPaid === 0 && interest - interestPaid <= 1e-9
      ? 'repaid'
      : 'active';
  const released =
    status === 'repaid'
      ? releaseContractPledges(input.pledges, loan.terms.contract, input.at)
      : undefined;
  if (released !== undefined && !released.ok) return refuse(released.reason);
  const event: BilateralLoanEvent = {
    type: 'BilateralLoanPaid',
    contractId: input.contractId,
    at: input.at,
    amount: paid,
    interestPaid,
    principalPaid,
    status,
    releasedPledgeIds: released?.ok ? loan.terms.contract.pledgeIds : [],
  };
  const nextLoan: BilateralLoanRecord = {
    ...loan,
    status,
    principalOutstanding: loan.principalOutstanding - principalPaid,
    accruedInterest: interest - interestPaid,
    interestPaid: loan.interestPaid + interestPaid,
    principalPaid: loan.principalPaid + principalPaid,
    missedMovements: 0,
    lastSettledAt: input.at,
  };
  return {
    accepted: true,
    events: [event],
    pledgeEvents: released?.ok ? released.events : [],
    next: applyBilateralLoanEvent(input.ledger, event, nextLoan),
    nextPledges: released?.ok ? released.next : input.pledges,
    money: { direction: 'borrower-to-lender', kind: 'repayment', amount: paid },
  };
}

/**
 * Apply one loan fact. A `nextLoan` override is used by the decision functions, which already
 * computed the exact counters; replay passes no override and the applier derives the record from
 * the event.
 */
export function applyBilateralLoanEvent(
  ledger: BilateralLoanLedger,
  event: BilateralLoanEvent,
  nextLoan?: BilateralLoanRecord,
): BilateralLoanLedger {
  if (event.type === 'BilateralLoanIssued') {
    try {
      assertBilateralLoanTerms(event.loan.terms);
    } catch (error) {
      throw new Error(
        `invalid-bilateral-loan-event:${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const contractId = event.loan.terms.contract.contractId;
    if (ledger.loans[contractId] !== undefined)
      throw new Error(`invalid-bilateral-loan-event:duplicate:${contractId}`);
    return {
      ...ledger,
      loans: { ...ledger.loans, [contractId]: structuredClone(event.loan) },
    };
  }
  if (event.type === 'BilateralLoanPaid') {
    const current = ledger.loans[event.contractId];
    if (current === undefined)
      throw new Error(`invalid-bilateral-loan-event:unknown:${event.contractId}`);
    if (current.status !== 'active')
      throw new Error(`invalid-bilateral-loan-event:not-active:${event.contractId}`);
    if (
      !isPositive(event.amount) ||
      !isNonNegative(event.interestPaid) ||
      !isNonNegative(event.principalPaid) ||
      Math.abs(event.interestPaid + event.principalPaid - event.amount) > 1e-9
    )
      throw new Error('invalid-bilateral-loan-event:payment-split');
    if (event.principalPaid > current.principalOutstanding + 1e-9)
      throw new Error('invalid-bilateral-loan-event:principal-overpay');
    const updated: BilateralLoanRecord = {
      ...current,
      status: event.status,
      principalOutstanding: current.principalOutstanding - event.principalPaid,
      accruedInterest: Math.max(0, current.accruedInterest - event.interestPaid),
      interestPaid: current.interestPaid + event.interestPaid,
      principalPaid: current.principalPaid + event.principalPaid,
      lastSettledAt: event.at,
    };
    if (event.status === 'repaid' && updated.principalOutstanding > 1e-9)
      throw new Error('invalid-bilateral-loan-event:repaid-with-principal');
    if (event.status === 'repaid' && updated.accruedInterest > 1e-9)
      throw new Error('invalid-bilateral-loan-event:repaid-with-interest');
    return {
      ...ledger,
      loans: { ...ledger.loans, [event.contractId]: nextLoan ?? updated },
      payments: [
        ...ledger.payments,
        {
          contractId: event.contractId,
          at: event.at,
          amount: event.amount,
          interestPaid: event.interestPaid,
          principalPaid: event.principalPaid,
          status: event.status,
        },
      ],
    };
  }
  if (event.type === 'BilateralLoanBreached') {
    const current = ledger.loans[event.contractId];
    if (current === undefined)
      throw new Error(`invalid-bilateral-loan-event:unknown:${event.contractId}`);
    if (current.status !== 'active')
      throw new Error(`invalid-bilateral-loan-event:not-active:${event.contractId}`);
    try {
      assertBilateralLoanBreachFact(event.breach);
    } catch (error) {
      throw new Error(
        `invalid-bilateral-loan-event:${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (event.breach.agreementId !== event.contractId)
      throw new Error('invalid-bilateral-loan-event:breach-contract');
    if (
      !Number.isSafeInteger(event.missedMovements) ||
      event.missedMovements !== current.missedMovements + 1
    )
      throw new Error('invalid-bilateral-loan-event:missed-count');
    if (!isNonNegative(event.accruedInterest))
      throw new Error('invalid-bilateral-loan-event:breach-interest');
    return {
      ...ledger,
      loans: {
        ...ledger.loans,
        [event.contractId]: {
          ...current,
          missedMovements: event.missedMovements,
          accruedInterest: event.accruedInterest,
          lastSettledAt: event.breach.at,
        },
      },
      breaches: [...ledger.breaches, structuredClone(event.breach)],
    };
  }
  const current = ledger.loans[event.contractId];
  if (current === undefined)
    throw new Error(`invalid-bilateral-loan-event:unknown:${event.contractId}`);
  if (current.status !== 'active')
    throw new Error(`invalid-bilateral-loan-event:not-active:${event.contractId}`);
  if (
    !Number.isSafeInteger(event.missedMovements) ||
    event.missedMovements < current.missedMovements
  )
    throw new Error('invalid-bilateral-loan-event:missed-count');
  return {
    ...ledger,
    loans: {
      ...ledger.loans,
      [event.contractId]: {
        ...current,
        status: 'defaulted',
        missedMovements: event.missedMovements,
      },
    },
  };
}

/** True when the event is one of this aggregate's facts. */
export function isBilateralLoanEvent(event: {
  readonly type: string;
}): event is BilateralLoanEvent {
  return (
    event.type === 'BilateralLoanIssued' ||
    event.type === 'BilateralLoanPaid' ||
    event.type === 'BilateralLoanBreached' ||
    event.type === 'BilateralLoanDefaulted'
  );
}

/** Fold every pledge event a loan decision returned, in order. */
export function applyPledgeEvents(
  ledger: PledgeLedger,
  events: readonly PledgeEvent[],
): PledgeLedger {
  return events.reduce(applyPledgeEvent, ledger);
}

/**
 * Restore the pledge↔contract binding a loan fact establishes or ends. Replaying loan events
 * therefore yields the same binding relations the decisions created, without a second ledger.
 */
export function applyBilateralLoanPledgeBindings(
  ledger: PledgeLedger,
  event: BilateralLoanEvent,
): PledgeLedger {
  if (event.type === 'BilateralLoanIssued') {
    const bound = bindContractPledges({
      ledger,
      contractId: event.loan.terms.contract.contractId,
      pledgeIds: event.loan.terms.contract.pledgeIds,
    });
    if (!bound.ok) throw new Error(`invalid-bilateral-loan-binding:${bound.reason}`);
    return bound.next;
  }
  if (event.type === 'BilateralLoanPaid' && event.status === 'repaid')
    return releaseContractBindings(ledger, event.contractId);
  if (event.type === 'BilateralLoanDefaulted')
    return releaseContractBindings(ledger, event.contractId);
  return ledger;
}
