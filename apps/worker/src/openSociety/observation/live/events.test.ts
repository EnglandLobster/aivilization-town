import { expect, test } from 'vitest';
import type { OpenSocietyCommit } from '../../types';
import { accountingTransactions, counterpartyOf, observationSectorOf } from './events';

const commit = (worldEvents: readonly unknown[]) =>
  ({ worldEvents }) as unknown as OpenSocietyCommit;

test('observationSectorOf maps every economy sector and never guesses an unknown one', () => {
  expect(observationSectorOf('agent')).toBe('household');
  expect(observationSectorOf('enterprise')).toBe('enterprise');
  expect(observationSectorOf('treasury')).toBe('treasury');
  expect(observationSectorOf('bank')).toBe('bank');
  expect(observationSectorOf('market')).toBe('outside');
  expect(observationSectorOf('external')).toBe('outside');
  expect(observationSectorOf('monetary-authority')).toBe('monetary-authority');
  expect(observationSectorOf('public-service')).toBe('public-service');
  expect(observationSectorOf('collective')).toBe('collective');
  expect(observationSectorOf('estate')).toBe('estate');
  expect(observationSectorOf('not-a-sector')).toBe('unknown');
});

test('accountingTransactions finds only well-formed double entries at any nesting depth', () => {
  const valid = {
    transactionId: 'tx-1',
    reason: 'sale',
    entries: [
      { account: { accountId: 'agent:r1', sector: 'agent' }, amount: -5 },
      { account: { accountId: 'agent:r2', sector: 'agent' }, amount: 5 },
    ],
  };
  const invalid = {
    transactionId: 'tx-bad',
    entries: [
      { account: { accountId: 'agent:r1', sector: 'agent' }, amount: -5 },
      { account: { accountId: 'agent:r2', sector: 'agent' }, amount: '5' },
    ],
  };
  expect(accountingTransactions(null)).toEqual([]);
  expect(accountingTransactions({ nested: [valid, invalid] })).toEqual([
    {
      id: 'tx-1',
      reason: 'sale',
      entries: valid.entries,
    },
  ]);
  expect(
    accountingTransactions({
      ...valid,
      entries: [{ account: { accountId: 'agent:r1', sector: 'agent' }, amount: -5 }],
    }),
  ).toEqual([]);
  expect(
    accountingTransactions({
      ...valid,
      reason: undefined,
    }),
  ).toEqual([{ id: 'tx-1', reason: 'tx-1', entries: valid.entries }]);
});

test('counterpartyOf prefers the opposite accounting entry, then the recorded event shape', () => {
  const trade = commit([
    {
      type: 'ResidentCommerceCommitted',
      payload: {
        transaction: {
          transactionId: 'tx-1',
          reason: 'order',
          entries: [
            { account: { accountId: 'agent:r1', sector: 'agent' }, amount: -5 },
            { account: { accountId: 'agent:r2', sector: 'agent' }, amount: 5 },
          ],
        },
      },
    },
  ]);
  expect(counterpartyOf(trade, 'r1')).toEqual({ sector: 'household', id: 'agent:r2' });

  expect(
    counterpartyOf(commit([{ type: 'ExternalTradeExecuted', payload: { agentId: 'r1' } }]), 'r1'),
  ).toEqual({ sector: 'outside' });
  expect(
    counterpartyOf(commit([{ type: 'MedicalTreatmentCharged', payload: { agentId: 'r1' } }]), 'r1'),
  ).toEqual({ sector: 'outside' });
  expect(
    counterpartyOf(commit([{ type: 'IncomeTaxCharged', payload: { agentId: 'r1' } }]), 'r1'),
  ).toEqual({ sector: 'treasury' });
  expect(
    counterpartyOf(
      commit([
        { type: 'WagePaid', payload: { agentId: 'r1', fundingSource: 'mint', enterpriseId: 'e1' } },
      ]),
      'r1',
    ),
  ).toEqual({ sector: 'monetary-authority' });
  expect(
    counterpartyOf(
      commit([
        {
          type: 'WagePaid',
          payload: { agentId: 'r1', fundingSource: 'employer', enterpriseId: 'e1' },
        },
      ]),
      'r1',
    ),
  ).toEqual({ sector: 'enterprise', id: 'e1' });
  expect(
    counterpartyOf(
      commit([{ type: 'WagePaid', payload: { agentId: 'r1', fundingSource: 'employer' } }]),
      'r1',
    ),
  ).toEqual({ sector: 'enterprise' });
  expect(
    counterpartyOf(
      commit([{ type: 'WagePaid', payload: { agentId: 'r1', fundingSource: 'treasury' } }]),
      'r1',
    ),
  ).toEqual({ sector: 'treasury' });
  expect(
    counterpartyOf(
      commit([{ type: 'SafetyNetGranted', payload: { agentId: 'r1', fundingSource: 'mint' } }]),
      'r1',
    ),
  ).toEqual({ sector: 'monetary-authority' });
  expect(
    counterpartyOf(
      commit([{ type: 'PensionPaid', payload: { agentId: 'r1', fundingSource: 'treasury' } }]),
      'r1',
    ),
  ).toEqual({ sector: 'treasury' });
  expect(counterpartyOf(commit([]), 'r1')).toEqual({ sector: 'unknown' });
});
