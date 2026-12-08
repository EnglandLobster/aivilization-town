import { describe, expect, test } from 'vitest';
import {
  applyPublicGovernanceEvent,
  assertPublicAction,
  assertPublicLandTenureTerms,
  assertPublicSectorTaxTerms,
  completePublicExecution,
  createPublicGovernanceState,
  decidePublicCommand,
  executedPublicParameterAction,
  publicParameterRevision,
  standingPublicParameterAction,
  type PublicAction,
  type PublicGovernanceEvent,
  type PublicJurisdictionGrant,
  type PublicProcedure,
} from './index';

const grant: PublicJurisdictionGrant = {
  id: 'town',
  source: {
    kind: 'explicit-scenario-grant',
    version: 'fixture-v1',
    description: 'Explicit scenario public authority, not resident consent.',
  },
  residents: ['a', 'b', 'c'],
  actions: ['set-sector-tax', 'set-land-tenure', 'set-tax', 'set-procedure', 'invalidate-decision'],
};
const procedure: PublicProcedure = {
  electorate: ['a', 'b', 'c'],
  minimumTurnout: 2,
  minimumYes: 2,
  allowVoteChanges: true,
  minimumVotingMs: 100,
  maximumVotingMs: 1_000,
  executionWindowMs: 1_000,
  executors: 'electorate',
};
const sectorTax: Extract<PublicAction, { readonly kind: 'set-sector-tax' }> = {
  kind: 'set-sector-tax',
  expectedRevision: 1,
  terms: {
    version: 'public-sector-tax-v1',
    currency: 'CNY',
    items: [{ industryTag: 'milling', rateBps: 300, threshold: 100 }],
  },
};
const land: Extract<PublicAction, { readonly kind: 'set-land-tenure' }> = {
  kind: 'set-land-tenure',
  expectedRevision: 1,
  terms: {
    version: 'public-land-tenure-v1',
    termMs: 10 * 365 * 86_400_000,
    basePremium: 100,
    use: 'workshop',
  },
};

function fixture(action: PublicAction = sectorTax) {
  let state = createPublicGovernanceState(grant, procedure);
  const events: PublicGovernanceEvent[] = [];
  const apply = (d: ReturnType<typeof decidePublicCommand>) => {
    expect(d.accepted).toBe(true);
    if (!d.accepted) return;
    for (const event of d.events) {
      state = applyPublicGovernanceEvent(state, event);
      events.push(event);
    }
  };
  const at = { value: 0 };
  const ok = (actor: string, command: Parameters<typeof decidePublicCommand>[3]) =>
    apply(decidePublicCommand(state, actor, at.value, command));
  return {
    get state() {
      return state;
    },
    events,
    at,
    propose(id = 'p1', value = action) {
      ok('a', {
        type: 'propose',
        id,
        text: '居民写下的具体公共参数',
        action: value,
        closesAt: at.value + 100,
        expectedProcedureRevision: state.procedureRevision,
      });
      return this;
    },
    vote(actor: string, id = 'p1') {
      ok(actor, {
        type: 'vote',
        id,
        choice: 'yes',
        expectedRevision: state.proposals[id]!.revision,
      });
      return this;
    },
    close(id = 'p1') {
      at.value += 100;
      ok('c', { type: 'close', id, expectedRevision: state.proposals[id]!.revision });
      return this;
    },
    execute(id = 'p1') {
      const d = completePublicExecution(state, 'a', at.value, id, state.proposals[id]!.revision, [
        `effect-${events.length}`,
      ]);
      expect(d.accepted).toBe(true);
      if (d.accepted) apply(d);
      return this;
    },
    replay() {
      let replay = createPublicGovernanceState(grant, procedure);
      for (const event of events) replay = applyPublicGovernanceEvent(replay, event);
      expect(replay).toEqual(state);
    },
  };
}

describe('public parameter term bounds', () => {
  test('accepts a non-negative sector-tax schedule of unique tags', () => {
    expect(() => assertPublicSectorTaxTerms(sectorTax.terms)).not.toThrow();
    expect(() => assertPublicAction(sectorTax, grant)).not.toThrow();
    expect(() => assertPublicAction(land, grant)).not.toThrow();
    expect(() => assertPublicLandTenureTerms(land.terms)).not.toThrow();
  });

  test('refuses a negative rate, an out-of-range rate, a bad threshold and duplicate tags', () => {
    expect(() =>
      assertPublicSectorTaxTerms({
        ...sectorTax.terms,
        items: [{ industryTag: 'milling', rateBps: -1, threshold: 0 }],
      }),
    ).toThrow('invalid-public-sector-tax:negative-rate');
    expect(() =>
      assertPublicSectorTaxTerms({
        ...sectorTax.terms,
        items: [{ industryTag: 'milling', rateBps: 10_001, threshold: 0 }],
      }),
    ).toThrow('invalid-public-sector-tax:rate-range');
    expect(() =>
      assertPublicSectorTaxTerms({
        ...sectorTax.terms,
        items: [{ industryTag: 'milling', rateBps: 1, threshold: -1 }],
      }),
    ).toThrow('invalid-public-sector-tax:threshold');
    expect(() =>
      assertPublicSectorTaxTerms({
        ...sectorTax.terms,
        items: [
          { industryTag: 'milling', rateBps: 1, threshold: 0 },
          { industryTag: 'milling', rateBps: 2, threshold: 0 },
        ],
      }),
    ).toThrow('invalid-public-sector-tax:duplicate-tag:milling');
    expect(() =>
      assertPublicAction(
        {
          ...sectorTax,
          terms: { ...sectorTax.terms, items: [{ industryTag: 'x', rateBps: -1, threshold: 0 }] },
        },
        grant,
      ),
    ).toThrow('invalid-public-governance');
  });

  test('refuses an out-of-bounds land term and base premium', () => {
    expect(() => assertPublicLandTenureTerms({ ...land.terms, termMs: 1 })).toThrow(
      'invalid-public-land-tenure:term',
    );
    expect(() => assertPublicLandTenureTerms({ ...land.terms, basePremium: -1 })).toThrow(
      'invalid-public-land-tenure:premium',
    );
    expect(() => assertPublicLandTenureTerms({ ...land.terms, use: '' })).toThrow(
      'invalid-public-land-tenure:use',
    );
    expect(() => assertPublicLandTenureTerms({ ...land.terms, zoneId: '' })).toThrow(
      'invalid-public-land-tenure:zone',
    );
  });

  test('the setting names no beneficiary: an extra recipient key is outside the exact shape', () => {
    expect(() =>
      assertPublicAction({ ...sectorTax, recipient: 'a' } as unknown as PublicAction, grant),
    ).toThrow('invalid-public-governance');
    expect(() =>
      assertPublicAction({ ...land, recipient: 'a' } as unknown as PublicAction, grant),
    ).toThrow('invalid-public-governance');
  });
});

