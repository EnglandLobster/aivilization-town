import { asAgentId } from '@aivilization/sim-core';
import {
  applyPublicGovernanceEvent,
  completePublicOfficeAct,
  createPublicGovernanceState,
  decidePublicCommand,
  enablePublicOfficesAuthority,
  enablePublicPaymentsAuthority,
  type PublicJurisdictionGrant,
  type PublicOffice,
} from '@aivilization/governance';
import type { TownGovernancePolicy } from '@aivilization/society';
import { createWorldProjection, type WorldProjection } from '@aivilization/world';
import { expect, test } from 'vitest';
import {
  decideGovernanceRollCall,
  governanceRollCallItems,
  GOVERNANCE_ROLL_CALL_POLICY,
  nextGovernanceRollCallAt,
  type GovernanceRollCallPolicy,
  type RollCallItem,
} from './governanceRollCall';

const HOUR = 3_600_000;
const now = 10 * HOUR;
const residents = ['a', 'b', 'c'];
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
    actions: ['set-tax', 'pay'],
    termMs: 30 * 24 * HOUR,
    salaryPerDay: 24,
  },
];
const institution: TownGovernancePolicy = {
  policyVersion: 'test-public-bound-v1',
  allowedBudgetServices: ['education'],
  maximumAllocationPerCadence: 1000,
  maximumTreasuryReserve: 1000,
  maximumSubsidyBalanceFloor: 100,
  maximumSubsidyPerCadence: 10,
};

/** A world with one open vote, one open election and one published office act. */
function fixture(): WorldProjection {
  let s = createPublicGovernanceState(grant, {
    electorate: residents,
    minimumTurnout: 2,
    minimumYes: 2,
    allowVoteChanges: true,
    minimumVotingMs: 100,
    maximumVotingMs: 30 * 24 * HOUR,
    executionWindowMs: 30 * 24 * HOUR,
    executors: 'electorate',
  });
  s = enablePublicPaymentsAuthority(s);
  s = enablePublicOfficesAuthority(s, {
    offices,
    at: 0,
    immigration: false,
    checks: { maxDailyPayShare: 0.5, maxParameterStep: 2 },
    notice: {
      settingNoticeMs: 2 * HOUR,
      largePaymentNoticeMs: 6 * HOUR,
      largePaymentShare: 0.02,
      seatingNoticeMs: HOUR,
    },
  });
  // A holder in office with an open re-election whose ballots b has already cast.
  s = {
    ...s,
    offices: {
      ...s.offices!,
      seats: {
        mayor: {
          ...s.offices!.seats.mayor!,
          holder: { residentId: 'a', since: 0, until: 100 * HOUR },
          electionClosesAt: now + 2 * HOUR,
          candidates: { a: { residentId: 'a', statement: 'I stand', at: 0, order: 1 } },
          candidateCount: 1,
          ballots: { b: { voterId: 'b', candidateId: 'a', at: 1 } },
        },
      },
    },
  };
  const propose = decidePublicCommand(s, 'a', 0, {
    type: 'propose',
    id: 'p',
    text: '提案',
    action: {
      kind: 'set-tax',
      expectedRevision: 0,
      terms: {
        neutralRate: 0.1,
        tradeTaxRate: 0.1,
        incomeTaxBrackets: [{ upToAmount: null, rate: 0.1 }],
      },
    },
    closesAt: now + 3 * HOUR,
    expectedProcedureRevision: 1,
  });
  if (!propose.accepted) throw Error(propose.reason);
  s = propose.events.reduce(applyPublicGovernanceEvent, s);
  const vote = decidePublicCommand(s, 'a', 1, {
    type: 'vote',
    id: 'p',
    expectedRevision: 1,
    choice: 'yes',
  });
  if (!vote.accepted) throw Error(vote.reason);
  s = vote.events.reduce(applyPublicGovernanceEvent, s);
  const act = completePublicOfficeAct(s, {
    actorId: 'a',
    at: now - HOUR,
    officeId: 'mayor',
    action: {
      kind: 'set-tax',
      expectedRevision: 0,
      terms: {
        neutralRate: 0.1,
        tradeTaxRate: 0.2,
        incomeTaxBrackets: [{ upToAmount: null, rate: 0.2 }],
      },
    },
    effectIds: ['effect-1'],
    context: { holderEnterprises: [], holderCommonAccounts: [], treasury: 10_000 },
  });
  if (!act.accepted) throw Error(act.reason);
  s = act.events.reduce(applyPublicGovernanceEvent, s);
  return {
    ...createWorldProjection({
      agents: residents.map((id) => ({
        agentId: asAgentId(id),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 100,
        residentialTier: 1,
        job: null,
        inventory: {},
      })),
      clock: { now, tickDurationMs: 1000 },
    }),
    publicGovernance: { authority: s, institutionPolicy: institution },
  };
}

