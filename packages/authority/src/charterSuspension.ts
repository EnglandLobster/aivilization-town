/**
 * The `adjudicated` grant source and the suspension it triggers (RFC W3 §4 D5).
 *
 * When a court accepts an insolvency case, the debtor's original charter grants are suspended in
 * the same commit and the administrator receives a grant whose source is `adjudicated`. A suspended
 * grant cannot be exercised; an adjudicated grant only comes from a committed ruling and ends with
 * the procedure. This module freezes the shape and the structural rules; the accept decision and
 * the restore/regrant path arrive with block Ⅰ.
 *
 * It lives beside the charter kernel because it is the same grant kernel with a new source, not a
 * second authorization system.
 */

export const ADJUDICATED_GRANT_VERSION = 'adjudicated-grant-v1' as const;

/** A grant derived only from a committed court ruling; it ends with the procedure. */
export type AdjudicatedGrant = {
  readonly version: typeof ADJUDICATED_GRANT_VERSION;
  readonly grantId: string;
  readonly source: 'adjudicated';
  readonly caseId: string;
  readonly holderId: string;
  readonly scope: readonly string[];
  readonly issuedAt: number;
  /** The grant becomes unusable once the procedure closes. */
  readonly endsWithCase: true;
};
