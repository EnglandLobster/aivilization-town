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
