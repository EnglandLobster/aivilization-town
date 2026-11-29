import { expect, test } from 'vitest';
import {
  applyPrincipalControl,
  assertPrincipalAuthorization,
  inheritPrincipalControl,
  ESTATE_SETTLEMENT_SOURCE_VERSION,
  type PrincipalControlRequest,
} from './principal';

const snapshot = { controller: { kind: 'resident' as const, id: 'dead' }, version: 3, at: 5 };
const source = {
  kind: 'estate' as const,
  policyVersion: ESTATE_SETTLEMENT_SOURCE_VERSION,
  residentId: 'dead',
  populationEventId: 'death-1',
  settledAt: 9,
};

test('at the settlement of an estate control passes to the heir by the system, without an offer', () => {
  const e = inheritPrincipalControl({
    snapshot,
    resourceKind: 'stock',
    resourceId: 's',
    resourceRevision: 7,
    target: { kind: 'public', id: 'town' },
    source,
  });
  const c = applyPrincipalControl(snapshot, e);
  expect(c).toMatchObject({ controller: { kind: 'public', id: 'town' }, version: 4, at: 9 });
  expect(c.offer).toBeUndefined();
});

test('an inheritance needs the system and the estate as its source, and nothing else uses that source', () => {
  const request: PrincipalControlRequest = {
    resourceKind: 'stock',
    resourceId: 's',
    resourceRevision: 7,
    controlVersion: 3,
    command: { type: 'inherit', target: { kind: 'resident', id: 'heir' } },
  };
  const principal = { kind: 'resident' as const, id: 'dead' };
  // A resident cannot claim an inheritance personally.
  expect(() =>
    assertPrincipalAuthorization(
      { actorId: 'dead', principal, request, source: { kind: 'personal' } },
      principal,
      request,
      'dead',
    ),
  ).toThrow('principal-estate-settlement-source-required');
  // The estate source cannot authorize an offer, and only for the dead resident.
  const offer: PrincipalControlRequest = {
    ...request,
    command: { type: 'offer', target: { kind: 'resident', id: 'x' }, expiresAt: 99, terms: 't' },
  };
  expect(() =>
    assertPrincipalAuthorization(
      { actorId: 'system', principal, request: offer, source },
      principal,
      offer,
      'system',
    ),
  ).toThrow('principal-estate-settlement-source-required');
  const other = { kind: 'resident' as const, id: 'someone-else' };
  expect(() =>
    assertPrincipalAuthorization(
      { actorId: 'system', principal: other, request, source },
      other,
      request,
      'system',
    ),
  ).toThrow('principal-estate-settlement-source-required');
  expect(() =>
    assertPrincipalAuthorization(
      { actorId: 'system', principal, request, source },
      principal,
      request,
      'system',
    ),
  ).not.toThrow();
});
