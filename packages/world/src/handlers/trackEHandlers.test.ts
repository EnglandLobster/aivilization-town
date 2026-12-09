import { describe, expect, test } from 'vitest';
import { calculateCirculatingMoneyDelta, type SectorTaxSchedule } from '@aivilization/economy';
import {
  createLandTenureLedger,
  decidePublicLandGrant,
  type LandParcel,
  type LandGrantPolicy,
} from '@aivilization/premises';
import type { PublicAction, PublicProposal } from '@aivilization/governance';
import { createInMemoryLienPort } from '../ports';
import {
  decideLandTenureAction,
  handleAgentSignLeaseCommand,
  handleLeaseRentDueCommand,
  handleLeaseTransferCommand,
} from './landTenure';
import { chargeSectorTax, decideSectorTaxAction, sectorTaxScheduleOf } from './sectorTax';

const parcel: LandParcel = {
  version: 'land-tenure-v1',
  parcelId: 'parcel-1',
  owner: 'public',
  areaSqm: 200,
  use: 'workshop',
};
const policy: LandGrantPolicy = {
  version: 'land-tenure-v1',
  termMs: 1_000,
  basePremium: 50,
  use: 'workshop',
};
const due = { version: 'due-schedule-v1', cadence: 'daily', firstDueAt: 100, graceMs: 0 } as const;

function proposal(
  action: PublicAction,
  id = 'p1',
  executedAt = 1,
  status: PublicProposal['status'] = 'approved',
): PublicProposal {
  return {
    id,
    revision: 4,
    authorId: 'a',
    text: '居民写下的具体公共参数',
    action,
    procedureRevision: 1,
    procedure: {
      electorate: ['a', 'b'],
      minimumTurnout: 1,
      minimumYes: 1,
      allowVoteChanges: true,
      minimumVotingMs: 1,
      maximumVotingMs: 10,
      executionWindowMs: 10,
      executors: 'electorate',
    },
    createdAt: 0,
    closesAt: 1,
    expiresAt: 2,
    votes: {},
    voteChanges: {},
    status,
    ...(status === 'approved' || status === 'executed'
      ? { closedAt: 1, closedBy: 'c', result: { yes: 2, no: 0, abstain: 0 } }
      : {}),
    ...(status === 'executed' ? { executedAt, executedBy: 'a', effectIds: ['e'] } : {}),
  };
}

const sectorTaxAction: PublicAction = {
  kind: 'set-sector-tax',
  expectedRevision: 1,
  terms: {
    version: 'public-sector-tax-v1',
    currency: 'CNY',
    items: [{ industryTag: 'milling', rateBps: 300, threshold: 0 }],
  },
};
const landAction: PublicAction = {
  kind: 'set-land-tenure',
  expectedRevision: 1,
  terms: {
    version: 'public-land-tenure-v1',
    termMs: 60_000,
    basePremium: 50,
    use: 'workshop',
  },
};

const world = (proposals: Readonly<Record<string, PublicProposal>>) => ({
  publicGovernance: { authority: { proposals } },
});

