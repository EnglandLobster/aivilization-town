import { createMoneyTransfer, economicAccount, type AccountingTransaction } from './accounting';

/**
 * Unified sector-tax and subsidy schedule.
 *
 * A negative rate is a bounded subsidy and must name the budget account it draws on; positive rates
 * collect into the treasury. All transfers are balanced domestic transfers (`AGENTS.md` §5).
 */

export const SECTOR_TAX_V2_VERSION = 'sector-tax-v2' as const;
export type SectorTaxV2Version = typeof SECTOR_TAX_V2_VERSION;
export const SECTOR_SUBSIDY_VERSION = 'sector-subsidy-v1' as const;
export type SectorSubsidyVersion = typeof SECTOR_SUBSIDY_VERSION;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** One classified rate. A negative rate is a subsidy and must name the budget account it draws on. */
export type SectorTaxItemV2 = {
  readonly industryTag: string;
  /** Fraction of the tax base; `[-1, 1]`. Negative is a bounded subsidy. */
  readonly rate: number;
  readonly threshold: number;
  readonly budgetAccountId?: string;
};

/** The unified sector-tax/subsidy schedule. */
export type SectorTaxScheduleV2 = {
  readonly version: SectorTaxV2Version;
  readonly items: readonly SectorTaxItemV2[];
};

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

export function scheduleHasSubsidy(schedule: SectorTaxScheduleV2): boolean {
  return schedule.items.some((item) => item.rate < 0);
}

export type SectorSubsidyRecipientKind = 'agent' | 'enterprise';

export type SectorSubsidyAssessment = {
  readonly version: typeof SECTOR_SUBSIDY_VERSION;
  readonly industryTag: string;
  readonly base: number;
  readonly threshold: number;
  readonly rate: number;
  readonly amount: number;
  readonly budgetAccountId: string;
};

export type SectorSubsidyDecision =
  | { readonly status: 'none' }
  | { readonly status: 'rejected'; readonly reason: string }
  | { readonly status: 'accepted'; readonly assessment: SectorSubsidyAssessment };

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

export type SectorTaxSubjectKind = 'process' | 'good';

export type SectorTaxSubject = {
  readonly kind: SectorTaxSubjectKind;
  readonly id: string;
  readonly industryTag: string;
  readonly base: number;
};

export type SectorTaxPayer =
  | { readonly kind: 'agent'; readonly id: string }
  | { readonly kind: 'enterprise'; readonly id: string };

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

// -----------------------------------------------------------------------------
// Compile-bridge aliases for Track D2 (remove once world/content drop v1 bps)
// -----------------------------------------------------------------------------
export const SECTOR_TAX_VERSION = 'sector-tax-v1' as const;
export type SectorTaxVersion = typeof SECTOR_TAX_VERSION;

export type SectorTaxItem = {
  readonly industryTag: string;
  readonly rateBps: number;
  readonly threshold: number;
};

export type SectorTaxSchedule = {
  readonly version: SectorTaxVersion;
  readonly currency: string;
  readonly items: readonly SectorTaxItem[];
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

export function assertSectorTaxItem(item: SectorTaxItem): void {
  if (!isRecord(item)) throw new Error('invalid-sector-tax:shape');
  if (!isName(item.industryTag)) throw new Error('invalid-sector-tax:tag');
  if (!Number.isSafeInteger(item.rateBps) || item.rateBps < 0)
    throw new Error('invalid-sector-tax:negative-rate');
  if (item.rateBps > 10_000) throw new Error('invalid-sector-tax:rate-range');
  if (typeof item.threshold !== 'number' || !Number.isFinite(item.threshold) || item.threshold < 0)
    throw new Error('invalid-sector-tax:threshold');
}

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

export function sectorTaxDue(item: SectorTaxItem, base: number): number {
  if (base <= item.threshold) return 0;
  return ((base - item.threshold) * item.rateBps) / 10_000;
}

export function sectorTaxLineForTag(
  schedule: SectorTaxSchedule,
  industryTag: string,
): SectorTaxItem | undefined {
  return schedule.items.find((item) => item.industryTag === industryTag);
}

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
      amount: sectorTaxDue(line, input.subject.base),
    },
  };
}
