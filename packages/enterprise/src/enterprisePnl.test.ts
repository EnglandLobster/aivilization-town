import { describe, expect, test } from 'vitest';
import {
  ENTERPRISE_PNL_CONVENTION,
  assertEnterprisePnl,
  enterprisePnlCostTotal,
  type EnterprisePnl,
} from './index';

const statement: EnterprisePnl = {
  contract: 'enterprise-pnl-v1',
  convention: ENTERPRISE_PNL_CONVENTION,
  enterpriseId: 'e1',
  from: 0,
  to: 1_000,
  currency: 'CNY',
  revenue: 500,
  inputCost: [
    { commodity: 'flour', amount: 100 },
    { commodity: 'fuel', amount: 50 },
  ],
  wages: 100,
  rent: 20,
  interest: 10,
  tax: 15,
  toolWear: 5,
  spoilage: 10,
  net: 190,
};

describe('enterprise-pnl-v1 contract', () => {
  test('accepts a statement and sums its cost lines', () => {
    expect(() => assertEnterprisePnl(statement)).not.toThrow();
    expect(enterprisePnlCostTotal(statement)).toBe(310);
  });

  test('refuses a wrong convention, duplicate input and negative lines', () => {
    expect(() => assertEnterprisePnl({ ...statement, convention: 'x' as never })).toThrow(
      'invalid-enterprise-pnl:convention',
    );
    expect(() =>
      assertEnterprisePnl({
        ...statement,
        inputCost: [
          { commodity: 'flour', amount: 1 },
          { commodity: 'flour', amount: 2 },
        ],
      }),
    ).toThrow('invalid-enterprise-pnl:duplicate-input:flour');
    expect(() => assertEnterprisePnl({ ...statement, wages: -1 })).toThrow(
      'invalid-enterprise-pnl:wages',
    );
    expect(() => assertEnterprisePnl({ ...statement, to: -1 })).toThrow(
      'invalid-enterprise-pnl:period',
    );
    expect(() => assertEnterprisePnl({ ...statement, enterpriseId: '' })).toThrow(
      'invalid-enterprise-pnl:enterprise',
    );
    expect(() => assertEnterprisePnl({ ...statement, net: Number.NaN })).toThrow(
      'invalid-enterprise-pnl:net',
    );
    expect(() => assertEnterprisePnl({ ...statement, contract: 'x' as never })).toThrow(
      'invalid-enterprise-pnl:contract',
    );
    expect(() => assertEnterprisePnl(null as never)).toThrow('invalid-enterprise-pnl:shape');
  });
});
