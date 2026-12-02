import { expect, test } from 'vitest';
import { logisticsTermsForSettlements } from '@aivilization/society';
import {
  assertPublicAction,
  assertPublicGrant,
  createPublicGovernanceState,
  enablePublicLogisticsAuthority,
  enablePublicOfficesAuthority,
  PUBLIC_LOGISTICS_GRANT,
  type PublicAction,
  type PublicJurisdictionGrant,
} from './index';

const grant: PublicJurisdictionGrant = {
  id: 'town',
  source: {
    kind: 'explicit-scenario-grant',
    version: 'fixture-v1',
    description: 'Explicit scenario public authority, not resident consent.',
  },
  residents: ['a', 'b', 'c'],
  actions: ['set-tax', 'set-budget', 'set-subsidy', 'set-procedure', 'invalidate-decision'],
};
const procedure = {
  electorate: ['a', 'b', 'c'],
  minimumTurnout: 2,
  minimumYes: 2,
  allowVoteChanges: true,
  minimumVotingMs: 100,
  maximumVotingMs: 1000,
  executionWindowMs: 1000,
  executors: 'electorate' as const,
};
// A town's founding parcel terms (v0's values; the town definition's `institutions.logistics`).
const terms = logisticsTermsForSettlements(
  {
    standard: {
      baseFee: 2,
      feePerMinute: 0.05,
      feePerUnit: 0.2,
      speedFactor: 3,
      dailyCapacityUnitsPerSettlement: 200,
    },
    express: {
      baseFee: 5,
      feePerMinute: 0.15,
      feePerUnit: 0.5,
      speedFactor: 1,
      dailyCapacityUnitsPerSettlement: 50,
    },
    holdingMs: 3 * 86_400_000,
  },
  1,
);
const action: PublicAction = { kind: 'set-logistics', expectedRevision: 1, terms };

test('set-logistics is an explicit grant extension with code-bounded terms', () => {
  const s = createPublicGovernanceState(grant, procedure);
  expect(() => assertPublicAction(action, s.grant)).toThrow('invalid-public-governance');
  const enabled = enablePublicLogisticsAuthority(s);
  expect(enabled.grant.logistics).toEqual(PUBLIC_LOGISTICS_GRANT);
  expect(() => assertPublicAction(action, enabled.grant)).not.toThrow();
  expect(() => enablePublicLogisticsAuthority(enabled)).toThrow('public-logistics-already-enabled');
  expect(() =>
    assertPublicGrant({ ...grant, actions: [...grant.actions, 'set-logistics'] }),
  ).toThrow();
  expect(() => assertPublicGrant({ ...grant, logistics: PUBLIC_LOGISTICS_GRANT })).toThrow();
  for (const bad of [
    { ...action, terms: { ...terms, holdingMs: 0 } },
    { ...action, terms: { ...terms, express: { ...terms.express, feePerUnit: 101 } } },
    { ...action, expectedRevision: 0 },
    { ...action, extra: true },
  ])
    expect(() => assertPublicAction(bad as PublicAction, enabled.grant)).toThrow();
});

test('an office may hold set-logistics only where the town has the parcel network', () => {
  const mayor = {
    id: 'mayor',
    title: 'Mayor',
    actions: ['set-logistics' as const],
    termMs: 86_400_000,
    salaryPerDay: 0,
  };
  const s = createPublicGovernanceState(grant, procedure);
  expect(() =>
    enablePublicOfficesAuthority(s, { offices: [mayor], at: 0, immigration: false }),
  ).toThrow('public-offices-logistics-lever-requires-logistics');
  const offices = enablePublicOfficesAuthority(enablePublicLogisticsAuthority(s), {
    offices: [mayor],
    at: 0,
    immigration: false,
  });
  expect(offices.offices!.offices[0]!.actions).toEqual(['set-logistics']);
});
