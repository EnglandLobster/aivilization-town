import { asAgentId, createCommandEnvelope } from '@aivilization/sim-core';
import {
  applyPublicGovernanceEvent,
  applyPublicOfficesSettlement,
  createPublicGovernanceState,
  decidePublicOfficeCommand,
  decidePublicOfficesSettlement,
  enablePublicOfficesAuthority,
  enablePublicPaymentsAuthority,
  type OfficeNotice,
  type PublicAction,
  type PublicGovernanceState,
  type PublicJurisdictionGrant,
  type PublicOffice,
  type PublicOfficeCommand,
} from '@aivilization/governance';
import type { TownGovernancePolicy } from '@aivilization/society';
import { expect, test } from 'vitest';
import {
  applyWorldEvent,
  createWorldProjection,
  dispatchWorldCommand,
  publicOfficeNoticesDueEvents,
  residentPublicGovernanceCommand,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
} from './index';

/**
 * public-electorate-live-v1 / public-offices-v4 at the world boundary: a published office act is
 * re-decided on the world of its deadline, takes effect or lapses there, can be invalidated while
 * it waits, and the whole commit replays to the same projection. Scripted mechanism evidence on a
 * single-district synthetic world; no mature-run claim follows from it.
 */
const DAY = 86_400_000;
const HOUR = 3_600_000;
const SIM = 'sim-phase-b-governance';
const NOTICE: OfficeNotice = {
  settingNoticeMs: 2 * HOUR,
  largePaymentNoticeMs: 6 * HOUR,
  largePaymentShare: 0.02,
  seatingNoticeMs: 2 * HOUR,
};
const CHECKS = { maxDailyPayShare: 0.1, maxParameterStep: 2 };
const residents = ['a', 'b', 'c', 'd'];
const institution: TownGovernancePolicy = {
  policyVersion: 'test-public-bound-v1',
  allowedBudgetServices: ['education'],
  maximumAllocationPerCadence: 1000,
  maximumTreasuryReserve: 1000,
  maximumSubsidyBalanceFloor: 100,
  maximumSubsidyPerCadence: 10,
};
const grant: PublicJurisdictionGrant = {
  id: 'town',
  source: {
    kind: 'explicit-scenario-grant',
    version: 'fixture-v1',
    description: 'Explicit scenario public authority, not resident consent.',
  },
  residents,
  actions: ['set-tax', 'set-budget', 'set-subsidy', 'set-procedure', 'invalidate-decision'],
};
const offices: PublicOffice[] = [
  {
    id: 'mayor',
    title: 'Mayor',
    actions: ['set-tax', 'set-budget', 'set-subsidy', 'pay'],
    termMs: DAY,
    salaryPerDay: 24,
  },
];
const tax = (rate = 0.2): PublicAction => ({
  kind: 'set-tax',
  expectedRevision: 0,
  terms: { neutralRate: 0.1, tradeTaxRate: rate, incomeTaxBrackets: [{ upToAmount: null, rate }] },
});
const policies: WorldCommandPolicies = {
  satietyRecoveryByCommodity: {},
  maxSatiety: 100,
  wageCalculator: () => 0,
  laborCost: { energyCostPerHour: 0, satietyCostPerHour: 0 },
  criticalThresholds: { energy: 0, health: 0 },
};
const alive = (id: string) => residents.includes(id);

function agent(id: string, balance = 100) {
  return {
    agentId: asAgentId(id),
    physiology: { energy: 100, satiety: 100, health: 100 },
    educationScore: 0,
    balance,
    residentialTier: 1,
    job: 'Cleaner',
    inventory: {},
  };
}

