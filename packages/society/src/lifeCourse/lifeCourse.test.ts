import { describe, expect, test } from 'vitest';
import {
  DEFAULT_AGING_POLICY,
  DEFAULT_BIRTH_POLICY,
  LIFE_COURSE_AGING_V2_VERSION,
  LIFE_TABLE_AGING_POLICY,
  GUARDIANSHIP_OPERATIONS,
  LIFE_COURSE_STATE_VERSION,
  ageDaysAt,
  applyGuardianshipFact,
  applyLifeCourseFact,
  applyPopulationEntry,
  assertAgingPolicy,
  assertPopulationConserved,
  birthResidentId,
  brainProfileForAge,
  completeBirth,
  decidePregnancy,
  decideRetirement,
  emptyGuardianshipRegister,
  emptyPopulationLedger,
  guardianAuthorizes,
  guardianOf,
  healthDeclinePerDay,
  initialLifeCourseState,
  isGuardianshipOperation,
  laborCapacityForStage,
  livingResidentIds,
  mortalityDrawKills,
  mortalityHazardPerDay,
  populationCounts,
  pregnancyProgress,
  retirementDue,
  stageForAge,
  type BirthConsent,
  type LifeCourseFact,
  type LifeCourseState,
  type LifeCourseTerms,
} from './index';

const DAY = 86_400_000;

const terms = (): LifeCourseTerms => ({
  version: 'life-course-v2',
  stages: [
    { stage: 'infant', minAgeDays: 0, maxAgeDays: 730 },
    { stage: 'child', minAgeDays: 730, maxAgeDays: 3_650 },
    { stage: 'adolescent', minAgeDays: 3_650, maxAgeDays: 6_570 },
    { stage: 'adult', minAgeDays: 6_570, maxAgeDays: 21_900 },
    { stage: 'elder', minAgeDays: 21_900 },
  ],
  birth: {
    version: 'birth-procedure-v1',
    gestationDays: 280,
    requiresBothPartners: true,
    registersNewResident: true,
  },
  brainThreshold: { ageDays: 3_650, profile: 'light' },
  retirement: { retirementAgeDays: 21_900, pensionScheduleId: 'pension-v2' },
});

const consent = (
  residentId: string,
  decision: 'consent' | 'decline' = 'consent',
): BirthConsent => ({
  consentId: `consent-${residentId}`,
  residentId,
  at: 0,
  decision,
});

const baseState = (): LifeCourseState => {
  let state = initialLifeCourseState(terms());
  for (const seed of [
    { residentId: 'r-father', ageDays: 30 * 365, stage: 'adult' as const },
    { residentId: 'r-mother', ageDays: 28 * 365, stage: 'adult' as const },
    { residentId: 'r-child', ageDays: 8 * 365, stage: 'child' as const },
    { residentId: 'r-elder', ageDays: 72 * 365, stage: 'elder' as const },
  ])
    state = applyLifeCourseFact(state, {
      type: 'seeded',
      residentId: seed.residentId,
      bornAtMs: 0,
      at: seed.ageDays * DAY,
      stage: seed.stage,
      brain: brainProfileForAge(terms(), seed.ageDays),
      populationEventId: `seed:${seed.residentId}`,
    });
  return state;
};

