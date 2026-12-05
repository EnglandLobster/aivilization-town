import { expect, test } from 'vitest';
import {
  applyPublicGovernanceEvent,
  applyPublicOfficesSettlement,
  assertPublicGrant,
  completePublicOfficeAct,
  createPublicGovernanceState,
  decidePublicOfficeCommand,
  decidePublicOfficesSettlement,
  enablePublicOfficesAuthority,
  enablePublicPaymentsAuthority,
  officeChecksOf,
  officeParameterStepViolation,
  officePaymentBenefitsHolder,
  officeScaleOf,
  preparePublicOfficeAct,
  PUBLIC_OFFICES_CHECKS,
  PUBLIC_OFFICES_POLICY,
  publicOfficesGrant,
  publicOfficesPolicy,
  type PublicAction,
  type PublicGovernanceState,
  type PublicOffice,
  type PublicOfficeActContext,
  type PublicOfficeCommand,
} from './index';

const DAY = 86_400_000;
const residents = ['a', 'b', 'c', 'd', 'e'];
const base = createPublicGovernanceState(
  {
    id: 'town',
    source: {
      kind: 'explicit-scenario-grant',
      version: 'fixture-v1',
      description: 'Explicit scenario public authority, not resident consent.',
    },
    residents,
    actions: ['set-tax', 'set-budget', 'set-subsidy', 'set-procedure', 'invalidate-decision'],
  },
  {
    electorate: residents,
    minimumTurnout: 3,
    minimumYes: 3,
    allowVoteChanges: true,
    minimumVotingMs: 100,
    maximumVotingMs: 1000,
    executionWindowMs: 1000,
    executors: 'electorate',
  },
);
const offices: PublicOffice[] = [
  {
    id: 'mayor',
    title: 'Mayor',
    actions: ['set-budget', 'pay'],
    termMs: 3 * DAY,
    salaryPerDay: 30,
  },
  { id: 'treasurer', title: 'Treasurer', actions: ['set-tax'], termMs: 3 * DAY, salaryPerDay: 20 },
];
const alive = (id: string) => residents.includes(id);
const enabled = (checks = true) =>
  enablePublicOfficesAuthority(enablePublicPaymentsAuthority(base), {
    offices,
    at: 0,
    immigration: false,
    ...(checks ? { checks: PUBLIC_OFFICES_CHECKS } : {}),
  });
function run(s: PublicGovernanceState, actor: string, at: number, c: PublicOfficeCommand) {
  const d = decidePublicOfficeCommand(s, actor, at, c, alive);
  if (!d.accepted) throw Error(d.reason);
  return d.events.reduce(applyPublicGovernanceEvent, s);
}
/** `a` stands for mayor with one ballot and is seated at the end of day one. */
function seated(checks = true): PublicGovernanceState {
  let s = enabled(checks);
  s = run(s, 'a', 1, { type: 'stand', officeId: 'mayor', statement: 'I stand' });
  s = run(s, 'b', 2, { type: 'elect', officeId: 'mayor', candidateId: 'a' });
  const r = decidePublicOfficesSettlement(s.offices!, DAY, { alive, treasury: 0 })!;
  expect(r.elections[0]?.winnerId).toBe('a');
  return { ...s, offices: applyPublicOfficesSettlement(s.offices!, r) };
}
const pay = (recipient: Extract<PublicAction, { kind: 'pay' }>['recipient'], amount = 10) =>
  ({
    kind: 'pay',
    source: { kind: 'treasury' },
    recipient,
    amount,
    purpose: 'office payment',
  }) as const satisfies PublicAction;
const context: PublicOfficeActContext = {
  holderEnterprises: ['a-firm', 'a-shares'],
  holderCommonAccounts: ['a-solo-collective'],
  treasury: 1000,
};
/** Records an accepted office act, as the world commits it. */
function act(
  s: PublicGovernanceState,
  at: number,
  action: PublicAction,
  extra: { replaced?: PublicAction; context?: PublicOfficeActContext } = {},
) {
  const d = completePublicOfficeAct(s, {
    actorId: 'a',
    at,
    officeId: 'mayor',
    action,
    effectIds: [`effect-${at}`],
    ...extra,
  });
  if (!d.accepted) return d;
  return { accepted: true as const, state: d.events.reduce(applyPublicGovernanceEvent, s) };
}

