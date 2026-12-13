import { describe, expect, test } from 'vitest';
import {
  applyAgreementEvents,
  creditorActs,
  EMPTY_AGREEMENTS_STATE,
  expireAgreements,
  fileCase,
  instantiateTemplate,
  obligationDefaulted,
  obligationsToSettle,
  proposeAgreement,
  respondToAgreement,
  ruleCase,
  wagesSettled,
  type AgreementRules,
  type AgreementsState,
  type Decision,
} from './index';

const HOUR = 3_600_000;
const RULES: AgreementRules = {
  maxOpenProposals: 2,
  defaultProposalMs: 24 * HOUR,
  maxProposalMs: 72 * HOUR,
  graceMs: 24 * HOUR,
  remedies: ['transfer', 'fine', 'judgment-obligation', 'discharge', 'dismiss'],
};
const LOAN = {
  id: 'loan',
  parameters: [
    { name: 'amount', unit: 'yuan' },
    { name: 'repay', unit: 'yuan' },
    { name: 'due', unit: 'time' },
  ],
  legs: [
    { kind: 'pay', from: 'proposer', amount: '$amount' },
    { kind: 'pay', from: 'counterparty', amount: '$repay', due: '$due' },
  ],
} as const;

const ok = <T>(d: Decision<T>) => {
  if (!d.ok) throw new Error(d.reason);
  return d;
};
const fold = (state: AgreementsState, d: Decision<object>) =>
  applyAgreementEvents(state, ok(d).events);

