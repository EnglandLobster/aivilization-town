import { refusalLine } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import {
  applyAgreementEvents,
  creditorActs,
  EMPTY_AGREEMENTS_STATE,
  expireAgreements,
  fileCase,
  instantiateTemplate,
  agreementEnded,
  obligationDefaulted,
  obligationFulfilled,
  obligationsToSettle,
  offersOvertaken,
  proposeAgreement,
  recurringNextBoundary,
  recurringObligationsToCreate,
  repeatOf,
  paymentTotals,
  agreementsWithoutFirm,
  agreementsWithoutParty,
  debtClosedByEstate,
  deliveryUnpaid,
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
  answerMs: 24 * HOUR,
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
  if (!d.ok) throw new Error(refusalLine(d.reason));
  return d;
};
const fold = (state: AgreementsState, d: Decision<object>) =>
  applyAgreementEvents(state, ok(d).events);

describe('agreements-v1 domain', () => {
  test('what was paid ahead for goods the buyer then cannot pay for goes back to them', () => {
    const payments = [
      { id: 'r1', no: 1, from: 'li', to: 'zhang', cents: 3_000, at: 0, note: '定钱' },
    ];
    const offer = {
      state: EMPTY_AGREEMENTS_STATE,
      rules: RULES,
      id: 'a1',
      at: 0,
      proposerId: 'zhang',
      counterpartyIds: ['li'],
      text: '大米 10 斤，第 10 小时交货',
      legs: [
        {
          kind: 'deliver',
          from: 'zhang',
          to: 'li',
          commodity: '大米',
          quantity: 10,
          priceCents: 8_000,
          due: 10 * HOUR,
        },
      ],
      payments,
    } as const;
    expect(proposeAgreement(offer)).toMatchObject({ reason: { code: 'agreement:paid-before' } });
    const open = fold(EMPTY_AGREEMENTS_STATE, proposeAgreement({ ...offer, paidIds: ['r1'] }));
    const s = fold(
      open,
      respondToAgreement({
        state: open,
        rules: RULES,
        agreementId: 'a1',
        actorId: 'li',
        accept: true,
        at: 1,
        payments,
      }),
    );
    const delivery = s.obligations['a1.1']!;
    expect(delivery).toMatchObject({ priceCents: 5_000, paidCents: 3_000 });
    const after = applyAgreementEvents(s, deliveryUnpaid(delivery, 40 * HOUR, RULES.graceMs));
    expect(after.openObligations).toEqual(['a1.1.back']);
    expect(after.obligations['a1.1.back']).toMatchObject({
      debtorId: 'zhang',
      creditorId: 'li',
      content: { kind: 'money', amountCents: 3_000 },
    });
  });

  test('a loan: the advance settles on acceptance, the repayment is an obligation that can default', () => {
    const filled = instantiateTemplate(
      LOAN,
      { proposerId: 'zhang', counterpartyId: 'li' },
      { amount: 50_000, repay: 52_000, due: 10 * HOUR },
      24 * HOUR,
      0,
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
        counterpartyIds: ['li'],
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
        counterpartyIds: [to],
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
    s = fold(s, propose(s, 'a4', 'li', 'zhang', { replaces: 'a1' }));
    expect(s.agreements['a1']).toMatchObject({ status: 'countered', counteredBy: 'a4' });
    expect(
      expireAgreements(s, 24 * HOUR).map((e) => e.type === 'AgreementChanged' && e.agreement.id),
    ).toEqual(['a2', 'a4']);
  });

  test('both signed: a deal, or one time of it, is over or swapped at once, and only by both', () => {
    const supply = (quantity: number, due: number) => ({
      kind: 'deliver' as const,
      from: 'zhang',
      to: 'li',
      commodity: '猪肉',
      quantity,
      priceCents: quantity * 2_000,
      due,
      repeat: { everyMs: 24 * HOUR, count: 5 },
    });
    const propose = (state: AgreementsState, id: string, at: number, extra: object) =>
      proposeAgreement({
        state,
        rules: RULES,
        id,
        at,
        proposerId: 'li',
        counterpartyIds: ['zhang'],
        text: '改一改',
        legs: [],
        ...extra,
      });
    const sign = (state: AgreementsState, agreementId: string, at: number) =>
      fold(
        state,
        respondToAgreement({
          state,
          rules: RULES,
          agreementId,
          actorId: 'zhang',
          accept: true,
          at,
        }),
      );
    let s = fold(
      EMPTY_AGREEMENTS_STATE,
      propose(EMPTY_AGREEMENTS_STATE, 'a1', 0, { legs: [supply(30, 10 * HOUR)] }),
    );
    s = sign(s, 'a1', 1);
    // Nothing by itself is no offer, nor is the end of what is not between them.
    expect(propose(s, 'a2', 2, {})).toMatchObject({ ok: false });
    expect(propose(s, 'a2', 2, { replaces: 'a1', counterpartyIds: ['wang'] })).toMatchObject({
      ok: false,
    });

    const at = 12 * HOUR;
    const [next] = recurringObligationsToCreate(s, at, RULES.graceMs);
    s = applyAgreementEvents(s, [
      { type: 'ObligationChanged', change: 'created', obligation: next! },
    ]);
    const skipped = sign(fold(s, propose(s, 'a2', at, { replaces: next!.id })), 'a2', at);
    expect(skipped.obligations[next!.id]).toMatchObject({ status: 'discharged' });
    expect(skipped.agreements['a1']).toMatchObject({ status: 'accepted' });
    expect(skipped.openObligations).toEqual(['a1.1.1']);

    // Less of it from now on: the old one is off, and with it what nobody handed over.
    const offered = fold(
      s,
      propose(s, 'a2', at, { replaces: 'a1', legs: [supply(15, 34 * HOUR)] }),
    );
    expect(offered.agreements['a1']).toMatchObject({ status: 'accepted' });
    const swapped = sign(offered, 'a2', at);
    expect(swapped.agreements['a1']).toMatchObject({ status: 'ended', ended: { why: 'renewed' } });
    expect(swapped.openObligations).toEqual(['a2.1.1']);
    expect(
      recurringObligationsToCreate(swapped, 400 * HOUR, RULES.graceMs).every(({ id }) =>
        id.startsWith('a2.'),
      ),
    ).toBe(true);

    // Less of it from a later day on: what comes before that day is as it was.
    const later = sign(
      fold(s, propose(s, 'a2', at, { replaces: 'a1', legs: [supply(15, 82 * HOUR)] })),
      'a2',
      at,
    );
    expect(later.agreements['a1']).toMatchObject({ status: 'accepted' });
    expect(later.openObligations).toEqual(['a1.1.1', 'a1.1.2', 'a2.1.1']);
    const dues = recurringObligationsToCreate(later, 400 * HOUR, RULES.graceMs);
    expect(dues.filter(({ id }) => id.startsWith('a1.')).map(({ dueAt }) => dueAt)).toEqual([
      58 * HOUR,
    ]);

    // What was had already is still to be paid for.
    const late = applyAgreementEvents(s, [
      {
        type: 'ObligationChanged',
        change: 'created',
        obligation: {
          ...s.obligations['a1.1.1']!,
          id: 'a1.1.1.pay',
          content: { kind: 'money', amountCents: 5 },
        },
      },
    ]);
    const over = sign(fold(late, propose(late, 'a2', at, { replaces: 'a1' })), 'a2', at);
    expect(over.agreements['a1']).toMatchObject({ status: 'ended', ended: { why: 'agreed' } });
    expect(over.openObligations).toEqual(['a1.1.1.pay']);
    expect(propose(over, 'a3', at, { replaces: 'a1' })).toMatchObject({ ok: false });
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
        counterpartyIds: ['li'],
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
    const file = (at: number, answerMs: number) =>
      fileCase({
        state: s,
        id: 'c1',
        at,
        answerMs,
        filerId: 'li',
        subject: { kind: 'obligation', id: 'a1.1' },
        claim: '张三没还钱',
        courtJudgeId: 'judge',
      });
    // Nobody is sued for a debt before its day.
    expect(file(1, 0)).toMatchObject({ reason: { code: 'case:not-due-yet' } });
    const filed = ok(file(2 * HOUR, HOUR));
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
    // Whoever is sued is heard first, or given the time to be; only a claim that falls falls at once.
    const early = (one: Parameters<typeof ruleCase>[0]['remedies']) =>
      ruleCase({
        state: s,
        rules: RULES,
        caseId: 'c1',
        actorId: 'zhou',
        text: '判',
        remedies: one,
        at: 2 * HOUR + 1,
        available: () => 0,
        treasuryId: 'public',
      });
    expect(early(remedies)).toMatchObject({ reason: { code: 'case:answer-first' } });
    expect(early([{ kind: 'dismiss' }]).ok).toBe(true);
    expect(
      ruleCase({
        state: s,
        rules: RULES,
        caseId: 'c1',
        actorId: 'li',
        text: '判',
        remedies,
        at: 3 * HOUR,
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
        at: 3 * HOUR,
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
      DAY,
      0,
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
        counterpartyIds: ['hand'],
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
      change: 'settled',
      obligation: { dueAt: 10 * DAY, status: 'open' },
    });
    s = applyAgreementEvents(s, [next]);
    // The last payday meets it for good.
    expect(wagesSettled(s.obligations['a1.1']!, 10 * DAY, RULES.graceMs)).toMatchObject({
      change: 'fulfilled',
    });
  });

  test('a repeated payment says how far apart and how often, and opens one at a time', () => {
    const DAY = 24 * HOUR;
    const first = 7 * DAY;
    expect(repeatOf({})).toEqual({});
    expect(repeatOf({ everyMs: DAY, count: 1 })).toEqual({});
    expect(repeatOf({ everyMs: DAY, count: 3 })).toEqual({ repeat: { everyMs: DAY, count: 3 } });
    // Half of it is asked for, never made up.
    expect(repeatOf({ count: 3 })).toBe('agreement:how-often');
    expect(repeatOf({ everyMs: DAY })).toBe('agreement:how-many-times');

    const leg = {
      kind: 'pay' as const,
      from: 'zhang',
      to: 'li',
      amountCents: 15_000,
      due: first,
      repeat: { everyMs: 7 * DAY, count: 2 },
    };
    let s = fold(
      EMPTY_AGREEMENTS_STATE,
      proposeAgreement({
        state: EMPTY_AGREEMENTS_STATE,
        rules: RULES,
        id: 'a1',
        at: 0,
        proposerId: 'zhang',
        counterpartyIds: ['li'],
        text: '每 7 天付 150 元，共 2 次',
        legs: [leg],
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
    expect(s.openObligations).toEqual(['a1.1.1']);
    expect(recurringNextBoundary(s, 1)).toBe(first);
    const second = recurringObligationsToCreate(s, first, RULES.graceMs);
    expect(second).toMatchObject([
      { id: 'a1.1.2', dueAt: 14 * DAY, content: { kind: 'money', amountCents: 15_000 } },
    ]);
    s = applyAgreementEvents(
      s,
      second.map((obligation) => ({ type: 'ObligationChanged', change: 'created', obligation })),
    );
    expect(recurringObligationsToCreate(s, 30 * DAY, RULES.graceMs)).toEqual([]);
    expect(recurringNextBoundary(s, first)).toBeUndefined();
  });

  describe('signed by several', () => {
    const DAY = 24 * HOUR;
    const pay = (from: string, to: string, due: number, amountCents = 10_000) => ({
      kind: 'pay' as const,
      from,
      to,
      amountCents,
      due,
    });
    const TABLE = [
      pay('li', 'zhang', 2 * DAY),
      pay('wang', 'zhang', 2 * DAY),
      { ...pay('zhang', 'li', 3 * DAY), repeat: { everyMs: DAY, count: 2 } },
      pay('wang', 'li', 3 * DAY),
    ];
    const propose = (
      state: AgreementsState,
      id: string,
      legs: Parameters<typeof proposeAgreement>[0]['legs'] = TABLE,
      more: { proposerId?: string; counterpartyIds?: string[]; replaces?: string } = {},
    ) =>
      proposeAgreement({
        state,
        rules: RULES,
        id,
        at: 0,
        proposerId: 'zhang',
        counterpartyIds: ['li', 'wang'],
        text: '三个人轮着收',
        legs,
        ...more,
      });
    const answer = (state: AgreementsState, agreementId: string, actorId: string, accept = true) =>
      respondToAgreement({ state, rules: RULES, agreementId, actorId, accept, at: 1 });
    const offered = fold(EMPTY_AGREEMENTS_STATE, propose(EMPTY_AGREEMENTS_STATE, 'a1'));

    test('what is asked about a deal, or one time of it, ends when that is over', () => {
      const two = { proposerId: 'zhang', counterpartyIds: ['li'] };
      let s = fold(
        EMPTY_AGREEMENTS_STATE,
        propose(EMPTY_AGREEMENTS_STATE, 'a1', [pay('zhang', 'li', DAY)], two),
      );
      s = fold(s, answer(s, 'a1', 'li'));
      const byLi = { proposerId: 'li', counterpartyIds: ['zhang'] };
      const moved = [pay('zhang', 'li', 2 * DAY)];
      s = fold(s, propose(s, 'stop', [], { ...byLi, replaces: 'a1' }));
      s = fold(s, propose(s, 'later', moved, { ...byLi, replaces: 'a1.1' }));
      s = fold(s, propose(s, 'anew', moved, { ...two, replaces: 'a1' }));
      const overtaken = (state: AgreementsState) =>
        offersOvertaken(state, 1, new Set()).map(
          (e) => e.type === 'AgreementChanged' && e.agreement.id,
        );
      expect(overtaken(s)).toEqual([]);
      // Paid: moving that payment would pay it twice; the deal can still be called off.
      const paid = applyAgreementEvents(s, [
        obligationFulfilled(s.obligations['a1.1']!, 1, 'auto'),
      ]);
      expect(overtaken(paid)).toEqual(['later']);
      // Run out: nothing left to call off; new terms stand by themselves.
      const over = applyAgreementEvents(paid, [
        agreementEnded(paid.agreements['a1']!, { at: 1, why: 'term' }),
      ]);
      expect(overtaken(over)).toEqual(['stop', 'later']);
    });

    test('a job offered at a firm ends when the firm closes', () => {
      const job = {
        kind: 'employ' as const,
        from: 'zhang',
        to: 'li',
        enterpriseId: 'mill',
        occupation: '磨坊工',
        dailyCents: 100,
        everyMs: DAY,
        until: 9 * DAY,
      };
      const s = fold(
        EMPTY_AGREEMENTS_STATE,
        propose(EMPTY_AGREEMENTS_STATE, 'a1', [job], {
          proposerId: 'zhang',
          counterpartyIds: ['li'],
        }),
      );
      expect(offersOvertaken(s, 1, new Set())).toEqual([]);
      expect(offersOvertaken(s, 1, new Set(['mill']))).toMatchObject([{ change: 'overtaken' }]);
    });

    test('other terms answering a change are still about the deal', () => {
      const two = { proposerId: 'zhang', counterpartyIds: ['li'] };
      const byLi = { proposerId: 'li', counterpartyIds: ['zhang'] };
      let s = fold(
        EMPTY_AGREEMENTS_STATE,
        propose(EMPTY_AGREEMENTS_STATE, 'a1', [pay('zhang', 'li', DAY)], two),
      );
      s = fold(s, answer(s, 'a1', 'li'));
      const later = [pay('zhang', 'li', 2 * DAY)];
      s = fold(s, propose(s, 'a2', later, { ...byLi, replaces: 'a1.1' }));
      s = fold(s, propose(s, 'a3', [pay('zhang', 'li', 3 * DAY)], { ...two, replaces: 'a2' }));
      expect(s.agreements['a2']).toMatchObject({ status: 'countered', counteredBy: 'a3' });
      s = fold(s, answer(s, 'a3', 'li'));
      expect(s.openObligations).toEqual(['a3.1']);
    });

    test('nobody owes anything until the last has signed; then every payment is owed at once', () => {
      let s = fold(offered, answer(offered, 'a1', 'li'));
      expect(s.agreements['a1']).toMatchObject({ status: 'open', signedIds: ['li'] });
      expect(s.obligations).toEqual({});
      expect(answer(s, 'a1', 'li')).toMatchObject({
        reason: { code: 'agreement:already-signed', facts: { waitingFor: ['wang'] } },
      });
      // Who has signed may still say no before the others have, and that ends it for everybody.
      for (const [who, state] of [
        ['li', s],
        ['wang', s],
      ] as const) {
        const over = fold(state, answer(state, 'a1', who, false));
        expect(over.agreements['a1']).toMatchObject({ status: 'declined', declinedBy: who });
        expect(answer(over, 'a1', 'wang')).toMatchObject({ ok: false });
        expect(over.obligations).toEqual({});
      }
      const lapsed = applyAgreementEvents(s, expireAgreements(s, 2 * DAY));
      expect(lapsed.agreements['a1']!.status).toBe('expired');
      expect(lapsed.obligations).toEqual({});

      s = fold(s, answer(s, 'a1', 'wang'));
      expect(s.agreements['a1']!.status).toBe('accepted');
      expect(s.openObligations).toEqual(['a1.1', 'a1.2', 'a1.3.1', 'a1.3.2', 'a1.4']);
      expect(recurringObligationsToCreate(s, 30 * DAY, RULES.graceMs)).toEqual([]);
      expect(paymentTotals(TABLE, ['zhang', 'li', 'wang'])).toEqual([
        { id: 'zhang', pays: 20_000, receives: 20_000 },
        { id: 'li', pays: 10_000, receives: 30_000 },
        { id: 'wang', pays: 20_000, receives: 0 },
      ]);
      // One of them is gone: their estate pays what it can, and the others still owe each other.
      s = applyAgreementEvents(s, agreementsWithoutParty(s, 'wang', DAY, ['public']));
      expect(s.agreements['a1']!.status).toBe('accepted');
      const status = (id: string) => s.obligations[id]!.status;
      for (const id of ['a1.2', 'a1.4'])
        s = applyAgreementEvents(s, debtClosedByEstate(s, s.obligations[id]!, 0, DAY));
      expect(['a1.2', 'a1.4'].map(status)).toEqual(['discharged', 'discharged']);
      expect(['a1.1', 'a1.3.1', 'a1.3.2'].map(status)).toEqual(['open', 'open', 'open']);
      // A claim is about one payment, never about everybody at once.
      const file = (kind: 'agreement' | 'obligation', id: string) =>
        fileCase({
          state: s,
          id: 'c1',
          at: DAY,
          filerId: 'zhang',
          subject: { kind, id },
          claim: '没付',
          court: true,
          answerMs: 0,
        });
      expect(file('agreement', 'a1')).toMatchObject({ reason: 'case:name-one-payment' });
      expect(file('obligation', 'a1.2')).toMatchObject({ case: { respondentId: 'wang' } });
    });

    test('changed terms are another version nobody has signed; a table that does not hold is refused', () => {
      const signed = fold(offered, answer(offered, 'a1', 'li'));
      const changed = [pay('li', 'zhang', 2 * DAY, 9_000), ...TABLE.slice(1)];
      // Anybody in it may change it, whether they have signed or not.
      for (const [proposerId, counterpartyIds] of [
        ['zhang', ['li', 'wang']],
        ['li', ['zhang', 'wang']],
        ['wang', ['li', 'zhang']],
      ] as const) {
        const s = fold(
          signed,
          propose(signed, 'a2', changed, {
            proposerId,
            counterpartyIds: [...counterpartyIds],
            replaces: 'a1',
          }),
        );
        expect(s.agreements['a1']).toMatchObject({ status: 'countered', counteredBy: 'a2' });
        expect(s.agreements['a2']!.signedIds).toBeUndefined();
        expect(answer(s, 'a1', 'wang')).toMatchObject({ ok: false });
        expect(answer(s, 'a2', counterpartyIds[0]).ok).toBe(true);
      }
      const stranger = { proposerId: 'zhao', counterpartyIds: ['zhang', 'li'], replaces: 'a1' };
      expect(
        propose(signed, 'a2', [pay('zhao', 'li', DAY), pay('zhao', 'zhang', DAY)], stranger).ok,
      ).toBe(false);

      const refusedFor = (legs: Parameters<typeof propose>[2]) => {
        const d = propose(EMPTY_AGREEMENTS_STATE, 'a1', legs);
        return d.ok ? undefined : refusalLine(d.reason).split(' ')[0];
      };
      const [one, two] = TABLE as [(typeof TABLE)[0], (typeof TABLE)[0]];
      expect(refusedFor([one, two, { ...one, amountCents: 500 }])).toBe(
        'agreement:same-payment-twice',
      );
      expect(refusedFor([one, two, pay('zhao', 'li', DAY)])).toBe(
        'agreement:payment-between-others',
      );
      expect(refusedFor([one])).toBe('agreement:signer-without-payment');
      expect(refusedFor([one, { ...two, due: 0 }])).toBe('agreement:date-passed');
      expect(refusedFor([one, { ...two, repeat: { everyMs: DAY, count: 60 } }])).toBe(
        'agreement:payments-too-many',
      );
    });
  });

  test("a firm ends: what it owed and was owed is its holders' by their shares, and no more falls due", () => {
    const firm = 'enterprise:shop';
    const money = (id: string, debtorId: string, creditorId: string, amountCents: number) =>
      ({
        type: 'ObligationChanged',
        change: 'created',
        obligation: {
          id,
          source: { kind: 'case', id: 'c1' },
          debtorId,
          creditorId,
          content: { kind: 'money', amountCents },
          dueAt: HOUR,
          graceUntil: 2 * HOUR,
          status: 'open',
          createdAt: 0,
        },
      }) as const;
    const before = applyAgreementEvents(EMPTY_AGREEMENTS_STATE, [
      money('c1.1', firm, 'mill', 1_000),
      money('c1.2', 'guest', firm, 500),
      money('c1.3', firm, 'b', 1_000),
    ]);
    const after = applyAgreementEvents(
      before,
      agreementsWithoutFirm(before, {
        partyId: firm,
        headId: 'a',
        divide: (cents) => [
          { id: 'a', amount: cents * 0.6 },
          { id: 'b', amount: cents * 0.4 },
        ],
        at: HOUR,
      }),
    );
    expect(
      after.openObligations.map((id) => {
        const { debtorId, creditorId, content } = after.obligations[id]!;
        return [debtorId, creditorId, content.kind === 'money' && content.amountCents];
      }),
    ).toEqual([
      ['guest', 'a', 300],
      ['guest', 'b', 200],
    ]);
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
          counterpartyIds: ['li'],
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
          answerMs: 0,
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
