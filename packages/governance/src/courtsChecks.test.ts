import { expect, test } from 'vitest';
import {
  applyCourtEvent,
  assertPublicGrant,
  courtScaleOf,
  createPublicCourtsState,
  createPublicGovernanceState,
  decideCourtFiling,
  decideCourtRuling,
  enablePublicCourtsAuthority,
  grantCourtsPolicy,
  publicCourtsGrant,
  townCourtsPolicy,
  TOWN_COURTS_CHECKED_VERSION,
  TOWN_COURTS_POLICY,
  type CourtRecordFacts,
  type CourtRecordRef,
  type PublicAction,
  type PublicCourtsState,
} from './index';

const DAY = 86_400_000;
const TERMS = {
  filingFee: 10,
  maxOrderedPayment: 200,
  pendingLimitMs: 3 * DAY,
  docketCapacity: 20,
};
const alive = (id: string) => ['requester', 'stranger', 'judge'].includes(id);
const balances: Record<string, number> = { requester: 50, stranger: 10_000 };
/** A requester asks a stranger for money and sues them over it at once. */
function filed(
  s: PublicCourtsState,
  record: CourtRecordRef = { kind: 'payment-request', id: 'r1' },
) {
  const d = decideCourtFiling(s, {
    actorId: 'requester',
    at: 10,
    record,
    counterparties: ['stranger'],
    claim: 'They owe me.',
    remedySought: 'Make them pay.',
    balance: 100,
    alive,
  });
  if (!d.accepted) throw Error(d.reason);
  return applyCourtEvent(s, d.event);
}
const ruling = (
  s: PublicCourtsState,
  remedy: unknown,
  record?: CourtRecordFacts,
): ReturnType<typeof decideCourtRuling> =>
  decideCourtRuling(s, {
    judgeId: 'judge',
    at: 20,
    actId: 'office-act-1',
    action: { kind: 'rule-case', caseId: 'case-1', expectedRevision: 1, remedy } as Extract<
      PublicAction,
      { kind: 'rule-case' }
    >,
    held: undefined,
    balance: (id) => balances[id] ?? 0,
    alive,
    ...(record ? { record } : {}),
  });
const unagreed: CourtRecordFacts = {
  principalAmount: 5,
  respondentAcknowledged: false,
  paidAmount: 0,
};
const takeAll = { kind: 'payment', payer: 'respondent', amount: 200 };

test('v1 and v2 reproduce the hole: a one-sided payment request lets a judge charge a stranger', () => {
  for (const s of [
    createPublicCourtsState(0, TERMS),
    createPublicCourtsState(0, TERMS, { maxOrderedPayment: 50_000 }),
  ]) {
    const d = ruling(filed(s), takeAll, unagreed);
    expect(d).toMatchObject({ accepted: true });
    if (!d.accepted || d.event.type !== 'CourtCaseRuled') throw Error('expected a ruling');
    // The stranger never agreed to anything and pays 200 on a request for 5.
    expect(d.event.ruling.payment).toEqual({
      payerId: 'stranger',
      payeeId: 'requester',
      ordered: 200,
      paid: 200,
      shortfall: 0,
    });
  }
});

test('v3 refuses: no payment from a respondent who never agreed to or paid on the request', () => {
  const s = filed(createPublicCourtsState(0, TERMS, undefined, TOWN_COURTS_CHECKED_VERSION));
  expect(s.policy.version).toBe('town-courts-v3');
  expect(ruling(s, { kind: 'payment', payer: 'respondent', amount: 5 }, unagreed)).toEqual({
    accepted: false,
    reason: 'court-payment-request-not-agreed-by-respondent',
  });
  // Without the record's facts a v3 payment ruling is refused rather than guessed at.
  expect(ruling(s, { kind: 'payment', payer: 'respondent', amount: 5 })).toEqual({
    accepted: false,
    reason: 'court-record-facts-required',
  });
  // Dismissal and charging the claimant remain open to the judge.
  expect(ruling(s, { kind: 'dismiss' }, unagreed)).toMatchObject({ accepted: true });
  expect(ruling(s, { kind: 'payment', payer: 'claimant', amount: 5 }, unagreed)).toMatchObject({
    accepted: true,
  });
  // A respondent who agreed, or paid part, can be ordered to pay, up to the record's amount.
  for (const facts of [
    { ...unagreed, respondentAcknowledged: true },
    { ...unagreed, paidAmount: 1 },
  ]) {
    expect(ruling(s, { kind: 'payment', payer: 'respondent', amount: 5 }, facts)).toMatchObject({
      accepted: true,
    });
    expect(ruling(s, { kind: 'payment', payer: 'respondent', amount: 5.01 }, facts)).toEqual({
      accepted: false,
      reason: 'court-payment-above-record-amount',
    });
  }
});

