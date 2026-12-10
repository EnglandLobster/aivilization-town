/**
 * `public-debt-v1`: the public-debt ledger and its decisions (RFC W3 §4 D7, invariant 7).
 *
 * An issuance exists only after the constitution's procedure passed a matching resolution and only
 * inside the ceiling (outstanding principal ≤ a multiple of trailing own revenue and ≤ the absolute
 * cap, annual service ≤ its share). Subscriptions are real money paid into the treasury; outside
 * subscribers buy only at a rate the law quotes no higher than the coupon. Debt service is the first
 * call on the treasury: a due payment the treasury cannot meet is a default, which tightens spending
 * to the essential services; a default past the window brings receivership, in which the upper level
 * pays the holders and the treasury repays the upper level first, after which the town recovers.
 *
 * Decisions are pure; the fold applies what they returned.
 */
import {
  bondDueInstants,
  bondPaymentAt,
  type PublicBondTerms,
  PUBLIC_BOND_VERSION,
} from '@aivilization/credit';
import {
  PUBLIC_DEBT_VERSION,
  assertPublicDebtIssuance,
  issuanceWithinLimits,
  type PublicDebtIssuance,
  type PublicDebtReading,
  type PublicDebtStatus,
  type PublicDebtTerms,
} from './contracts';

const DAY_MS = 86_400_000;
const EPSILON = 1e-9;

/** The holder id of outside subscribers (boundary) and of the upper level in receivership. */
export const OUTSIDE_SUBSCRIBER_ID = 'outside:port';
export const UPPER_LEVEL_ID = 'outside:upper-level';

export type PublicDebtHolding = {
  readonly claimId: string;
  readonly subscriberId: string;
  readonly principal: number;
};

export type PublicDebtIssue = {
  readonly issuance: PublicDebtIssuance;
  readonly bond: PublicBondTerms;
  readonly couponPeriodDays: number;
  readonly holdings: Readonly<Record<string, PublicDebtHolding>>;
  readonly subscribed: number;
  /** How many scheduled payments have been settled (by the treasury or the upper level). */
  readonly paidCount: number;
  readonly retired: boolean;
};

export type PublicDebtLedger = {
  readonly issues: Readonly<Record<string, PublicDebtIssue>>;
  readonly status: PublicDebtStatus;
  readonly defaultedAt?: number;
  /** The issuance whose unpaid payment caused the current default. */
  readonly defaultedIssuanceId?: string;
  /** The amount the upper level advanced to holders and the treasury still owes it. */
  readonly upperLevelAdvance: number;
};

export const EMPTY_PUBLIC_DEBT_LEDGER: PublicDebtLedger = {
  issues: {},
  status: 'current',
  upperLevelAdvance: 0,
};

export type PublicDebtDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const ok = <T>(value: T): PublicDebtDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): PublicDebtDecision<T> => ({ accepted: false, reason });

/** The claim id of one subscriber's holding in one issuance. */
export function bondHoldingClaimId(issuanceId: string, subscriberId: string): string {
  return `bond:${issuanceId}:${subscriberId}`;
}

/** The committed reading the ceiling and tightening decisions read. */
export function publicDebtReading(
  ledger: PublicDebtLedger,
  trailingRevenue: number,
): PublicDebtReading {
  let outstanding = 0;
  let service = 0;
  for (const issue of Object.values(ledger.issues)) {
    if (issue.retired) continue;
    outstanding += issue.issuance.principal;
    service += issue.issuance.principal / (issue.issuance.termDays / 365);
  }
  return {
    status: ledger.status,
    outstandingPrincipal: outstanding,
    trailingRevenue,
    annualDebtService: service,
    ...(ledger.defaultedAt === undefined ? {} : { defaultedAt: ledger.defaultedAt }),
  };
}

/** True while a default or receivership restricts spending to the essential services. */
export function publicDebtTightened(ledger: PublicDebtLedger | undefined): boolean {
  return ledger?.status === 'defaulted' || ledger?.status === 'receivership';
}

/** May the treasury fund this service now? Debt service and essentials always; others when current. */
export function publicSpendingAllowed(
  ledger: PublicDebtLedger | undefined,
  service: string,
  terms: PublicDebtTerms,
): boolean {
  if (!publicDebtTightened(ledger)) return true;
  return (terms.essentialServices as readonly string[]).includes(service);
}

