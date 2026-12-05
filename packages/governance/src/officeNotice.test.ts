import { describe, expect, test } from 'vitest';
import {
  applyPublicGovernanceEvent,
  applyPublicOfficesSettlement,
  assertOfficeNotice,
  completePublicOfficeAct,
  createPublicGovernanceState,
  decidePublicOfficeCommand,
  decidePublicOfficesSettlement,
  dueOfficeNotices,
  enablePublicOfficesAuthority,
  enablePublicPaymentsAuthority,
  nextPublicOfficesBoundary,
  officeNoticeMs,
  officeNoticeOf,
  preparePublicOfficeAct,
  publicOfficesPolicy,
  type OfficeNotice,
  type PublicAction,
  type PublicGovernanceState,
  type PublicJurisdictionGrant,
  type PublicOffice,
  type PublicOfficeCommand,
  type PublicOfficeSeat,
} from './index';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOTICE: OfficeNotice = {
  settingNoticeMs: 2 * HOUR,
  largePaymentNoticeMs: 6 * HOUR,
  largePaymentShare: 0.02,
  seatingNoticeMs: 2 * HOUR,
};
const CHECKS = { maxDailyPayShare: 0.1, maxParameterStep: 2 };
const residents = ['a', 'b', 'c', 'd'];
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
    actions: ['set-tax', 'set-budget', 'set-subsidy', 'pay'],
    termMs: DAY,
    salaryPerDay: 24,
  },
  { id: 'treasurer', title: 'Treasurer', actions: ['set-budget'], termMs: DAY, salaryPerDay: 10 },
];
const tax = (rate = 0.2): PublicAction => ({
  kind: 'set-tax',
  expectedRevision: 0,
  terms: { neutralRate: 0.1, tradeTaxRate: rate, incomeTaxBrackets: [{ upToAmount: null, rate }] },
});
const budget = (amount = 10): PublicAction => ({
  kind: 'set-budget',
  expectedRevision: 0,
  terms: {
    cadenceMs: 60000,
    minimumTreasuryReserve: 0,
    allocations: [{ service: 'education', amountPerCadence: amount }],
  },
});
const alive = (id: string) => residents.includes(id);

function enabled(): PublicGovernanceState {
  const base = createPublicGovernanceState(grant, {
    electorate: residents,
    minimumTurnout: 3,
    minimumYes: 2,
    allowVoteChanges: true,
    minimumVotingMs: 100,
    maximumVotingMs: 1000,
    executionWindowMs: 10 * DAY,
    executors: 'electorate',
  });
  return enablePublicOfficesAuthority(enablePublicPaymentsAuthority(base), {
    offices,
    at: 0,
    immigration: false,
    checks: CHECKS,
    notice: NOTICE,
  });
}
function run(
  s: PublicGovernanceState,
  actor: string,
  at: number,
  c: PublicOfficeCommand,
): PublicGovernanceState {
  const d = decidePublicOfficeCommand(s, actor, at, c, alive);
  expect(d.accepted, JSON.stringify(d)).toBe(true);
  if (!d.accepted) return s;
  return d.events.reduce(applyPublicGovernanceEvent, s);
}
function settle(s: PublicGovernanceState, at: number, isAlive = alive): PublicGovernanceState {
  const r = decidePublicOfficesSettlement(s.offices!, at, { alive: isAlive, treasury: 10_000 });
  if (!r) return s;
  return { ...s, offices: applyPublicOfficesSettlement(s.offices!, r) };
}
function withHolder(holder = 'a'): PublicGovernanceState {
  let s = enabled();
  s = run(s, holder, 1, { type: 'stand', officeId: 'mayor', statement: 'I stand' });
  s = run(s, 'b', 2, { type: 'elect', officeId: 'mayor', candidateId: holder });
  s = settle(s, DAY);
  s = settle(s, DAY + NOTICE.seatingNoticeMs);
  return s;
}