test('v3: an ordered payment never exceeds the record it is about, nor the payment cap', () => {
  const s = filed(createPublicCourtsState(0, TERMS, undefined, TOWN_COURTS_CHECKED_VERSION), {
    kind: 'order',
    id: 'o1',
  });
  const order: CourtRecordFacts = {
    principalAmount: 3,
    respondentAcknowledged: true,
    paidAmount: 0,
  };
  expect(ruling(s, takeAll, order)).toEqual({
    accepted: false,
    reason: 'court-payment-above-record-amount',
  });
  expect(ruling(s, { kind: 'payment', payer: 'respondent', amount: 3 }, order)).toMatchObject({
    accepted: true,
  });
  expect(
    ruling(
      s,
      { kind: 'payment', payer: 'respondent', amount: 201 },
      { ...order, principalAmount: 1_000 },
    ),
  ).toEqual({
    accepted: false,
    reason: 'court-payment-above-maximum',
  });
  // Malformed facts count as none.
  expect(
    ruling(s, { kind: 'payment', payer: 'respondent', amount: 1 }, { ...order, paidAmount: -1 }),
  ).toEqual({ accepted: false, reason: 'court-record-facts-required' });
});

test('v3 is opt-in: the policy, grant and validation keep v1/v2 unchanged', () => {
  expect(townCourtsPolicy()).toBe(TOWN_COURTS_POLICY);
  expect(townCourtsPolicy({ maxOrderedPayment: 9 }).version).toBe('town-courts-v2');
  const v3 = townCourtsPolicy(undefined, TOWN_COURTS_CHECKED_VERSION);
  expect(v3.version).toBe('town-courts-v3');
  expect(courtScaleOf(v3)).toEqual({ maxOrderedPayment: 5_000 });
  expect(
    townCourtsPolicy({ maxOrderedPayment: 9 }, TOWN_COURTS_CHECKED_VERSION).bounds.maxOrderedPayment
      .max,
  ).toBe(9);
  expect(() => townCourtsPolicy(undefined, 'town-courts-v9' as never)).toThrow();
  const base = createPublicGovernanceState(
    {
      id: 'town',
      source: { kind: 'explicit-scenario-grant', version: 'fixture-v1', description: 'Fixture.' },
      residents: ['a'],
      actions: ['set-tax', 'set-budget', 'set-subsidy', 'set-procedure', 'invalidate-decision'],
    },
    {
      electorate: ['a'],
      minimumTurnout: 1,
      minimumYes: 1,
      allowVoteChanges: true,
      minimumVotingMs: 100,
      maximumVotingMs: 1000,
      executionWindowMs: 1000,
      executors: 'electorate',
    },
  );
  const g = enablePublicCourtsAuthority(base, undefined, TOWN_COURTS_CHECKED_VERSION).grant;
  expect(g.courts).toEqual(publicCourtsGrant(undefined, TOWN_COURTS_CHECKED_VERSION));
  expect(g.courts).toMatchObject({
    version: 'town-courts-v3',
    scale: { maxOrderedPayment: 5_000 },
  });
  expect(() => assertPublicGrant(g)).not.toThrow();
  expect(grantCourtsPolicy(g).version).toBe('town-courts-v3');
  expect(() =>
    assertPublicGrant({
      ...g,
      courts: { ...g.courts!, scale: { maxOrderedPayment: -1 } },
    } as never),
  ).toThrow();
  expect(enablePublicCourtsAuthority(base).grant.courts?.version).toBe('town-courts-v1');
});