test('v3 is opt-in: without checks the offices policy and grant stay v1/v2, byte for byte', () => {
  expect(publicOfficesPolicy()).toBe(PUBLIC_OFFICES_POLICY);
  expect(publicOfficesPolicy({ maxSalaryPerDay: 50 }).version).toBe('public-offices-v2');
  const v3 = publicOfficesPolicy(undefined, PUBLIC_OFFICES_CHECKS);
  expect(v3).toMatchObject({ version: 'public-offices-v3', maxSalaryPerDay: 1_000 });
  expect(officeScaleOf(v3)).toEqual({ maxSalaryPerDay: 1_000 });
  expect(officeChecksOf(v3)).toEqual(PUBLIC_OFFICES_CHECKS);
  expect(officeChecksOf(publicOfficesPolicy({ maxSalaryPerDay: 50 }))).toBeUndefined();
  expect(publicOfficesPolicy({ maxSalaryPerDay: 50 }, PUBLIC_OFFICES_CHECKS).maxSalaryPerDay).toBe(
    50,
  );
  for (const bad of [
    { maxDailyPayShare: 0, maxParameterStep: 2 },
    { maxDailyPayShare: 1.5, maxParameterStep: 2 },
    { maxDailyPayShare: 0.1, maxParameterStep: 0.5 },
    { maxDailyPayShare: 0.1, maxParameterStep: 2, extra: 1 },
  ])
    expect(() => publicOfficesPolicy(undefined, bad as never)).toThrow('invalid-office-checks');
  const s = enabled();
  expect(s.grant.offices).toEqual(publicOfficesGrant(undefined, PUBLIC_OFFICES_CHECKS));
  expect(() => assertPublicGrant(s.grant)).not.toThrow();
  // A v3 grant is valid exactly when it is what its own scale and checks give.
  expect(() =>
    assertPublicGrant({
      ...s.grant,
      offices: { ...s.grant.offices!, checks: { maxDailyPayShare: 1, maxParameterStep: 2 } },
    } as never),
  ).not.toThrow();
  expect(() =>
    assertPublicGrant({
      ...s.grant,
      offices: { ...s.grant.offices!, checks: { maxDailyPayShare: 2, maxParameterStep: 2 } },
    } as never),
  ).toThrow();
  expect(enabled(false).grant.offices?.version).toBe('public-offices-v1');
});

test('v1/v2 reproduce the hole: a holder can pay their own firm or their one-person collective', () => {
  const s = seated(false);
  for (const r of [
    { kind: 'enterprise', id: 'a-firm' },
    { kind: 'common-account', id: 'a-solo-collective' },
  ] as const)
    expect(preparePublicOfficeAct(s, 'a', DAY + 1, 'mayor', pay(r, 900))).toMatchObject({
      accepted: true,
    });
});

test('invariant (v3): no office payment credits the holder, their firms or their collectives', () => {
  const s = seated();
  const beneficial = [
    { kind: 'resident', id: 'a' },
    { kind: 'enterprise', id: 'a-firm' },
    { kind: 'enterprise', id: 'a-shares' },
    { kind: 'common-account', id: 'a-solo-collective' },
  ] as const;
  for (const r of beneficial) {
    expect(officePaymentBenefitsHolder('a', r, context)).toBe(true);
    expect(preparePublicOfficeAct(s, 'a', DAY + 1, 'mayor', pay(r), context)).toEqual({
      accepted: false,
      reason: 'public-office-self-payment',
    });
    expect(act(s, DAY + 1, pay(r), { context })).toEqual({
      accepted: false,
      reason: 'public-office-self-payment',
    });
  }
  // Without the read-only context a v3 payment is refused rather than guessed at.
  expect(
    preparePublicOfficeAct(s, 'a', DAY + 1, 'mayor', pay({ kind: 'resident', id: 'b' })),
  ).toEqual({ accepted: false, reason: 'public-office-pay-context-required' });
  // Others are paid as before.
  for (const r of [
    { kind: 'resident', id: 'b' },
    { kind: 'enterprise', id: 'b-firm' },
    { kind: 'common-account', id: 'town-pool' },
    { kind: 'budget', service: 'education' },
  ] as const)
    expect(preparePublicOfficeAct(s, 'a', DAY + 1, 'mayor', pay(r), context)).toMatchObject({
      accepted: true,
    });
});

