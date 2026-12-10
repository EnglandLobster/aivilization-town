/**
 * The worker fold for the `attestations-v1` information family (RFC W2b §4 D2, Track A1).
 *
 * The world carries the statement as ordinary data; `information` owns the invariant. This module
 * maps each committed world event onto the aggregate's applier, so the worker state holds the same
 * statements a replay of the journal produces. No count, total or score is stored beside them.
 */
import {
  applyAttestationIssued,
  applyAttestationReplied,
  applyAttestationRevoked,
  EMPTY_ATTESTATION_LEDGER,
  type AttestationLedger,
} from '@aivilization/information';
import { ATTESTATIONS_VERSION } from '@aivilization/information';
import type { WorldEvent } from '@aivilization/world';
import type { W2bFamilyState } from '../w2bStateAppliers';

export type AttestationFamilyState = AttestationLedger;

/** The family state as a plain record, which is all the registry promises. */
export function attestationFamilyRecord(state: AttestationFamilyState): W2bFamilyState {
  return { attestations: state.attestations, replies: state.replies };
}

export function readAttestationFamily(state: W2bFamilyState): AttestationFamilyState {
  const attestations = state['attestations'];
  const replies = state['replies'];
  return {
    attestations:
      attestations !== null && typeof attestations === 'object'
        ? (attestations as AttestationLedger['attestations'])
        : {},
    replies:
      replies !== null && typeof replies === 'object'
        ? (replies as AttestationLedger['replies'])
        : {},
  };
}

/** Fold one committed event; any other event leaves the family untouched. */
export function applyAttestationFamilyEvent(
  state: W2bFamilyState,
  event: WorldEvent,
): W2bFamilyState | undefined {
  const ledger = readAttestationFamily(state);
  if (event.type === 'AttestationIssued') {
    const payload = event.payload;
    const next = applyAttestationIssued(ledger, {
      version: ATTESTATIONS_VERSION,
      attestationId: payload.attestationId,
      issuerId: payload.issuerId,
      subjectId: payload.subjectId,
      polarity: payload.polarity,
      factRefs: payload.factRefs,
      adjudicationIds: payload.adjudicationIds,
      issuedAt: payload.issuedAt,
      ...(payload.text === undefined ? {} : { text: payload.text }),
    });
    return next === ledger ? undefined : attestationFamilyRecord(next);
  }
  if (event.type === 'AttestationRevoked') {
    const next = applyAttestationRevoked(ledger, {
      attestationId: event.payload.attestationId,
      revokedAt: event.payload.revokedAt,
    });
    return next === ledger ? undefined : attestationFamilyRecord(next);
  }
  if (event.type === 'AttestationReplied') {
    const payload = event.payload;
    const next = applyAttestationReplied(ledger, {
      version: ATTESTATIONS_VERSION,
      replyId: payload.replyId,
      attestationId: payload.attestationId,
      authorId: payload.authorId,
      text: payload.text,
      repliedAt: payload.repliedAt,
    });
    return next === ledger ? undefined : attestationFamilyRecord(next);
  }
  return undefined;
}

/** The resolution records the attestation port reads; a revoked statement stays resolvable. */
export function attestationResolutionRecords(ledger: AttestationLedger): Record<
  string,
  {
    exists: true;
    revoked: boolean;
    issuerId: string;
    subjectId: string;
    polarity: 'positive' | 'negative' | 'neutral';
  }
> {
  const records: Record<
    string,
    {
      exists: true;
      revoked: boolean;
      issuerId: string;
      subjectId: string;
      polarity: 'positive' | 'negative' | 'neutral';
    }
  > = {};
  for (const attestation of Object.values(ledger.attestations))
    records[attestation.attestationId] = {
      exists: true,
      revoked: attestation.revokedAt !== undefined,
      issuerId: attestation.issuerId,
      subjectId: attestation.subjectId,
      polarity: attestation.polarity,
    };
  return records;
}

export { EMPTY_ATTESTATION_LEDGER };
