import { describe, expect, test } from 'vitest';
import { calculateCirculatingMoneyDelta, type SectorTaxSchedule } from '@aivilization/economy';
import { createLandTenureLedger, type LandParcel } from '@aivilization/premises';
import type { PublicAction, PublicProposal } from '@aivilization/governance';
import { createInMemoryLienPort } from '../ports';
import { decideLandTenureAction } from './landTenure';
import { chargeSectorTax, decideSectorTaxAction, sectorTaxScheduleOf } from './sectorTax';

const parcel: LandParcel = {
  version: 'land-tenure-v1',
  parcelId: 'parcel-1',
  owner: 'public',
  areaSqm: 200,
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
    version: 'public-sector-tax',
    items: [{ industryTag: 'milling', rate: 0.03, threshold: 0 }],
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
    version: 'sector-tax',
    items: [{ industryTag: 'milling', rate: 0.03, threshold: 100 }],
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

  test('an individual assessment uses the agent account, in whole cents', () => {
    const result = chargeSectorTax({
      schedule,
      assessmentId: 'tax-2',
      subject: { kind: 'good', id: 'sale-1', industryTag: 'milling', base: 210 },
      payer: { kind: 'agent', id: 'a' },
      treasuryAccountId: 'town',
      at: 10,
    });
    expect(result.accepted).toBe(true);
    if (result.accepted)
      expect(result.charge.transaction?.entries[0]).toMatchObject({
        account: { accountId: 'agent:a' },
        amount: -3,
      });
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
            version: 'public-sector-tax',
            items: [{ industryTag: 'baking', rate: 0.01, threshold: 0 }],
          },
        },
        'p1',
        10,
        'executed',
      ),
    });
    expect(sectorTaxScheduleOf(executed, schedule)).toEqual({
      version: 'sector-tax',
      items: [{ industryTag: 'baking', rate: 0.01, threshold: 0 }],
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
            items: [{ industryTag: 'x', rate: -0.01, threshold: 0 }],
          },
        }),
      ),
    ).toMatchObject({ accepted: false });
  });
});
