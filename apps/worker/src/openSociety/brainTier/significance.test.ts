/**
 * The significant-event closed set (RFC W4 §4, frozen in `w4BrainTerms.ts`) read from one commit:
 * each kind is recognised from the committed fact that carries it, only for residents of the town
 * (an enterprise resolves to its controller), deduplicated per commit. W4.F adds the depositors of
 * a bank put into resolution (read from the bank's book before the filing) and the borrower of a
 * W3 mortgage read from the world's property ledger.
 */
import { describe, expect, test } from 'vitest';
import type { OpenAgentBrainTiersPolicy } from '@aivilization/agent-runtime';
import type { OpenSocietyEffects, OpenSocietyState } from '../types';
import { enterpriseControllerId, healthBelowThreshold, significantEventsOf } from './significance';

const policy = {
  version: 'heterogeneous-brain-v1',
  tierAShareCapBps: 1_000,
  significantEventWindowHours: 24,
  tierCQuietDays: 3,
  tierBInterruptLatencyMs: 3_600_000,
  largeTradeShareBps: 2_000,
  healthThreshold: 30,
  organisationSeatEmployees: 3,
} as OpenAgentBrainTiersPolicy;

const residents = ['r1', 'r2', 'r3', 'owner'];
const before = {
  residents: Object.fromEntries(residents.map((id) => [id, {}])),
  world: {
    agents: {
      r1: { balance: 100, physiology: { health: 10 } },
      r2: { balance: 1_000, physiology: { health: 90 } },
      r3: { balance: 0 },
      owner: { balance: 50 },
    },
    enterprises: {
      firm: { ownerAgentId: 'owner' },
      held: { ownerAgentId: 'r2', control: { controller: { kind: 'resident', id: 'r3' } } },
    },
    residentCommerce: { orders: { existing: {} }, requests: { old: {} } },
    w4Banking: {
      banks: {
        bank: {
          ledger: {
            deposits: {
              a: { holderId: 'r1', balanceCents: 10 },
              b: { holderId: 'r2', balanceCents: 0 },
            },
            termDeposits: { t: { holderId: 'r3', principalCents: 5 } },
          },
        },
      },
    },
    w3Property: {
      mortgages: { mortgages: { m1: { terms: { borrowerId: 'r2' } } } },
    },
  },
  collaboration: { proposals: { same: { termsRevision: 2 } } },
  communication: { invitations: { known: {} } },
  w3: { families: { legacy: { mortgages: { m2: { borrowerId: 'r3' } } } } },
} as unknown as OpenSocietyState;

const world = (type: string, payload: unknown) => ({ type, payload });
const hitsOf = (effects: Partial<OpenSocietyEffects>) =>
  significantEventsOf({ before, effects: effects, policy }).map(
    (hit) => `${hit.residentId}|${hit.event}`,
  );