test('v3: an office pays at most a tenth of the treasury a day; past it, a direct vote', () => {
  let s = seated();
  const b = { kind: 'resident', id: 'b' } as const;
  // 10% of 1000 is 100: one payment above it is refused outright.
  expect(preparePublicOfficeAct(s, 'a', DAY + 1, 'mayor', pay(b, 100.01), context)).toEqual({
    accepted: false,
    reason: 'public-office-daily-pay-limit',
  });
  const first = act(s, DAY + 1, pay(b, 60), { context });
  if (!first.accepted) throw Error(first.reason);
  s = first.state;
  // Within the same day the total counts: 60 + 41 > 100.
  expect(act(s, DAY + 2, pay(b, 41), { context })).toEqual({
    accepted: false,
    reason: 'public-office-daily-pay-limit',
  });
  const second = act(s, DAY + 3, pay(b, 40), { context });
  expect(second.accepted).toBe(true);
  if (!second.accepted) return;
  // A day after the first payment only the second (40) still counts: 40 + 61 > 100.
  expect(act(second.state, 2 * DAY + 1, pay(b, 61), { context }).accepted).toBe(false);
  expect(act(second.state, 2 * DAY + 1, pay(b, 60), { context }).accepted).toBe(true);
  // The cap is a share of what the treasury holds now.
  expect(
    preparePublicOfficeAct(s, 'a', DAY + 4, 'mayor', pay(b, 1), { ...context, treasury: 0 }),
  ).toEqual({ accepted: false, reason: 'public-office-daily-pay-limit' });
});

const budget = (cadenceMs: number, minimumTreasuryReserve: number): PublicAction => ({
  kind: 'set-budget',
  expectedRevision: 1,
  terms: { cadenceMs, minimumTreasuryReserve, allocations: [] },
});

test('v3: a setting moves each number by at most double or half per act; v1 lets it jump 16x', () => {
  expect(officeParameterStepViolation(budget(60_000, 100), budget(120_000, 50), 2)).toBeUndefined();
  expect(officeParameterStepViolation(budget(60_000, 100), budget(60_000, 1_600), 2)).toBe(
    'terms.minimumTreasuryReserve',
  );
  expect(officeParameterStepViolation(budget(60_000, 100), budget(60_000, 49), 2)).toBe(
    'terms.minimumTreasuryReserve',
  );
  // A zero stays a zero, either way.
  expect(officeParameterStepViolation(budget(60_000, 0), budget(60_000, 1), 2)).toBe(
    'terms.minimumTreasuryReserve',
  );
  expect(officeParameterStepViolation(budget(60_000, 1), budget(60_000, 0), 2)).toBe(
    'terms.minimumTreasuryReserve',
  );
  // List entries pair by service; a new entry has nothing to compare with.
  const services: PublicAction = {
    kind: 'set-services',
    expectedRevision: 1,
    terms: {
      wages: [
        { id: 'teacher', hourlyWage: 10 },
        { id: 'doctor', hourlyWage: 20 },
      ],
      careFee: 5,
    } as never,
  };
  const reordered: PublicAction = {
    ...services,
    terms: {
      wages: [
        { id: 'doctor', hourlyWage: 40 },
        { id: 'teacher', hourlyWage: 15 },
        { id: 'nurse', hourlyWage: 500 },
      ],
      careFee: 10,
    } as never,
  };
  expect(officeParameterStepViolation(services, reordered, 2)).toBeUndefined();
  expect(
    officeParameterStepViolation(
      services,
      { ...reordered, terms: { ...(reordered.terms as object), careFee: 80 } } as never,
      2,
    ),
  ).toBe('terms.careFee');

  const jump = budget(60_000, 1_600);
  const v1 = act(seated(false), DAY + 1, jump, { replaced: budget(60_000, 100) });
  expect(v1.accepted).toBe(true);
  expect(act(seated(), DAY + 1, jump, { replaced: budget(60_000, 100) })).toEqual({
    accepted: false,
    reason: 'public-office-parameter-step-too-large',
  });
  expect(
    act(seated(), DAY + 1, budget(60_000, 200), { replaced: budget(60_000, 100) }).accepted,
  ).toBe(true);
});