/** A governance state with the mayor seated by election (v4 seats after its notice). */
function founded(notice: OfficeNotice | undefined): PublicGovernanceState {
  const base = createPublicGovernanceState(grant, {
    electorate: residents,
    minimumTurnout: 3,
    minimumYes: 2,
    allowVoteChanges: true,
    minimumVotingMs: 100,
    maximumVotingMs: 1000,
    executionWindowMs: 30 * DAY,
    executors: 'electorate',
  });
  const paid = enablePublicPaymentsAuthority(base);
  let s = enablePublicOfficesAuthority(paid, {
    offices,
    at: 0,
    immigration: false,
    checks: CHECKS,
    ...(notice ? { notice } : {}),
  });
  const run = (actor: string, at: number, c: PublicOfficeCommand) => {
    const d = decidePublicOfficeCommand(s, actor, at, c, alive);
    if (!d.accepted) throw Error(d.reason);
    s = d.events.reduce(applyPublicGovernanceEvent, s);
  };
  run('a', 1, { type: 'stand', officeId: 'mayor', statement: 'I stand' });
  run('b', 2, { type: 'elect', officeId: 'mayor', candidateId: 'a' });
  const settle = (at: number) => {
    const r = decidePublicOfficesSettlement(s.offices!, at, { alive, treasury: 10_000 });
    if (r) s = { ...s, offices: applyPublicOfficesSettlement(s.offices!, r) };
  };
  settle(DAY);
  if (notice) settle(DAY + notice.seatingNoticeMs);
  return s;
}

function genesis(notice: OfficeNotice | undefined): WorldProjection {
  return {
    ...createWorldProjection({
      agents: residents.map((id) => agent(id)),
      treasury: 10_000,
      moneySupply: 10_400,
      clock: { now: DAY + NOTICE.seatingNoticeMs, tickDurationMs: 1000 },
    }),
    publicGovernance: { authority: founded(notice), institutionPolicy: institution },
  };
}

class Sim {
  sequence = 1;
  events: WorldEvent[] = [];
  constructor(public world: WorldProjection) {}
  apply(event: WorldEvent): WorldEvent {
    this.world = applyWorldEvent(this.world, event);
    this.events.push(event);
    return event;
  }
  governance(
    command: Parameters<typeof residentPublicGovernanceCommand>[0]['command'],
    actor = 'a',
  ) {
    const d = residentPublicGovernanceCommand({
      projection: this.world,
      actorId: actor,
      requestId: `public-${this.sequence}`,
      simulationId: SIM,
      nextSequence: this.sequence,
      command,
    });
    expect(d.accepted, JSON.stringify(d)).toBe(true);
    if (!d.accepted) return d;
    for (const e of d.events) this.apply(e);
    this.sequence += d.events.length;
    return d;
  }
  advanceTo(at: number): void {
    const events = dispatchWorldCommand({
      command: createCommandEnvelope({
        id: `time-${this.sequence}`,
        simulationId: SIM,
        source: 'system',
        type: 'AdvanceSimulationTime',
        payload: { deltaMs: at - this.world.clock.now },
        issuedAt: this.world.clock.now,
      }),
      projection: this.world,
      policies,
      nextSequence: this.sequence,
    });
    for (const e of events) this.apply(e);
    this.sequence += events.length;
    expect(this.world.clock.now).toBe(at);
  }
  dueNotices(): WorldEvent[] {
    const events = publicOfficeNoticesDueEvents({
      projection: this.world,
      actorId: 'system',
      requestId: `notice-${this.sequence}`,
      simulationId: SIM,
      nextSequence: this.sequence,
    });
    for (const e of events) this.apply(e);
    this.sequence += events.length;
    return events;
  }
  act(action: PublicAction, actor = 'a') {
    return this.governance({ type: 'act', officeId: 'mayor', action }, actor);
  }
  replay(from: WorldProjection) {
    expect(this.events.reduce(applyWorldEvent, from)).toEqual(this.world);
  }
}

test('D-T5/D-T9 a setting notice takes effect on the deadline and replays to the same world', () => {
  const start = genesis(NOTICE);
  const sim = new Sim(start);
  const at = start.clock.now;
  const d = sim.act(tax(0.25));
  if (!d.accepted) return;
  const act = sim.world.publicGovernance!.authority.offices!.acts['office-act-1']!;
  expect(act).toMatchObject({ status: 'pending-notice', effectiveAt: at + NOTICE.settingNoticeMs });
  expect(sim.world.governance?.tax).toBeUndefined();
  sim.advanceTo(act.effectiveAt!);
  expect(sim.dueNotices()).toHaveLength(1);
  expect(sim.world.governance).toMatchObject({
    revision: 1,
    tax: { tradeTaxRate: 0.25 },
    lastChangedBy: {
      kind: 'public-procedure',
      proposalId: 'office-act-1',
      agentId: 'a',
    },
  });
  expect(sim.world.publicGovernance!.authority.offices!.acts['office-act-1']).toMatchObject({
    status: 'in-force',
    tookEffectAt: act.effectiveAt,
  });
  sim.replay(start);
});

