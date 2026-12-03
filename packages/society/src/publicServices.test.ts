import { PUBLIC_SERVICES_POLICY } from './publicServices';
import { expect, test } from 'vitest';
import { V0_OCCUPATIONS } from '@aivilization/content';
import { initialOccupationNames } from './occupation-catalog';
import {
  PUBLIC_LABOR_PAID_AS_EARNED_POLICY,
  applyPublicLaborEvent,
  emptyPublicLaborState,
  progressPublicLabor,
  publicLaborEffects,
  publicLaborEscrowBalance,
  startPublicLabor,
  type PublicLaborState,
  type PublicLaborTerms,
} from './publicLabor';
import {
  applyPublicCare,
  assertPublicServicesTerms,
  assertPublicServicesTermsForTown,
  createPublicServicesState,
  decidePublicCare,
  foundingPublicServicesTerms,
  publicFundsSplit,
  type PublicServicesTerms,
} from './publicServices';
import { foundingRecruitmentCycle } from './publicEmployment';
import { quoteEarnedLaborCompensation } from './wage';

const terms: PublicServicesTerms = {
  wagesPerHour: Object.fromEntries(initialOccupationNames(V0_OCCUPATIONS).map((n) => [n, 30])),
  care: { feePerHour: 20, publicShare: 0.5, capacityPerHour: 2 },
};

test('founding terms: wages per hour from the reference period, care from the definition per settlement', () => {
  const founded = foundingPublicServicesTerms({
    founding: { care: { publicShare: 0.25, capacityPerSettlementHour: 10 } },
    occupations: V0_OCCUPATIONS,
    wagePerReferencePeriod: () => 240,
    referenceSeconds: 28_800,
    treatmentCostPerSecond: 0.02,
    settlements: 3,
  });
  expect(Object.values(founded.wagesPerHour).every((w) => w === 30)).toBe(true);
  expect(founded.care).toEqual({ feePerHour: 72, publicShare: 0.25, capacityPerHour: 30 });
  expect(() =>
    assertPublicServicesTermsForTown(founded, V0_OCCUPATIONS, PUBLIC_SERVICES_POLICY),
  ).not.toThrow();
  const city = foundingPublicServicesTerms({
    founding: { care: { publicShare: 0, capacityPerSettlementHour: 10 } },
    occupations: V0_OCCUPATIONS,
    wagePerReferencePeriod: () => 240,
    referenceSeconds: 28_800,
    treatmentCostPerSecond: 0.02,
    settlements: 5_000,
  });
  expect(city.care.capacityPerHour).toBe(10_000);
  const cycle = {
    policyVersion: 'cycle',
    cycleDurationMs: 1,
    defaultOccupationCapacity: 2,
    occupationCapacityOverrides: { Cook: 1 },
  };
  expect(foundingRecruitmentCycle(cycle, { recruitmentCapacity: 'per-settlement' }, 3)).toEqual({
    ...cycle,
    defaultOccupationCapacity: 6,
    occupationCapacityOverrides: { Cook: 3 },
  });
  expect(foundingRecruitmentCycle(cycle, { recruitmentCapacity: 'town-wide' }, 3)).toBe(cycle);
});

test('public funds split: the named account first, then the treasury; never more than either holds', () => {
  expect(publicFundsSplit({ amountMicros: 10, accountMicros: 3, treasuryMicros: 4 })).toEqual({
    accountMicros: 3,
    treasuryMicros: 4,
    unpaidMicros: 3,
  });
  expect(publicFundsSplit({ amountMicros: 10, accountMicros: 30, treasuryMicros: 4 })).toEqual({
    accountMicros: 10,
    treasuryMicros: 0,
    unpaidMicros: 0,
  });
  expect(() =>
    publicFundsSplit({ amountMicros: 1.5, accountMicros: 0, treasuryMicros: 0 }),
  ).toThrow();
});

test('terms are bounded and complete: every public occupation, wage 0-500, fee 0-200, share 0-1', () => {
  expect(() => assertPublicServicesTerms(terms, PUBLIC_SERVICES_POLICY)).not.toThrow();
  const { Cleaner: _c, ...missing } = terms.wagesPerHour;
  void _c;
  // Pricing exactly the town's occupations is a decision-time check against its catalog.
  expect(() =>
    assertPublicServicesTerms({ ...terms, wagesPerHour: missing }, PUBLIC_SERVICES_POLICY),
  ).not.toThrow();
  expect(() =>
    assertPublicServicesTermsForTown(
      { ...terms, wagesPerHour: missing },
      V0_OCCUPATIONS,
      PUBLIC_SERVICES_POLICY,
    ),
  ).toThrow('public-services-terms-outside-bounds');
  for (const bad of [
    { ...terms, wagesPerHour: { ...terms.wagesPerHour, Cleaner: 501 } },
    { ...terms, care: { ...terms.care, feePerHour: 201 } },
    { ...terms, care: { ...terms.care, publicShare: 1.1 } },
    { ...terms, care: { ...terms.care, capacityPerHour: 1.5 } },
  ])
    expect(() => assertPublicServicesTerms(bad, PUBLIC_SERVICES_POLICY)).toThrow(
      'public-services-terms-outside-bounds',
    );
});

