import { TOWN_COURTS_POLICY } from './index';
import { expect, test } from 'vitest';
import {
  applyCourtEvent,
  applyCourtTermsChange,
  applyCourtsSettlement,
  assertCourtTerms,
  createPublicCourtsState,
  createPublicGovernanceState,
  decideCourtAnswer,
  decideCourtFiling,
  decideCourtRuling,
  decideCourtTermsChange,
  decideCourtsSettlement,
  decidePublicCommand,
  enablePublicCourtsAuthority,
  enablePublicOfficesAuthority,
  enablePublicPaymentsAuthority,
  nextCourtsBoundary,
  preparePublicOfficeAct,
  assertPublicGrant,
  courtScaleOf,
  publicCourtsGrant,
  townCourtsPolicy,
  PUBLIC_COURTS_GRANT,
  type CourtEvent,
  type PublicAction,
  type PublicCourtsState,
} from './index';

const DAY = 86_400_000;
/** A town's founding court terms (v0's values; the town definition's `institutions.courts`). */
const FOUNDING_COURT_TERMS = {
  filingFee: 10,
  maxOrderedPayment: 200,
  pendingLimitMs: 3 * DAY,
  docketCapacity: 20,
};
const alive = (id: string) => ['a', 'b', 'c', 'j'].includes(id);
const file = (s: PublicCourtsState, at: number, id = 'o1', actorId = 'a', balance = 100) =>
  decideCourtFiling(s, {
    actorId,
    at,
    record: { kind: 'order', id },
    counterparties: actorId === 'a' ? ['b'] : ['a'],
    claim: '卖家收了钱没有交货。',
    remedySought: '退回全部托管款。',
    balance,
    alive,
  });
const applied = (s: PublicCourtsState, d: { accepted: boolean; event?: CourtEvent }) => {
  if (!d.accepted || !d.event) throw Error('refused');
  return applyCourtEvent(s, d.event);
};
const rule = (caseId: string, expectedRevision: number, remedy: unknown) =>
  ({ kind: 'rule-case', caseId, expectedRevision, remedy }) as Extract<
    PublicAction,
    { kind: 'rule-case' }
  >;

test('founding terms are within bounds; a change is bounded, revisioned and keeps filed cases', () => {
  expect(() => assertCourtTerms(FOUNDING_COURT_TERMS, TOWN_COURTS_POLICY)).not.toThrow();
  for (const bad of [
    { ...FOUNDING_COURT_TERMS, filingFee: -1 },
    { ...FOUNDING_COURT_TERMS, filingFee: 501 },
    { ...FOUNDING_COURT_TERMS, maxOrderedPayment: 5001 },
    { ...FOUNDING_COURT_TERMS, pendingLimitMs: DAY - 1 },
    { ...FOUNDING_COURT_TERMS, pendingLimitMs: 31 * DAY },
    { ...FOUNDING_COURT_TERMS, docketCapacity: 0 },
    { ...FOUNDING_COURT_TERMS, docketCapacity: 1.5 },
    { ...FOUNDING_COURT_TERMS, extra: 1 },
  ])
    expect(() => assertCourtTerms(bad as never, TOWN_COURTS_POLICY)).toThrow(
      'court-terms-outside-bounds',
    );
  let s = createPublicCourtsState(0, FOUNDING_COURT_TERMS);
  s = applied(s, file(s, 10));
  const source = {
    kind: 'public-decision' as const,
    proposalId: 'office-act-1',
    actorId: 'm',
    procedureRevision: 1,
  };
  expect(() =>
    decideCourtTermsChange({
      state: s,
      at: 20,
      expectedRevision: 2,
      terms: FOUNDING_COURT_TERMS,
      source,
    }),
  ).toThrow('court-terms-revision-conflict');
  const change = decideCourtTermsChange({
    state: s,
    at: 20,
    expectedRevision: 1,
    terms: { ...FOUNDING_COURT_TERMS, pendingLimitMs: DAY, filingFee: 0 },
    source,
  });
  s = applyCourtTermsChange(s, change);
  expect(s.terms).toMatchObject({ revision: 2, changedAt: 20, source });
  // The case filed before keeps its lapse time and its fee.
  expect(s.cases['case-1']).toMatchObject({ lapsesAt: 10 + 3 * DAY, fee: 10 });
  s = applied(s, file(s, 30, 'o2'));
  expect(s.cases['case-2']).toMatchObject({ lapsesAt: 30 + DAY, fee: 0 });
  // The later-filed case with the shorter limit lapses first.
  expect(s.pending.map((p) => p.id)).toEqual(['case-2', 'case-1']);
  expect(nextCourtsBoundary(s)).toBe(30 + DAY);
});