describe('office notices: shape and which acts are published', () => {
  test('assertOfficeNotice rejects wrong shapes and out-of-range values', () => {
    expect(() => assertOfficeNotice(NOTICE)).not.toThrow();
    for (const bad of [
      { ...NOTICE, settingNoticeMs: -1 },
      { ...NOTICE, seatingNoticeMs: 8 * DAY },
      { ...NOTICE, largePaymentShare: 0 },
      { ...NOTICE, largePaymentShare: 1.1 },
      { ...NOTICE, extra: 1 },
    ])
      expect(() => assertOfficeNotice(bad as never)).toThrow('invalid-office-notice');
  });

  test('a setting, a large payment and a small payment each get their own notice', () => {
    expect(officeNoticeMs(NOTICE, tax(), 10_000)).toBe(NOTICE.settingNoticeMs);
    expect(
      officeNoticeMs(
        NOTICE,
        {
          kind: 'pay',
          source: { kind: 'treasury' },
          recipient: { kind: 'resident', id: 'a' },
          amount: 200,
          purpose: 'x',
        },
        10_000,
      ),
    ).toBe(NOTICE.largePaymentNoticeMs);
    expect(
      officeNoticeMs(
        NOTICE,
        {
          kind: 'pay',
          source: { kind: 'treasury' },
          recipient: { kind: 'resident', id: 'a' },
          amount: 1,
          purpose: 'x',
        },
        10_000,
      ),
    ).toBeUndefined();
    expect(
      officeNoticeMs(
        NOTICE,
        {
          kind: 'rule-case',
          caseId: 'c',
          expectedRevision: 1,
          remedy: { kind: 'dismiss' },
        } as never,
        1,
      ),
    ).toBeUndefined();
  });

  test('a v4 policy requires checks and records its notice in policy and grant', () => {
    expect(() => publicOfficesPolicy(undefined, undefined, NOTICE)).toThrow(
      'office-notice-requires-checks',
    );
    const policy = publicOfficesPolicy(undefined, CHECKS, NOTICE);
    expect(policy.version).toBe('public-offices-v4');
    expect(officeNoticeOf(policy)).toEqual(NOTICE);
    expect(enabled().grant.offices).toMatchObject({ version: 'public-offices-v4', notice: NOTICE });
  });
});

describe('D-T5 a setting act waits for its notice and can be invalidated or lapse', () => {
  test('a setting is pending, a second setting of the same kind is refused, and it takes effect at its deadline', () => {
    let s = withHolder();
    const at = DAY + NOTICE.seatingNoticeMs;
    const first = completePublicOfficeAct(s, {
      actorId: 'a',
      at,
      officeId: 'mayor',
      action: tax(),
      effectIds: ['effect-1'],
      context: { holderEnterprises: [], holderCommonAccounts: [], treasury: 10_000 },
    });
    expect(first.accepted).toBe(true);
    if (!first.accepted) return;
    s = first.events.reduce(applyPublicGovernanceEvent, s);
    const act = s.offices!.acts['office-act-1']!;
    expect(act).toMatchObject({
      status: 'pending-notice',
      effectiveAt: at + NOTICE.settingNoticeMs,
    });
    expect(act.effectIds).toEqual([]);
    expect(
      preparePublicOfficeAct(s, 'a', at + 1, 'mayor', tax(0.3), {
        holderEnterprises: [],
        holderCommonAccounts: [],
        treasury: 10_000,
      }),
    ).toEqual({ accepted: false, reason: 'office-act-pending-on-setting:office-act-1' });
    expect(dueOfficeNotices(s.offices!, act.effectiveAt! - 1)).toEqual([]);
    expect(dueOfficeNotices(s.offices!, act.effectiveAt!)).toHaveLength(1);
    const ended = {
      type: 'PublicOfficeNoticeEnded' as const,
      actId: act.id,
      previousRevision: act.revision,
      at: act.effectiveAt!,
      outcome: 'in-force' as const,
      replaced: tax(0.1),
    };
    s = applyPublicGovernanceEvent(s, ended);
    expect(s.offices!.acts[act.id]).toMatchObject({
      status: 'in-force',
      tookEffectAt: act.effectiveAt,
      replaced: tax(0.1),
    });
  });

  test('a pending act that lapses records its reason and never takes effect', () => {
    let s = withHolder();
    const at = DAY + NOTICE.seatingNoticeMs;
    const d = completePublicOfficeAct(s, {
      actorId: 'a',
      at,
      officeId: 'mayor',
      action: budget(),
      effectIds: ['effect-1'],
      context: { holderEnterprises: [], holderCommonAccounts: [], treasury: 10_000 },
    });
    if (!d.accepted) throw Error(d.reason);
    s = d.events.reduce(applyPublicGovernanceEvent, s);
    const act = s.offices!.acts['office-act-1']!;
    s = applyPublicGovernanceEvent(s, {
      type: 'PublicOfficeNoticeEnded',
      actId: act.id,
      previousRevision: act.revision,
      at: act.effectiveAt!,
      outcome: 'lapsed',
      reason: 'governance-revision-conflict',
    });
    expect(s.offices!.acts[act.id]).toMatchObject({
      status: 'lapsed',
      lapsedReason: 'governance-revision-conflict',
    });
  });
});

