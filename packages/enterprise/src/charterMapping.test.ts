import { describe, expect, test } from 'vitest';
import { asAgentId } from '@aivilization/sim-core';
import type { ControlAuthorizationPort } from '@aivilization/authority';
import { enterpriseCharterKernel, enterpriseAuthorizationAgrees } from './charterMapping';
import { enterpriseMayOperate } from './control';
import type { EnterpriseState } from './model';
import { ENTERPRISE_MANAGEMENT_OPERATIONS, ENTERPRISE_MANAGEMENT_ROLE } from './charterMapping';

const agent = (value: string) => asAgentId(value);

const enterprise = (overrides: Partial<EnterpriseState> = {}): EnterpriseState => ({
  enterpriseId: 'e-1',
  name: 'Firm',
  ownerAgentId: agent('r-owner'),
  occupationName: 'clerk',
  balance: 0,
  inventory: {},
  maxEmployees: 4,
  employeeAgentIds: [agent('r-worker')],
  status: 'active',
  foundedAt: 0,
  cumulativeSales: 0,
  cumulativePurchases: 0,
  cumulativeWages: 0,
  ...overrides,
});

describe('enterprise charter mapping', () => {
  test('a legacy firm maps owner and employees exactly as the old predicate decides', () => {
    const firm = enterprise();
    for (const actorId of ['r-owner', 'r-worker', 'r-stranger']) {
      for (const operation of ENTERPRISE_MANAGEMENT_OPERATIONS) {
        expect(
          enterpriseAuthorizationAgrees(firm, actorId, operation),
          `${actorId}:${operation}`,
        ).toBe(true);
      }
    }
    const kernel = enterpriseCharterKernel(firm, 'r-owner');
    expect(kernel.roles[0]?.roleId).toBe(ENTERPRISE_MANAGEMENT_ROLE);
    expect(kernel.grants.map((grant) => grant.actorId)).toEqual(
      expect.arrayContaining(['r-owner', 'r-worker']),
    );
  });

  test('a resident controller is the only one authorized, matching the old predicate', () => {
    const firm = enterprise({
      control: {
        policyVersion: 'resource-control-v1',
        controller: { kind: 'resident', id: 'r-manager' },
        version: 2,
        at: 1,
        changedBy: 'r-owner',
      },
    });
    for (const actorId of ['r-owner', 'r-worker', 'r-manager', 'r-stranger']) {
      for (const operation of ENTERPRISE_MANAGEMENT_OPERATIONS) {
        expect(
          enterpriseAuthorizationAgrees(firm, actorId, operation),
          `${actorId}:${operation}`,
        ).toBe(true);
      }
    }
    expect(enterpriseMayOperate(firm, 'r-owner', 'trade')).toBe(false);
    expect(enterpriseMayOperate(firm, 'r-manager', 'trade')).toBe(true);
  });

  test('a collective controller authorizes only the exact decision the port returns', () => {
    const firm = enterprise({
      control: {
        policyVersion: 'resource-control-v1',
        controller: { kind: 'collective', id: 'c-1' },
        version: 3,
        at: 1,
        changedBy: 'r-owner',
        decisionId: 'decision-1',
      },
    });
    const exact: ControlAuthorizationPort = () => ({
      actorId: 'r-executor',
      decisionId: 'decision-1',
    });
    const stranger: ControlAuthorizationPort = () => undefined;
    for (const operation of ENTERPRISE_MANAGEMENT_OPERATIONS) {
      expect(
        enterpriseAuthorizationAgrees(firm, 'r-executor', operation, exact),
        `exact:${operation}`,
      ).toBe(true);
      expect(
        enterpriseAuthorizationAgrees(firm, 'r-executor', operation, stranger),
        `stranger:${operation}`,
      ).toBe(true);
      expect(
        enterpriseAuthorizationAgrees(firm, 'r-owner', operation, exact),
        `owner:${operation}`,
      ).toBe(true);
    }
    expect(enterpriseMayOperate(firm, 'r-executor', 'trade', exact)).toBe(true);
  });
});