test('D-T5 the same setting issued at once produces the same governance fields', () => {
  // A v3 town has no notice: the identical act lands at once. The resulting policy must match.
  const immediate = genesis(undefined);
  const sim = new Sim(immediate);
  const later = new Sim(genesis(NOTICE));
  later.act(tax(0.25));
  const act = later.world.publicGovernance!.authority.offices!.acts['office-act-1']!;
  sim.advanceTo(act.effectiveAt!);
  sim.act(tax(0.25));
  later.advanceTo(act.effectiveAt!);
  later.dueNotices();
  expect(later.world.governance).toEqual(sim.world.governance);
});

test('D-T5 a setting whose revision moved while it waited lapses with the reason', () => {
  const sim = new Sim(genesis(NOTICE));
  const at = sim.world.clock.now;
  sim.act(tax(0.15));
  const act = sim.world.publicGovernance!.authority.offices!.acts['office-act-1']!;
  // Residents change the same setting directly while the office act is published.
  sim.governance({
    type: 'propose',
    id: 'direct',
    text: '直接修改税率',
    action: tax(0.1),
    closesAt: at + 100,
    expectedProcedureRevision: 1,
  });
  for (const voter of ['a', 'b', 'c'])
    sim.governance(
      {
        type: 'vote',
        id: 'direct',
        expectedRevision: sim.world.publicGovernance!.authority.proposals.direct!.revision,
        choice: 'yes',
      },
      voter,
    );
  sim.advanceTo(at + 100);
  sim.governance({
    type: 'close',
    id: 'direct',
    expectedRevision: sim.world.publicGovernance!.authority.proposals.direct!.revision,
  });
  sim.governance({
    type: 'execute',
    id: 'direct',
    expectedRevision: sim.world.publicGovernance!.authority.proposals.direct!.revision,
  });
  expect(sim.world.governance?.revision).toBe(1);
  sim.advanceTo(act.effectiveAt!);
  sim.dueNotices();
  expect(sim.world.publicGovernance!.authority.offices!.acts['office-act-1']).toMatchObject({
    status: 'lapsed',
    lapsedReason: 'governance-revision-conflict',
  });
  expect(sim.world.governance?.tax?.tradeTaxRate).toBe(0.1);
});

test('D-T5/D-T9 a pending act can be invalidated by direct vote and then never takes effect', () => {
  const start = genesis(NOTICE);
  const sim = new Sim(start);
  const at = start.clock.now;
  sim.act(tax(0.3));
  const act = sim.world.publicGovernance!.authority.offices!.acts['office-act-1']!;
  sim.governance({
    type: 'propose',
    id: 'undo',
    text: '作废尚未生效的行为',
    action: {
      kind: 'invalidate-decision',
      proposalId: act.id,
      expectedRevision: 1,
      reason: 'a vote before the deadline',
    },
    closesAt: at + 100,
    expectedProcedureRevision: 1,
  });
  for (const voter of ['a', 'b', 'c'])
    sim.governance(
      {
        type: 'vote',
        id: 'undo',
        expectedRevision: sim.world.publicGovernance!.authority.proposals.undo!.revision,
        choice: 'yes',
      },
      voter,
    );
  sim.advanceTo(at + 100);
  sim.governance({
    type: 'close',
    id: 'undo',
    expectedRevision: sim.world.publicGovernance!.authority.proposals.undo!.revision,
  });
  sim.governance({
    type: 'execute',
    id: 'undo',
    expectedRevision: sim.world.publicGovernance!.authority.proposals.undo!.revision,
  });
  expect(sim.world.publicGovernance!.authority.offices!.acts[act.id]!.status).toBe('invalidated');
  sim.advanceTo(act.effectiveAt!);
  expect(sim.dueNotices()).toHaveLength(0);
  expect(sim.world.governance?.tax).toBeUndefined();
  sim.replay(start);
});

