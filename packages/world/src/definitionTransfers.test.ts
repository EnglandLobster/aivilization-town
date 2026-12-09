import { asAgentId } from '@aivilization/sim-core';
import {
  balanceOfPaymentsReport,
  boundaryFlowsOfTransaction,
  emptyCommonAccountsState,
  type DefinitionTransferSchedule,
} from '@aivilization/economy';
import { describe, expect, test } from 'vitest';
import {
  applyDefinitionTransferPosted,
  createWorldProjection,
  planDefinitionTransferEvents,
  type WorldProjection,
} from './index';

const DAY = 86_400_000;

const schedule: DefinitionTransferSchedule = {
  version: 'definition-transfers-v1',
  currency: 'CNY',
  rules: [
    { ruleId: 'grant', kind: 'superior-grant', cadence: 'monthly', perCapita: 2, perOffice: 10 },
    {
      ruleId: 'remit',
      kind: 'remittance',
      cadence: 'monthly',
      fixedAmount: 30,
      householdId: 'house-1',
    },
  ],
};

function command(id = 'cmd-transfer') {
  return { id, simulationId: 'sim-transfer', issuedAt: 30 * DAY, actorId: 'r1' };
}

function world() {
  return createWorldProjection({
    agents: [
      {
        agentId: asAgentId('r1'),
        locationId: null,
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 100,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
    ],
    clock: { now: 30 * DAY, tickDurationMs: 1_000 },
    moneySupply: 100,
  });
}

function worldWithHousehold() {
  const base = world();
  const common = emptyCommonAccountsState();
  return {
    ...base,
    commonAccounts: {
      ...common,
      accounts: {
        'house-1': {
          id: 'house-1',
          collectiveId: 'house-1',
          title: 'household',
          balance: 5,
          revision: 1,
          controlVersion: 1,
          status: 'open' as const,
          createdBy: 'r1',
          at: 0,
        },
      },
    },
  };
}

describe('definition-transfer handler', () => {
  test('a period posts one event per rule with the rule and period trace', () => {
    const events = planDefinitionTransferEvents({
      command: command(),
      schedule,
      at: 30 * DAY,
      eligiblePeople: 4,
      filledOffices: 2,
      nextSequence: 7,
    });
    expect(events.map((event) => event.payload.ruleId)).toEqual(['grant', 'remit']);
    expect(events[0]?.sequence).toBe(7);
    expect(events[1]?.sequence).toBe(8);
    expect(events[0]?.payload.period).toBe('monthly:1');
    expect(events[0]?.payload.amount).toBe(28);
    expect(events[1]?.payload.accountId).toBe('collective:house-1');
    for (const event of events)
      expect(event.payload.transaction?.entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(
        0,
      );
  });

  test('no boundary means no event, and all postings carry outside transfers', () => {
    expect(
      planDefinitionTransferEvents({
        command: command(),
        schedule,
        at: 15 * DAY,
        eligiblePeople: 4,
        filledOffices: 2,
        nextSequence: 1,
      }),
    ).toEqual([]);
    const events = planDefinitionTransferEvents({
      command: command(),
      schedule,
      at: 30 * DAY,
      eligiblePeople: 4,
      filledOffices: 2,
      nextSequence: 1,
    });
    const flows = events.flatMap((event) =>
      boundaryFlowsOfTransaction(event.payload.transaction!, { at: event.payload.at }),
    );
    expect(flows.map((flow) => flow.category)).toEqual(['transfers', 'transfers']);
    expect(flows.map((flow) => flow.direction)).toEqual(['in', 'in']);
  });
});

describe('definition-transfer applier', () => {
  test('a grant credits the treasury and a remittance credits the household account', () => {
    const before = worldWithHousehold();
    const [grant, remit] = planDefinitionTransferEvents({
      command: command(),
      schedule,
      at: 30 * DAY,
      eligiblePeople: 4,
      filledOffices: 2,
      nextSequence: 1,
    });
    if (grant === undefined || remit === undefined) throw new Error('expected two postings');
    const afterGrant = applyDefinitionTransferPosted(before, grant);
    expect(afterGrant.treasury).toBe(28);
    expect(afterGrant.moneySupply).toBe(128);
    const afterRemit = applyDefinitionTransferPosted(afterGrant, remit);
    expect(afterRemit.commonAccounts?.accounts['house-1']?.balance).toBe(35);
    expect(afterRemit.commonAccounts?.accounts['house-1']?.revision).toBe(2);
    expect(afterRemit.moneySupply).toBe(158);

    const flows = [
      ...boundaryFlowsOfTransaction(grant.payload.transaction!, { at: 30 * DAY }),
      ...boundaryFlowsOfTransaction(remit.payload.transaction!, { at: 30 * DAY }),
    ];
    const report = balanceOfPaymentsReport({
      flows,
      source: { simulationId: 'sim-transfer', seed: 's', manifestDigest: 'd' },
      evidence: 'scripted-town',
      window: { from: 0, to: 30 * DAY },
      currency: 'CNY',
      moneySupplyChange: afterRemit.moneySupply - before.moneySupply,
    });
    expect(report.unclassified.count).toBe(0);
    expect(report.monetaryAuthority.net).toBe(0);
    expect(report.reconciliation.reconciled).toBe(true);
    expect(report.totals.byCategory.find((line) => line.category === 'transfers')?.credits).toBe(
      58,
    );
  });

  test('agent, enterprise and unknown account targets are each handled explicitly', () => {
    const before = world();
    const [grant] = planDefinitionTransferEvents({
      command: command(),
      schedule,
      at: 30 * DAY,
      eligiblePeople: 4,
      filledOffices: 2,
      nextSequence: 1,
    });
    if (grant === undefined) throw new Error('expected a posting');

    const toAgent = {
      ...grant,
      payload: { ...grant.payload, accountId: 'agent:r1' },
    };
    expect(applyDefinitionTransferPosted(before, toAgent).agents.r1?.balance).toBe(128);

    const enterprise = {
      enterpriseId: 'e1',
      name: 'Mill',
      ownerAgentId: asAgentId('r1'),
      occupationName: 'miller',
      balance: 10,
      inventory: {},
      maxEmployees: 1,
      employeeAgentIds: [],
      status: 'active' as const,
      foundedAt: 0,
      cumulativeSales: 0,
      cumulativePurchases: 0,
      cumulativeWages: 0,
    };
    const withEnterprise = { ...before, enterprises: { e1: enterprise } };
    const toEnterprise = {
      ...grant,
      payload: { ...grant.payload, accountId: 'enterprise:e1' },
    };
    expect(
      applyDefinitionTransferPosted(withEnterprise, toEnterprise).enterprises.e1?.balance,
    ).toBe(38);

    const unknown = {
      ...grant,
      payload: { ...grant.payload, accountId: 'market:mystery' },
    };
    expect(() => applyDefinitionTransferPosted(before, unknown)).toThrow(
      'definition-transfer-unknown-account',
    );
    const unknownAgent = {
      ...grant,
      payload: { ...grant.payload, accountId: 'agent:missing' },
    };
    expect(() => applyDefinitionTransferPosted(before, unknownAgent)).toThrow(
      'definition-transfer-unknown-account',
    );
    const unknownEnterprise = {
      ...grant,
      payload: { ...grant.payload, accountId: 'enterprise:missing' },
    };
    expect(() => applyDefinitionTransferPosted(before, unknownEnterprise)).toThrow(
      'definition-transfer-unknown-account',
    );
  });

  test('an event naming an unknown account is refused instead of losing money', () => {
    const before = world();
    const [grant] = planDefinitionTransferEvents({
      command: command(),
      schedule: {
        ...schedule,
        rules: [
          {
            ruleId: 'r',
            kind: 'remittance',
            cadence: 'monthly',
            fixedAmount: 1,
            householdId: 'missing',
          },
        ],
      },
      at: 30 * DAY,
      eligiblePeople: 1,
      filledOffices: 0,
      nextSequence: 1,
    });
    if (grant === undefined) throw new Error('expected a posting');
    expect(() => applyDefinitionTransferPosted(before, grant)).toThrow(
      'definition-transfer-unknown-account',
    );
  });
});

describe('definition-transfer boundaries are enumerated, never sampled', () => {
  test('a step that jumps over a boundary still posts it, exactly once', () => {
    const over = planDefinitionTransferEvents({
      command: command('jump'),
      schedule,
      from: 30 * DAY - 1_000,
      at: 30 * DAY + 1,
      eligiblePeople: 4,
      filledOffices: 2,
      nextSequence: 1,
    });
    expect(over.map((event) => [event.payload.ruleId, event.payload.at])).toEqual([
      ['grant', 30 * DAY],
      ['remit', 30 * DAY],
    ]);
    // The next step starts at the previous end; the paid boundary is not inside it.
    expect(
      planDefinitionTransferEvents({
        command: command('after'),
        schedule,
        from: 30 * DAY + 1,
        at: 31 * DAY,
        eligiblePeople: 4,
        filledOffices: 2,
        nextSequence: 1,
      }),
    ).toEqual([]);
  });

  test('a long step posts every boundary it covers, in order', () => {
    const events = planDefinitionTransferEvents({
      command: command('long'),
      schedule,
      from: 0,
      at: 61 * DAY,
      eligiblePeople: 4,
      filledOffices: 2,
      nextSequence: 3,
    });
    expect(events.map((event) => [event.payload.period, event.payload.ruleId])).toEqual([
      ['monthly:1', 'grant'],
      ['monthly:1', 'remit'],
      ['monthly:2', 'grant'],
      ['monthly:2', 'remit'],
    ]);
    expect(events.map((event) => event.sequence)).toEqual([3, 4, 5, 6]);
    expect(new Set(events.map((event) => event.id)).size).toBe(4);
  });

  test('a remittance that names its recipient credits that resident', () => {
    const [remit] = planDefinitionTransferEvents({
      command: command('to-resident'),
      schedule: {
        ...schedule,
        rules: [
          {
            ruleId: 'remit-r1',
            kind: 'remittance',
            cadence: 'monthly',
            fixedAmount: 30,
            householdId: 'house-1',
            recipientResidentId: 'r1',
          },
        ],
      },
      from: 0,
      at: 30 * DAY,
      eligiblePeople: 1,
      filledOffices: 0,
      nextSequence: 1,
    });
    if (remit === undefined) throw new Error('expected a posting');
    expect(remit.payload.accountId).toBe('agent:r1');
    const after = applyDefinitionTransferPosted(world(), remit);
    expect(after.agents.r1?.balance).toBe(130);
    expect(after.moneySupply).toBe(130);
  });

  test('a recipient who has left the town is skipped and the rest of the period still posts', () => {
    const rules: DefinitionTransferSchedule['rules'] = [
      ...schedule.rules,
      ...['r1', 'gone'].map((recipient) => ({
        ruleId: `remit-${recipient}`,
        kind: 'remittance' as const,
        cadence: 'monthly' as const,
        fixedAmount: 40,
        householdId: 'house-1',
        recipientResidentId: recipient,
      })),
      // A household account that was never opened (or was closed) is skipped the same way.
      {
        ruleId: 'remit-closed',
        kind: 'remittance',
        cadence: 'monthly',
        fixedAmount: 5,
        householdId: 'house-closed',
      },
    ];
    const before: WorldProjection = worldWithHousehold();
    const plan = (projection?: WorldProjection) =>
      planDefinitionTransferEvents({
        command: command('dead-recipient'),
        schedule: { ...schedule, rules },
        from: 0,
        at: 30 * DAY,
        eligiblePeople: 1,
        filledOffices: 0,
        nextSequence: 1,
        ...(projection === undefined ? {} : { projection }),
      });
    // Without the projection the dead recipient's posting is built and its applier refuses it.
    const blind = plan();
    expect(blind.map((event) => event.payload.ruleId)).toContain('remit-gone');
    expect(() =>
      blind.reduce((projection, event) => applyDefinitionTransferPosted(projection, event), before),
    ).toThrow('definition-transfer-unknown-account');

    const events = plan(before);
    expect(events.map((event) => event.payload.ruleId)).toEqual(['grant', 'remit', 'remit-r1']);
    expect(events.map((event) => event.sequence)).toEqual([1, 2, 3]);
    const after = events.reduce(
      (projection, event) => applyDefinitionTransferPosted(projection, event),
      before,
    );
    expect(after.treasury).toBe(2);
    expect(after.commonAccounts?.accounts['house-1']?.balance).toBe(35);
    expect(after.agents.r1?.balance).toBe(140);
    const paid = events.reduce((sum, event) => sum + event.payload.amount, 0);
    expect(paid).toBe(72);
    expect(after.moneySupply - before.moneySupply).toBe(paid);
    const report = balanceOfPaymentsReport({
      flows: events.flatMap((event) =>
        boundaryFlowsOfTransaction(event.payload.transaction!, { at: event.payload.at }),
      ),
      source: { simulationId: 'sim-transfer', seed: 's', manifestDigest: 'd' },
      evidence: 'scripted-town',
      window: { from: 0, to: 30 * DAY },
      currency: 'CNY',
      moneySupplyChange: after.moneySupply - before.moneySupply,
    });
    expect(report.reconciliation.reconciled).toBe(true);
  });
});