test('filing: only a party, against the other party, one open case per record, within the docket and fee', () => {
  let s = createPublicCourtsState(0, FOUNDING_COURT_TERMS);
  s = applyCourtTermsChange(
    s,
    decideCourtTermsChange({
      state: s,
      at: 0,
      expectedRevision: 1,
      terms: { ...FOUNDING_COURT_TERMS, docketCapacity: 2 },
      source: { kind: 'public-decision', proposalId: 'p', actorId: 'm', procedureRevision: 1 },
    }),
  );
  const base = {
    actorId: 'a',
    at: 5,
    record: { kind: 'payment-request' as const, id: 'r1' },
    claim: 'x',
    remedySought: 'y',
    balance: 100,
    alive,
  };
  expect(decideCourtFiling(s, { ...base, counterparties: [] })).toMatchObject({
    reason: 'court-filer-not-a-party',
  });
  expect(decideCourtFiling(s, { ...base, counterparties: ['b', 'c'] })).toMatchObject({
    reason: 'court-respondent-required',
  });
  expect(
    decideCourtFiling(s, { ...base, counterparties: ['b', 'c'], respondentId: 'j' }),
  ).toMatchObject({ reason: 'court-respondent-not-a-party' });
  expect(
    decideCourtFiling(s, { ...base, counterparties: ['b', 'x'], respondentId: 'x' }),
  ).toMatchObject({ reason: 'court-respondent-not-in-town' });
  expect(decideCourtFiling(s, { ...base, counterparties: ['b'], balance: 9.99 })).toMatchObject({
    reason: 'court-filing-fee-unaffordable',
  });
  expect(decideCourtFiling(s, { ...base, counterparties: ['b'], claim: ' ' })).toMatchObject({
    reason: 'court-claim-required',
  });
  const d = decideCourtFiling(s, { ...base, counterparties: ['b', 'c'], respondentId: 'c' });
  expect(d).toMatchObject({
    accepted: true,
    event: { case: { id: 'case-1', filerId: 'a', respondentId: 'c', fee: 10, status: 'pending' } },
  });
  s = applied(s, d);
  expect(s.feesCollected).toBe(10);
  expect(s.byResident).toEqual({ a: [1], c: [1] });
  expect(decideCourtFiling(s, { ...base, counterparties: ['b'] })).toMatchObject({
    reason: 'court-case-already-open-for-record',
  });
  s = applied(s, file(s, 6, 'o1'));
  expect(file(s, 7, 'o2')).toMatchObject({ reason: 'court-docket-full' });
  // A recorded filing is rejected on replay if it does not follow the state.
  expect(() =>
    applyCourtEvent(
      s,
      (file(createPublicCourtsState(0, FOUNDING_COURT_TERMS), 7) as never)['event'],
    ),
  ).toThrow('invalid-court-event');
});

