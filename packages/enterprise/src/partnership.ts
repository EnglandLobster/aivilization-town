/**
 * `partnership-v1` contract (W2a.1): partnership is a charter form, not a new aggregate.
 *
 * Capital contributions are asset transfers; the profit split and joint liability are charter
 * clauses. The enterprise still lives in `enterprise` and maps its charter to the `authority`
 * kernel. Shape only; contributions and distributions arrive with Track H.
 */

export const PARTNERSHIP_VERSION = 'partnership-v1' as const;
export type PartnershipVersion = typeof PARTNERSHIP_VERSION;

/** The forms W2a names. A new form is a contract version. */
export const PARTNERSHIP_FORMS = ['general', 'limited'] as const;
export type PartnershipForm = (typeof PARTNERSHIP_FORMS)[number];

/** One partner's committed contribution and agreed share of profit (basis points). */
export type PartnershipMember = {
  readonly memberId: string;
  readonly contribution: number;
  readonly profitShareBps: number;
};

/** A partnership's charter clauses. */
export type PartnershipTerms = {
  readonly version: PartnershipVersion;
  readonly form: PartnershipForm;
  readonly members: readonly PartnershipMember[];
  /** `general` partners are jointly liable; a guarantee tracks the agreed cap separately. */
  readonly jointLiability: boolean;
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** True when `value` is a frozen partnership form. */
export function isPartnershipForm(value: unknown): value is PartnershipForm {
  return (PARTNERSHIP_FORMS as readonly unknown[]).includes(value);
}

/** Throws `invalid-partnership:<detail>`. */
export function assertPartnershipTerms(terms: PartnershipTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-partnership:shape');
  if (terms.version !== PARTNERSHIP_VERSION)
    throw new Error(`invalid-partnership:version:${String(terms.version)}`);
  if (!isPartnershipForm(terms.form))
    throw new Error(`invalid-partnership:form:${String(terms.form)}`);
  if (typeof terms.jointLiability !== 'boolean') throw new Error('invalid-partnership:liability');
  if (terms.form === 'general' && terms.jointLiability !== true)
    throw new Error('invalid-partnership:general-must-be-joint');
  if (!isArrayOf(terms.members) || terms.members.length < 2)
    throw new Error('invalid-partnership:members');
  const ids = new Set<string>();
  let share = 0;
  for (const member of terms.members) {
    if (!isRecord(member) || !isName(member.memberId))
      throw new Error('invalid-partnership:member');
    if (ids.has(member.memberId))
      throw new Error(`invalid-partnership:duplicate:${member.memberId}`);
    ids.add(member.memberId);
    if (!isNonNegative(member.contribution))
      throw new Error(`invalid-partnership:contribution:${member.memberId}`);
    if (
      !Number.isSafeInteger(member.profitShareBps) ||
      member.profitShareBps < 0 ||
      member.profitShareBps > 10_000
    )
      throw new Error(`invalid-partnership:share:${member.memberId}`);
    share += member.profitShareBps;
  }
  if (share !== 10_000) throw new Error('invalid-partnership:shares-do-not-sum');
}
