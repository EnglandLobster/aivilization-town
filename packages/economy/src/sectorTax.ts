import {
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from './accounting';

// --- from sectorTax.ts ---
/**
 * `sector-tax-v1` contract (W1.1): an industry tag maps to a rate and a threshold. Only collection
 * is in W1; negative rates and subsidies are refused (RFC §4 D13). The rate is a public parameter a
 * town may change; the closed set and the non-negative check stay here.
 *
 * Contract only: the tax base and the collection handler belong to a later track.
 */

export const SECTOR_TAX_VERSION = 'sector-tax-v1' as const;
export type SectorTaxVersion = typeof SECTOR_TAX_VERSION;

/** One tax line: an industry tag, a rate in basis points, and an exempt threshold. */
export type SectorTaxItem = {
  readonly industryTag: string;
  /** Rate in basis points: 100 = 1%. Non-negative in W1. */
  readonly rateBps: number;
  /** Amount below which no tax is due. */
  readonly threshold: number;
};

export type SectorTaxSchedule = {
  readonly version: SectorTaxVersion;
  readonly currency: string;
  readonly items: readonly SectorTaxItem[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-sector-tax:<detail>`; a negative rate is specifically refused. */
export function assertSectorTaxItem(item: SectorTaxItem): void {
  if (!isRecord(item)) throw new Error('invalid-sector-tax:shape');
  if (!isName(item.industryTag)) throw new Error('invalid-sector-tax:tag');
  if (!Number.isSafeInteger(item.rateBps) || item.rateBps < 0)
    throw new Error('invalid-sector-tax:negative-rate');
  if (item.rateBps > 10_000) throw new Error('invalid-sector-tax:rate-range');
  if (typeof item.threshold !== 'number' || !Number.isFinite(item.threshold) || item.threshold < 0)
    throw new Error('invalid-sector-tax:threshold');
}

/** Throws `invalid-sector-taxes:<detail>`. */
export function assertSectorTaxSchedule(schedule: SectorTaxSchedule): void {
  if (!isRecord(schedule)) throw new Error('invalid-sector-taxes:shape');
  if (schedule.version !== SECTOR_TAX_VERSION)
    throw new Error(`invalid-sector-taxes:version:${String(schedule.version)}`);
  if (!isName(schedule.currency)) throw new Error('invalid-sector-taxes:currency');
  if (!isArrayOf<SectorTaxItem>(schedule.items)) throw new Error('invalid-sector-taxes:items');
  const tags = new Set<string>();
  for (const item of schedule.items) {
    try {
      assertSectorTaxItem(item);
    } catch (error) {
      throw new Error(
        `invalid-sector-taxes:${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (tags.has(item.industryTag))
      throw new Error(`invalid-sector-taxes:duplicate-tag:${item.industryTag}`);
    tags.add(item.industryTag);
  }
}

/** The tax due on `base` under one line, or zero at or below the threshold. */
export function sectorTaxDue(item: SectorTaxItem, base: number): number {
  if (base <= item.threshold) return 0;
  return ((base - item.threshold) * item.rateBps) / 10_000;
}

// --- from sectorTaxV1.ts ---
/**
 * `sector-tax-v1` mechanism (W1 Track E): a process or a good carries an industry tag from the
 * town definition; the public schedule maps that tag to a basis-point rate and an exempt
 * threshold. W1 only collects — a negative rate is a subsidy and is refused (RFC §4 D13).
 *
 * This file computes the assessment; the application layer turns it into a balanced
 * `AccountingTransaction` from the payer's own account (agent or enterprise) to the treasury.
 * The tag and the base are arguments, never content names in code.
 */

/** The tax base a W1 assessment can come from: a finished process or a sold good. */
export type SectorTaxSubjectKind = 'process' | 'good';

export type SectorTaxSubject = {
  readonly kind: SectorTaxSubjectKind;
  readonly id: string;
  readonly industryTag: string;
  /** Gross proceeds or output value the line applies to. */
  readonly base: number;
};

export type SectorTaxAssessment = {
  readonly version: 'sector-tax-v1';
  readonly subjectKind: SectorTaxSubjectKind;
  readonly subjectId: string;
  readonly industryTag: string;
  readonly base: number;
  readonly threshold: number;
  readonly rateBps: number;
  readonly amount: number;
};

export type SectorTaxDecision =
  | { readonly status: 'accepted'; readonly assessment: SectorTaxAssessment }
  | { readonly status: 'rejected'; readonly reason: string };

/** The schedule line for one tag, or undefined when the tag has no line (no tax is due). */
export function sectorTaxLineForTag(
  schedule: SectorTaxSchedule,
  industryTag: string,
): SectorTaxSchedule['items'][number] | undefined {
  return schedule.items.find((item) => item.industryTag === industryTag);
}

/**
 * Assess one process or good. A tag with no line is untaxed rather than an error: a town may tax
 * only some industries, and an unlisted industry simply pays nothing. A negative base or a
 * negative rate is refused, never silently clamped.
 */
export function assessSectorTax(input: {
  readonly schedule: SectorTaxSchedule;
  readonly subject: SectorTaxSubject;
}): SectorTaxDecision {
  if (!Number.isFinite(input.subject.base) || input.subject.base < 0)
    return { status: 'rejected', reason: 'sector-tax:negative-base' };
  if (input.subject.industryTag.trim() === '')
    return { status: 'rejected', reason: 'sector-tax:missing-tag' };
  const line = sectorTaxLineForTag(input.schedule, input.subject.industryTag);
  if (line === undefined)
    return {
      status: 'accepted',
      assessment: {
        version: 'sector-tax-v1',
        subjectKind: input.subject.kind,
        subjectId: input.subject.id,
        industryTag: input.subject.industryTag,
        base: input.subject.base,
        threshold: 0,
        rateBps: 0,
        amount: 0,
      },
    };
  if (!Number.isSafeInteger(line.rateBps) || line.rateBps < 0)
    return { status: 'rejected', reason: 'sector-tax:negative-rate' };
  const amount = sectorTaxDue(line, input.subject.base);
  return {
    status: 'accepted',
    assessment: {
      version: 'sector-tax-v1',
      subjectKind: input.subject.kind,
      subjectId: input.subject.id,
      industryTag: input.subject.industryTag,
      base: input.subject.base,
      threshold: line.threshold,
      rateBps: line.rateBps,
      amount,
    },
  };
}

/**
 * The base of a sale: unit price times quantity. Kept here so an application layer never
 * re-derives it with a different rounding rule.
 */
export function sectorTaxSaleBase(input: {
  readonly unitPrice: number;
  readonly quantity: number;
}): number {
  if (!Number.isFinite(input.unitPrice) || input.unitPrice < 0)
    throw new Error('sector-tax:invalid-unit-price');
  if (!Number.isFinite(input.quantity) || input.quantity < 0)
    throw new Error('sector-tax:invalid-quantity');
  return input.unitPrice * input.quantity;
}

/** The payer's own account: an individual acts as an agent, a firm as an enterprise. */
export type SectorTaxPayer =
  | { readonly kind: 'agent'; readonly id: string }
  | { readonly kind: 'enterprise'; readonly id: string };

// --- from sectorTaxV2.ts ---
/**
 * `sector-tax-v2` contract (W2a.1): the classification schedule gains a bounded negative rate (a
 * subsidy) that may only be paid from a named budget account with a balance (RFC §4 D13).
 *
 * Shape only. Assessment, budget checks, public notice, self-dealing guards and revocation stay in
 * `governance`/`world` with Track V.
 */

export const SECTOR_TAX_V2_VERSION = 'sector-tax-v2' as const;
export type SectorTaxV2Version = typeof SECTOR_TAX_V2_VERSION;

/** One classified rate. A negative rate is a subsidy and must name the budget account it draws on. */
export type SectorTaxItemV2 = {
  readonly industryTag: string;
  /** Fraction of the tax base; `[-1, 1]`. Negative is a bounded subsidy. */
  readonly rate: number;
  /** The definition threshold below which no tax is owed (same meaning as v1). */
  readonly threshold: number;
  /** Required when `rate < 0`: the budget account that pays it. */
  readonly budgetAccountId?: string;
};

/** The whole classification schedule. */
export type SectorTaxScheduleV2 = {
  readonly version: SectorTaxV2Version;
  readonly items: readonly SectorTaxItemV2[];
};

/** Throws `invalid-sector-tax-v2:<detail>`. */
export function assertSectorTaxScheduleV2(schedule: SectorTaxScheduleV2): void {
  if (!isRecord(schedule)) throw new Error('invalid-sector-tax-v2:shape');
  if (schedule.version !== SECTOR_TAX_V2_VERSION)
    throw new Error(`invalid-sector-tax-v2:version:${String(schedule.version)}`);
  if (!isArrayOf(schedule.items) || schedule.items.length === 0)
    throw new Error('invalid-sector-tax-v2:items');
  const tags = new Set<string>();
  for (const item of schedule.items) {
    if (!isRecord(item)) throw new Error('invalid-sector-tax-v2:item');
    if (!isName(item.industryTag)) throw new Error('invalid-sector-tax-v2:industry-tag');
    if (tags.has(item.industryTag))
      throw new Error(`invalid-sector-tax-v2:duplicate:${item.industryTag}`);
    tags.add(item.industryTag);
    if (
      typeof item.rate !== 'number' ||
      !Number.isFinite(item.rate) ||
      item.rate < -1 ||
      item.rate > 1
    )
      throw new Error(`invalid-sector-tax-v2:rate:${item.industryTag}`);
    if (
      typeof item.threshold !== 'number' ||
      !Number.isFinite(item.threshold) ||
      item.threshold < 0
    )
      throw new Error(`invalid-sector-tax-v2:threshold:${item.industryTag}`);
    if (item.rate < 0 && !isName(item.budgetAccountId))
      throw new Error(`invalid-sector-tax-v2:subsidy-without-budget:${item.industryTag}`);
    if (item.budgetAccountId !== undefined && !isName(item.budgetAccountId))
      throw new Error(`invalid-sector-tax-v2:budget:${item.industryTag}`);
  }
}

/** True when the schedule names at least one negative rate (a subsidy). */
export function scheduleHasSubsidy(schedule: SectorTaxScheduleV2): boolean {
  return schedule.items.some((item) => item.rate < 0);
}

// --- from sectorTaxV2Execution.ts ---
/**
 * `sector-tax-v2` execution: a bounded negative rate is a subsidy and may only be paid from the
 * named budget account with a balance (Track V, RFC §4 D13).
 *
 * The assessment is a pure function of the schedule and the tax base. A sufficient budget yields
 * one balanced domestic transfer (budget account -> recipient); an insufficient budget yields a
 * refusal and no transaction. Nothing here mints, overdrafts or borrows: the circulating total is
 * unchanged by a subsidy (AGENTS.md §5, core invariant 2).
 */

export const SECTOR_SUBSIDY_VERSION = 'sector-subsidy-v1' as const;
export type SectorSubsidyVersion = typeof SECTOR_SUBSIDY_VERSION;

export type SectorSubsidyRecipientKind = 'agent' | 'enterprise';

export type SectorSubsidyAssessment = {
  readonly version: typeof SECTOR_SUBSIDY_VERSION;
  readonly industryTag: string;
  readonly base: number;
  readonly threshold: number;
  readonly rate: number;
  /** Positive subsidy magnitude. */
  readonly amount: number;
  readonly budgetAccountId: string;
};

export type SectorSubsidyDecision =
  | { readonly status: 'none' }
  | { readonly status: 'rejected'; readonly reason: string }
  | { readonly status: 'accepted'; readonly assessment: SectorSubsidyAssessment };

/**
 * Assess the subsidy due on a base. `none` when the tag has no line or nothing is due; a
 * non-negative rate is refused because this is the subsidy channel, not the collection channel.
 */
export function assessSectorSubsidy(input: {
  readonly schedule: SectorTaxScheduleV2;
  readonly industryTag: string;
  readonly base: number;
  readonly budgetAccountId?: string;
}): SectorSubsidyDecision {
  assertSectorTaxScheduleV2(input.schedule);
  if (!Number.isFinite(input.base) || input.base < 0)
    return { status: 'rejected', reason: 'sector-subsidy:negative-base' };
  if (input.industryTag.trim() === '')
    return { status: 'rejected', reason: 'sector-subsidy:missing-tag' };
  const line = input.schedule.items.find((item) => item.industryTag === input.industryTag);
  if (line === undefined) return { status: 'none' };
  if (line.rate >= 0) return { status: 'rejected', reason: 'sector-subsidy:not-a-subsidy' };
  if (line.budgetAccountId === undefined)
    return { status: 'rejected', reason: 'sector-subsidy:missing-budget' };
  if (input.budgetAccountId !== undefined && input.budgetAccountId !== line.budgetAccountId)
    return { status: 'rejected', reason: 'sector-subsidy:budget-mismatch' };
  const amount = input.base <= line.threshold ? 0 : (input.base - line.threshold) * -line.rate;
  if (!(amount > 0)) return { status: 'none' };
  return {
    status: 'accepted',
    assessment: {
      version: SECTOR_SUBSIDY_VERSION,
      industryTag: line.industryTag,
      base: input.base,
      threshold: line.threshold,
      rate: line.rate,
      amount,
      budgetAccountId: line.budgetAccountId,
    },
  };
}

export type SectorSubsidyPayment =
  | { readonly status: 'none' }
  | {
      readonly status: 'refused';
      readonly reason: string;
      readonly assessment?: SectorSubsidyAssessment;
    }
  | {
      readonly status: 'accepted';
      readonly assessment: SectorSubsidyAssessment;
      readonly transaction: AccountingTransaction;
    };

/**
 * Decide one subsidy payment against a named budget account. The budget must already hold the whole
 * amount; a shortfall refuses the payment instead of overdrawing it.
 */
export function planSectorSubsidyPayment(input: {
  readonly schedule: SectorTaxScheduleV2;
  readonly industryTag: string;
  readonly base: number;
  readonly budgetAccountId: string;
  readonly budgetBalance: number;
  readonly recipientId: string;
  readonly recipientKind: SectorSubsidyRecipientKind;
  readonly paymentId: string;
}): SectorSubsidyPayment {
  const decision = assessSectorSubsidy({
    schedule: input.schedule,
    industryTag: input.industryTag,
    base: input.base,
    budgetAccountId: input.budgetAccountId,
  });
  if (decision.status === 'none') return { status: 'none' };
  if (decision.status === 'rejected') return { status: 'refused', reason: decision.reason };
  const assessment = decision.assessment;
  if (!Number.isFinite(input.budgetBalance) || input.budgetBalance < 0)
    return { status: 'refused', reason: 'sector-subsidy:invalid-budget-balance', assessment };
  if (assessment.amount > input.budgetBalance)
    return { status: 'refused', reason: 'sector-subsidy:budget-insufficient', assessment };
  const transaction = createMoneyTransfer({
    transactionId: `${input.paymentId}:sector-subsidy`,
    reason: 'sector-subsidy',
    from: economicAccount('public-service', assessment.budgetAccountId),
    to: economicAccount(input.recipientKind, input.recipientId),
    amount: assessment.amount,
  });
  return { status: 'accepted', assessment, transaction };
}
