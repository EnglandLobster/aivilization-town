import { describe, expect, test } from 'vitest';
import { compositionOf, createMoneyFlowMatrix, observationSectorOf } from './moneyFlow';

const SECTORS: Readonly<Record<string, string>> = {
  agent: 'household',
  enterprise: 'enterprise',
  treasury: 'treasury',
  bank: 'bank',
  market: 'outside',
  external: 'outside',
  'monetary-authority': 'monetary-authority',
  'public-service': 'public-service',
  collective: 'collective',
  estate: 'estate',
  mystery: 'unknown',
};

test('the observer map of an account sector is total and never guesses', () => {
  for (const [sector, observed] of Object.entries(SECTORS))
    expect(observationSectorOf(sector), sector).toBe(observed);
});

describe('the five-sector money flow matrix', () => {
  const composition = compositionOf({
    composition: { agents: 70, enterprises: 20, treasury: 10, bank: 5, ammPoolCurrency: 100 },
  });

  test('a missing residual sector in the composition counts as zero', () => {
    expect(composition).toEqual({
      household: 70,
      enterprise: 20,
      treasury: 10,
      bank: 5,
      publicService: 0,
      collective: 0,
      estate: 0,
      outside: 100,
    });
  });

  test('mint and burn go to the authority line, boundary flows to the net, and it reconciles', () => {
    const matrix = createMoneyFlowMatrix({
      currency: 'coin',
      window: { from: 0, to: 10 },
      openingMoneySupply: 100,
      closingMoneySupply: 105,
      composition: { ...composition, collective: 1, estate: 2, publicService: 3 },
      movements: [
        { from: 'monetary-authority', to: 'household', amount: 8 },
        { from: 'household', to: 'monetary-authority', amount: 2 },
        { from: 'outside', to: 'household', amount: 4 },
        { from: 'enterprise', to: 'outside', amount: 5 },
        { from: 'household', to: 'enterprise', amount: 3 },
        { from: 'household', to: 'enterprise', amount: 1 },
        { from: 'collective', to: 'household', amount: 2 },
        { from: 'outside', to: 'outside', amount: 9 },
        { from: 'household', to: 'treasury', amount: 0 },
      ],
    });
    expect(matrix.monetaryAuthority).toEqual({ injections: 8, withdrawals: 2, net: 6 });
    expect(matrix.conservation).toMatchObject({
      moneySupply: 105,
      boundaryNet: -1,
      monetaryAuthorityNet: 6,
      reconciled: true,
    });
    expect(matrix.flows).toEqual([
      { from: 'enterprise', to: 'outside', amount: 5, count: 1 },
      { from: 'household', to: 'enterprise', amount: 4, count: 2 },
      { from: 'outside', to: 'household', amount: 4, count: 1 },
      { from: 'outside', to: 'outside', amount: 9, count: 1 },
      { from: 'residual', to: 'household', amount: 2, count: 1 },
    ]);
    expect(matrix.residual.amount).toBe(6);
    expect(matrix.sectors.find((sector) => sector.sector === 'household')).toEqual({
      sector: 'household',
      balance: 70,
      inflow: 6,
      outflow: 4,
    });
  });

  test('an unexplained change in money supply is reported, not hidden', () => {
    const matrix = createMoneyFlowMatrix({
      currency: 'coin',
      window: { from: 0, to: 1 },
      openingMoneySupply: 100,
      closingMoneySupply: 90,
      composition,
      movements: [],
    });
    expect(matrix.conservation.reconciled).toBe(false);
    expect(matrix.flows).toEqual([]);
  });
});