describe('age and life-stage law', () => {
  test('finds the one half-open stage window and derives labor capacity', () => {
    const life = terms();
    expect(stageForAge(life, 0)).toBe('infant');
    expect(stageForAge(life, 729.999)).toBe('infant');
    expect(stageForAge(life, 730)).toBe('child');
    expect(stageForAge(life, 3_650)).toBe('adolescent');
    expect(stageForAge(life, 6_570)).toBe('adult');
    expect(stageForAge(life, 21_900)).toBe('elder');
    expect(laborCapacityForStage('infant')).toBe(0);
    expect(laborCapacityForStage('child')).toBe(0);
    expect(laborCapacityForStage('adult')).toBe(1);
    expect(laborCapacityForStage('elder')).toBeLessThan(1);
    expect(() => stageForAge(life, -1)).toThrow('invalid-age-days');
    expect(ageDaysAt({ bornAtMs: 0, nowMs: 2 * DAY, dayLengthMs: DAY })).toBe(2);
    expect(() => ageDaysAt({ bornAtMs: 10, nowMs: 9, dayLengthMs: DAY })).toThrow(
      'age-before-birth',
    );
  });

  test('the brain threshold is deterministic and the retirement age is a law', () => {
    const life = terms();
    expect(brainProfileForAge(life, 3_649)).toBe('none');
    expect(brainProfileForAge(life, 3_650)).toBe('light');
    expect(brainProfileForAge(life, 6_569)).toBe('light');
    expect(brainProfileForAge(life, 6_570)).toBe('full');
    expect(retirementDue(life, 21_899)).toBe(false);
    expect(retirementDue(life, 21_900)).toBe(true);
  });

  test('mortality hazard is bounded, rises with age and takes an explicit seeded draw', () => {
    const policy = DEFAULT_AGING_POLICY;
    const young = mortalityHazardPerDay(20 * 365, policy);
    const old = mortalityHazardPerDay(80 * 365, policy);
    const ancient = mortalityHazardPerDay(500 * 365, policy);
    expect(young).toBeGreaterThan(0);
    expect(old).toBeGreaterThan(young);
    expect(ancient).toBe(policy.maxHazardPerDay);
    expect(() => assertAgingPolicy({ ...policy, maxHazardPerDay: 0 })).toThrow(
      'invalid-aging-policy:max',
    );
    expect(mortalityDrawKills(0.000_01, 0.000_02)).toBe(true);
    expect(mortalityDrawKills(0.5, 0.000_02)).toBe(false);
    expect(() => mortalityDrawKills(1, 0.1)).toThrow('invalid-mortality-roll');
    expect(healthDeclinePerDay(10 * 365, policy)).toBe(0);
    expect(healthDeclinePerDay(80 * 365, policy)).toBeGreaterThan(0);
    expect(healthDeclinePerDay(900 * 365, policy)).toBe(policy.maxHealthDeclinePerDay);
  });

  test('life-table aging keeps an 84-year-old near a one-in-ten yearly death, not a monthly one', () => {
    const policy = LIFE_TABLE_AGING_POLICY;
    expect(policy.version).toBe(LIFE_COURSE_AGING_V2_VERSION);
    const young = mortalityHazardPerDay(20 * 365, policy);
    const older = mortalityHazardPerDay(60 * 365, policy);
    const old = mortalityHazardPerDay(84 * 365 + 180, policy);
    const veryOld = mortalityHazardPerDay(95 * 365, policy);
    expect(young).toBeGreaterThan(0);
    expect(older).toBeGreaterThan(young);
    expect(old).toBeGreaterThan(older);
    expect(veryOld).toBeGreaterThan(old);
    expect(veryOld).toBeLessThanOrEqual(policy.maxHazardPerDay);
    // A day's hazard compounds to the year's death chance: about a tenth at 84, not 99%.
    const yearlyAt84 = 1 - (1 - old) ** 365;
    expect(yearlyAt84).toBeGreaterThan(0.04);
    expect(yearlyAt84).toBeLessThan(0.25);
    expect(mortalityHazardPerDay(500 * 365, policy)).toBeLessThanOrEqual(policy.maxHazardPerDay);
    expect(() => assertAgingPolicy({ ...policy, annualMortalityByAge: [] })).toThrow(
      'invalid-aging-policy:mortality-table',
    );
    expect(() => assertAgingPolicy({ ...policy, annualMortalityByAge: [0.01, 1.2] })).toThrow(
      'invalid-aging-policy:mortality-table',
    );
    expect(() =>
      assertAgingPolicy({ ...policy, version: 'life-course-aging-v0' as never }),
    ).toThrow('invalid-aging-policy:version');
  });
});