describe('land-tenure handler', () => {
  test('a public grant with a premium yields one balanced transfer into the treasury', () => {
    const ledger = createLandTenureLedger([parcel]);
    const result = handleAgentSignLeaseCommand({
      command: {
        id: 'cmd-1',
        issuedAt: 0,
        payload: {
          leaseId: 'lease-root',
          parcelId: 'parcel-1',
          lessorId: 'public',
          lesseeId: 'a',
          use: 'workshop',
          from: 0,
          to: 1_000,
          rentPerPeriod: 10,
          due,
          premium: 100,
        },
      },
      ledger,
      grantPolicy: policy,
      payerBalance: 100,
      treasuryAccountId: 'town',
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.transaction).toMatchObject({
      reason: 'land-grant-premium',
      entries: [
        { account: { accountId: 'agent:a' }, amount: -100 },
        { account: { accountId: 'treasury:town' }, amount: 100 },
      ],
    });
    expect(result.transaction && calculateCirculatingMoneyDelta(result.transaction)).toBe(0);
    expect(result.next.currentLeaseByParcel['parcel-1']).toBe('lease-root');
  });

  test('refuses a grant when the premium payer cannot cover it', () => {
    const ledger = createLandTenureLedger([parcel]);
    expect(
      handleAgentSignLeaseCommand({
        command: {
          id: 'cmd-1',
          issuedAt: 0,
          payload: {
            leaseId: 'lease-root',
            parcelId: 'parcel-1',
            lessorId: 'public',
            lesseeId: 'a',
            use: 'workshop',
            from: 0,
            to: 1_000,
            rentPerPeriod: 10,
            due,
            premium: 100,
          },
        },
        ledger,
        grantPolicy: policy,
        payerBalance: 99,
        treasuryAccountId: 'town',
      }),
    ).toEqual({ accepted: false, reason: 'lease:insufficient-premium' });
  });

  test('a non-public lessor without a holding cannot create a lease', () => {
    const ledger = createLandTenureLedger([parcel]);
    expect(
      handleAgentSignLeaseCommand({
        command: {
          id: 'cmd-1',
          issuedAt: 0,
          payload: {
            leaseId: 'lease-x',
            parcelId: 'parcel-1',
            lessorId: 'a',
            lesseeId: 'b',
            use: 'workshop',
            from: 0,
            to: 100,
            rentPerPeriod: 10,
            due,
          },
        },
        ledger,
        treasuryAccountId: 'town',
      }),
    ).toEqual({ accepted: false, reason: 'lease:not-current-holder' });
  });

  test('a pledged lease cannot transfer or sublease until the lien is released', () => {
    const granted = decidePublicLandGrant({
      ledger: createLandTenureLedger([parcel]),
      parcelId: 'parcel-1',
      policy,
      at: 0,
      leaseId: 'lease-root',
      granteeId: 'a',
      premium: 100,
      rentPerPeriod: 10,
      due,
    });
    if (!granted.accepted) throw new Error(granted.reason);
    const lien = createInMemoryLienPort([
      {
        pledgeId: 'p-1',
        assetId: 'lease-root',
        debtorId: 'a',
        lenderId: 'bank',
        value: 50,
      },
    ]);
    expect(
      handleLeaseTransferCommand({
        ledger: granted.next,
        leaseId: 'lease-root',
        fromId: 'a',
        toId: 'b',
        at: 10,
        lien,
      }),
    ).toEqual({ accepted: false, reason: 'lease:pledged' });
    expect(
      handleAgentSignLeaseCommand({
        command: {
          id: 'cmd-2',
          issuedAt: 10,
          payload: {
            leaseId: 'lease-child',
            parcelId: 'parcel-1',
            lessorId: 'a',
            lesseeId: 'b',
            use: 'workshop',
            from: 10,
            to: 90,
            rentPerPeriod: 4,
            due,
            parentLeaseId: 'lease-root',
          },
        },
        ledger: granted.next,
        lien,
        treasuryAccountId: 'town',
      }),
    ).toEqual({ accepted: false, reason: 'lease:pledged' });
    lien.release('lease-root');
    const moved = handleLeaseTransferCommand({
      ledger: granted.next,
      leaseId: 'lease-root',
      fromId: 'a',
      toId: 'b',
      at: 10,
      lien,
    });
    expect(moved.accepted).toBe(true);
  });

  test('rent is one transfer when paid and a breach fact with no transaction when not', () => {
    const granted = decidePublicLandGrant({
      ledger: createLandTenureLedger([parcel]),
      parcelId: 'parcel-1',
      policy,
      at: 0,
      leaseId: 'lease-root',
      granteeId: 'a',
      premium: 100,
      rentPerPeriod: 10,
      due,
    });
    if (!granted.accepted) throw new Error(granted.reason);
    const paid = handleLeaseRentDueCommand({
      ledger: granted.next,
      leaseId: 'lease-root',
      at: 100,
      payerBalance: 10,
      lessor: { kind: 'public', id: 'town' },
      treasuryAccountId: 'town',
      transactionId: 'rent-1',
    });
    expect(paid.accepted).toBe(true);
    if (!paid.accepted) return;
    expect(paid.transaction).toMatchObject({
      reason: 'land-lease-rent',
      entries: [
        { account: { accountId: 'agent:a' }, amount: -10 },
        { account: { accountId: 'treasury:town' }, amount: 10 },
      ],
    });
    const unpaid = handleLeaseRentDueCommand({
      ledger: granted.next,
      leaseId: 'lease-root',
      at: 100,
      payerBalance: 9,
      lessor: { kind: 'agent', id: 'b' },
      treasuryAccountId: 'town',
      transactionId: 'rent-2',
    });
    expect(unpaid.accepted).toBe(true);
    if (!unpaid.accepted) return;
    expect(unpaid.transaction).toBeUndefined();
    expect(unpaid.events[0]?.type).toBe('LeaseBreached');
    expect(
      handleLeaseRentDueCommand({
        ledger: granted.next,
        leaseId: 'missing',
        at: 100,
        payerBalance: 10,
        lessor: { kind: 'public', id: 'town' },
        treasuryAccountId: 'town',
        transactionId: 'rent-3',
      }),
    ).toEqual({ accepted: false, reason: 'lease:unknown-lease' });
  });

  test('the land-grant public action checks the exact revision and bounds', () => {
    const accepted = decideLandTenureAction(
      world({ p1: proposal(landAction) }),
      proposal(landAction),
    );
    expect(accepted).toEqual({ accepted: true, action: landAction.terms });
    expect(
      decideLandTenureAction(
        world({ p1: proposal(landAction) }),
        proposal({ ...landAction, expectedRevision: 2 }),
      ),
    ).toEqual({ accepted: false, reason: 'public-parameter-revision-conflict' });
  });
});

describe('sector-tax handler', () => {
  const schedule: SectorTaxSchedule = {
    version: 'sector-tax-v1',
    currency: 'CNY',
    items: [{ industryTag: 'milling', rateBps: 300, threshold: 100 }],
  };

  test('an enterprise assessment moves exactly its tax from the firm to the treasury', () => {
    const result = chargeSectorTax({
      schedule,
      assessmentId: 'tax-1',
      subject: { kind: 'process', id: 'batch-1', industryTag: 'milling', base: 1_100 },
      payer: { kind: 'enterprise', id: 'mill' },
      treasuryAccountId: 'town',
      at: 10,
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.charge.amount).toBe(30);
    expect(result.charge.transaction).toMatchObject({
      entries: [
        { account: { accountId: 'enterprise:mill' }, amount: -30 },
        { account: { accountId: 'treasury:town' }, amount: 30 },
      ],
    });
    expect(
      result.charge.transaction && calculateCirculatingMoneyDelta(result.charge.transaction),
    ).toBe(0);
  });

  test('an individual assessment uses the agent account', () => {
    const result = chargeSectorTax({
      schedule,
      assessmentId: 'tax-2',
      subject: { kind: 'good', id: 'sale-1', industryTag: 'milling', base: 200 },
      payer: { kind: 'agent', id: 'a' },
      treasuryAccountId: 'town',
      at: 10,
    });
    expect(result.accepted).toBe(true);
    if (result.accepted)
      expect(result.charge.transaction?.entries[0]?.account.accountId).toBe('agent:a');
  });

  test('a zero assessment records no entry', () => {
    const result = chargeSectorTax({
      schedule,
      assessmentId: 'tax-3',
      subject: { kind: 'good', id: 'sale-1', industryTag: 'milling', base: 100 },
      payer: { kind: 'agent', id: 'a' },
      treasuryAccountId: 'town',
      at: 10,
    });
    expect(result.accepted).toBe(true);
    if (result.accepted) {
      expect(result.charge.amount).toBe(0);
      expect(result.charge.transaction).toBeUndefined();
    }
  });

  test('a negative base is refused', () => {
    expect(
      chargeSectorTax({
        schedule,
        assessmentId: 'tax-4',
        subject: { kind: 'good', id: 'sale-1', industryTag: 'milling', base: -1 },
        payer: { kind: 'agent', id: 'a' },
        treasuryAccountId: 'town',
        at: 10,
      }),
    ).toEqual({ accepted: false, reason: 'sector-tax:negative-base' });
  });

  test('the executed public decision is the schedule in force, otherwise the seed is', () => {
    const executed = world({
      p1: proposal(
        {
          kind: 'set-sector-tax',
          expectedRevision: 1,
          terms: {
            version: 'public-sector-tax-v1',
            currency: 'USD',
            items: [{ industryTag: 'baking', rateBps: 100, threshold: 0 }],
          },
        },
        'p1',
        10,
        'executed',
      ),
    });
    expect(sectorTaxScheduleOf(executed, schedule)).toEqual({
      version: 'sector-tax-v1',
      currency: 'USD',
      items: [{ industryTag: 'baking', rateBps: 100, threshold: 0 }],
    });
    expect(sectorTaxScheduleOf(world({}), schedule)).toBe(schedule);
    expect(
      decideSectorTaxAction(executed, proposal({ ...sectorTaxAction, expectedRevision: 2 })),
    ).toEqual({ accepted: true, action: sectorTaxAction.terms });
    expect(
      decideSectorTaxAction(world({}), proposal({ ...sectorTaxAction, expectedRevision: 2 })),
    ).toEqual({ accepted: false, reason: 'public-parameter-revision-conflict' });
    expect(
      decideSectorTaxAction(
        world({}),
        proposal({
          kind: 'set-sector-tax',
          expectedRevision: 1,
          terms: {
            ...sectorTaxAction.terms,
            items: [{ industryTag: 'x', rateBps: -1, threshold: 0 }],
          },
        }),
      ),
    ).toMatchObject({ accepted: false });
  });
});