test('D-T5 a holder removed before the deadline makes the act lapse', () => {
  const sim = new Sim(genesis(NOTICE));
  const at = sim.world.clock.now;
  sim.act(tax(0.35));
  const act = sim.world.publicGovernance!.authority.offices!.acts['office-act-1']!;
  // Remove the holder through the direct procedure while the act waits.
  sim.governance({
    type: 'propose',
    id: 'remove',
    text: '罢免镇长',
    action: { kind: 'remove-officer', officeId: 'mayor', holderId: 'a', reason: 'direct vote' },
    closesAt: at + 100,
    expectedProcedureRevision: 1,
  });
  for (const voter of ['a', 'b', 'c'])
    sim.governance(
      {
        type: 'vote',
        id: 'remove',
        expectedRevision: sim.world.publicGovernance!.authority.proposals.remove!.revision,
        choice: 'yes',
      },
      voter,
    );
  sim.advanceTo(at + 100);
  sim.governance({
    type: 'close',
    id: 'remove',
    expectedRevision: sim.world.publicGovernance!.authority.proposals.remove!.revision,
  });
  sim.governance({
    type: 'execute',
    id: 'remove',
    expectedRevision: sim.world.publicGovernance!.authority.proposals.remove!.revision,
  });
  sim.advanceTo(act.effectiveAt!);
  sim.dueNotices();
  expect(sim.world.publicGovernance!.authority.offices!.acts[act.id]).toMatchObject({
    status: 'lapsed',
    lapsedReason: 'holder-no-longer-in-office',
  });
  expect(sim.world.governance?.tax).toBeUndefined();
});

test('P1-11: a live snapshot and a live closure result are world facts on replay', () => {
  const liveGrant: PublicJurisdictionGrant = { ...grant, residents: ['a', 'b'] };
  const authority = createPublicGovernanceState(liveGrant, {
    electorate: ['a', 'b'],
    minimumTurnout: 1,
    minimumYes: 1,
    allowVoteChanges: true,
    minimumVotingMs: 100,
    maximumVotingMs: 10_000,
    executionWindowMs: 30 * DAY,
    executors: 'electorate',
    electorateRule: { version: 'public-electorate-live-v1', turnoutShare: 0.5, yesShare: 0.5 },
  });
  const base = {
    ...createWorldProjection({
      agents: ['a', 'b'].map((id) => agent(id)),
      clock: { now: 0, tickDurationMs: 1000 },
    }),
    publicGovernance: { authority, institutionPolicy: institution },
  };
  const open = residentPublicGovernanceCommand({
    projection: base,
    actorId: 'a',
    requestId: 'open',
    simulationId: SIM,
    nextSequence: 1,
    command: {
      type: 'propose',
      id: 'live',
      text: 'live',
      action: tax(0.2),
      closesAt: 5_000,
      expectedProcedureRevision: base.publicGovernance.authority.procedureRevision,
    },
  });
  if (!open.accepted) throw Error(open.reason);
  const opened = open.events[0]!;
  if (opened.type !== 'ResidentPublicGovernanceCommitted') throw Error('no open event');
  const event = opened.payload.events[0]!;
  if (event.type !== 'PublicProposalOpened') throw Error('not opened');
  const shrunk = {
    ...opened,
    payload: {
      ...opened.payload,
      events: [
        {
          ...event,
          proposal: {
            ...event.proposal,
            procedure: { ...event.proposal.procedure, electorate: ['a'] },
          },
        },
      ],
    },
  };
  expect(() => applyWorldEvent(base, shrunk)).toThrow('public-electorate-snapshot-mismatch');

  let world = open.events.reduce(applyWorldEvent, base);
  world = { ...world, clock: { ...world.clock, now: 5_000 } };
  const closed = residentPublicGovernanceCommand({
    projection: world,
    actorId: 'a',
    requestId: 'close',
    simulationId: SIM,
    nextSequence: 2,
    command: { type: 'close', id: 'live', expectedRevision: 1 },
  });
  if (!closed.accepted) throw Error(closed.reason);
  const closeCommit = closed.events[0]!;
  if (closeCommit.type !== 'ResidentPublicGovernanceCommitted') throw Error('no close commit');
  const ballot = closeCommit.payload.events[0]!;
  if (ballot.type !== 'PublicBallotClosed') throw Error('not closed');
  const tampered = {
    ...closeCommit,
    payload: { ...closeCommit.payload, events: [{ ...ballot, approved: true }] },
  };
  expect(() => applyWorldEvent(world, tampered)).toThrow('public-ballot-live-result-mismatch');
});

