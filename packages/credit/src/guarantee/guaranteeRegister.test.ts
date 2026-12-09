import { describe, expect, test } from 'vitest';
import type { GuaranteeTerms } from '../guarantee';
import {
  applyGuaranteeRecourse,
  createGuaranteeLedger,
  guaranteeCapRemaining,
  guaranteeVisibleTo,
  guaranteesGuaranteedBy,
  guaranteesVisibleTo,
  registerGuarantee,
  resolveGuaranteeRecourse,
} from './guaranteeRegister';

const guarantee = (id: string, overrides: Partial<GuaranteeTerms> = {}): GuaranteeTerms => ({
  version: 'credit-guarantee-v1',
  guaranteeId: id,
  contractId: `contract-${id}`,
  guarantorId: 'r-guarantor',
  debtorId: 'r-debtor',
  creditorId: 'r-creditor',
  maxAmount: 1_000,
  agreedAt: 0,
  ...overrides,
});

describe('credit-guarantee-v1 visibility', () => {
  test('only the three parties see their own contract', () => {
    const ledger = createGuaranteeLedger([guarantee('g-1')]);
    expect(guaranteeVisibleTo(ledger, 'g-1', 'r-guarantor')).toBeDefined();
    expect(guaranteeVisibleTo(ledger, 'g-1', 'r-debtor')).toBeDefined();
    expect(guaranteeVisibleTo(ledger, 'g-1', 'r-creditor')).toBeDefined();
    expect(guaranteeVisibleTo(ledger, 'g-1', 'r-stranger')).toBeUndefined();
    expect(guaranteesVisibleTo(ledger, 'r-stranger')).toEqual([]);
  });

  test('a guarantor never sees the debtor’s second-layer guarantee', () => {
    const first = guarantee('g-first', {
      guarantorId: 'r-outer',
      debtorId: 'r-debtor',
      creditorId: 'r-creditor',
    });
    // The debtor gives a second guarantee to another creditor; r-outer is not a party to it.
    const second = guarantee('g-second', {
      guarantorId: 'r-other-guarantor',
      debtorId: 'r-debtor',
      creditorId: 'r-other-creditor',
    });
    const ledger = createGuaranteeLedger([first, second]);
    expect(guaranteesVisibleTo(ledger, 'r-outer').map((terms) => terms.guaranteeId)).toEqual([
      'g-first',
    ]);
    expect(
      guaranteesVisibleTo(ledger, 'r-other-guarantor').map((terms) => terms.guaranteeId),
    ).toEqual(['g-second']);
    expect(guaranteesGuaranteedBy(ledger, 'r-outer').map((terms) => terms.guaranteeId)).toEqual([
      'g-first',
    ]);
    expect(guaranteesGuaranteedBy(ledger, 'r-debtor')).toEqual([]);
  });
});

describe('credit-guarantee-v1 recourse', () => {
  test('takes only the existing balance up to the cap and records the shortfall', () => {
    const ledger = createGuaranteeLedger([guarantee('g-1', { maxAmount: 300 })]);
    const balances = { 'r-guarantor': 100, 'r-creditor': 0 };
    const resolved = resolveGuaranteeRecourse({
      ledger,
      guaranteeId: 'g-1',
      amount: 300,
      at: 1,
      balances,
    });
    expect(resolved.accepted).toBe(true);
    if (!resolved.accepted) return;
    expect(resolved.value.steps).toEqual([
      {
        guaranteeId: 'g-1',
        contractId: 'contract-g-1',
        debtorId: 'r-debtor',
        guarantorId: 'r-guarantor',
        creditorId: 'r-creditor',
        amount: 100,
        at: 1,
      },
    ]);
    expect(resolved.value.unpayable).toBe(200);
    // The caller's balance map is not mutated.
    expect(balances['r-guarantor']).toBe(100);
  });

  test('a shortfall continues along a second guarantee (multi-hop real recourse)', () => {
    const first = guarantee('g-first', {
      guarantorId: 'r-g1',
      debtorId: 'r-firm',
      creditorId: 'r-creditor',
      maxAmount: 500,
    });
    const backstop = guarantee('g-backstop', {
      guarantorId: 'r-g2',
      debtorId: 'r-g1',
      creditorId: 'r-creditor',
      maxAmount: 500,
    });
    const ledger = createGuaranteeLedger([first, backstop]);
    const resolved = resolveGuaranteeRecourse({
      ledger,
      guaranteeId: 'g-first',
      amount: 500,
      at: 2,
      balances: { 'r-g1': 200, 'r-g2': 400, 'r-creditor': 0 },
    });
    expect(resolved.accepted).toBe(true);
    if (!resolved.accepted) return;
    expect(
      resolved.value.steps.map((step) => [step.guaranteeId, step.guarantorId, step.amount]),
    ).toEqual([
      ['g-first', 'r-g1', 200],
      ['g-backstop', 'r-g2', 300],
    ]);
    expect(resolved.value.unpayable).toBe(0);
  });

  test('a cycle stops instead of looping, and the cap is never exceeded across recourses', () => {
    const a = guarantee('g-a', {
      guarantorId: 'r-a',
      debtorId: 'r-b',
      creditorId: 'r-creditor',
      maxAmount: 100,
    });
    const b = guarantee('g-b', {
      guarantorId: 'r-b',
      debtorId: 'r-a',
      creditorId: 'r-creditor',
      maxAmount: 100,
    });
    const ledger = createGuaranteeLedger([a, b]);
    const resolved = resolveGuaranteeRecourse({
      ledger,
      guaranteeId: 'g-a',
      amount: 100,
      at: 1,
      balances: { 'r-a': 100, 'r-b': 100 },
    });
    expect(resolved.accepted).toBe(true);
    if (!resolved.accepted) return;
    expect(resolved.value.steps).toHaveLength(1);
    expect(resolved.value.unpayable).toBe(0);

    const used = applyGuaranteeRecourse(ledger, resolved.value.steps[0]!);
    expect(guaranteeCapRemaining(used, 'g-a')).toBe(0);
    expect(() =>
      applyGuaranteeRecourse(used, {
        ...resolved.value.steps[0]!,
        amount: 1,
      }),
    ).toThrow('recourse-above-cap');
  });

  test('registering the same guarantee twice is refused', () => {
    const ledger = createGuaranteeLedger([guarantee('g-1')]);
    expect(() => registerGuarantee(ledger, guarantee('g-1'))).toThrow('duplicate');
  });
});