describe('public parameter decisions reuse the public procedure', () => {
  test('a sector-tax proposal opens, votes, closes, executes and replays', () => {
    const t = fixture().propose().vote('a').vote('b').close().execute();
    expect(t.state.proposals.p1).toMatchObject({ status: 'executed', action: sectorTax });
    expect(executedPublicParameterAction(t.state.proposals, 'set-sector-tax')?.id).toBe('p1');
    expect(publicParameterRevision(t.state.proposals, 'set-sector-tax')).toBe(2);
    expect(standingPublicParameterAction(t.state.proposals, 'set-sector-tax')).toMatchObject({
      kind: 'set-sector-tax',
      expectedRevision: 2,
      terms: sectorTax.terms,
    });
    t.replay();
  });

  test('a land grant policy proposal executes the same way', () => {
    const t = fixture(land).propose().vote('a').vote('b').close().execute();
    expect(t.state.proposals.p1).toMatchObject({ status: 'executed', action: land });
    expect(standingPublicParameterAction(t.state.proposals, 'set-land-tenure')).toMatchObject({
      kind: 'set-land-tenure',
      expectedRevision: 2,
    });
  });

  test('an approved sector-tax decision can be invalidated by the same procedure before it executes', () => {
    const t = fixture().propose().vote('a').vote('b').close();
    expect(t.state.proposals.p1!.status).toBe('approved');
    t.propose('p2', {
      kind: 'invalidate-decision',
      proposalId: 'p1',
      expectedRevision: 4,
      reason: '居民改主意了',
    });
    t.vote('a', 'p2').vote('b', 'p2').close('p2').execute('p2');
    expect(t.state.proposals.p1!.status).toBe('invalidated');
    expect(executedPublicParameterAction(t.state.proposals, 'set-sector-tax')).toBeUndefined();
    expect(publicParameterRevision(t.state.proposals, 'set-sector-tax')).toBe(1);
    t.replay();
  });

  test('a proposal closing before the voting window or without a second vote does not execute', () => {
    const t = fixture().propose().vote('a');
    t.at.value = 50;
    const early = decidePublicCommand(t.state, 'c', 50, {
      type: 'close',
      id: 'p1',
      expectedRevision: t.state.proposals.p1!.revision,
    });
    expect(early).toEqual({ accepted: false, reason: 'public-voting-still-open' });
    t.at.value = 100;
    t.close();
    expect(t.state.proposals.p1!.status).toBe('rejected');
    expect(
      completePublicExecution(t.state, 'a', 100, 'p1', t.state.proposals.p1!.revision, ['effect'])
        .accepted,
    ).toBe(false);
  });

  test('the revision helper advances only for executed decisions and ignores invalidated ones', () => {
    const proposals = {
      p1: {
        id: 'p1',
        revision: 4,
        authorId: 'a',
        text: 'x',
        action: sectorTax,
        procedureRevision: 1,
        procedure,
        createdAt: 0,
        closesAt: 1,
        expiresAt: 2,
        votes: {},
        voteChanges: {},
        status: 'executed',
        executedAt: 1,
        executedBy: 'a',
        effectIds: ['e'],
      },
      p2: {
        id: 'p2',
        revision: 4,
        authorId: 'a',
        text: 'x',
        action: land,
        procedureRevision: 1,
        procedure,
        createdAt: 0,
        closesAt: 1,
        expiresAt: 2,
        votes: {},
        voteChanges: {},
        status: 'invalidated',
        executedAt: 2,
        executedBy: 'a',
        effectIds: ['e'],
      },
    } as never;
    expect(publicParameterRevision(proposals, 'set-sector-tax')).toBe(2);
    expect(publicParameterRevision(proposals, 'set-land-tenure')).toBe(1);
    expect(executedPublicParameterAction(proposals, 'set-land-tenure')).toBeUndefined();
    expect(standingPublicParameterAction(proposals, 'set-land-tenure')).toBeUndefined();
  });
});
