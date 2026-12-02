import { expect, test } from 'vitest';
import {
  applyPublicGovernanceEvent,
  applyPublicOfficesSettlement,
  createPublicGovernanceState,
  decidePublicOfficeCommand,
  decidePublicOfficesSettlement,
  enablePublicOfficesAuthority,
  enablePublicPaymentsAuthority,
  foundingPublicOffices,
  preparePublicOfficeAct,
  type PublicGovernanceState,
  type PublicOffice,
  type PublicOfficeCommand,
} from './index';

const DAY = 86_400_000;

test('a town founds its roster with the levers it has; an office left with none is not founded', () => {
  const roster: PublicOffice[] = [
    {
      id: 'head',
      title: 'head',
      actions: ['set-budget', 'pay', 'set-transit', 'set-immigration'],
      termMs: DAY,
      salaryPerDay: 5,
    },
    { id: 'judge', title: 'judge', actions: ['rule-case'], termMs: DAY, salaryPerDay: 5 },
  ];
  const levers = {
    payments: true,
    relief: false,
    transit: false,
    services: false,
    logistics: false,
    courts: false,
    immigration: false,
  };
  expect(foundingPublicOffices(roster, levers)).toEqual([
    { ...roster[0], actions: ['set-budget', 'pay'] },
  ]);
  expect(foundingPublicOffices(roster, { ...levers, transit: true, courts: true })).toEqual([
    { ...roster[0], actions: ['set-budget', 'pay', 'set-transit'] },
    roster[1],
  ]);
  expect(() => foundingPublicOffices([roster[1]!], levers)).toThrow(
    'public-offices-none-for-this-town',
  );
});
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
const enabled = () =>
  enablePublicOfficesAuthority(enablePublicPaymentsAuthority(base), {
    offices,
    at: 0,
    immigration: false,
  });
const alive = (id: string) => residents.includes(id);
function run(s: PublicGovernanceState, actor: string, at: number, c: PublicOfficeCommand) {
  const d = decidePublicOfficeCommand(s, actor, at, c, alive);
  if (!d.accepted) throw Error(d.reason);
  return d.events.reduce(applyPublicGovernanceEvent, s);
}
const stand = (officeId: string) => ({ type: 'stand' as const, officeId, statement: 'I stand' });
const elect = (officeId: string, candidateId: string) => ({
  type: 'elect' as const,
  officeId,
  candidateId,
});

test('offices need the payment grant for pay and add only remove-officer and set-bank to the grant', () => {
  expect(() => enablePublicOfficesAuthority(base, { offices, at: 0, immigration: false })).toThrow(
    'public-offices-require-public-payments',
  );
  const s = enabled();
  expect(s.grant.actions.slice(-2)).toEqual(['remove-officer', 'set-bank']);
  expect(() =>
    enablePublicOfficesAuthority(enablePublicPaymentsAuthority(base), {
      offices: [{ ...offices[0]!, actions: ['set-procedure'] }],
      at: 0,
      immigration: false,
    }),
  ).toThrow('invalid-public-offices');
});

test('the count: most ballots, the earlier candidacy on a tie, one seat per resident by share', () => {
  let s = enabled();
  s = run(s, 'a', 1, stand('mayor'));
  s = run(s, 'b', 2, stand('mayor'));
  s = run(s, 'b', 3, stand('treasurer'));
  // Mayor: a 1, b 1 (tie, a stood first). Treasurer: b 2 of 2, so b sits as treasurer.
  s = run(s, 'c', 4, elect('mayor', 'a'));
  s = run(s, 'd', 5, elect('mayor', 'b'));
  s = run(s, 'c', 6, elect('treasurer', 'b'));
  s = run(s, 'd', 7, elect('treasurer', 'b'));
  expect(decidePublicOfficeCommand(s, 'e', DAY, stand('mayor'), alive)).toEqual({
    accepted: false,
    reason: 'public-office-election-closing',
  });
  const r = decidePublicOfficesSettlement(s.offices!, DAY, { alive, treasury: 1000 })!;
  expect(r.elections.map((e) => [e.officeId, e.winnerId, e.passedOver])).toEqual([
    ['mayor', 'a', []],
    ['treasurer', 'b', []],
  ]);
  // Had b more votes for mayor too, b would still take the larger share (treasurer, 100%).
  const more = run(s, 'e', 8, elect('mayor', 'b'));
  const r2 = decidePublicOfficesSettlement(more.offices!, DAY, { alive, treasury: 1000 })!;
  expect(r2.elections.map((e) => [e.officeId, e.winnerId, e.passedOver])).toEqual([
    ['mayor', 'a', ['b']],
    ['treasurer', 'b', []],
  ]);
  // A ballot for a dead candidate or by a dead voter does not count.
  const r3 = decidePublicOfficesSettlement(more.offices!, DAY, {
    alive: (id) => alive(id) && id !== 'b',
    treasury: 1000,
  })!;
  expect(r3.elections[0]).toMatchObject({ winnerId: 'a', validBallots: 1 });
  expect(r3.elections[1]).toMatchObject({ winnerId: null, electionClosesAt: 2 * DAY });
});

test('salaries are pro rata and lapse when the treasury cannot pay; the term bounds every act', () => {
  let s = enabled();
  s = run(s, 'a', 1, stand('mayor'));
  s = run(s, 'b', 2, stand('treasurer'));
  const seated = applyPublicOfficesSettlement(
    s.offices!,
    decidePublicOfficesSettlement(s.offices!, DAY, { alive, treasury: 0 })!,
  );
  // Half a day later a holder dies: settled at once, the others paid through that instant.
  const half = decidePublicOfficesSettlement(seated, DAY + DAY / 2, {
    alive: (id) => id !== 'b',
    treasury: 10,
  })!;
  expect(half.vacated).toEqual([
    { officeId: 'treasurer', holderId: 'b', cause: 'died', electionClosesAt: DAY + DAY / 2 + DAY },
  ]);
  expect(half.salaries).toEqual([
    { officeId: 'mayor', residentId: 'a', from: DAY, due: 15, paid: 10, lapsed: 5 },
  ]);
  const after = { ...s, offices: applyPublicOfficesSettlement(seated, half) };
  const budget = {
    kind: 'set-budget' as const,
    expectedRevision: 0,
    terms: { cadenceMs: 60000, minimumTreasuryReserve: 0, allocations: [] },
  };
  expect(preparePublicOfficeAct(after, 'a', 2 * DAY, 'mayor', budget)).toMatchObject({
    accepted: true,
    id: 'office-act-1',
  });
  expect(preparePublicOfficeAct(after, 'a', 4 * DAY, 'mayor', budget)).toEqual({
    accepted: false,
    reason: 'public-office-term-ended',
  });
  expect(preparePublicOfficeAct(after, 'b', 2 * DAY, 'treasurer', budget)).toEqual({
    accepted: false,
    reason: 'public-office-holder-required',
  });
});
