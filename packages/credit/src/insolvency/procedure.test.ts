import { describe, expect, test } from 'vitest';
import type { AdjudicatedGrant } from '@aivilization/authority';
import {
  decideClaimFiling,
  decideClaimReview,
  decideClaimRuling,
  decideInsolvencyAcceptance,
  decideInsolvencyDismissal,
  decideInsolvencyFiling,
  decideLiquidationStart,
  decidePlanBallot,
  decidePlanFiling,
  decidePlanTally,
  insolvencyStayActive,
  reorganizationCashClaims,
  type InsolvencyCase,
} from './procedure';
import {
  allocateInsolvencyEstate,
  proRataWholeUnits,
  waterfallRespectsPriority,
} from './distribution';
import type { InsolvencyProcedureTerms } from './contracts';

const DAY = 86_400_000;
const terms: InsolvencyProcedureTerms = {
  version: 'insolvency-procedure-v1',
  claimFilingDays: 30,
  votingDays: 14,
  smallEstateThreshold: 5_000,
  wagePriorityCap: 1_000,
  countMajority: true,
  amountMajorityBps: 6_667,
  allowCramdown: false,
  administratorFeeCapBps: 1_000,
  acceptanceGraceDays: 30,
};
const grant: AdjudicatedGrant = {
  version: 'adjudicated-grant-v1',
  grantId: 'adjudicated:case-1',
  source: 'adjudicated',
  caseId: 'case-1',
  holderId: 'admin',
  scope: ['distribute'],
  issuedAt: 0,
  endsWithCase: true,
};

function filed(): InsolvencyCase {
  const decided = decideInsolvencyFiling(
    {},
    {
      caseId: 'case-1',
      debtorId: 'firm',
      debtorKind: 'enterprise',
      applicantId: 'lender',
      applicantIsDebtor: false,
      verifiedDefaultFactRefs: ['loan:1'],
      at: 0,
    },
  );
  if (!decided.accepted) throw new Error(decided.reason);
  return decided.value;
}

function accepted(): InsolvencyCase {
  const decided = decideInsolvencyAcceptance(filed(), {
    judgeId: 'judge',
    isSittingJudge: true,
    administratorId: 'admin',
    administratorGrant: grant,
    custodyId: 'custody:procedure:case-1',
    suspendedGrantIds: ['g1'],
    overdueBeyondGrace: true,
    at: DAY,
    terms,
  });
  if (!decided.accepted) throw new Error(decided.reason);
  return decided.value;
}

function withClaims(
  entry: InsolvencyCase,
  claims: readonly [string, string, string, number][],
): InsolvencyCase {
  let next = entry;
  for (const [claimId, creditorId, tier, amount] of claims) {
    const decided = decideClaimFiling(next, {
      claimId,
      creditorId,
      tier,
      amount,
      factRefs: ['f'],
      insider: false,
      at: 2 * DAY,
      terms,
      ...(tier === 'secured' ? { collateralLotIds: ['lot-1'] } : {}),
    });
    if (!decided.accepted) throw new Error(decided.reason);
    for (const claim of decided.value) {
      next = { ...next, claims: { ...next.claims, [claim.claimId]: claim } };
      const reviewed = decideClaimReview(next, {
        claimId: claim.claimId,
        reviewerId: 'admin',
        verdict: 'admit',
      });
      if (!reviewed.accepted) throw new Error(reviewed.reason);
      next = { ...next, claims: { ...next.claims, [claim.claimId]: reviewed.value } };
    }
  }
  return next;
}