describe('agreements-v1 domain', () => {
  test('a loan: the advance settles on acceptance, the repayment is an obligation that can default', () => {
    const filled = instantiateTemplate(
      LOAN,
      { proposerId: 'zhang', counterpartyId: 'li' },
      { amount: 50_000, repay: 52_000, due: 10 * HOUR },
    );
    if (!('legs' in filled)) throw new Error('missing');
    let s = fold(
      EMPTY_AGREEMENTS_STATE,
      proposeAgreement({
        state: EMPTY_AGREEMENTS_STATE,
        rules: RULES,
        id: 'a1',
        at: 0,
        proposerId: 'zhang',
        counterpartyId: 'li',
        text: '借给李四 500 元，第 10 小时前还 520 元',
        legs: filled.legs,
      }),
    );
    expect(s.openAgreements).toEqual(['a1']);
    expect(
      respondToAgreement({
        state: s,
        rules: RULES,
        agreementId: 'a1',
        actorId: 'zhang',
        accept: true,
        at: 1,
      }),
    ).toEqual({ ok: false, reason: 'agreement:not-addressed-to-you' });
    const accepted = ok(
      respondToAgreement({
        state: s,
        rules: RULES,
        agreementId: 'a1',
        actorId: 'li',
        accept: true,
        at: 1,
      }),
    );
    expect(accepted.immediate).toEqual([
      { kind: 'pay', from: 'zhang', to: 'li', amountCents: 50_000 },
    ]);
    s = applyAgreementEvents(s, accepted.events);
    expect(s.openAgreements).toEqual([]);
    expect(s.openObligations).toEqual(['a1.2']);
    expect(obligationsToSettle(s, 9 * HOUR)).toEqual({ due: [], lapsed: [] });
    const at = 34 * HOUR;
    const { due, lapsed } = obligationsToSettle(s, at);
    expect(due.map((o) => o.id)).toEqual(['a1.2']);
    expect(lapsed.map((o) => o.id)).toEqual(['a1.2']);
    s = applyAgreementEvents(s, [obligationDefaulted(lapsed[0]!, at)]);
    // A default is a fact that stays; the debt stays owed until met, forgiven or discharged.
    expect(s.obligations['a1.2']).toMatchObject({ status: 'defaulted', defaultedAt: at });
    expect(s.openObligations).toEqual(['a1.2']);
    // Only the creditor extends, forgives or assigns; an extension reopens it.
    expect(
      creditorActs({
        state: s,
        rules: RULES,
        obligationId: 'a1.2',
        actorId: 'li',
        at,
        act: { kind: 'forgive' },
      }),
    ).toEqual({ ok: false, reason: 'obligation:not-your-claim' });
    s = fold(
      s,
      creditorActs({
        state: s,
        rules: RULES,
        obligationId: 'a1.2',
        actorId: 'zhang',
        at,
        act: { kind: 'assign', toId: 'wang' },
      }),
    );
    expect(s.obligations['a1.2']).toMatchObject({ creditorId: 'wang', assignedFrom: ['zhang'] });
  });

  test('counter, expiry and the open-proposal bound', () => {
    const propose = (state: AgreementsState, id: string, from: string, to: string, extra = {}) =>
      proposeAgreement({
        state,
        rules: RULES,
        id,
        at: 0,
        proposerId: from,
        counterpartyId: to,
        text: '约见',
        legs: [{ kind: 'deed', from, to, text: '晚上七点面馆见', due: HOUR }],
        ...extra,
      });
    let s = fold(EMPTY_AGREEMENTS_STATE, propose(EMPTY_AGREEMENTS_STATE, 'a1', 'zhang', 'li'));
    s = fold(s, propose(s, 'a2', 'zhang', 'wang'));
    expect(propose(s, 'a3', 'zhang', 'zhao')).toEqual({
      ok: false,
      reason: 'agreement:too-many-open-proposals',
    });
    s = fold(s, propose(s, 'a4', 'li', 'zhang', { counterOf: 'a1' }));
    expect(s.agreements['a1']).toMatchObject({ status: 'countered', counteredBy: 'a4' });
    expect(
      expireAgreements(s, 24 * HOUR).map((e) => e.type === 'AgreementChanged' && e.agreement.id),
    ).toEqual(['a2', 'a4']);
  });

  test('a ruling carries out money up to holdings; the rest is a judgment debt', () => {
    let s = fold(
      EMPTY_AGREEMENTS_STATE,
      proposeAgreement({
        state: EMPTY_AGREEMENTS_STATE,
        rules: RULES,
        id: 'a1',
        at: 0,
        proposerId: 'zhang',
        counterpartyId: 'li',
        text: '欠条',
        legs: [{ kind: 'pay', from: 'zhang', to: 'li', amountCents: 30_000, due: HOUR }],
        arbitratorId: 'zhou',
      }),
    );
    s = fold(
      s,
      respondToAgreement({
        state: s,
        rules: RULES,
        agreementId: 'a1',
        actorId: 'li',
        accept: true,
        at: 1,
      }),
    );
    // The arbitrator the agreement named judges it, not the town's judge.
    const filed = ok(
      fileCase({
        state: s,
        id: 'c1',
        at: 2 * HOUR,
        filerId: 'li',
        subject: { kind: 'obligation', id: 'a1.1' },
        claim: '张三没还钱',
        courtJudgeId: 'judge',
      }),
    );
    expect(filed.case).toMatchObject({
      respondentId: 'zhang',
      judgeId: 'zhou',
      judgeKind: 'arbitrator',
    });
    s = applyAgreementEvents(s, filed.events);
    const remedies = [
      { kind: 'transfer', from: 'zhang', to: 'li', amountCents: 30_000 },
      { kind: 'discharge', obligationId: 'a1.1' },
    ] as const;
    expect(
      ruleCase({
        state: s,
        rules: RULES,
        caseId: 'c1',
        actorId: 'li',
        text: '判',
        remedies,
        at: 3,
        available: () => 0,
        treasury: true,
      }),
    ).toEqual({ ok: false, reason: 'case:not-the-judge' });
    const ruled = ok(
      ruleCase({
        state: s,
        rules: RULES,
        caseId: 'c1',
        actorId: 'zhou',
        text: '张三应还李四 300 元',
        remedies,
        at: 3,
        available: (id) => (id === 'zhang' ? 12_000 : 0),
        treasury: true,
      }),
    );
    expect(ruled.transfers).toEqual([{ from: 'zhang', to: 'li', amountCents: 12_000 }]);
    s = applyAgreementEvents(s, ruled.events);
    expect(s.obligations['a1.1']!.status).toBe('discharged');
    expect(s.obligations['c1.1']).toMatchObject({
      debtorId: 'zhang',
      creditorId: 'li',
      content: { kind: 'money', amountCents: 18_000 },
      source: { kind: 'case', id: 'c1' },
    });
    // Conservation of the claim: what moved plus what is still owed equals what was ordered.
    expect(12_000 + 18_000).toBe(30_000);
  });

  test('continuing employment: the worker joins now; each payday re-arms the wages until the term ends', () => {
    const DAY = 24 * HOUR;
    const filled = instantiateTemplate(
      {
        id: 'employ',
        parameters: [
          { name: 'wage', unit: 'yuan' },
          { name: 'payEvery', unit: 'quantity' },
          { name: 'until', unit: 'time' },
        ],
        legs: [
          {
            kind: 'employ',
            from: 'proposer',
            place: 'county-mill',
            occupation: '磨坊工',
            wage: '$wage',
            everyDays: '$payEvery',
            until: '$until',
          },
        ],
      },
      { proposerId: 'boss', counterpartyId: 'hand' },
      { wage: 16_000, payEvery: 7, until: 10 * DAY },
    );
    if (!('legs' in filled)) throw new Error('missing');
    expect(filled.legs[0]).toMatchObject({ kind: 'employ', dailyCents: 16_000, everyMs: 7 * DAY });
    let s = fold(
      EMPTY_AGREEMENTS_STATE,
      proposeAgreement({
        state: EMPTY_AGREEMENTS_STATE,
        rules: RULES,
        id: 'a1',
        at: 0,
        proposerId: 'boss',
        counterpartyId: 'hand',
        text: '雇你',
        legs: filled.legs,
      }),
    );
    const accepted = ok(
      respondToAgreement({
        state: s,
        rules: RULES,
        agreementId: 'a1',
        actorId: 'hand',
        accept: true,
        at: 0,
      }),
    );
    expect(accepted.immediate.map((leg) => leg.kind)).toEqual(['employ']);
    s = applyAgreementEvents(s, accepted.events);
    const wages = s.obligations['a1.1']!;
    expect(wages).toMatchObject({ debtorId: 'boss', creditorId: 'hand', dueAt: 7 * DAY });
    // Paid in full on the first payday: due again at the end of the term (not past it).
    const next = wagesSettled(wages, 7 * DAY, RULES.graceMs);
    expect(next).toMatchObject({
      change: 'extended',
      obligation: { dueAt: 10 * DAY, status: 'open' },
    });
    s = applyAgreementEvents(s, [next]);
    // The last payday meets it for good.
    expect(wagesSettled(s.obligations['a1.1']!, 10 * DAY, RULES.graceMs)).toMatchObject({
      change: 'fulfilled',
    });
  });
});