test('P1-2: a published payment re-checks the holder relation and the day cap at its deadline', () => {
  const worldWithFirm = (sim: Sim) => {
    sim.world = {
      ...sim.world,
      enterprises: {
        firm: {
          enterpriseId: 'firm',
          name: 'Firm',
          ownerAgentId: asAgentId('b'),
          occupationName: 'Cleaner',
          balance: 0,
          inventory: {},
          maxEmployees: 1,
          employeeAgentIds: [],
          status: 'active',
          foundedAt: 0,
          cumulativeSales: 0,
          cumulativePurchases: 0,
          cumulativeWages: 0,
        },
      },
    };
  };
  const pay = (amount: number) => ({
    type: 'act' as const,
    officeId: 'mayor',
    action: {
      kind: 'pay' as const,
      source: { kind: 'treasury' as const },
      recipient: { kind: 'enterprise' as const, id: 'firm' },
      amount,
      purpose: 'review',
    },
  });
  (() => {
    const sim = new Sim(genesis(NOTICE));
    worldWithFirm(sim);
    sim.governance(pay(500));
    const act = Object.values(sim.world.publicGovernance!.authority.offices!.acts).find(
      (a) => a.status === 'pending-notice',
    )!;
    sim.world = {
      ...sim.world,
      enterprises: {
        ...sim.world.enterprises,
        firm: {
          ...sim.world.enterprises.firm!,
          employeeAgentIds: [asAgentId('a')],
        },
      },
      clock: { ...sim.world.clock, now: act.effectiveAt! },
    };
    const treasury = sim.world.treasury;
    const events = publicOfficeNoticesDueEvents({
      projection: sim.world,
      actorId: 'system',
      requestId: 'notice-insider',
      simulationId: SIM,
      nextSequence: 1,
    });
    const next = events.reduce(applyWorldEvent, sim.world);
    expect(next.publicGovernance!.authority.offices!.acts[act.id]!.status).toBe('lapsed');
    expect(next.publicGovernance!.authority.offices!.acts[act.id]!.lapsedReason).toBe(
      'public-office-self-payment',
    );
    expect(next.treasury).toBe(treasury);
  })();
  const cap = (() => {
    const sim = new Sim({ ...genesis(NOTICE), treasury: 100_000 });
    worldWithFirm(sim);
    sim.governance(pay(5_000));
    const act = Object.values(sim.world.publicGovernance!.authority.offices!.acts).find(
      (a) => a.status === 'pending-notice',
    )!;
    sim.world = {
      ...sim.world,
      treasury: 1_000,
      clock: { ...sim.world.clock, now: act.effectiveAt! },
    };
    const treasury = sim.world.treasury;
    const events = publicOfficeNoticesDueEvents({
      projection: sim.world,
      actorId: 'system',
      requestId: 'notice-cap',
      simulationId: SIM,
      nextSequence: 1,
    });
    const next = events.reduce(applyWorldEvent, sim.world);
    expect(next.publicGovernance!.authority.offices!.acts[act.id]!.status).toBe('lapsed');
    expect(next.publicGovernance!.authority.offices!.acts[act.id]!.lapsedReason).toBe(
      'public-office-daily-pay-limit',
    );
    expect(next.treasury).toBe(treasury);
  })();
  void cap;
});