/** Issue under a passed resolution and inside the ceiling. */
export function decidePublicDebtIssuance(
  ledger: PublicDebtLedger,
  input: {
    readonly issuance: PublicDebtIssuance;
    readonly resolutionPassed: boolean;
    readonly resolutionMatches: boolean;
    readonly trailingRevenue: number;
    readonly terms: PublicDebtTerms;
    readonly issuerId: string;
  },
): PublicDebtDecision<PublicDebtIssue> {
  try {
    assertPublicDebtIssuance(input.issuance);
  } catch (error) {
    return no(
      error instanceof Error
        ? error.message.replace(/^invalid-public-debt-issuance:/, '')
        : 'issuance',
    );
  }
  if (ledger.issues[input.issuance.issuanceId] !== undefined) return no('duplicate-issuance');
  if (!input.resolutionPassed) return no('resolution-not-passed');
  if (!input.resolutionMatches) return no('resolution-terms-mismatch');
  if (publicDebtTightened(ledger)) return no('debt-in-default');
  const reading = publicDebtReading(ledger, input.trailingRevenue);
  if (!issuanceWithinLimits(reading, input.issuance, input.terms)) return no('above-ceiling');
  const couponPeriodDays = input.terms.couponPeriodDays ?? 30;
  return ok({
    issuance: input.issuance,
    bond: {
      version: PUBLIC_BOND_VERSION,
      bondId: input.issuance.issuanceId,
      issuerId: input.issuerId,
      faceValue: input.issuance.principal,
      couponBps: input.issuance.couponBps,
      termDays: input.issuance.termDays,
      useOfProceeds: [...input.issuance.purpose],
      ...(input.issuance.dedicatedAccountId === undefined
        ? {}
        : { dedicatedAccountId: input.issuance.dedicatedAccountId }),
      issuedAt: input.issuance.issuedAt,
    },
    couponPeriodDays,
    holdings: {},
    subscribed: 0,
    paidCount: 0,
    retired: false,
  });
}

/** A domestic or outside subscription of real money while the issue is open (before the first due). */
export function decidePublicDebtSubscription(
  ledger: PublicDebtLedger,
  input: {
    readonly issuanceId: string;
    readonly subscriberId: string;
    readonly amount: number;
    readonly payerBalance: number;
    readonly at: number;
    /** Outside subscribers: the law's quote must not exceed the coupon. */
    readonly outsideQuoteBps?: number;
  },
): PublicDebtDecision<PublicDebtHolding> {
  const issue = ledger.issues[input.issuanceId];
  if (issue === undefined) return no('unknown-issuance');
  if (issue.retired) return no('issuance-retired');
  const firstDue = bondDueInstants(issue.bond, issue.couponPeriodDays)[0]!;
  if (input.at >= firstDue) return no('subscription-closed');
  if (!(Number.isFinite(input.amount) && input.amount > 0)) return no('amount');
  if (issue.subscribed + input.amount > issue.issuance.principal + EPSILON)
    return no('above-issuance-principal');
  if (input.outsideQuoteBps !== undefined) {
    if (input.outsideQuoteBps > issue.issuance.couponBps) return no('outside-rate-above-coupon');
  } else if (input.payerBalance + EPSILON < input.amount)
    return no('subscriber-insufficient-funds');
  const claimId = bondHoldingClaimId(input.issuanceId, input.subscriberId);
  const current = issue.holdings[claimId]?.principal ?? 0;
  return ok({ claimId, subscriberId: input.subscriberId, principal: current + input.amount });
}

export type DueDebtPayment = {
  readonly issuanceId: string;
  readonly index: number;
  readonly dueAt: number;
  readonly lines: readonly {
    readonly claimId: string;
    readonly subscriberId: string;
    readonly coupon: number;
    readonly principal: number;
  }[];
  readonly total: number;
};

/** Every scheduled payment due by `now` and not settled, earliest first (then by issuance id). */
export function dueDebtPayments(ledger: PublicDebtLedger, now: number): readonly DueDebtPayment[] {
  const due: DueDebtPayment[] = [];
  for (const issuanceId of Object.keys(ledger.issues).sort()) {
    const issue = ledger.issues[issuanceId]!;
    if (issue.retired) continue;
    const instants = bondDueInstants(issue.bond, issue.couponPeriodDays);
    for (let index = issue.paidCount; index < instants.length; index += 1) {
      if (instants[index]! > now) break;
      const lines = Object.keys(issue.holdings)
        .sort()
        .map((claimId) => {
          const holding = issue.holdings[claimId]!;
          const payment = bondPaymentAt(
            issue.bond,
            issue.couponPeriodDays,
            holding.principal,
            index,
          );
          return {
            claimId,
            subscriberId: holding.subscriberId,
            coupon: payment.coupon,
            principal: payment.principal,
          };
        })
        .filter((line) => line.coupon + line.principal > 0);
      due.push({
        issuanceId,
        index,
        dueAt: instants[index]!,
        lines,
        total: lines.reduce((sum, line) => sum + line.coupon + line.principal, 0),
      });
    }
  }
  return due.sort((a, b) => a.dueAt - b.dueAt || a.issuanceId.localeCompare(b.issuanceId, 'en'));
}

export type DebtServiceStep =
  | {
      readonly kind: 'pay';
      readonly payment: DueDebtPayment;
      readonly by: 'treasury' | 'upper-level';
    }
  | { readonly kind: 'default'; readonly payment: DueDebtPayment; readonly at: number }
  | { readonly kind: 'receivership'; readonly at: number; readonly advance: number }
  | { readonly kind: 'repay-upper-level'; readonly amount: number; readonly at: number }
  | { readonly kind: 'recover'; readonly at: number };

/**
 * The debt-service settlement at `now`: pay due payments from the treasury in order; the first one
 * it cannot meet defaults (once). A default older than the window moves to receivership, where the
 * upper level pays every arrear; in receivership the treasury repays the upper level first, and the
 * town recovers once nothing is owed. Steps are returned in order; the caller commits them.
 */
