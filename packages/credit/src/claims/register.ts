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
  type ClaimAssignment,
  type TransferableClaimKind,
} from './transferableClaims';

export type ClaimDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const ok = <T>(value: T): ClaimDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): ClaimDecision<T> => ({ accepted: false, reason });