test('answer once by the respondent; rulings within enforceable remedies; lapse at the pending limit', () => {
  let s = createPublicCourtsState(0, FOUNDING_COURT_TERMS);
  s = applied(s, file(s, 10, 'o1'));
  s = applied(s, file(s, 20, 'o2', 'b'));
  expect(decideCourtAnswer(s, { actorId: 'a', at: 30, caseId: 'case-1', text: 'x' })).toMatchObject(
    { reason: 'court-respondent-required' },
  );
  s = applied(
    s,
    decideCourtAnswer(s, { actorId: 'b', at: 30, caseId: 'case-1', text: '我交过货。' }),
  );
  expect(s.cases['case-1']).toMatchObject({ revision: 2, answer: { at: 30 } });
  expect(decideCourtAnswer(s, { actorId: 'b', at: 31, caseId: 'case-1', text: 'y' })).toMatchObject(
    { reason: 'court-case-already-answered' },
  );
  const ruling = (judgeId: string, action: ReturnType<typeof rule>, held?: number) =>
    decideCourtRuling(s, {
      judgeId,
      at: 40,
      actId: 'office-act-1',
      action,
      held,
      balance: (id) => (id === 'b' ? 30 : 100),
      alive,
    });
  expect(ruling('a', rule('case-1', 2, { kind: 'dismiss' }))).toMatchObject({
    reason: 'court-judge-is-party',
  });
  expect(ruling('j', rule('case-1', 1, { kind: 'dismiss' }))).toMatchObject({
    reason: 'court-case-revision-conflict',
  });
  expect(ruling('j', rule('case-1', 2, { kind: 'escrow', toClaimant: 5 }))).toMatchObject({
    reason: 'court-no-escrow-held',
  });
  expect(ruling('j', rule('case-1', 2, { kind: 'escrow', toClaimant: 51 }), 50)).toMatchObject({
    reason: 'court-escrow-split-above-held',
  });
  expect(
    ruling('j', rule('case-1', 2, { kind: 'payment', payer: 'respondent', amount: 201 })),
  ).toMatchObject({ reason: 'court-payment-above-maximum' });
  expect(ruling('j', rule('case-1', 2, { kind: 'fine', amount: 1 }))).toMatchObject({
    reason: 'invalid-court-remedy',
  });
  // The respondent has 30 of the 80 ordered: 30 paid, 50 recorded as shortfall, nothing owed.
  const paid = ruling('j', rule('case-1', 2, { kind: 'payment', payer: 'respondent', amount: 80 }));
  expect(paid).toMatchObject({
    accepted: true,
    event: {
      ruling: { payment: { payerId: 'b', payeeId: 'a', ordered: 80, paid: 30, shortfall: 50 } },
    },
  });
  s = applied(s, paid);
  expect(s.cases['case-1']).toMatchObject({ status: 'ruled', closedAt: 40, revision: 3 });
  expect(s.pending.map((p) => p.id)).toEqual(['case-2']);
  expect(s.openByRecord).toEqual({ 'order:o2': 'case-2' });
  expect(s).toMatchObject({ paymentsPaid: 30, shortfalls: 50 });
  // A split of escrow: what the claimant gets and the rest to the respondent.
  expect(
    decideCourtRuling(s, {
      judgeId: 'j',
      at: 41,
      actId: 'office-act-2',
      action: rule('case-2', 1, { kind: 'escrow', toClaimant: 15 }),
      held: 40,
      balance: () => 0,
      alive,
    }),
  ).toMatchObject({
    event: { ruling: { escrow: { held: 40, toClaimant: 15, toRespondent: 25 } } },
  });
  // Nobody rules on case-2: it lapses at its limit, and only then.
  expect(decideCourtsSettlement(s, 20 + 3 * DAY - 1)).toBeUndefined();
  const lapse = decideCourtsSettlement(s, 20 + 3 * DAY)!;
  expect(lapse.lapsed).toEqual(['case-2']);
  s = applyCourtsSettlement(s, lapse);
  expect(s.cases['case-2']).toMatchObject({ status: 'lapsed', closedAt: 20 + 3 * DAY });
  expect(nextCourtsBoundary(s)).toBeUndefined();
  expect(s.openByRecord).toEqual({});
});

test('the court in the public grant: the mayor and a direct proposal set terms; only a judge rules', () => {
  const residents = ['a', 'b', 'j', 'm'];
  const base = createPublicGovernanceState(
    {
      id: 'town',
      source: {
        kind: 'explicit-scenario-grant',
        version: 'fixture-v1',
        description: 'Explicit scenario public authority, not resident consent.',
      },
      residents,
      actions: ['set-tax', 'set-procedure', 'invalidate-decision'],
    },
    {
      electorate: residents,
      minimumTurnout: 1,
      minimumYes: 1,
      allowVoteChanges: true,
      minimumVotingMs: 100,
      maximumVotingMs: 1000,
      executionWindowMs: 1000,
      executors: 'electorate',
    },
  );
  const offices = [
    { id: 'mayor', title: 'Mayor', actions: ['set-courts' as const], termMs: DAY, salaryPerDay: 0 },
    { id: 'judge', title: 'Judge', actions: ['rule-case' as const], termMs: DAY, salaryPerDay: 0 },
  ];
  expect(() =>
    enablePublicOfficesAuthority(enablePublicPaymentsAuthority(base), {
      offices,
      at: 0,
      immigration: false,
    }),
  ).toThrow('public-offices-court-levers-require-courts');
  const s = enablePublicOfficesAuthority(enablePublicCourtsAuthority(base), {
    offices,
    at: 0,
    immigration: false,
  });
  expect(s.grant.actions).toEqual(expect.arrayContaining(['set-courts', 'rule-case']));
  const terms = { kind: 'set-courts', expectedRevision: 1, terms: FOUNDING_COURT_TERMS } as const;
  const propose = (action: PublicAction) =>
    decidePublicCommand(s, 'a', 0, {
      type: 'propose',
      id: 'p1',
      text: 'x',
      action,
      closesAt: 100,
      expectedProcedureRevision: 1,
    });
  expect(propose(terms)).toMatchObject({ accepted: true });
  expect(propose({ ...terms, terms: { ...FOUNDING_COURT_TERMS, filingFee: 9999 } })).toMatchObject({
    reason: 'public-action-outside-grant-or-invalid',
  });
  expect(propose(rule('case-1', 1, { kind: 'dismiss' }))).toMatchObject({
    reason: 'public-action-office-only',
  });
  // Nobody holds a seat yet: the office act needs its holder.
  expect(
    preparePublicOfficeAct(s, 'j', 0, 'judge', rule('case-1', 1, { kind: 'dismiss' })),
  ).toMatchObject({
    reason: 'public-office-holder-required',
  });
  expect(
    preparePublicOfficeAct(s, 'm', 0, 'mayor', rule('case-1', 1, { kind: 'dismiss' })),
  ).toMatchObject({
    reason: 'public-office-holder-required',
  });
});

