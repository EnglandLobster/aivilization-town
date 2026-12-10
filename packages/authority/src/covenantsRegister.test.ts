import { describe, expect, test } from 'vitest';
import {
  covenantConsideration,
  decideCovenantRelief,
  recordCovenantBreach,
  registerCovenant,
  type CovenantRegister,
} from './covenantsRegister';
import {
  adjudicatedGrantUsable,
  decideGrantRestoration,
  issueAdjudicatedGrant,
  suspendGrantsForRuling,
} from './charterSuspensionDecisions';
import type { RestrictiveCovenant, RestrictiveCovenantTerms } from './covenants';
import type { CharterGrant } from './charterKernel';

const DAY = 86_400_000;
const terms: RestrictiveCovenantTerms = {
  version: 'restrictive-covenants-v1',
  maximumTermMs: 365 * DAY,
  minimumMonthlyCompensation: 100,
  requireScopeForKinds: ['non-compete'],
};
const covenant: RestrictiveCovenant = {
  version: 'restrictive-covenants-v1',
  covenantId: 'cov-1',
  kind: 'non-compete',
  partyIds: ['cook', 'shop'],
  scope: { occupationTags: ['chef'] },
  termMs: 90 * DAY,
  compensationPerMonth: 150,
  agreedAt: 0,
};

function registered(): CovenantRegister {
  const decided = registerCovenant({}, { covenant, terms, adjudicatorId: 'arb', damagesCap: 500 });
  if (!decided.accepted) throw new Error(decided.reason);
  return { 'cov-1': decided.value };
}

describe('restrictive covenants', () => {
  test('a non-compete needs scope, a term under the cap and compensation at the floor', () => {
    expect(
      registerCovenant(
        {},
        {
          covenant: { ...covenant, scope: undefined } as never,
          terms,
          adjudicatorId: 'arb',
          damagesCap: 1,
        },
      ),
    ).toEqual({ accepted: false, reason: 'scope-required' });
    expect(
      registerCovenant(
        {},
        {
          covenant: { ...covenant, termMs: 400 * DAY },
          terms,
          adjudicatorId: 'arb',
          damagesCap: 1,
        },
      ),
    ).toEqual({ accepted: false, reason: 'term-above-cap' });
    expect(
      registerCovenant(
        {},
        {
          covenant: { ...covenant, compensationPerMonth: 50 },
          terms,
          adjudicatorId: 'arb',
          damagesCap: 1,
        },
      ),
    ).toEqual({ accepted: false, reason: 'compensation-below-floor' });
    expect(registerCovenant({}, { covenant, terms, adjudicatorId: 'cook', damagesCap: 1 })).toEqual(
      { accepted: false, reason: 'adjudicator-must-be-a-third-party' },
    );
    expect(covenantConsideration(covenant)).toBe(450);
  });

  test('a breach is only a fact; relief is decided by the adjudicator inside the agreed cap', () => {
    const register = registered();
    expect(
      recordCovenantBreach(register, {
        covenantId: 'cov-1',
        breachId: 'b1',
        recordedBy: 'arb',
        factRefs: ['x'],
        at: DAY,
      }),
    ).toEqual({ accepted: false, reason: 'not-a-party' });
    expect(
      recordCovenantBreach(register, {
        covenantId: 'cov-1',
        breachId: 'b1',
        recordedBy: 'shop',
        factRefs: ['x'],
        at: 100 * DAY,
      }),
    ).toEqual({ accepted: false, reason: 'not-in-term' });
    const breach = recordCovenantBreach(register, {
      covenantId: 'cov-1',
      breachId: 'b1',
      recordedBy: 'shop',
      factRefs: ['hired-by-rival'],
      at: DAY,
    });
    if (!breach.accepted) throw new Error(breach.reason);
    const withBreach = { 'cov-1': { ...register['cov-1']!, breaches: [breach.value] } };
    const base = {
      covenantId: 'cov-1',
      breachId: 'b1',
      awardId: 'a1',
      isSittingJudge: false,
      payerBalance: 1_000,
      at: 2 * DAY,
    };
    expect(decideCovenantRelief(withBreach, { ...base, decidedBy: 'shop', amount: 10 })).toEqual({
      accepted: false,
      reason: 'not-the-adjudicator',
    });
    expect(decideCovenantRelief(withBreach, { ...base, decidedBy: 'arb', amount: 600 })).toEqual({
      accepted: false,
      reason: 'above-agreed-cap',
    });
    expect(
      decideCovenantRelief(withBreach, {
        ...base,
        decidedBy: 'judge',
        isSittingJudge: true,
        amount: 100,
      }).accepted,
    ).toBe(true);
    const award = decideCovenantRelief(withBreach, { ...base, decidedBy: 'arb', amount: 300 });
    expect(award).toMatchObject({ accepted: true, value: { amount: 300, decidedBy: 'arb' } });
    const decided = {
      'cov-1': { ...withBreach['cov-1'], awards: [award.accepted ? award.value : (null as never)] },
    };
    expect(decideCovenantRelief(decided, { ...base, decidedBy: 'arb', amount: 1 })).toEqual({
      accepted: false,
      reason: 'breach-already-decided',
    });
  });
});

describe('adjudicated grants and suspension', () => {
  const grant = (
    grantId: string,
    subjectId: string,
    status: 'active' | 'suspended',
  ): CharterGrant => ({
    grantId,
    roleId: 'owner',
    actorId: 'owner-1',
    subjectId,
    operationIds: ['issue-directive'],
    source: 'charter-grant',
    status,
    grantedAt: 0,
    revision: 1,
  });

  test('a ruling suspends every active grant of the debtor only', () => {
    const suspended = suspendGrantsForRuling(
      [
        grant('g2', 'firm', 'active'),
        grant('g1', 'firm', 'active'),
        grant('g3', 'firm', 'suspended'),
        grant('g4', 'other', 'active'),
      ],
      { subjectId: 'firm', reason: 'insolvency-accepted', causedBy: 'case-1', at: 9 },
    );
    expect(suspended.map((entry) => entry.grantId)).toEqual(['g1', 'g2']);
    expect(decideGrantRestoration({ suspensions: suspended, planFactRef: undefined })).toEqual({
      accepted: false,
      reason: 'restoration-requires-plan-fact',
    });
    expect(decideGrantRestoration({ suspensions: suspended, planFactRef: 'plan:case-1' })).toEqual({
      accepted: true,
      value: ['g1', 'g2'],
    });
  });

  test('the adjudicated grant works only for its holder, scope and open case', () => {
    const issued = issueAdjudicatedGrant({ caseId: 'case-1', holderId: 'admin', at: 3 });
    if (!issued.accepted) throw new Error(issued.reason);
    expect(issued.value.source).toBe('adjudicated');
    expect(
      adjudicatedGrantUsable(issued.value, {
        actorId: 'admin',
        scopeItem: 'distribute',
        caseOpen: true,
      }),
    ).toBe(true);
    expect(
      adjudicatedGrantUsable(issued.value, {
        actorId: 'admin',
        scopeItem: 'distribute',
        caseOpen: false,
      }),
    ).toBe(false);
    expect(
      adjudicatedGrantUsable(issued.value, {
        actorId: 'owner',
        scopeItem: 'distribute',
        caseOpen: true,
      }),
    ).toBe(false);
    expect(
      adjudicatedGrantUsable(issued.value, {
        actorId: 'admin',
        scopeItem: 'sell-shop',
        caseOpen: true,
      }),
    ).toBe(false);
  });
});
