/**
 * The shared agreement-clause kernel (W1.1): the value objects commerce standing orders, premises
 * leases and credit loan contracts all reuse, so a clause means the same thing in every aggregate.
 *
 * This file is contract only. It fixes the closed sets and the shape of a due schedule, the exact
 * revision both parties agreed to, a breach fact and the closed set of reasons an automatic
 * agreement stops. The mechanism that executes a due date or transfers a pledged asset lives in
 * the owning aggregate and is orchestrated by `world` (AGENTS.md §2).
 */

/** How often an agreement's money or goods movement falls due. */
export const AGREEMENT_CADENCES = ['one-off', 'daily', 'monthly', 'on-event'] as const;
export type AgreementCadence = (typeof AGREEMENT_CADENCES)[number];

/**
 * The closed set of reasons a standing order, routine or automatic clause stops and hands control
 * back to the person. A mechanism may add a reason only by a new contract version; it never
 * silently retries with another seller, a higher price or a renewed term (AGENTS.md §6).
 */
export const AGREEMENT_STOP_REASONS = [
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
export type AgreementStopReason = (typeof AGREEMENT_STOP_REASONS)[number];

/** When the next movement of an agreement falls due. */
export type DueSchedule = {
  readonly version: 'due-schedule-v1';
  readonly cadence: AgreementCadence;
  /** Simulation time of the first due movement. */
  readonly firstDueAt: number;
  /** Time after a due moment before the movement counts as late. */
  readonly graceMs: number;
};

/** The exact revision both parties consented to. A later revision is a new consent, never a guess. */
export type ExactRevisionConsent = {
  readonly version: 'exact-revision-consent-v1';
  readonly agreementId: string;
  readonly revision: number;
  readonly partyIds: readonly string[];
  /** Simulation time of the consent each party recorded, in `partyIds` order. */
  readonly consentedAt: readonly number[];
};

/** A breach of an agreement, recorded as a fact: what the clause says happened, not a judgement. */
export type AgreementBreachFact = {
  readonly version: 'agreement-breach-fact-v1';
  readonly agreementId: string;
  readonly revision: number;
  readonly partyId: string;
  readonly reason: AgreementStopReason;
  readonly at: number;
  /** The amount still owed at the breach, when the clause is a money movement. */
  readonly amount?: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-due-schedule:<detail>`. */
export function assertDueSchedule(value: DueSchedule): void {
  if (!isRecord(value)) throw new Error('invalid-due-schedule:shape');
  if (value.version !== 'due-schedule-v1')
    throw new Error(`invalid-due-schedule:version:${String(value.version)}`);
  if (!(AGREEMENT_CADENCES as readonly unknown[]).includes(value.cadence))
    throw new Error(`invalid-due-schedule:cadence:${String(value.cadence)}`);
  if (!isTime(value.firstDueAt)) throw new Error('invalid-due-schedule:first-due-at');
  if (!isTime(value.graceMs)) throw new Error('invalid-due-schedule:grace');
}

/** Throws `invalid-exact-revision-consent:<detail>`. */
export function assertExactRevisionConsent(value: ExactRevisionConsent): void {
  if (!isRecord(value)) throw new Error('invalid-exact-revision-consent:shape');
  if (value.version !== 'exact-revision-consent-v1')
    throw new Error(`invalid-exact-revision-consent:version:${String(value.version)}`);
  if (!isName(value.agreementId)) throw new Error('invalid-exact-revision-consent:agreement');
  if (!Number.isSafeInteger(value.revision) || value.revision < 1)
    throw new Error('invalid-exact-revision-consent:revision');
  if (!Array.isArray(value.partyIds) || value.partyIds.length === 0)
    throw new Error('invalid-exact-revision-consent:parties');
  if (new Set(value.partyIds).size !== value.partyIds.length)
    throw new Error('invalid-exact-revision-consent:duplicate-party');
  if (!value.partyIds.every(isName)) throw new Error('invalid-exact-revision-consent:party');
  if (!Array.isArray(value.consentedAt) || value.consentedAt.length !== value.partyIds.length)
    throw new Error('invalid-exact-revision-consent:consent-times');
  if (!value.consentedAt.every(isTime))
    throw new Error('invalid-exact-revision-consent:consent-time');
}

/** Throws `invalid-agreement-breach:<detail>`. */
export function assertAgreementBreachFact(value: AgreementBreachFact): void {
  if (!isRecord(value)) throw new Error('invalid-agreement-breach:shape');
  if (value.version !== 'agreement-breach-fact-v1')
    throw new Error(`invalid-agreement-breach:version:${String(value.version)}`);
  if (!isName(value.agreementId)) throw new Error('invalid-agreement-breach:agreement');
  if (!Number.isSafeInteger(value.revision) || value.revision < 1)
    throw new Error('invalid-agreement-breach:revision');
  if (!isName(value.partyId)) throw new Error('invalid-agreement-breach:party');
  if (!(AGREEMENT_STOP_REASONS as readonly unknown[]).includes(value.reason))
    throw new Error(`invalid-agreement-breach:reason:${String(value.reason)}`);
  if (!isTime(value.at)) throw new Error('invalid-agreement-breach:at');
  if (value.amount !== undefined && (!Number.isFinite(value.amount) || value.amount < 0))
    throw new Error('invalid-agreement-breach:amount');
}

/** True when `reason` is one the closed set names. */
export function isAgreementStopReason(value: unknown): value is AgreementStopReason {
  return (AGREEMENT_STOP_REASONS as readonly unknown[]).includes(value);
}