describe('D-T6 the boundary always moves forward and every published act reaches a terminal state', () => {
  test('repeatedly take the next boundary and settle, ending every pending act once', () => {
    let s = withHolder();
    const base = DAY + NOTICE.seatingNoticeMs;
    const actions = [
      tax(),
      budget(),
      {
        kind: 'set-subsidy' as const,
        expectedRevision: 0,
        terms: { minimumBalance: 10, maxSubsidy: 1 },
      },
    ];
    for (const [i, action] of actions.entries()) {
      const d = completePublicOfficeAct(s, {
        actorId: 'a',
        at: base + (i + 1) * 1000,
        officeId: 'mayor',
        action,
        effectIds: [`effect-${i}`],
        context: { holderEnterprises: [], holderCommonAccounts: [], treasury: 10_000 },
      });
      expect(d.accepted, JSON.stringify(d)).toBe(true);
      if (!d.accepted) return;
      s = d.events.reduce(applyPublicGovernanceEvent, s);
    }
    expect(
      Object.values(s.offices!.acts).filter((a) => a.status === 'pending-notice'),
    ).toHaveLength(3);
    const ended = new Set<string>();
    let last = -1;
    for (let step = 0; step < 50; step++) {
      const pending = Object.values(s.offices!.acts).filter((a) => a.status === 'pending-notice');
      if (pending.length === 0) break;
      const boundary = nextPublicOfficesBoundary(s.offices)!;
      expect(boundary).toBeGreaterThan(last);
      s = settle(s, boundary);
      for (const act of dueOfficeNotices(s.offices!, boundary)) {
        expect(ended.has(act.id)).toBe(false);
        ended.add(act.id);
        s = applyPublicGovernanceEvent(s, {
          type: 'PublicOfficeNoticeEnded',
          actId: act.id,
          previousRevision: act.revision,
          at: boundary,
          outcome: 'lapsed',
          reason: 'test-lapse',
        });
      }
      last = boundary;
    }
    expect(Object.values(s.offices!.acts).every((a) => a.status !== 'pending-notice')).toBe(true);
    expect(ended.size).toBe(3);
  });
});