describe('insolvency procedure', () => {
  test('filing needs a verified default fact (or the debtor) and an eligible debtor', () => {
    const base = {
      caseId: 'c',
      debtorId: 'firm',
      applicantId: 'x',
      applicantIsDebtor: false,
      at: 0,
    };
    expect(
      decideInsolvencyFiling(
        {},
        { ...base, debtorKind: 'enterprise', verifiedDefaultFactRefs: [] },
      ),
    ).toEqual({ accepted: false, reason: 'no-default-fact' });
    expect(
      decideInsolvencyFiling(
        {},
        { ...base, debtorKind: 'natural-person', verifiedDefaultFactRefs: ['x'] },
      ),
    ).toEqual({ accepted: false, reason: 'debtor-not-eligible' });
    expect(
      decideInsolvencyFiling(
        {},
        { ...base, debtorKind: 'public-body', verifiedDefaultFactRefs: ['x'] },
      ),
    ).toEqual({ accepted: false, reason: 'debtor-not-eligible' });
    expect(
      decideInsolvencyFiling(
        {},
        { ...base, debtorKind: 'enterprise', applicantIsDebtor: true, verifiedDefaultFactRefs: [] },
      ).accepted,
    ).toBe(true);
    expect(
      decideInsolvencyFiling(
        { 'case-1': filed() },
        { ...base, debtorKind: 'enterprise', verifiedDefaultFactRefs: ['x'] },
      ),
    ).toEqual({ accepted: false, reason: 'case-already-open' });
  });

  test('acceptance is procedural, by a sitting judge who is not a party; it stays recovery', () => {
    const base = {
      judgeId: 'judge',
      isSittingJudge: true,
      administratorId: 'admin',
      administratorGrant: grant,
      custodyId: 'c',
      suspendedGrantIds: [],
      overdueBeyondGrace: true,
      at: DAY,
      terms,
    };
    expect(decideInsolvencyAcceptance(filed(), { ...base, isSittingJudge: false })).toEqual({
      accepted: false,
      reason: 'not-a-sitting-judge',
    });
    expect(decideInsolvencyAcceptance(filed(), { ...base, judgeId: 'lender' })).toEqual({
      accepted: false,
      reason: 'judge-is-party',
    });
    expect(decideInsolvencyAcceptance(filed(), { ...base, overdueBeyondGrace: false })).toEqual({
      accepted: false,
      reason: 'no-overdue-debt',
    });
    expect(insolvencyStayActive(filed())).toBe(false);
    const entry = accepted();
    expect(entry.record.status).toBe('claims-open');
    expect(entry.claimsCloseAt).toBe(31 * DAY);
    expect(insolvencyStayActive(entry)).toBe(true);
    expect(decideInsolvencyDismissal(filed(), { at: 10 * DAY, terms, byJudge: false })).toEqual({
      accepted: false,
      reason: 'court-limit-not-reached',
    });
    expect(
      decideInsolvencyDismissal(filed(), { at: 30 * DAY, terms, byJudge: false }).accepted,
    ).toBe(true);
  });

  test('wage claims split at the cap, insiders are subordinated, disputes go to the judge', () => {
    const entry = accepted();
    const wages = decideClaimFiling(entry, {
      claimId: 'w',
      creditorId: 'cook',
      tier: 'wages',
      amount: 1_500,
      factRefs: ['f'],
      insider: false,
      at: 2 * DAY,
      terms,
    });
    expect(
      wages.accepted && wages.value.map((claim) => [claim.claimId, claim.tier, claim.amount]),
    ).toEqual([
      ['w', 'wages', 1_000],
      ['w:excess', 'ordinary', 500],
    ]);
    const insider = decideClaimFiling(entry, {
      claimId: 'o',
      creditorId: 'owner',
      tier: 'ordinary',
      amount: 10,
      factRefs: ['f'],
      insider: true,
      at: 2 * DAY,
      terms,
    });
    expect(insider.accepted && insider.value[0]!.tier).toBe('subordinated');
    expect(
      decideClaimFiling(entry, {
        claimId: 's',
        creditorId: 'bank',
        tier: 'secured',
        amount: 10,
        factRefs: ['f'],
        insider: false,
        at: 2 * DAY,
        terms,
      }),
    ).toEqual({ accepted: false, reason: 'secured-requires-collateral' });
    expect(
      decideClaimFiling(entry, {
        claimId: 'late',
        creditorId: 'x',
        tier: 'ordinary',
        amount: 10,
        factRefs: ['f'],
        insider: false,
        at: 40 * DAY,
        terms,
      }),
    ).toEqual({ accepted: false, reason: 'claims-window-closed' });
    const filedClaim = (
      decideClaimFiling(entry, {
        claimId: 'd',
        creditorId: 'sup',
        tier: 'ordinary',
        amount: 100,
        factRefs: ['f'],
        insider: false,
        at: 2 * DAY,
        terms,
      }) as { readonly value: readonly InsolvencyCase['claims'][string][] }
    ).value[0]!;
    const withClaim = { ...entry, claims: { d: filedClaim } };
    expect(
      decideClaimReview(withClaim, { claimId: 'd', reviewerId: 'judge', verdict: 'admit' }),
    ).toEqual({ accepted: false, reason: 'not-the-administrator' });
    const disputed = decideClaimReview(withClaim, {
      claimId: 'd',
      reviewerId: 'admin',
      verdict: 'dispute',
    });
    const withDispute = {
      ...withClaim,
      claims: { d: (disputed as { value: typeof filedClaim }).value },
    };
    expect(
      decideClaimRuling(withDispute, {
        claimId: 'd',
        judgeId: 'sup',
        isSittingJudge: true,
        admittedAmount: 50,
      }),
    ).toEqual({ accepted: false, reason: 'judge-is-party' });
    expect(
      decideClaimRuling(withDispute, {
        claimId: 'd',
        judgeId: 'judge',
        isSittingJudge: true,
        admittedAmount: 0,
      }),
    ).toMatchObject({ accepted: true, value: { status: 'rejected' } });
  });

  test('groups vote by count majority and amount share; an absent creditor counts against; no cramdown', () => {
    let entry = withClaims(accepted(), [
      ['a', 'big', 'ordinary', 700],
      ['b', 'small1', 'ordinary', 150],
      ['c', 'small2', 'ordinary', 150],
      ['w', 'cook', 'wages', 500],
    ]);
    const plan = {
      version: 'insolvency-procedure-v1' as const,
      planId: 'p',
      caseId: 'case-1',
      kind: 'reorganization' as const,
      reorganizationLines: [{ creditorId: 'big', treatment: 'reduce' as const, amount: 100 }],
      filedAt: 31 * DAY,
    };
    expect(decidePlanFiling(entry, { plan, by: 'admin', at: 10 * DAY, terms })).toEqual({
      accepted: false,
      reason: 'claims-window-open',
    });
    const planned = decidePlanFiling(entry, { plan, by: 'admin', at: 31 * DAY, terms });
    if (!planned.accepted) throw new Error(planned.reason);
    entry = planned.value;
    expect(
      decidePlanBallot(entry, { creditorId: 'stranger', approve: true, at: 32 * DAY }),
    ).toEqual({ accepted: false, reason: 'not-a-voting-creditor' });
    const vote = (creditorId: string, approve: boolean) => {
      entry = {
        ...entry,
        ballots: { ...entry.ballots, [creditorId]: { creditorId, approve, at: 32 * DAY } },
      };
    };
    vote('small1', true);
    vote('small2', true);
    vote('cook', true);
    // Ordinary: 2 of 3 by count, but only 300 of 1,000 by amount: the group fails, so liquidation.
    expect(decidePlanTally(entry, { at: 40 * DAY, terms })).toEqual({
      accepted: false,
      reason: 'voting-open',
    });
    const tallied = decidePlanTally(entry, { at: 45 * DAY, terms });
    expect(tallied.accepted && tallied.value.path).toBe('liquidation');
    vote('big', true);
    const unanimous = decidePlanTally(entry, { at: 40 * DAY, terms });
    expect(unanimous.accepted && unanimous.value.path).toBe('reorganization');
    expect(
      reorganizationCashClaims(entry).find((line) => line.claim.claimId === 'a')?.cashAmount,
    ).toBe(600);
  });

  test('a small estate liquidates without a vote; a large one may not skip it', () => {
    const entry = withClaims(accepted(), [['a', 'x', 'ordinary', 1_000]]);
    expect(
      decideLiquidationStart(entry, { by: 'admin', at: 31 * DAY, custodyBalance: 2_000, terms }),
    ).toMatchObject({
      accepted: true,
      value: { smallEstate: true, record: { status: 'liquidating' } },
    });
    expect(
      decideLiquidationStart(entry, { by: 'admin', at: 31 * DAY, custodyBalance: 9_000, terms }),
    ).toEqual({ accepted: false, reason: 'not-a-small-estate' });
  });
});