const byKey = (items: readonly RollCallItem[]) =>
  Object.fromEntries(items.map((item) => [item.key, item]));

test('D-T8 in-progress votes, elections and notices list the residents still to act', () => {
  const items = byKey(governanceRollCallItems(fixture()));
  expect(Object.keys(items).sort()).toEqual([
    'election:mayor:' + (now + 2 * HOUR),
    'notice:office-act-1',
    'vote:p',
  ]);
  expect(items['vote:p']).toMatchObject({ kind: 'public-vote', to: ['b', 'c'] });
  expect(items['vote:p']!.callAt).toBe(now - 3 * HOUR);
  expect(items['election:mayor:' + (now + 2 * HOUR)]).toMatchObject({
    kind: 'office-election',
    to: ['a', 'c'],
  });
  expect(items['notice:office-act-1']).toMatchObject({
    kind: 'office-notice',
    to: ['b', 'c'],
  });
});

test('D-T8 each item is called once, the daily cap applies, and the next call moves forward', () => {
  const world = fixture();
  const first = decideGovernanceRollCall(
    world,
    { called: {}, recent: {} },
    GOVERNANCE_ROLL_CALL_POLICY,
    now,
  );
  expect(first.calls.map((c) => `${c.residentId}:${c.reason}`).sort()).toEqual([
    'a:addressed-office-election:mayor',
    'b:addressed-office-notice:office-act-1',
    'b:addressed-public-vote:p',
    'c:addressed-office-election:mayor',
    'c:addressed-office-notice:office-act-1',
    'c:addressed-public-vote:p',
  ]);
  const next = nextGovernanceRollCallAt(world, first.next, GOVERNANCE_ROLL_CALL_POLICY);
  expect(next === undefined || next > now).toBe(true);
  const second = decideGovernanceRollCall(world, first.next, GOVERNANCE_ROLL_CALL_POLICY, now);
  expect(second.calls).toEqual([]);
});

test('D-T8 a resident at the daily cap is not woken again', () => {
  const world = fixture();
  const recent = Object.fromEntries(
    residents.map((id) => [id, [now - HOUR, now - 2 * HOUR, now - 3 * HOUR]]),
  );
  const d = decideGovernanceRollCall(
    world,
    { called: {}, recent },
    GOVERNANCE_ROLL_CALL_POLICY,
    now,
  );
  expect(d.calls).toEqual([]);
  // The items are consumed all the same: no later call repeats them.
  expect(nextGovernanceRollCallAt(world, d.next, GOVERNANCE_ROLL_CALL_POLICY)).toBeUndefined();
});

test('D-T8 an item with more addressees than the cap is called for nobody', () => {
  const world = fixture();
  const policy: GovernanceRollCallPolicy = { ...GOVERNANCE_ROLL_CALL_POLICY, maxAddressees: 1 };
  const d = decideGovernanceRollCall(world, { called: {}, recent: {} }, policy, now);
  // Every item here lists two residents, over the cap, so none is called; all are consumed.
  expect(d.calls).toEqual([]);
  expect(nextGovernanceRollCallAt(world, d.next, policy)).toBeUndefined();
});

test('P2: a late call consumes the item without waking anybody, and the record is pruned', () => {
  const world = fixture();
  const policy: GovernanceRollCallPolicy = {
    ...GOVERNANCE_ROLL_CALL_POLICY,
    minRemainingMs: 2 * HOUR,
  };
  const late = now + 2 * HOUR;
  const decision = decideGovernanceRollCall(world, { called: {}, recent: {} }, policy, late);
  expect(decision.calls).toEqual([]);
  expect(decision.next.called['vote:p']).toBe(true);
  // A later decision keeps no key that names nothing in progress.
  const after = decideGovernanceRollCall(
    world,
    { called: { 'vote:gone': true }, recent: { a: [late - 2 * 24 * HOUR] } },
    policy,
    late + 3 * HOUR,
  );
  expect(after.next.called['vote:gone']).toBeUndefined();
  expect(after.next.recent.a).toBeUndefined();
});