describe('D-T7 a winner is published before taking the seat', () => {
  test('the elected winner waits for seatsAt; no holder exists before then', () => {
    let s = enabled();
    s = run(s, 'a', 1, { type: 'stand', officeId: 'mayor', statement: 'I stand' });
    s = run(s, 'b', 2, { type: 'elect', officeId: 'mayor', candidateId: 'a' });
    s = settle(s, DAY);
    const seat = s.offices!.seats.mayor!;
    expect(seat.holder).toBeUndefined();
    expect(seat.elect).toEqual({
      residentId: 'a',
      electedAt: DAY,
      seatsAt: DAY + NOTICE.seatingNoticeMs,
    });
    expect(nextPublicOfficesBoundary(s.offices)).toBe(DAY + NOTICE.seatingNoticeMs);
    const r = decidePublicOfficesSettlement(s.offices!, DAY + NOTICE.seatingNoticeMs, {
      alive,
      treasury: 10_000,
    })!;
    expect(r.seated).toEqual([
      {
        officeId: 'mayor',
        residentId: 'a',
        since: DAY + NOTICE.seatingNoticeMs,
        until: DAY + NOTICE.seatingNoticeMs + DAY,
      },
    ]);
    s = { ...s, offices: applyPublicOfficesSettlement(s.offices!, r) };
    expect(s.offices!.seats.mayor!.elect).toBeUndefined();
    expect(s.offices!.seats.mayor!.holder).toEqual({
      residentId: 'a',
      since: DAY + NOTICE.seatingNoticeMs,
      until: DAY + NOTICE.seatingNoticeMs + DAY,
    });
  });

  test('the caretaker is paid through seatsAt and an elected successor who dies re-elects', () => {
    let s = withHolder('a');
    // The next election closes at a's term end; b wins and waits two hours.
    const close = DAY + NOTICE.seatingNoticeMs + DAY;
    s = settle(s, 2 * DAY);
    s = run(s, 'b', close - 100, { type: 'stand', officeId: 'mayor', statement: 'I stand' });
    s = run(s, 'c', close - 50, { type: 'elect', officeId: 'mayor', candidateId: 'b' });
    s = settle(s, close);
    const caretaker = s.offices!.seats.mayor!;
    expect(caretaker.elect).toMatchObject({
      residentId: 'b',
      seatsAt: close + NOTICE.seatingNoticeMs,
    });
    expect(caretaker.holder).toMatchObject({
      residentId: 'a',
      until: close + NOTICE.seatingNoticeMs,
    });
    // The incumbent keeps drawing salary until the successor takes the seat.
    const r = decidePublicOfficesSettlement(s.offices!, close + NOTICE.seatingNoticeMs, {
      alive,
      treasury: 10_000,
    })!;
    expect(r.salaries.some((p) => p.residentId === 'a' && p.paid > 0)).toBe(true);
    // If the winner dies before seatsAt, the seat re-elects and the caretaker still holds it.
    const dead = decidePublicOfficesSettlement(s.offices!, close + NOTICE.seatingNoticeMs, {
      alive: (id) => id !== 'b',
      treasury: 10_000,
    })!;
    expect(dead.vacated).toContainEqual({
      officeId: 'mayor',
      holderId: 'b',
      cause: 'died',
      electionClosesAt: close + NOTICE.seatingNoticeMs + DAY,
    });
    const after = { ...s, offices: applyPublicOfficesSettlement(s.offices!, dead) };
    expect(after.offices.seats.mayor!.elect).toBeUndefined();
    expect(after.offices.seats.mayor!.holder).toMatchObject({ residentId: 'a' });
  });

  test('a resident already elected elsewhere is passed over for a closing seat', () => {
    let s = enabled();
    s = run(s, 'a', 1, { type: 'stand', officeId: 'mayor', statement: 'I stand' });
    s = run(s, 'b', 2, { type: 'elect', officeId: 'mayor', candidateId: 'a' });
    s = settle(s, DAY);
    const seat = s.offices!.seats.treasurer!;
    const candidate = { residentId: 'a', statement: 'I also stand', at: 3, order: 99 };
    const crafted: PublicOfficeSeat = {
      ...seat,
      electionClosesAt: DAY + HOUR,
      candidates: { a: candidate },
      candidateCount: 1,
      ballots: { b: { voterId: 'b', candidateId: 'a', at: 4 } },
    };
    const officesCrafted = {
      ...s.offices!,
      seats: { ...s.offices!.seats, treasurer: crafted },
    };
    const r = decidePublicOfficesSettlement(officesCrafted, DAY + HOUR, {
      alive,
      treasury: 10_000,
    })!;
    expect(r.elections).toHaveLength(1);
    expect(r.elections[0]).toMatchObject({ officeId: 'treasurer', winnerId: null });
  });
});
