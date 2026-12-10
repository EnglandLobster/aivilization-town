/**
 * Real bindings for the W2b ports this block owns (RFC W2b §7: each track supplies its own binding
 * and never edits another track's port).
 *
 * `world` may import `authority`, `premises` and `economy`; it may not import `information`
 * (RFC §3 rejects that edge), so the attestation and member-scope bindings take the resolved data
 * shapes the worker keeps, not the information aggregate itself.
 */
import {
  adjudicationDecisionOf,
  isAdjudicationFrozen,
  type AdjudicationLedger,
} from '@aivilization/authority';
import type { NaturalStockLedger } from '@aivilization/premises';
import type { NaturalStockPort } from './w2bPorts';
import type {
  AdjudicationPort,
  AttestationPort,
  AttestationResolution,
  MemberScopePort,
} from './w2bPorts';

/** The private adjudication's decisions and frozen flags, read from the committed ledger. */
export function adjudicationPortForLedger(ledger: AdjudicationLedger): AdjudicationPort {
  return {
    decisionFor: (adjudicationId) => adjudicationDecisionOf(ledger, adjudicationId),
    isFrozen: (adjudicationId) => {
      const record = ledger[adjudicationId];
      return record !== undefined && isAdjudicationFrozen(record);
    },
  };
}

/** Natural stock and its law id, read from the premises ledger. */
export function naturalStockPortForLedger(ledger: NaturalStockLedger): NaturalStockPort {
  return {
    stockAt: (parcelId, commodity) => Math.max(0, ledger[`${parcelId}/${commodity}`]?.stock ?? 0),
    lawFor: (parcelId, commodity) => ledger[`${parcelId}/${commodity}`]?.lawId,
  };
}

/**
 * Attestation resolution from the worker's folded records. A revoked statement stays resolvable
 * (the caller sees `revoked: true`); an unknown id resolves to `undefined`.
 */
export function attestationPortForRecords(
  records: Readonly<Record<string, AttestationResolution>>,
): AttestationPort {
  return { resolve: (attestationId) => records[attestationId] };
}

/** Membership at the moment of reading, from a committed subject -> residents table. */
export function memberScopePortForTable(
  members: Readonly<Record<string, readonly string[]>>,
): MemberScopePort {
  return {
    isMember: (request) => (members[request.subjectId] ?? []).includes(request.residentId),
  };
}
