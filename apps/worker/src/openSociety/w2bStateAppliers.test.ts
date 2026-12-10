import { describe, expect, test } from 'vitest';
import { asEventId, asSimulationId } from '@aivilization/sim-core';
import type { WorldEvent } from '@aivilization/world';
import { applyW2bStateEvent, registeredW2bStateFamilies } from './w2bStateAppliers';
import { readAttestationFamily } from './attestations/state';
import { readScopedVisibilityFamily } from './scopedVisibility/state';

const issued = {
  id: asEventId('event-1'),
  simulationId: asSimulationId('sim'),
  type: 'AttestationIssued',
  occurredAt: 0,
  sequence: 1,
  payload: {
    attestationId: 'a-1',
    issuerId: 'r-a',
    subjectId: 'r-b',
    polarity: 'positive' as const,
    factRefs: ['loss-1'],
    adjudicationIds: [],
    issuedAt: 0,
  },
} satisfies WorldEvent;

describe('W2b information-side state seam', () => {
  test('A1 registers its two families and folds a committed attestation', () => {
    expect(registeredW2bStateFamilies()).toEqual(['attestations', 'scopedVisibility']);
    const state = applyW2bStateEvent({ families: {} }, issued);
    const attestations = readAttestationFamily(state.families['attestations'] ?? {});
    expect(attestations.attestations['a-1']?.issuerId).toBe('r-a');
    const scopes = readScopedVisibilityFamily(state.families['scopedVisibility'] ?? {});
    expect(scopes.scopes['a-1']?.scope).toBe('public');
  });

  test('an unrelated event leaves the state object unchanged', () => {
    const state = { families: {} };
    const event = JSON.parse(
      '{"id":"e","simulationId":"s","type":"NoSuchEvent","occurredAt":0,"sequence":1,"payload":{}}',
    ) as WorldEvent;
    expect(applyW2bStateEvent(state, event)).toBe(state);
  });
});