describe('birth is decided by both registered partners', () => {
  const intent = (consents: readonly BirthConsent[]) => ({
    householdId: 'hh-1',
    partnerIds: ['r-father', 'r-mother'] as const,
    carryingPartnerId: 'r-mother',
    consents,
    at: 0,
  });
  const registered = (a: string, b: string) =>
    (a === 'r-father' && b === 'r-mother') || (a === 'r-mother' && b === 'r-father');

  test('two consents start a pregnancy with a real cost and lower labor capacity', () => {
    const decision = decidePregnancy({
      terms: terms(),
      intent: intent([consent('r-father'), consent('r-mother')]),
      pregnancyId: 'p-1',
      dayLengthMs: DAY,
      registeredPartners: registered,
    });
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(decision.pregnancy.dueAt).toBe(280 * DAY);
    expect(decision.pregnancy.dailyCost).toBe(DEFAULT_BIRTH_POLICY.gestationCostPerDay);
    const progress = pregnancyProgress(decision.pregnancy, 140 * DAY);
    expect(progress.daysElapsed).toBe(140);
    expect(progress.costAccrued).toBe(140 * DEFAULT_BIRTH_POLICY.gestationCostPerDay);
    expect(progress.laborCapacityMultiplier).toBeLessThan(1);
    expect(progress.due).toBe(false);
    expect(pregnancyProgress(decision.pregnancy, 280 * DAY).due).toBe(true);
  });

  test('one consent, a decline, a stranger or an unregistered pair never starts a pregnancy', () => {
    const one = decidePregnancy({
      terms: terms(),
      intent: intent([consent('r-father')]),
      pregnancyId: 'p-1',
      dayLengthMs: DAY,
      registeredPartners: registered,
    });
    expect(one).toEqual({ accepted: false, reason: 'birth-consent-missing:r-mother' });
    const declined = decidePregnancy({
      terms: terms(),
      intent: intent([consent('r-father'), consent('r-mother', 'decline')]),
      pregnancyId: 'p-1',
      dayLengthMs: DAY,
      registeredPartners: registered,
    });
    expect(declined).toEqual({ accepted: false, reason: 'birth-consent-declined:r-mother' });
    const stranger = decidePregnancy({
      terms: terms(),
      intent: intent([consent('r-father'), consent('r-mother'), consent('r-stranger')]),
      pregnancyId: 'p-1',
      dayLengthMs: DAY,
      registeredPartners: registered,
    });
    expect(stranger).toEqual({ accepted: false, reason: 'birth-consent-unexpected:r-stranger' });
    const unregistered = decidePregnancy({
      terms: terms(),
      intent: intent([consent('r-father'), consent('r-mother')]),
      pregnancyId: 'p-1',
      dayLengthMs: DAY,
      registeredPartners: () => false,
    });
    expect(unregistered).toEqual({
      accepted: false,
      reason: 'birth-partners-not-registered',
    });
    const duplicate = decidePregnancy({
      terms: terms(),
      intent: intent([consent('r-father'), consent('r-father'), consent('r-mother')]),
      pregnancyId: 'p-1',
      dayLengthMs: DAY,
      registeredPartners: registered,
    });
    expect(duplicate).toEqual({ accepted: false, reason: 'birth-consent-duplicate:r-father' });
  });

  test('a birth completes only at the due instant with a deterministic registration', () => {
    const decision = decidePregnancy({
      terms: terms(),
      intent: intent([consent('r-father'), consent('r-mother')]),
      pregnancyId: 'p-1',
      dayLengthMs: DAY,
      registeredPartners: registered,
    });
    if (!decision.accepted) throw Error('expected pregnancy');
    expect(birthResidentId('p-1')).toBe('born-p-1');
    expect(
      completeBirth({
        pregnancy: decision.pregnancy,
        nowMs: 279 * DAY,
        newbornId: 'born-p-1',
        guardianId: 'r-father',
        birthId: 'b-1',
      }),
    ).toEqual({ accepted: false, reason: 'birth-not-due' });
    const birth = completeBirth({
      pregnancy: decision.pregnancy,
      nowMs: 280 * DAY,
      newbornId: birthResidentId('p-1'),
      guardianId: 'r-father',
      birthId: 'b-1',
    });
    expect(birth.accepted).toBe(true);
    if (!birth.accepted) return;
    expect(birth.registration).toMatchObject({
      residentId: 'born-p-1',
      bornAt: 280 * DAY,
      stage: 'infant',
      brain: 'none',
      guardianId: 'r-father',
      partnerIds: ['r-father', 'r-mother'],
    });
  });
});

