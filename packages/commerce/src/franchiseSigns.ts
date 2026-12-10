/**
 * `franchise-v1`: the public "加盟 X" sign board (RFC W3 §4 D9).
 *
 * A franchisee's own subject opens its outlet with the ordinary commercial-freedom primitives; the
 * sign is only the public fact that the outlet trades under a franchisor's name. It may be posted
 * only by the franchisee, only inside the agreement window and only on an outlet the franchisee
 * holds, and it comes down when the window ends. The code never sets a format, a chain size or a
 * price; it only keeps the name honest.
 *
 * Pure decisions over committed state; no clock, randomness or I/O.
 */
import {
  assertFranchiseSign,
  FRANCHISE_SIGN_VERSION,
  type FranchiseSign,
} from './carriage/privateCarriage';

export type FranchiseSignRecord = FranchiseSign & {
  readonly postedAt: number;
  readonly withdrawnAt?: number;
};

export type FranchiseSignBoard = {
  readonly signs: Readonly<Record<string, FranchiseSignRecord>>;
};

export const emptyFranchiseSignBoard = (): FranchiseSignBoard => ({ signs: {} });

/** The agreement facts a sign decision reads (the knowledge aggregate owns the agreement). */
export type FranchiseSignAgreement = {
  readonly agreementId: string;
  readonly templateId: string;
  readonly franchiseeId: string;
  readonly startsAt: number;
  readonly endsAt: number;
};

export type FranchiseSignDecision =
  | { readonly accepted: true; readonly sign: FranchiseSign }
  | { readonly accepted: false; readonly reason: string };

export function decidePostFranchiseSign(input: {
  readonly board: FranchiseSignBoard;
  readonly signId: string;
  readonly outletId: string;
  readonly posterId: string;
  readonly agreement: FranchiseSignAgreement | undefined;
  /** True when the outlet is a place the franchisee committed control of. */
  readonly outletHeldByFranchisee: boolean;
  readonly at: number;
}): FranchiseSignDecision {
  const { agreement } = input;
  if (agreement === undefined) return { accepted: false, reason: 'franchise:unknown-agreement' };
  if (agreement.franchiseeId !== input.posterId)
    return { accepted: false, reason: 'franchise:poster-not-franchisee' };
  if (input.at < agreement.startsAt)
    return { accepted: false, reason: 'franchise:sign-before-start' };
  if (input.at >= agreement.endsAt)
    return { accepted: false, reason: 'franchise:sign-after-expiry' };
  if (!input.outletHeldByFranchisee)
    return { accepted: false, reason: 'franchise:outlet-not-held' };
  if (input.board.signs[input.signId] !== undefined)
    return { accepted: false, reason: 'franchise:duplicate-sign' };
  const live = Object.values(input.board.signs).some(
    (sign) => sign.outletId === input.outletId && sign.withdrawnAt === undefined,
  );
  if (live) return { accepted: false, reason: 'franchise:outlet-already-signed' };
  const sign: FranchiseSign = {
    version: FRANCHISE_SIGN_VERSION,
    signId: input.signId,
    outletId: input.outletId,
    franchiseeId: agreement.franchiseeId,
    templateId: agreement.templateId,
    agreementId: agreement.agreementId,
    validFrom: input.at,
    validTo: agreement.endsAt,
  };
  assertFranchiseSign(sign);
  return { accepted: true, sign };
}

/** The live signs whose window ended in `(from, to]`, in end then id order. */
export function franchiseSignsDue(
  board: FranchiseSignBoard,
  from: number,
  to: number,
): readonly { readonly signId: string; readonly at: number }[] {
  return Object.values(board.signs)
    .filter((sign) => sign.withdrawnAt === undefined && sign.validTo > from && sign.validTo <= to)
    .map((sign) => ({ signId: sign.signId, at: sign.validTo }))
    .sort((left, right) =>
      left.at !== right.at ? left.at - right.at : left.signId < right.signId ? -1 : 1,
    );
}

/** True when the sign is up at `at`. */
export function franchiseSignShownAt(sign: FranchiseSignRecord, at: number): boolean {
  return sign.withdrawnAt === undefined && at >= sign.validFrom && at < sign.validTo;
}

export function withFranchiseSign(
  board: FranchiseSignBoard,
  sign: FranchiseSign,
  at: number,
): FranchiseSignBoard {
  assertFranchiseSign(sign);
  if (board.signs[sign.signId] !== undefined)
    throw new Error(`franchise-sign-duplicate:${sign.signId}`);
  return { signs: { ...board.signs, [sign.signId]: { ...sign, postedAt: at } } };
}

export function withFranchiseSignWithdrawn(
  board: FranchiseSignBoard,
  signId: string,
  at: number,
): FranchiseSignBoard {
  const sign = board.signs[signId];
  if (sign === undefined) throw new Error(`franchise-sign-unknown:${signId}`);
  if (sign.withdrawnAt !== undefined) throw new Error(`franchise-sign-withdrawn:${signId}`);
  return { signs: { ...board.signs, [signId]: { ...sign, withdrawnAt: at } } };
}