describe('significant events of one commit', () => {
  test('named messages, proposals and invitations ask a resident in particular', () => {
    expect(
      hitsOf({
        informationEvents: [
          { type: 'MessageSent', message: { recipientId: 'r1' } },
          { type: 'MessageSent', message: { recipientId: 'outsider' } },
          { type: 'Other' },
        ] as never,
        collaborationEvents: [
          {
            type: 'ProposalChanged',
            proposal: {
              id: 'new',
              status: 'open',
              termsRevision: 1,
              participants: ['r2', 'r3'],
              consents: { r3: true },
            },
          },
          {
            type: 'ProposalChanged',
            proposal: {
              id: 'same',
              status: 'open',
              termsRevision: 2,
              participants: ['r1'],
              consents: {},
            },
          },
          { type: 'ProposalChanged', proposal: { id: 'x', status: 'closed' } },
        ] as never,
        communicationEvents: [
          {
            type: 'GroupInvitationChanged',
            invitation: { id: 'fresh', kind: 'invite', status: 'pending', residentId: 'r3' },
          },
          {
            type: 'GroupInvitationChanged',
            invitation: { id: 'known', kind: 'invite', status: 'pending', residentId: 'r1' },
          },
          {
            type: 'GroupInvitationChanged',
            invitation: { id: 'req', kind: 'request', status: 'pending', residentId: 'r1' },
          },
        ] as never,
      }),
    ).toEqual([
      'r1|named-message-offer-or-summons',
      'r2|named-message-offer-or-summons',
      'r3|named-message-offer-or-summons',
    ]);
  });

  test('summons, orders, payment requests and large trades', () => {
    expect(
      hitsOf({
        worldEvents: [
          world('ResidentCourtCommitted', {
            event: { type: 'CourtCaseFiled', case: { respondentId: 'r1' } },
          }),
          world('ResidentCourtCommitted', { event: { type: 'Other' } }),
          world('ResidentCourtCommitted', {}),
          world('ResidentCommerceCommitted', {
            events: [
              null,
              {
                type: 'OrderChanged',
                order: { id: 'o1', status: 'settled', total: 30, buyerId: 'r1', sellerId: 'r2' },
              },
              {
                type: 'OrderChanged',
                order: { id: 'o2', status: 'completed', price: 1, sellerId: 'r3' },
              },
              { type: 'OrderChanged', order: { id: 'existing', status: 'open', sellerId: 'r1' } },
              { type: 'OrderChanged', order: { id: 'o3', status: 'open', sellerId: 'r2' } },
              { type: 'OrderChanged', order: { id: 'o4', status: 'cancelled', sellerId: 'r3' } },
              { type: 'PaymentRequestChanged', request: { id: 'new', payers: ['r3', 'nobody'] } },
              { type: 'PaymentRequestChanged', request: { id: 'old', payers: ['r1'] } },
              {
                type: 'PaymentRequestChanged',
                request: { id: 'closed', closed: true, payers: ['r1'] },
              },
              { type: 'PaymentRequestChanged', request: { id: 'nopayers' } },
            ],
          }),
          world('ResidentCommerceCommitted', {}),
          world('TradeExecuted', { agentId: 'r2', currencyQuantity: 250 }),
          world('TradeExecuted', { agentId: 'r2', currencyQuantity: 10 }),
          world('TradeExecuted', { agentId: 'r3' }),
        ] as never,
      }),
    ).toEqual([
      'r1|named-message-offer-or-summons',
      'r1|large-trade',
      'r3|large-trade',
      'r2|named-message-offer-or-summons',
      'r3|named-message-offer-or-summons',
      'r2|large-trade',
    ]);
  });

  test('insolvency, employment, public life and losses resolve enterprises to their controller', () => {
    expect(
      hitsOf({
        worldEvents: [
          world('InsolvencyAccepted', { record: { debtorId: 'firm' } }),
          world('InsolvencyAccepted', {}),
          world('EnterpriseInsolvencyStarted', { enterpriseId: 'held' }),
          world('EnterpriseBankruptcyDeclared', { enterpriseId: 'unknown-firm' }),
          world('EnterpriseEmployeeLeft', { agentId: 'r1' }),
          world('EnterpriseEmployeeLaidOff', { agentId: 'r2' }),
          world('PublicOfficesSettled', {
            settlement: {
              elections: [
                null,
                { winnerId: 'r1', tally: [{ candidateId: 'r2' }, null] },
                { winnerId: 'r3' },
              ],
              vacated: [{ holderId: 'owner' }, 7],
              seated: [{ residentId: 'r2' }, null],
            },
          }),
          world('PublicOfficesSettled', {}),
          world('ResidentPublicGovernanceCommitted', {
            events: [
              null,
              { type: 'PublicOfficeCandidacyChanged', actorId: 'r3', candidacy: {} },
              { type: 'PublicOfficeCandidacyChanged', actorId: 'r1', candidacy: null },
              { type: 'PublicOfficerRemoved', holderId: 'r1' },
            ],
          }),
          world('ResidentPublicGovernanceCommitted', {}),
          world('LossRecorded', { loss: { subjectId: 'firm' } }),
          world('LossRecorded', {}),
        ] as never,
      }),
    ).toEqual([
      'owner|own-insolvency-accepted',
      'r3|own-insolvency-accepted',
      'r1|employment-ended',
      'r2|employment-ended',
      'r1|notice-concerning-self',
      'r2|election-opened',
      'r3|notice-concerning-self',
      'owner|notice-concerning-self',
      'r2|notice-concerning-self',
      'r3|became-candidate',
      'owner|own-property-loss',
    ]);
  });

  test('mortgage and loan defaults, bank refusals and resolutions, assumptions and tax arrears', () => {
    expect(
      hitsOf({
        worldEvents: [
          world('MortgageDefaulted', { mortgageId: 'm1' }),
          world('MortgageDefaulted', { mortgageId: 'm2' }),
          world('MortgageDefaulted', { mortgageId: 'missing' }),
          world('MortgageDefaulted', {}),
          world('LoanDefaulted', { borrowerAgentId: 'r1' }),
          world('BankPaymentRefused', { holderId: 'owner' }),
          world('BankResolutionFiled', { resolution: { bankId: 'bank' } }),
          world('BankResolutionFiled', { resolution: { bankId: 'no-bank' } }),
          world('BankResolutionFiled', {}),
          world('BankDepositsAssumed', { accounts: [{ holderId: 'firm' }, null] }),
          world('BankDepositsAssumed', {}),
          world('TaxArrearsRecorded', { taxpayerId: 'held' }),
          world('SomethingElse', {}),
        ] as never,
      }),
    ).toEqual([
      'r2|own-mortgage-default',
      'r3|own-mortgage-default',
      'r1|own-mortgage-default',
      'owner|deposit-bank-refused-or-in-resolution',
      'r1|deposit-bank-refused-or-in-resolution',
      'r3|deposit-bank-refused-or-in-resolution',
      'r3|own-tax-arrears',
    ]);
    expect(hitsOf({})).toEqual([]);
  });

  test('controllers and the health predicate read committed state only', () => {
    expect(enterpriseControllerId(before, 'held')).toBe('r3');
    expect(enterpriseControllerId(before, 'firm')).toBe('owner');
    expect(enterpriseControllerId(before, 'none')).toBeUndefined();
    expect(healthBelowThreshold(before, 'r1', policy)).toBe(true);
    expect(healthBelowThreshold(before, 'r2', policy)).toBe(false);
    expect(healthBelowThreshold(before, 'r3', policy)).toBe(false);
  });
});
