import { describe, expect, test } from 'vitest';
import {
  applyPublicGovernanceEvent,
  createPublicGovernanceState,
  decidePublicCommand,
  liveThreshold,
  type LiveElectorateRule,
  type PublicAction,
  type PublicGovernanceState,
  type PublicJurisdictionGrant,
  type PublicProcedure,
  type PublicResidency,
} from './index';

const grant: PublicJurisdictionGrant = {
  id: 'town',
  source: {
    kind: 'explicit-scenario-grant',
    version: 'fixture-v1',
    description: 'Explicit scenario public authority, not resident consent.',
  },
  residents: ['a', 'b', 'c'],
  actions: ['set-tax', 'set-budget', 'set-subsidy', 'set-procedure', 'invalidate-decision'],
};
const tax: PublicAction = {
  kind: 'set-tax',
  expectedRevision: 0,
  terms: {
    neutralRate: 0.1,
    tradeTaxRate: 0.1,
    incomeTaxBrackets: [{ upToAmount: null, rate: 0.1 }],
  },
};
const fixed: PublicProcedure = {
  electorate: ['a', 'b', 'c'],
  minimumTurnout: 2,
  minimumYes: 2,
  allowVoteChanges: true,
  minimumVotingMs: 100,
  maximumVotingMs: 1000,
  executionWindowMs: 1000,
  executors: 'electorate',
};
const rule: LiveElectorateRule = {
  version: 'public-electorate-live-v1',
  turnoutShare: 0.5,
  yesShare: 0.5,
};
const liveProcedure: PublicProcedure = { ...fixed, electorateRule: rule };

function commit(s: PublicGovernanceState, d: ReturnType<typeof decidePublicCommand>) {
  expect(d.accepted, JSON.stringify(d)).toBe(true);
  if (!d.accepted) return s;
  return d.events.reduce(applyPublicGovernanceEvent, s);
}

describe('D-T1 fixed procedures are byte-for-byte the old behavior', () => {
  test('a close without a rule keeps the old counts and has no living field', () => {
    let s = createPublicGovernanceState(grant, fixed);
    s = commit(
      s,
      decidePublicCommand(s, 'a', 0, {
        type: 'propose',
        id: 'p',
        text: '提案',
        action: tax,
        closesAt: 100,
        expectedProcedureRevision: 1,
      }),
    );
    s = commit(
      s,
      decidePublicCommand(s, 'a', 10, {
        type: 'vote',
        id: 'p',
        expectedRevision: 1,
        choice: 'yes',
      }),
    );
    s = commit(
      s,
      decidePublicCommand(s, 'b', 20, {
        type: 'vote',
        id: 'p',
        expectedRevision: 2,
        choice: 'yes',
      }),
    );
    const close = decidePublicCommand(s, 'a', 100, {
      type: 'close',
      id: 'p',
      expectedRevision: 3,
    });
    expect(close).toEqual({
      accepted: true,
      events: [
        {
          type: 'PublicBallotClosed',
          proposalId: 'p',
          previousRevision: 3,
          actorId: 'a',
          at: 100,
          approved: true,
          counts: { yes: 2, no: 0, abstain: 0 },
        },
      ],
    });
    expect(JSON.stringify(close)).not.toContain('living');
  });
});

describe('D-T2/D-T4 live electorate counts who is still in town', () => {
  test('liveThreshold matches the founding half rule for 1..40 and gives 1 at zero', () => {
    for (let n = 1; n <= 40; n++) expect(liveThreshold(0.5, n)).toBe(Math.floor(n / 2) + 1);
    expect(liveThreshold(0.5, 0)).toBe(1);
  });

  test('a resident outside the founding grant proposes and votes under the live rule', () => {
    const all = ['a', 'b', 'c', 'd'];
    const residency: PublicResidency = {
      isResident: (id) => all.includes(id),
      residents: () => all,
    };
    let s = createPublicGovernanceState(grant, liveProcedure);
    s = commit(
      s,
      decidePublicCommand(
        s,
        'd',
        0,
        {
          type: 'propose',
          id: 'p',
          text: '新居民提案',
          action: tax,
          closesAt: 100,
          expectedProcedureRevision: 1,
        },
        () => true,
        residency,
      ),
    );
    expect(s.proposals.p!.procedure.electorate).toEqual(all);
    s = commit(
      s,
      decidePublicCommand(
        s,
        'd',
        10,
        { type: 'vote', id: 'p', expectedRevision: 1, choice: 'yes' },
        () => true,
        residency,
      ),
    );
    expect(s.proposals.p!.votes.d?.choice).toBe('yes');
  });

  test('ten voters, four gone: the threshold is recomputed on the six still in town', () => {
    const ten = Array.from({ length: 10 }, (_, i) => `r${i}`);
    let residency = { isResident: (id: string) => ten.includes(id), residents: () => ten };
    let s = createPublicGovernanceState(grant, liveProcedure);
    s = commit(
      s,
      decidePublicCommand(
        s,
        'r0',
        0,
        {
          type: 'propose',
          id: 'p',
          text: '十人提案',
          action: tax,
          closesAt: 100,
          expectedProcedureRevision: 1,
        },
        () => true,
        residency,
      ),
    );
    // Seven yes, three of them from residents who leave before the close.
    for (const [i, voter] of ten.slice(0, 7).entries())
      s = commit(
        s,
        decidePublicCommand(
          s,
          voter,
          10 + i,
          { type: 'vote', id: 'p', expectedRevision: s.proposals.p!.revision, choice: 'yes' },
          () => true,
          residency,
        ),
      );
    const gone = new Set(['r0', 'r1', 'r2', 'r3']);
    residency = {
      isResident: (id) => ten.includes(id) && !gone.has(id),
      residents: () => ten.filter((id) => !gone.has(id)),
    };
    const close = decidePublicCommand(
      s,
      'r8',
      100,
      { type: 'close', id: 'p', expectedRevision: s.proposals.p!.revision },
      () => true,
      residency,
    );
    expect(close).toMatchObject({
      accepted: true,
      events: [
        {
          approved: false,
          counts: { yes: 7, no: 0, abstain: 0 },
          living: { electorate: 6, counts: { yes: 3, no: 0, abstain: 0 } },
        },
      ],
    });
  });
});

describe('D-T3 the snapshot is fixed when the proposal opens', () => {
  test('a resident who arrives after the proposal opened cannot vote on it', () => {
    let residents = ['a', 'b', 'c'];
    const residency: PublicResidency = {
      isResident: (id) => residents.includes(id),
      residents: () => residents,
    };
    let s = createPublicGovernanceState(grant, liveProcedure);
    s = commit(
      s,
      decidePublicCommand(
        s,
        'a',
        0,
        {
          type: 'propose',
          id: 'p',
          text: '快照',
          action: tax,
          closesAt: 100,
          expectedProcedureRevision: 1,
        },
        () => true,
        residency,
      ),
    );
    residents = ['a', 'b', 'c', 'late'];
    expect(
      decidePublicCommand(
        s,
        'late',
        10,
        { type: 'vote', id: 'p', expectedRevision: s.proposals.p!.revision, choice: 'yes' },
        () => true,
        residency,
      ),
    ).toEqual({ accepted: false, reason: 'public-voter-not-eligible' });
  });
});