describe('insolvency waterfall', () => {
  test('pro rata whole units always sum to the budget', () => {
    expect(proRataWholeUnits(2, [1, 1, 1])).toEqual([0, 1, 1]);
    expect(proRataWholeUnits(10, [1, 1, 1])).toEqual([1, 1, 1]);
    expect(proRataWholeUnits(100, [30, 20])).toEqual([30, 20]);
    expect(proRataWholeUnits(7, [3, 3, 3]).reduce((s, v) => s + v, 0)).toBe(7);
  });

  test('fees first, secured to its collateral (shortfall ordinary), then wages, tax, ordinary, subordinated', () => {
    const claims = [
      {
        claimId: 's',
        creditorId: 'bank',
        tier: 'secured' as const,
        amount: 1_000,
        collateralRecovery: 600,
      },
      { claimId: 'w1', creditorId: 'c1', tier: 'wages' as const, amount: 300 },
      { claimId: 'w2', creditorId: 'c2', tier: 'wages' as const, amount: 100 },
      { claimId: 't', creditorId: 'treasury', tier: 'tax' as const, amount: 200 },
      { claimId: 'o', creditorId: 'sup', tier: 'ordinary' as const, amount: 400 },
      { claimId: 'x', creditorId: 'owner', tier: 'subordinated' as const, amount: 100 },
    ];
    const result = allocateInsolvencyEstate({
      caseId: 'case-1',
      estate: 1_500.5,
      fee: 100,
      claims,
      at: 9,
    });
    expect(result.fee).toBe(100);
    expect(result.distribution?.lines).toEqual([
      { claimId: 's', tier: 'secured', amount: 600 },
      { claimId: 'w1', tier: 'wages', amount: 300 },
      { claimId: 'w2', tier: 'wages', amount: 100 },
      { claimId: 't', tier: 'tax', amount: 200 },
      { claimId: 'o', tier: 'ordinary', amount: 100 },
      { claimId: 's', tier: 'ordinary', amount: 100 },
    ]);
    expect(result.paidToClaims + result.fee + result.residual).toBeCloseTo(1_500.5, 9);
    expect(result.residual).toBeCloseTo(0.5, 9);
    expect(waterfallRespectsPriority(claims, result.distribution)).toBe(true);
    const rich = allocateInsolvencyEstate({
      caseId: 'case-1',
      estate: 5_000,
      fee: 0,
      claims,
      at: 9,
    });
    expect(rich.residual).toBe(5_000 - 2_100);
  });
});