test('P1-2: a published payment and an immediate payment share the actual 24h allowance', () => {
  const sim = new Sim({ ...genesis(NOTICE), treasury: 100_000 });
  sim.world = {
    ...sim.world,
    enterprises: {
      firm: {
        enterpriseId: 'firm',
        name: 'Firm',
        ownerAgentId: asAgentId('b'),
        occupationName: 'Cleaner',
        balance: 0,
        inventory: {},
        maxEmployees: 1,
        employeeAgentIds: [],
        status: 'active',
        foundedAt: 0,
        cumulativeSales: 0,
        cumulativePurchases: 0,
        cumulativeWages: 0,
      },
    },
  };
  const pay = (amount: number) => ({
    type: 'act' as const,
    officeId: 'mayor',
    action: {
      kind: 'pay' as const,
      source: { kind: 'treasury' as const },
      recipient: { kind: 'enterprise' as const, id: 'firm' },
      amount,
      purpose: 'review',
    },
  });
  sim.governance(pay(9_000));
  const published = Object.values(sim.world.publicGovernance!.authority.offices!.acts).find(
    (act) => act.status === 'pending-notice',
  )!;
  sim.world = { ...sim.world, clock: { ...sim.world.clock, now: published.effectiveAt! } };
  const notices = publicOfficeNoticesDueEvents({
    projection: sim.world,
    actorId: 'system',
    requestId: 'p1-2-first',
    simulationId: SIM,
    nextSequence: sim.sequence,
  });
  sim.world = notices.reduce(applyWorldEvent, sim.world);
  expect(sim.world.publicGovernance!.authority.offices!.acts[published.id]!.status).toBe(
    'in-force',
  );
  // 10h later, still inside the same 24h window and term: 9,000 + 1,500 > 10,000 (10% of 100,000).
  const later = published.effectiveAt! + 10 * HOUR;
  sim.world = { ...sim.world, clock: { ...sim.world.clock, now: later } };
  const refused = residentPublicGovernanceCommand({
    projection: sim.world,
    actorId: 'a',
    requestId: 'p1-2-second',
    simulationId: SIM,
    nextSequence: sim.sequence,
    command: pay(1_500),
  });
  expect(refused).toMatchObject({
    accepted: false,
    reason: 'public-office-daily-pay-limit',
  });
});

test('P1-2: replay refuses an in-force payment whose holder became a beneficiary', () => {
  const sim = new Sim(genesis(NOTICE));
  sim.world = {
    ...sim.world,
    enterprises: {
      firm: {
        enterpriseId: 'firm',
        name: 'Firm',
        ownerAgentId: asAgentId('b'),
        occupationName: 'Cleaner',
        balance: 0,
        inventory: {},
        maxEmployees: 1,
        employeeAgentIds: [],
        status: 'active',
        foundedAt: 0,
        cumulativeSales: 0,
        cumulativePurchases: 0,
        cumulativeWages: 0,
      },
    },
  };
  sim.governance({
    type: 'act',
    officeId: 'mayor',
    action: {
      kind: 'pay',
      source: { kind: 'treasury' },
      recipient: { kind: 'enterprise', id: 'firm' },
      amount: 500,
      purpose: 'review',
    },
  });
  const act = Object.values(sim.world.publicGovernance!.authority.offices!.acts).find(
    (a) => a.status === 'pending-notice',
  )!;
  const at = act.effectiveAt!;
  const dueWorld = { ...sim.world, clock: { ...sim.world.clock, now: at } };
  const events = publicOfficeNoticesDueEvents({
    projection: dueWorld,
    actorId: 'system',
    requestId: 'p1-2-forge',
    simulationId: SIM,
    nextSequence: 1,
  });
  const real = events[0]!;
  // The holder joins the recipient enterprise before the deadline: a genuine decision lapses,
  // and a forged in-force event must not slip through replay.
  const changed = {
    ...dueWorld,
    enterprises: {
      ...dueWorld.enterprises,
      firm: { ...dueWorld.enterprises.firm!, employeeAgentIds: [asAgentId('a')] },
    },
  };
  expect(() => applyWorldEvent(changed, real)).toThrow('public-office-notice-beneficiary-mismatch');
});

