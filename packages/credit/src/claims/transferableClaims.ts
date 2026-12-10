/**
 * `transferable-claims-v1`: agreed rights that may move (RFC W3 §4 D8).
 *
 * A receivable, a public bond, a share or a licence may be assigned unless the original agreement
 * wrote a transfer restriction. An assignment is registered after both parties consent; from then
 * on the obligor pays the registered holder. The assignment price is the parties' own fact.
 *
 * Wave 0 freezes the closed kinds and structural validators only; the register and the consent
 * gate arrive with block Ⅰ.
 */

export const TRANSFERABLE_CLAIMS_VERSION = 'transferable-claims-v1' as const;
export type TransferableClaimsVersion = typeof TRANSFERABLE_CLAIMS_VERSION;

/** The four agreed rights that may carry an assignment. */
export const TRANSFERABLE_CLAIM_KINDS = ['receivable', 'bond', 'share', 'license'] as const;
export type TransferableClaimKind = (typeof TRANSFERABLE_CLAIM_KINDS)[number];

/** One registered assignment; the holder the obligor must now pay. */
export type ClaimAssignment = {
  readonly version: typeof TRANSFERABLE_CLAIMS_VERSION;
  readonly assignmentId: string;
  readonly claimId: string;
  readonly kind: TransferableClaimKind;
  readonly assignorId: string;
  readonly assigneeId: string;
  readonly price: number;
  /** True when the original agreement forbids assignment; such a transfer is refused. */
  readonly transferRestricted: boolean;
  readonly registeredAt: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Throws `invalid-claim-assignment:<detail>`. */
export function assertClaimAssignment(assignment: ClaimAssignment): void {
  if (!isRecord(assignment)) throw new Error('invalid-claim-assignment:shape');
  if (assignment.version !== TRANSFERABLE_CLAIMS_VERSION)
    throw new Error('invalid-claim-assignment:version');
  if (!isName(assignment.assignmentId) || !isName(assignment.claimId))
    throw new Error('invalid-claim-assignment:identity');
  if (!(TRANSFERABLE_CLAIM_KINDS as readonly string[]).includes(assignment.kind))
    throw new Error('invalid-claim-assignment:kind');
  if (!isName(assignment.assignorId) || !isName(assignment.assigneeId))
    throw new Error('invalid-claim-assignment:parties');
  if (assignment.assignorId === assignment.assigneeId)
    throw new Error('invalid-claim-assignment:self');
  if (!isAmount(assignment.price)) throw new Error('invalid-claim-assignment:price');
  if (assignment.transferRestricted === true)
    throw new Error('invalid-claim-assignment:transfer-restricted');
  if (!isTime(assignment.registeredAt)) throw new Error('invalid-claim-assignment:registered-at');
}