export function decideDebtService(
  ledger: PublicDebtLedger,
  input: { readonly treasury: number; readonly now: number; readonly terms: PublicDebtTerms },
): readonly DebtServiceStep[] {
  const steps: DebtServiceStep[] = [];
  let treasury = input.treasury;
  let status = ledger.status;
  let defaultedAt = ledger.defaultedAt;
  let advance = ledger.upperLevelAdvance;
  const due = dueDebtPayments(ledger, input.now);
  let blocked = false;
  for (const payment of due) {
    if (!blocked && treasury + EPSILON >= payment.total) {
      treasury -= payment.total;
      steps.push({ kind: 'pay', payment, by: 'treasury' });
      continue;
    }
    if (!blocked && status !== 'defaulted' && status !== 'receivership') {
      steps.push({ kind: 'default', payment, at: payment.dueAt });
      status = 'defaulted';
      defaultedAt = payment.dueAt;
    }
    blocked = true;
  }
  const arrears = due.filter(
    (payment) => !steps.some((step) => step.kind === 'pay' && step.payment === payment),
  );
  if (
    status === 'defaulted' &&
    arrears.length > 0 &&
    defaultedAt !== undefined &&
    input.now >= defaultedAt + input.terms.receivershipAfterDays * DAY_MS
  ) {
    const at = defaultedAt + input.terms.receivershipAfterDays * DAY_MS;
    const total = arrears.reduce((sum, payment) => sum + payment.total, 0);
    steps.push({ kind: 'receivership', at, advance: total });
    status = 'receivership';
  }
  if (status === 'receivership' && arrears.length > 0) {
    // The upper level pays every arrear to the holders; the treasury now owes it the advance.
    for (const payment of arrears) steps.push({ kind: 'pay', payment, by: 'upper-level' });
    advance += arrears.reduce((sum, payment) => sum + payment.total, 0);
  }
  if (status === 'receivership' && advance > EPSILON) {
    const amount = Math.min(treasury, advance);
    if (amount > EPSILON) {
      steps.push({ kind: 'repay-upper-level', amount, at: input.now });
      advance -= amount;
      treasury -= amount;
    }
  }
  const settled = arrears.length === 0 || status === 'receivership';
  if ((status === 'defaulted' || status === 'receivership') && settled && advance <= EPSILON)
    steps.push({ kind: 'recover', at: input.now });
  return steps;
}

// --- fold ------------------------------------------------------------------------------------

export function applyPublicDebtIssue(
  ledger: PublicDebtLedger,
  issue: PublicDebtIssue,
): PublicDebtLedger {
  return { ...ledger, issues: { ...ledger.issues, [issue.issuance.issuanceId]: issue } };
}

export function applyPublicDebtHolding(
  ledger: PublicDebtLedger,
  issuanceId: string,
  holding: PublicDebtHolding,
): PublicDebtLedger {
  const issue = ledger.issues[issuanceId];
  if (issue === undefined) throw new Error(`public-debt-unknown-issuance:${issuanceId}`);
  const before = issue.holdings[holding.claimId]?.principal ?? 0;
  return applyPublicDebtIssue(ledger, {
    ...issue,
    holdings: { ...issue.holdings, [holding.claimId]: holding },
    subscribed: issue.subscribed + holding.principal - before,
  });
}

/** One scheduled payment index is settled; the last one retires the issue. */
export function applyPublicDebtPaymentIndex(
  ledger: PublicDebtLedger,
  issuanceId: string,
  index: number,
): PublicDebtLedger {
  const issue = ledger.issues[issuanceId];
  if (issue === undefined) throw new Error(`public-debt-unknown-issuance:${issuanceId}`);
  const paidCount = Math.max(issue.paidCount, index + 1);
  const last = bondDueInstants(issue.bond, issue.couponPeriodDays).length;
  return applyPublicDebtIssue(ledger, { ...issue, paidCount, retired: paidCount >= last });
}

export function applyPublicDebtStatus(
  ledger: PublicDebtLedger,
  input: {
    readonly status: PublicDebtStatus;
    readonly at: number;
    readonly issuanceId?: string;
    readonly advanceDelta?: number;
  },
): PublicDebtLedger {
  const advance = Math.max(0, ledger.upperLevelAdvance + (input.advanceDelta ?? 0));
  if (input.status === 'defaulted')
    return {
      ...ledger,
      status: 'defaulted',
      defaultedAt: input.at,
      ...(input.issuanceId === undefined ? {} : { defaultedIssuanceId: input.issuanceId }),
      upperLevelAdvance: advance,
    };
  if (input.status === 'recovered') {
    const { defaultedAt: _at, defaultedIssuanceId: _id, ...rest } = ledger;
    void _at;
    void _id;
    return { ...rest, status: 'recovered', upperLevelAdvance: advance };
  }
  return { ...ledger, status: input.status, upperLevelAdvance: advance };
}

/** The version this ledger folds facts for. */
export const PUBLIC_DEBT_LEDGER_VERSION = PUBLIC_DEBT_VERSION;