test('care: the healthcare account, then the treasury, pay the public share; admissions per clock hour are finite', () => {
  let s = createPublicServicesState({ at: 0, terms, occupations: V0_OCCUPATIONS });
  const decide = (at: number, patientMicros = 100e6) =>
    decidePublicCare({
      state: s,
      at,
      durationSeconds: 3600,
      healthcareMicros: 3e6,
      treasuryMicros: 4e6,
      patientMicros,
    });
  const first = decide(10);
  expect(first).toMatchObject({
    accepted: true,
    quote: { totalMicros: 20e6, accountMicros: 3e6, treasuryMicros: 4e6, residentMicros: 13e6 },
  });
  expect(decide(10, 12e6)).toEqual({
    accepted: false,
    reason: 'public-care-patient-share-unaffordable',
  });
  if (!first.accepted) throw Error('unreachable');
  s = applyPublicCare(s, first.quote);
  const second = decide(20);
  if (!second.accepted) throw Error('unreachable');
  s = applyPublicCare(s, second.quote);
  expect(decide(30)).toEqual({ accepted: false, reason: 'public-care-capacity-full' });
  // The next clock hour starts a new count.
  expect(decide(3_600_000).accepted).toBe(true);
  expect(s.spending).toEqual({ healthcare: { care: 6 }, treasury: { care: 8 } });
});

const labor: PublicLaborTerms = {
  ...quoteEarnedLaborCompensation({
    quotedWage: 100,
    laborSeconds: 3600,
    pay: { version: 'labor-proportional-pay-v1', referenceSeconds: 3600 },
  }),
  sourceKind: 'initial-public-employment-regime',
  sourceId: 'initial-public-employment-v1',
  occupation: 'Cleaner',
  quotedWage: 100,
  referenceSeconds: 3600,
  energyCostPerHour: 5,
  satietyCostPerHour: 2,
};
test('v3 public labor: nothing reserved, paid as earned up to what public funds hold, the shortfall lapses and ends the session', () => {
  let state: PublicLaborState = emptyPublicLaborState(PUBLIC_LABOR_PAID_AS_EARNED_POLICY);
  const apply = (d: ReturnType<typeof startPublicLabor>) => {
    if (!d.accepted) throw Error(d.reason);
    const fx = d.events.map((e) => {
      const f = publicLaborEffects(state, e);
      state = applyPublicLaborEvent(state, e);
      return f;
    });
    return fx;
  };
  const start = (available: number) =>
    startPublicLabor({
      state,
      id: 'w1',
      actorId: 'alice',
      locationId: 'workshop',
      at: 0,
      durationMs: 3_600_000,
      terms: labor,
      availableTreasuryMicros: available,
    });
  expect(start(0)).toEqual({ accepted: false, reason: 'public-wage-funds-empty' });
  // One micro is enough to start; nothing is reserved.
  expect(apply(start(1))[0]).toMatchObject({ reservedMicros: 0, fromTreasury: true });
  expect(publicLaborEscrowBalance(state)).toBe(0);
  // A quarter hour fully paid.
  expect(apply(progressPublicLabor(state, 'w1', 900_000, 100e6))[0]).toMatchObject({
    paidMicros: 25e6,
    lapsedMicros: 0,
  });
  expect(state.sessions.w1!.status).toBe('active');
  // The next quarter: only 10 left in public funds; 15 lapses and the work ends here.
  expect(apply(progressPublicLabor(state, 'w1', 1_800_000, 10e6))[0]).toMatchObject({
    paidMicros: 10e6,
    lapsedMicros: 15e6,
  });
  expect(state.sessions.w1).toMatchObject({
    status: 'interrupted',
    endReason: 'public-funds-exhausted',
    earnedMicros: 50e6,
    paidMicros: 35e6,
    lapsedMicros: 15e6,
    refundedMicros: 0,
  });
  expect(state.activeByActor).toEqual({});
});
