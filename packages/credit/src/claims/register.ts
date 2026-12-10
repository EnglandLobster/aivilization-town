/**
 * `transferable-claims-v1`: the claim register (RFC W3 §4 D8, invariant 8).
 *
 * The register answers one question for every payer: who is the registered holder of this right
 * now? A right enters the register when it is created (a bond subscription, a reorganization share
 * or deferred receivable) or the first time it is assigned (a bilateral-loan receivable). An
 * assignment needs both parties' consent to the exact terms (the consent gate is the caller's), a
 * current holder as assignor and no transfer restriction in the original agreement. After it, the
 * obligor pays only the registered holder: one payee per payment, never two.
 */
import {
  TRANSFERABLE_CLAIMS_VERSION,
  TRANSFERABLE_CLAIM_KINDS,
  assertClaimAssignment,
  type ClaimAssignment,
  type TransferableClaimKind,
} from './transferableClaims';

export type ClaimRegisterEntry = {
  readonly claimId: string;
  readonly kind: TransferableClaimKind;
  readonly obligorId: string;
  readonly originalCreditorId: string;
  readonly holderId: string;
  /** The face amount the right names (principal, claim units or share units). */
  readonly face: number;
  readonly transferRestricted: boolean;
  readonly createdAt: number;
};

export type ClaimRegister = {
  readonly entries: Readonly<Record<string, ClaimRegisterEntry>>;
  readonly assignments: Readonly<Record<string, ClaimAssignment>>;
};

export const EMPTY_CLAIM_REGISTER: ClaimRegister = { entries: {}, assignments: {} };

export type ClaimDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const ok = <T>(value: T): ClaimDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): ClaimDecision<T> => ({ accepted: false, reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** A new right enters the register held by its original creditor. */
export function registerClaimEntry(
  register: ClaimRegister,
  entry: Omit<ClaimRegisterEntry, 'holderId'> & { readonly holderId?: string },
): ClaimDecision<ClaimRegisterEntry> {
  if (!isName(entry.claimId) || !isName(entry.obligorId) || !isName(entry.originalCreditorId))
    return no('identity');
  if (!(TRANSFERABLE_CLAIM_KINDS as readonly string[]).includes(entry.kind)) return no('kind');
  if (!(Number.isFinite(entry.face) && entry.face >= 0)) return no('face');
  if (register.entries[entry.claimId] !== undefined) return no('duplicate');
  return ok({ ...entry, holderId: entry.holderId ?? entry.originalCreditorId });
}

/** The holder the obligor must pay: the registered holder, else the original creditor. */
export function registeredHolder(
  register: ClaimRegister | undefined,
  claimId: string,
  originalCreditorId: string,
): string {
  return register?.entries[claimId]?.holderId ?? originalCreditorId;
}

/** Decide one assignment over the register (or over a right described by `unregistered`). */
export function decideClaimAssignment(
  register: ClaimRegister,
  input: {
    readonly assignmentId: string;
    readonly claimId: string;
    readonly assignorId: string;
    readonly assigneeId: string;
    readonly price: number;
    readonly at: number;
    /** A right not yet in the register (a loan receivable): the caller resolved it from facts. */
    readonly unregistered?: Omit<ClaimRegisterEntry, 'holderId' | 'createdAt'>;
  },
): ClaimDecision<{ readonly entry: ClaimRegisterEntry; readonly assignment: ClaimAssignment }> {
  const current =
    register.entries[input.claimId] ??
    (input.unregistered === undefined
      ? undefined
      : {
          ...input.unregistered,
          holderId: input.unregistered.originalCreditorId,
          createdAt: input.at,
        });
  if (current === undefined) return no('unknown-claim');
  if (register.assignments[input.assignmentId] !== undefined) return no('duplicate');
  if (current.holderId !== input.assignorId) return no('not-the-holder');
  if (current.transferRestricted) return no('transfer-restricted');
  if (input.assigneeId === current.obligorId) return no('assignee-is-obligor');
  const assignment: ClaimAssignment = {
    version: TRANSFERABLE_CLAIMS_VERSION,
    assignmentId: input.assignmentId,
    claimId: input.claimId,
    kind: current.kind,
    assignorId: input.assignorId,
    assigneeId: input.assigneeId,
    price: input.price,
    transferRestricted: false,
    registeredAt: input.at,
  };
  try {
    assertClaimAssignment(assignment);
  } catch (error) {
    return no(
      error instanceof Error ? error.message.replace(/^invalid-claim-assignment:/, '') : 'shape',
    );
  }
  return ok({ entry: { ...current, holderId: input.assigneeId }, assignment });
}

/** Pure applier: record an entry (new or reassigned) and, when given, the assignment. */
export function applyClaimRegister(
  register: ClaimRegister,
  entry: ClaimRegisterEntry,
  assignment?: ClaimAssignment,
): ClaimRegister {
  return {
    entries: { ...register.entries, [entry.claimId]: entry },
    assignments:
      assignment === undefined
        ? register.assignments
        : { ...register.assignments, [assignment.assignmentId]: assignment },
  };
}