test('v3: a candidate with no valid ballot is not seated, even alone; the seat elects again', () => {
  const alone = (checks: boolean) => {
    const s = run(enabled(checks), 'a', 1, {
      type: 'stand',
      officeId: 'mayor',
      statement: 'I stand',
    });
    return decidePublicOfficesSettlement(s.offices!, DAY, { alive, treasury: 0 })!;
  };
  // v1: the only candidate takes the seat with zero ballots.
  expect(alone(false).elections[0]).toMatchObject({ winnerId: 'a', validBallots: 0 });
  const r = alone(true);
  expect(r.policyVersion).toBe('public-offices-v3');
  expect(r.elections[0]).toMatchObject({
    winnerId: null,
    validBallots: 0,
    passedOver: [],
    electionClosesAt: 2 * DAY,
  });
  // A ballot cast for a dead voter does not count either; one valid ballot seats.
  let s = run(enabled(), 'a', 1, { type: 'stand', officeId: 'mayor', statement: 'I stand' });
  s = run(s, 'b', 2, { type: 'stand', officeId: 'mayor', statement: 'me too' });
  s = run(s, 'c', 3, { type: 'elect', officeId: 'mayor', candidateId: 'b' });
  const dead = decidePublicOfficesSettlement(s.offices!, DAY, {
    alive: (id) => alive(id) && id !== 'c',
    treasury: 0,
  })!;
  expect(dead.elections[0]).toMatchObject({ winnerId: null, validBallots: 0 });
  const live = decidePublicOfficesSettlement(s.offices!, DAY, { alive, treasury: 0 })!;
  expect(live.elections[0]).toMatchObject({ winnerId: 'b', validBallots: 1, passedOver: [] });
  // The settlement applies under its own version.
  expect(applyPublicOfficesSettlement(s.offices!, r).seats.mayor?.holder).toBeUndefined();
});

const tax = (brackets: { upToAmount: number | null; rate: number }[]): PublicAction =>
  ({
    kind: 'set-tax',
    expectedRevision: 1,
    terms: {
      neutralRate: 0.1,
      incomeTaxBrackets: brackets,
      tradeTaxRate: 0.05,
      dividendTaxRate: 0.1,
    },
  }) as unknown as PublicAction;

test('v3: giving up the top bracket bound, or slipping in a bracket, is not a way around the step', () => {
  const before = tax([
    { upToAmount: 100, rate: 0.1 },
    { upToAmount: null, rate: 0.2 },
  ]);
  // The top bracket's bound null → a number, then a new unbounded bracket at any rate.
  const smuggled = tax([
    { upToAmount: 100, rate: 0.1 },
    { upToAmount: 500, rate: 0.2 },
    { upToAmount: null, rate: 0.9 },
  ]);
  expect(officeParameterStepViolation(before, smuggled, 2)).toBe(
    'terms.incomeTaxBrackets[1].upToAmount',
  );
  // A bracket added at the end of a list kept by position is held to the last old one.
  const longer = tax([
    { upToAmount: 100, rate: 0.1 },
    { upToAmount: null, rate: 0.2 },
    { upToAmount: null, rate: 0.9 },
  ]);
  expect(officeParameterStepViolation(before, longer, 2)).toBe('terms.incomeTaxBrackets[2].rate');
  // Moving a bound that stays a bound by a step, or keeping the unbounded one, is as before.
  expect(
    officeParameterStepViolation(
      before,
      tax([
        { upToAmount: 150, rate: 0.15 },
        { upToAmount: null, rate: 0.3 },
      ]),
      2,
    ),
  ).toBeUndefined();
});

test('v3: acts within a day are all measured from the setting a day ago, not from each other', () => {
  let s = seated();
  const first = act(s, DAY + 1, budget(60_000, 200), { replaced: budget(60_000, 100) });
  if (!first.accepted) throw Error(first.reason);
  s = first.state;
  // Doubling again at once would be 4x the setting of a day ago: refused, though 2x its predecessor.
  expect(act(s, DAY + 2, budget(60_000, 400), { replaced: budget(60_000, 200) })).toEqual({
    accepted: false,
    reason: 'public-office-parameter-step-too-large',
  });
  // Back inside the day's step is fine, and so is another act that stays within it.
  const second = act(s, DAY + 3, budget(60_000, 150), { replaced: budget(60_000, 200) });
  expect(second.accepted).toBe(true);
  // A day after the first act the baseline is what that day started with.
  expect(act(s, 2 * DAY + 2, budget(60_000, 400), { replaced: budget(60_000, 200) }).accepted).toBe(
    true,
  );
  // v1/v2 never had the check: 100 → 200 → 400 in a day goes through.
  let v1 = seated(false);
  const a1 = act(v1, DAY + 1, budget(60_000, 200), { replaced: budget(60_000, 100) });
  if (!a1.accepted) throw Error(a1.reason);
  v1 = a1.state;
  expect(act(v1, DAY + 2, budget(60_000, 400), { replaced: budget(60_000, 200) }).accepted).toBe(
    true,
  );
});
