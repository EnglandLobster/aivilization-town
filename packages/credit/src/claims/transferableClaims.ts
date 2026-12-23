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