describe('statutory guardianship and minor inheritance custody', () => {
  test('the register names one guardian and authorizes only the closed operations', () => {
    let register = emptyGuardianshipRegister();
    register = applyGuardianshipFact(register, {
      type: 'established',
      record: {
        version: 'guardianship-v1',
        recordId: 'g-1',
        guardianId: 'r-father',
        wardId: 'r-child',
        source: 'statutory',
        from: 0,
        operations: GUARDIANSHIP_OPERATIONS.filter((operation) => operation !== 'inherit-cash'),
        status: 'active',
      },
    });
    expect(guardianOf(register, 'r-child')).toBe('r-father');
    expect(
      guardianAuthorizes(register, {
        guardianId: 'r-father',
        wardId: 'r-child',
        operationId: 'ward-consumption',
      }),
    ).toBe(true);
    expect(
      guardianAuthorizes(register, {
        guardianId: 'r-mother',
        wardId: 'r-child',
        operationId: 'ward-consumption',
      }),
    ).toBe(false);
    expect(
      guardianAuthorizes(register, {
        guardianId: 'r-father',
        wardId: 'r-child',
        operationId: 'sell-house',
      }),
    ).toBe(false);
    // Custody is what makes `inherit-cash` operable; before the estate fact it is not.
    expect(
      guardianAuthorizes(register, {
        guardianId: 'r-father',
        wardId: 'r-child',
        operationId: 'inherit-cash',
      }),
    ).toBe(false);
    register = applyGuardianshipFact(register, {
      type: 'custody-recorded',
      wardId: 'r-child',
      amount: 250,
      at: 10,
      sourceEventId: 'estate-1',
    });
    expect(register.records['r-child']?.custody?.amount).toBe(250);
    expect(
      guardianAuthorizes(register, {
        guardianId: 'r-father',
        wardId: 'r-child',
        operationId: 'inherit-cash',
      }),
    ).toBe(true);
    expect(isGuardianshipOperation('inherit-cash')).toBe(true);
    expect(isGuardianshipOperation('sell-house')).toBe(false);
    expect(() =>
      applyGuardianshipFact(register, {
        type: 'established',
        record: register.records['r-child']!,
      }),
    ).toThrow('guardianship-already-established:r-child');
    expect(() =>
      applyGuardianshipFact(register, {
        type: 'established',
        record: {
          ...register.records['r-child']!,
          guardianId: 'r-child',
          wardId: 'r-child',
        },
      }),
    ).toThrow('invalid-guardianship:self');
    expect(() =>
      applyGuardianshipFact(register, {
        type: 'established',
        record: {
          ...register.records['r-child']!,
          guardianId: 'r-father',
          wardId: 'r-other',
          source: 'charter-grant' as never,
        },
      }),
    ).toThrow('invalid-guardianship:source');
  });
});

describe('retirement and the population ledger', () => {
  test('retirement fires once, only at the definition age, naming the pension schedule', () => {
    const accepted = decideRetirement({
      terms: terms(),
      residentId: 'r-elder',
      ageDays: 21_900,
      at: 5,
      alreadyRetired: false,
    });
    expect(accepted.accepted).toBe(true);
    if (!accepted.accepted) return;
    expect(accepted.record.pensionScheduleId).toBe('pension-v2');
    expect(
      decideRetirement({
        terms: terms(),
        residentId: 'r-elder',
        ageDays: 21_899,
        at: 5,
        alreadyRetired: false,
      }),
    ).toEqual({ accepted: false, reason: 'retirement-not-due' });
    expect(
      decideRetirement({
        terms: terms(),
        residentId: 'r-elder',
        ageDays: 21_900,
        at: 5,
        alreadyRetired: true,
      }),
    ).toEqual({ accepted: false, reason: 'retirement-already-retired' });
  });

  test('population changes only by birth, immigration, death or emigration', () => {
    let ledger = emptyPopulationLedger();
    ledger = applyPopulationEntry(ledger, {
      kind: 'immigration',
      residentId: 'r-father',
      at: 0,
      eventId: 'seed:r-father',
    });
    ledger = applyPopulationEntry(ledger, {
      kind: 'birth',
      residentId: 'born-1',
      at: 10,
      eventId: 'birth:b-1',
    });
    ledger = applyPopulationEntry(ledger, {
      kind: 'death',
      residentId: 'r-father',
      at: 20,
      eventId: 'death:r-father',
    });
    ledger = applyPopulationEntry(ledger, {
      kind: 'emigration',
      residentId: 'born-1',
      at: 30,
      eventId: 'emigration:born-1',
    });
    expect(populationCounts(ledger)).toEqual({
      born: 1,
      immigrated: 1,
      died: 1,
      emigrated: 1,
      alive: 0,
    });
    expect(livingResidentIds(ledger)).toEqual([]);
    expect(() =>
      applyPopulationEntry(ledger, {
        kind: 'birth',
        residentId: 'born-1',
        at: 10,
        eventId: 'birth:b-1',
      }),
    ).toThrow('population-entry-duplicate:birth:b-1');
    expect(() =>
      applyPopulationEntry(ledger, {
        kind: 'resident-added' as never,
        residentId: 'x',
        at: 1,
        eventId: 'x',
      }),
    ).toThrow('invalid-population-kind');
    expect(() => assertPopulationConserved({ ledger, livingIds: ['born-2'] })).toThrow(
      'population-not-conserved',
    );
  });
});