test('P1-2: a notice whose holder term ends exactly at the deadline lapses and cannot replay in force', () => {
  const sim = new Sim({ ...genesis(NOTICE), treasury: 100_000 });
  sim.world = {
    ...sim.world,
    enterprises: {
      firm: {
        enterpriseId: 'firm',
        name: 'Firm',
        ownerAgentId: asAgentId('b'),
        occupationName: 'Cleaner',
        balance: 0,
        inventory: {},
        maxEmployees: 1,
        employeeAgentIds: [],
        status: 'active',
        foundedAt: 0,
        cumulativeSales: 0,
        cumulativePurchases: 0,
        cumulativeWages: 0,
      },
    },
  };
  sim.governance({
    type: 'act',
    officeId: 'mayor',
    action: {
      kind: 'pay',
      source: { kind: 'treasury' },
      recipient: { kind: 'enterprise', id: 'firm' },
      amount: 5_000,
      purpose: 'review',
    },
  });
  const act = Object.values(sim.world.publicGovernance!.authority.offices!.acts).find(
    (a) => a.status === 'pending-notice',
  )!;
  const at = act.effectiveAt!;
  const office = sim.world.publicGovernance!.authority.offices!;
  const seat = office.seats.mayor!;
  sim.world = {
    ...sim.world,
    publicGovernance: {
      ...sim.world.publicGovernance!,
      authority: {
        ...sim.world.publicGovernance!.authority,
        offices: {
          ...office,
          seats: {
            ...office.seats,
            mayor: {
              ...seat,
              holder: { ...seat.holder!, until: at },
            },
          },
        },
      },
    },
    clock: { ...sim.world.clock, now: at },
  };
  const treasury = sim.world.treasury;
  const events = publicOfficeNoticesDueEvents({
    projection: sim.world,
    actorId: 'system',
    requestId: 'p1-2-term',
    simulationId: SIM,
    nextSequence: 1,
  });
  const next = events.reduce(applyWorldEvent, sim.world);
  expect(next.publicGovernance!.authority.offices!.acts[act.id]!.status).toBe('lapsed');
  expect(next.publicGovernance!.authority.offices!.acts[act.id]!.lapsedReason).toBe(
    'holder-no-longer-in-office',
  );
  expect(next.treasury).toBe(treasury);
  const real = events[0]!;
  if (real.type !== 'ResidentPublicGovernanceCommitted') throw Error('no notice');
  const forged = {
    ...real,
    payload: {
      ...real.payload,
      events: [
        {
          type: 'PublicOfficeNoticeEnded' as const,
          actId: act.id,
          previousRevision: act.revision,
          at,
          outcome: 'in-force' as const,
        },
      ],
    },
  };
  expect(() => applyWorldEvent(sim.world, forged)).toThrow('public-office-notice-holder-mismatch');
});

test('P1-2: a setting notice ending exactly at term end lapses too, and forged in-force replay fails', () => {
  const sim = new Sim(genesis(NOTICE));
  sim.governance({ type: 'act', officeId: 'mayor', action: tax(0.2) });
  const act = Object.values(sim.world.publicGovernance!.authority.offices!.acts).find(
    (a) => a.status === 'pending-notice',
  )!;
  const at = act.effectiveAt!;
  const office = sim.world.publicGovernance!.authority.offices!;
  const seat = office.seats.mayor!;
  sim.world = {
    ...sim.world,
    publicGovernance: {
      ...sim.world.publicGovernance!,
      authority: {
        ...sim.world.publicGovernance!.authority,
        offices: {
          ...office,
          seats: { ...office.seats, mayor: { ...seat, holder: { ...seat.holder!, until: at } } },
        },
      },
    },
    clock: { ...sim.world.clock, now: at },
  };
  const events = publicOfficeNoticesDueEvents({
    projection: sim.world,
    actorId: 'system',
    requestId: 'p1-2-setting-term',
    simulationId: SIM,
    nextSequence: 1,
  });
  const next = events.reduce(applyWorldEvent, sim.world);
  expect(next.publicGovernance!.authority.offices!.acts[act.id]!.status).toBe('lapsed');
  const real = events[0]!;
  if (real.type !== 'ResidentPublicGovernanceCommitted') throw Error('no notice');
  const forged = {
    ...real,
    payload: {
      ...real.payload,
      events: [
        {
          type: 'PublicOfficeNoticeEnded' as const,
          actId: act.id,
          previousRevision: act.revision,
          at,
          outcome: 'in-force' as const,
        },
      ],
    },
  };
  expect(() => applyWorldEvent(sim.world, forged)).toThrow('public-office-notice-holder-mismatch');
});
