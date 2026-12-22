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
  recurringNextBoundary,
  recurringObligationsToCreate,
  recurringPaymentsOf,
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
        treasuryId: 'public',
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
        treasuryId: 'public',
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

  test('a periodic payment leg creates one obligation per period, defaults and follows creditor acts', () => {
    const DAY = 24 * HOUR;
    const filled = instantiateTemplate(
      {
        id: 'pay-every-times',
        parameters: [
          { name: 'amount', unit: 'yuan' },
          { name: 'everyDays', unit: 'quantity' },
          { name: 'start', unit: 'time' },
          { name: 'count', unit: 'quantity' },
        ],
        legs: [
          {
            kind: 'pay-every',
            from: 'proposer',
            amount: '$amount',
            everyDays: '$everyDays',
            start: '$start',
            count: '$count',
          },
        ],
      },
      { proposerId: 'zhang', counterpartyId: 'li' },
      { amount: 15_000, everyDays: 7, start: 7 * DAY, count: 2 },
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
        text: '每 7 天付 150 元，共 2 次',
        legs: filled.legs,
      }),
    );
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
    expect(accepted.immediate).toEqual([]);
    s = applyAgreementEvents(s, accepted.events);
    expect(s.obligations['a1.1.1']).toMatchObject({
      debtorId: 'zhang',
      creditorId: 'li',
      content: { kind: 'money', amountCents: 15_000 },
      dueAt: 7 * DAY,
    });
    expect(recurringNextBoundary(s, 1)).toBe(14 * DAY);
    expect(recurringPaymentsOf(s, 'zhang')).toEqual([
      expect.objectContaining({
        agreementId: 'a1',
        amountCents: 15_000,
        nextDue: 7 * DAY,
        remaining: 2,
        total: 2,
      }),
    ]);
    // At the first due instant the existing obligation is due, not a duplicate.
    expect(recurringObligationsToCreate(s, 7 * DAY, RULES.graceMs)).toEqual([]);
    const dueFirst = obligationsToSettle(s, 7 * DAY).due[0]!;
    expect(dueFirst.id).toBe('a1.1.1');
    s = applyAgreementEvents(s, [
      {
        type: 'ObligationChanged',
        change: 'fulfilled',
        obligation: { ...dueFirst, status: 'fulfilled', closedAt: 7 * DAY },
        by: 'auto',
      },
    ]);
    expect(recurringNextBoundary(s, 7 * DAY)).toBe(14 * DAY);
    const second = recurringObligationsToCreate(s, 14 * DAY, RULES.graceMs);
    expect(second.map((o) => o.id)).toEqual(['a1.1.2']);
    s = applyAgreementEvents(
      s,
      second.map((obligation) => ({
        type: 'ObligationChanged' as const,
        change: 'created' as const,
        obligation,
      })),
    );
    expect(obligationsToSettle(s, 14 * DAY + RULES.graceMs).lapsed.map((o) => o.id)).toEqual([
      'a1.1.2',
    ]);
    s = applyAgreementEvents(s, [
      obligationDefaulted(s.obligations['a1.1.2']!, 14 * DAY + RULES.graceMs),
    ]);
    expect(s.obligations['a1.1.2']!.status).toBe('defaulted');
    expect(recurringPaymentsOf(s, 'li')[0]).toMatchObject({ remaining: 1, overdue: true });
    // Forgiving the last period leaves nothing running.
    s = fold(
      s,
      creditorActs({
        state: s,
        rules: RULES,
        obligationId: 'a1.1.2',
        actorId: 'li',
        at: 15 * DAY,
        act: { kind: 'forgive' },
      }),
    );
    expect(recurringPaymentsOf(s, 'li')).toEqual([]);
  });

  test('a periodic leg bound by a date stops at the last due instant in that date', () => {
    const DAY = 24 * HOUR;
    let s = fold(
      EMPTY_AGREEMENTS_STATE,
      proposeAgreement({
        state: EMPTY_AGREEMENTS_STATE,
        rules: RULES,
        id: 'a1',
        at: 0,
        proposerId: 'zhang',
        counterpartyId: 'li',
        text: 'every day until day 3.5',
        legs: [
          {
            kind: 'pay-every',
            from: 'zhang',
            to: 'li',
            amountCents: 100,
            everyMs: DAY,
            start: DAY,
            until: 3.5 * DAY,
          },
        ],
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
    const created = recurringObligationsToCreate(s, 4 * DAY, RULES.graceMs);
    expect(created.map((o) => o.id)).toEqual(['a1.1.2', 'a1.1.3']);
    s = applyAgreementEvents(
      s,
      created.map((obligation) => ({
        type: 'ObligationChanged' as const,
        change: 'created' as const,
        obligation,
      })),
    );
    expect(recurringObligationsToCreate(s, 10 * DAY, RULES.graceMs)).toEqual([]);
    expect(recurringNextBoundary(s, 4 * DAY)).toBeUndefined();
    expect(recurringPaymentsOf(s, 'zhang')[0]).toMatchObject({ remaining: 3, total: 3 });
  });

  test('the loser bears the filing fee, and pay for work is claimed without advancing it', () => {
    const FEE = 2_000;
    const open = (leg: { readonly kind: 'pay' } | { readonly kind: 'deed' }) => {
      const s = fold(
        EMPTY_AGREEMENTS_STATE,
        proposeAgreement({
          state: EMPTY_AGREEMENTS_STATE,
          rules: RULES,
          id: 'a1',
          at: 0,
          proposerId: 'zhang',
          counterpartyId: 'li',
          text: '约定',
          legs: [
            leg.kind === 'pay'
              ? { kind: 'pay', from: 'zhang', to: 'li', amountCents: 8_000, due: HOUR }
              : {
                  kind: 'deed',
                  from: 'li',
                  to: 'zhang',
                  text: '洗菜',
                  priceCents: 8_000,
                  due: HOUR,
                },
          ],
        }),
      );
      return fold(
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
    };
    const ruled = (kind: 'pay' | 'deed', won: boolean, held: Record<string, number>) => {
      const before = open({ kind });
      const filed = ok(
        fileCase({
          state: before,
          id: 'c1',
          at: 2 * HOUR,
          filerId: 'li',
          subject: { kind: 'obligation', id: 'a1.1' },
          claim: '八十块没给',
          courtJudgeId: 'judge',
          feeCents: FEE,
        }),
      );
      const s = applyAgreementEvents(before, filed.events);
      const d = ok(
        ruleCase({
          state: s,
          rules: RULES,
          caseId: 'c1',
          actorId: 'judge',
          text: '判',
          remedies: won
            ? [{ kind: 'transfer', from: 'zhang', to: 'li', amountCents: 8_000 }]
            : [{ kind: 'dismiss' }],
          at: 3 * HOUR,
          available: (id) => held[id] ?? 0,
          treasuryId: 'public',
          courtJudgeId: 'judge',
        }),
      );
      return { advanced: filed.case.fee!.paidByFiler, ...d };
    };
    const rich = { zhang: 50_000, li: 50_000 };
    // A debt: the filer advances the fee and gets it back with what they win.
    expect(ruled('pay', true, rich)).toMatchObject({
      advanced: true,
      transfers: [
        { from: 'zhang', to: 'li', amountCents: 8_000 },
        { from: 'zhang', to: 'li', amountCents: FEE },
      ],
    });
    expect(ruled('pay', false, rich).transfers).toEqual([]);
    // Pay for work: nothing in advance; whoever loses pays the treasury.
    expect(ruled('deed', true, rich)).toMatchObject({
      advanced: false,
      transfers: [
        { from: 'zhang', to: 'li', amountCents: 8_000 },
        { from: 'zhang', amountCents: FEE },
      ],
    });
    expect(ruled('deed', false, rich).transfers).toEqual([{ from: 'li', amountCents: FEE }]);
    // The claim comes before the fee, and a fee nobody can pay now is owed later.
    const poor = ruled('deed', true, { zhang: 8_500 });
    expect(poor.transfers).toEqual([
      { from: 'zhang', to: 'li', amountCents: 8_000 },
      { from: 'zhang', amountCents: 500 },
    ]);
    expect(
      applyAgreementEvents(EMPTY_AGREEMENTS_STATE, poor.events).obligations['c1.1'],
    ).toMatchObject({
      debtorId: 'zhang',
      creditorId: 'public',
      content: { amountCents: 1_500 },
      status: 'open',
    });
  });
});
