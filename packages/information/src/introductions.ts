/**
 * `introductions-v1`: a holder of both contacts may introduce them (RFC W2b §4 D14).
 *
 * An introduction cites the facts it relies on and becomes a mutual contact only after both
 * introduced parties accept. Types and structural validation only.
 */

export const INTRODUCTIONS_VERSION = 'introductions-v1' as const;
export type IntroductionsVersion = typeof INTRODUCTIONS_VERSION;

export const INTRODUCTION_STATUSES = ['proposed', 'accepted', 'declined'] as const;
export type IntroductionStatus = (typeof INTRODUCTION_STATUSES)[number];

export type Introduction = {
  readonly version: typeof INTRODUCTIONS_VERSION;
  readonly introductionId: string;
  readonly introducerId: string;
  readonly partyIds: readonly [string, string];
  readonly factRefs: readonly string[];
  readonly status: IntroductionStatus;
  readonly proposedAt: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-introduction:<detail>`. */
export function assertIntroduction(introduction: Introduction): void {
  if (!isRecord(introduction)) throw new Error('invalid-introduction:shape');
  if (introduction.version !== INTRODUCTIONS_VERSION)
    throw new Error('invalid-introduction:version');
  if (!isName(introduction.introductionId) || !isName(introduction.introducerId))
    throw new Error('invalid-introduction:identity');
  if (
    !isArrayOf(introduction.partyIds) ||
    introduction.partyIds.length !== 2 ||
    !introduction.partyIds.every(isName)
  )
    throw new Error('invalid-introduction:parties');
  if (introduction.partyIds[0] === introduction.partyIds[1])
    throw new Error('invalid-introduction:same-party');
  if (introduction.partyIds.includes(introduction.introducerId))
    throw new Error('invalid-introduction:introducer-is-party');
  if (!isArrayOf(introduction.factRefs) || introduction.factRefs.length === 0)
    throw new Error('invalid-introduction:facts');
  if (!introduction.factRefs.every(isName)) throw new Error('invalid-introduction:fact-id');
  if (!(INTRODUCTION_STATUSES as readonly string[]).includes(introduction.status))
    throw new Error('invalid-introduction:status');
  if (
    typeof introduction.proposedAt !== 'number' ||
    !Number.isSafeInteger(introduction.proposedAt) ||
    introduction.proposedAt < 0
  )
    throw new Error('invalid-introduction:proposed-at');
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