test('town-courts-v2: the scale bounds terms and rides on the grant; v1 is unchanged', () => {
  expect(townCourtsPolicy()).toBe(TOWN_COURTS_POLICY);
  expect(publicCourtsGrant()).toBe(PUBLIC_COURTS_GRANT);
  const v2 = townCourtsPolicy({ maxOrderedPayment: 50_000 });
  expect(v2.version).toBe('town-courts-v2');
  expect(courtScaleOf(v2)).toEqual({ maxOrderedPayment: 50_000 });
  expect(courtScaleOf(TOWN_COURTS_POLICY)).toBeUndefined();
  const big = { ...FOUNDING_COURT_TERMS, maxOrderedPayment: 50_000 };
  expect(() => assertCourtTerms(big, TOWN_COURTS_POLICY)).toThrow('court-terms-outside-bounds');
  expect(() => assertCourtTerms(big, v2)).not.toThrow();
  expect(() => assertCourtTerms({ ...big, maxOrderedPayment: 50_001 }, v2)).toThrow();
  for (const bad of [{ maxOrderedPayment: 0 }, { maxOrderedPayment: Number.NaN }, {}])
    expect(() => townCourtsPolicy(bad as never)).toThrow('invalid-court-scale');

  const residents = ['a', 'b'];
  const base = createPublicGovernanceState(
    {
      id: 'town',
      source: { kind: 'explicit-scenario-grant', version: 'fixture-v1', description: 'Fixture.' },
      residents,
      actions: ['set-tax', 'set-procedure', 'invalidate-decision'],
    },
    {
      electorate: residents,
      minimumTurnout: 1,
      minimumYes: 1,
      allowVoteChanges: true,
      minimumVotingMs: 100,
      maximumVotingMs: 1000,
      executionWindowMs: 1000,
      executors: 'electorate',
    },
  );
  const scaled = enablePublicCourtsAuthority(base, { maxOrderedPayment: 50_000 });
  expect(scaled.grant.courts).toEqual({
    ...PUBLIC_COURTS_GRANT,
    version: 'town-courts-v2',
    scale: { maxOrderedPayment: 50_000 },
  });
  const propose = (s: typeof scaled, maxOrderedPayment: number) =>
    decidePublicCommand(s, 'a', 0, {
      type: 'propose',
      id: 'p',
      text: 'x',
      action: {
        kind: 'set-courts',
        expectedRevision: 1,
        terms: { ...FOUNDING_COURT_TERMS, maxOrderedPayment },
      },
      closesAt: 100,
      expectedProcedureRevision: 1,
    });
  expect(propose(scaled, 50_000)).toMatchObject({ accepted: true });
  expect(propose(scaled, 50_001)).toMatchObject({ accepted: false });
  expect(propose(enablePublicCourtsAuthority(base), 50_000)).toMatchObject({ accepted: false });
  // A grant whose scale was tampered with, or a v2 version without a scale, is not a grant.
  const tampered = {
    ...scaled.grant,
    courts: { ...scaled.grant.courts!, version: 'town-courts-v1' },
  };
  expect(() => assertPublicGrant(tampered as never)).toThrow('invalid-public-governance');
  const { scale: _scale, ...unscaled } = { ...PUBLIC_COURTS_GRANT, scale: 1 };
  void _scale;
  expect(() =>
    assertPublicGrant({
      ...scaled.grant,
      courts: { ...unscaled, version: 'town-courts-v2' } as never,
    }),
  ).toThrow('invalid-public-governance');
  // The state records the scaled policy; its appliers check against it.
  const state = createPublicCourtsState(
    0,
    { ...FOUNDING_COURT_TERMS, maxOrderedPayment: 40_000 },
    {
      maxOrderedPayment: 50_000,
    },
  );
  expect(state.policy).toEqual(v2);
  expect(() =>
    createPublicCourtsState(0, { ...FOUNDING_COURT_TERMS, maxOrderedPayment: 40_000 }),
  ).toThrow('court-terms-outside-bounds');
});