describe('life-course state replay', () => {
  const scenario = (): LifeCourseFact[] => {
    const pregnancyDecision = decidePregnancy({
      terms: terms(),
      intent: {
        householdId: 'hh-1',
        partnerIds: ['r-father', 'r-mother'],
        carryingPartnerId: 'r-mother',
        consents: [consent('r-father'), consent('r-mother')],
        at: 365 * DAY,
      },
      pregnancyId: 'p-1',
      dayLengthMs: DAY,
      registeredPartners: () => true,
    });
    if (!pregnancyDecision.accepted) throw Error('expected pregnancy');
    const birth = completeBirth({
      pregnancy: pregnancyDecision.pregnancy,
      nowMs: (365 + 280) * DAY,
      newbornId: birthResidentId('p-1'),
      guardianId: 'r-father',
      birthId: 'b-1',
    });
    if (!birth.accepted) throw Error('expected birth');
    const retirement = decideRetirement({
      terms: terms(),
      residentId: 'r-elder',
      ageDays: 21_900,
      at: 365 * DAY,
      alreadyRetired: false,
    });
    if (!retirement.accepted) throw Error('expected retirement');
    return [
      ...baseStateFacts(),
      { type: 'pregnancy-started', pregnancy: pregnancyDecision.pregnancy },
      { type: 'born', registration: birth.registration },
      {
        type: 'guardianship',
        fact: {
          type: 'established',
          record: {
            version: 'guardianship-v1',
            recordId: 'g-1',
            guardianId: 'r-father',
            wardId: birth.registration.residentId,
            source: 'statutory',
            from: birth.registration.bornAt,
            operations: GUARDIANSHIP_OPERATIONS.filter((operation) => operation !== 'inherit-cash'),
            status: 'active',
          },
        },
      },
      {
        type: 'brain-threshold',
        residentId: 'r-child',
        at: 3_650 * DAY,
        profile: 'light',
      },
      { type: 'retired', record: retirement.record },
      {
        type: 'population',
        entry: { kind: 'death', residentId: 'r-elder', at: 370 * DAY, eventId: 'death:elder' },
      },
    ];
  };

  const baseStateFacts = (): LifeCourseFact[] => [
    {
      type: 'seeded',
      residentId: 'r-father',
      bornAtMs: 0,
      at: 30 * 365 * DAY,
      stage: 'adult',
      brain: 'full',
      populationEventId: 'seed:r-father',
    },
    {
      type: 'seeded',
      residentId: 'r-mother',
      bornAtMs: 0,
      at: 28 * 365 * DAY,
      stage: 'adult',
      brain: 'full',
      populationEventId: 'seed:r-mother',
    },
    {
      type: 'seeded',
      residentId: 'r-child',
      bornAtMs: 0,
      at: 8 * 365 * DAY,
      stage: 'child',
      brain: 'none',
      populationEventId: 'seed:r-child',
    },
    {
      type: 'seeded',
      residentId: 'r-elder',
      bornAtMs: 0,
      at: 72 * 365 * DAY,
      stage: 'elder',
      brain: 'full',
      populationEventId: 'seed:r-elder',
    },
  ];

  test('the same facts rebuild byte-identical state and conserve population', () => {
    const replay = (facts: readonly LifeCourseFact[]) =>
      facts.reduce(applyLifeCourseFact, initialLifeCourseState(terms()));
    const first = replay(scenario());
    const second = replay(scenario());
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.version).toBe(LIFE_COURSE_STATE_VERSION);
    expect(first.births['b-1']?.residentId).toBe('born-p-1');
    expect(first.residents['born-p-1']?.brain).toBe('none');
    expect(first.residents['r-child']?.brain).toBe('light');
    expect(first.retirements['r-elder']?.pensionScheduleId).toBe('pension-v2');
    const living = Object.keys(first.residents).filter((id) => id !== 'r-elder');
    assertPopulationConserved({ ledger: first.population, livingIds: living });
    expect(populationCounts(first.population)).toEqual({
      born: 1,
      immigrated: 4,
      died: 1,
      emigrated: 0,
      alive: 4,
    });
  });

  test('a birth without a pregnancy or a stage change that is not due is refused', () => {
    const state = baseState();
    expect(() =>
      applyLifeCourseFact(state, {
        type: 'born',
        registration: {
          version: 'birth-policy-v1',
          birthId: 'b-x',
          pregnancyId: 'missing',
          residentId: 'born-x',
          householdId: 'hh-1',
          partnerIds: ['r-father', 'r-mother'],
          bornAt: DAY,
          stage: 'infant',
          brain: 'none',
          guardianId: 'r-father',
          source: 'birth-registration',
        },
      }),
    ).toThrow('life-course-birth-without-pregnancy:missing');
    expect(() =>
      applyLifeCourseFact(state, {
        type: 'life-stage-changed',
        residentId: 'r-child',
        stage: 'adult',
        at: 0,
      }),
    ).toThrow('life-course-stage-not-due:r-child');
  });
});
