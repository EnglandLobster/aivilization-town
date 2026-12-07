import { expect, test } from 'vitest';
import { asAgentId } from '@aivilization/sim-core';
import { createWorldProjection } from './projection';
import { residentSuccessionResourceFact } from './residentSuccessionResources';

test('personal-cash is absent unless the caller is on the household settlement path', () => {
  const w = createWorldProjection({
    moneySupply: 10,
    agents: [
      {
        agentId: asAgentId('resident-a'),
        balance: 10,
        inventory: {},
        locationId: null,
        job: null,
        residentialTier: 1,
        educationScore: 0,
        physiology: { energy: 90, satiety: 90, health: 90 },
      },
    ],
  });
  const binding = {
    kind: 'personal-cash' as const,
    id: 'resident-a',
    entitlementVersion: 1,
    duty: 'cash-settlement' as const,
    maximumAmountMicros: 1_000_000,
  };
  expect(residentSuccessionResourceFact(w, binding)).toBeUndefined();
  expect(residentSuccessionResourceFact(w, binding, true)).toMatchObject({
    kind: 'personal-cash',
    id: 'resident-a',
    ownerId: 'resident-a',
    available: true,
  });
});
