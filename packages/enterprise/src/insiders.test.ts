import { expect, test } from 'vitest';
import type { EnterpriseState } from './model';
import { enterpriseMayOperate } from './control';
import { enterpriseInsider } from './insiders';

function enterprise(over: Partial<EnterpriseState> = {}): EnterpriseState {
  return {
    enterpriseId: 'ent',
    name: 'Enterprise',
    ownerAgentId: 'owner' as EnterpriseState['ownerAgentId'],
    occupationName: 'Trader',
    balance: 0,
    inventory: {},
    maxEmployees: 10,
    employeeAgentIds: [],
    status: 'active',
    foundedAt: 0,
    cumulativeSales: 0,
    cumulativePurchases: 0,
    cumulativeWages: 0,
    ...over,
  };
}

test('C-T3: owner, shareholder, employee, controller and their collective are insiders', () => {
  const e = enterprise({
    ownershipShares: { owner: 0.6, shareholder: 0.4 },
    employeeAgentIds: ['employee' as EnterpriseState['ownerAgentId']],
    control: {
      policyVersion: 'resource-control-v1',
      controller: { kind: 'collective', id: 'guild' },
      version: 2,
      at: 1,
      changedBy: 'owner',
      decisionId: 'decision-1',
    },
  });
  expect(enterpriseInsider(e, 'owner', [])).toBe(true);
  expect(enterpriseInsider(e, 'shareholder', [])).toBe(true);
  expect(enterpriseInsider(e, 'employee', [])).toBe(true);
  expect(enterpriseInsider(e, 'member', ['guild'])).toBe(true);
  expect(enterpriseInsider(e, 'member', ['other'])).toBe(false);
  expect(enterpriseInsider(e, 'stranger', [])).toBe(false);
  // The relation does not depend on the enterprise still trading.
  expect(enterpriseInsider({ ...e, status: 'closed' }, 'owner', [])).toBe(true);
});

test('C-T3: a resident controller is an insider; nobody else becomes one through control', () => {
  const e = enterprise({
    control: {
      policyVersion: 'resource-control-v1',
      controller: { kind: 'resident', id: 'controller' },
      version: 2,
      at: 1,
      changedBy: 'owner',
    },
  });
  expect(enterpriseInsider(e, 'controller', [])).toBe(true);
  expect(enterpriseInsider(e, 'owner', [])).toBe(true);
  expect(enterpriseInsider(e, 'stranger', [])).toBe(false);
});

test('C-T2: legacy owner and employees may trade for the enterprise; an outsider may not', () => {
  const e = enterprise({ employeeAgentIds: ['employee' as EnterpriseState['ownerAgentId']] });
  expect(enterpriseMayOperate(e, 'owner', 'trade')).toBe(true);
  expect(enterpriseMayOperate(e, 'employee', 'trade')).toBe(true);
  expect(enterpriseMayOperate(e, 'stranger', 'trade')).toBe(false);
});
