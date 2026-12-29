import { describe, expect, test } from 'vitest';
import {
  GUARDIANSHIP_OPERATIONS,
  LIFE_COURSE_STATE_VERSION,
  applyGuardianshipFact,
  applyLifeCourseFact,
  applyPopulationEntry,
  birthResidentId,
  completeBirth,
  decidePregnancy,
  decideRetirement,
  emptyGuardianshipRegister,
  emptyPopulationLedger,
  guardianOf,
  initialLifeCourseState,
  isGuardianshipOperation,
  type BirthConsent,
  type LifeCourseFact,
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
    register = applyGuardianshipFact(register, {
      type: 'custody-recorded',
      wardId: 'r-child',
      amount: 250,
      at: 10,
      sourceEventId: 'estate-1',
    });
    expect(register.records['r-child']?.custody?.amount).toBe(250);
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
    expect(ledger.entries.map((entry) => entry.kind)).toEqual([
      'immigration',
      'birth',
      'death',
      'emigration',
    ]);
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
    // Every resident entered once, by a birth or an immigration; the one who died is the elder.
    const entered = first.population.entries.filter((entry) => entry.kind !== 'death');
    expect(entered.map((entry) => entry.residentId).sort()).toEqual(
      Object.keys(first.residents).sort(),
    );
    expect(
      first.population.entries.flatMap((entry) =>
        entry.kind === 'death' ? [entry.residentId] : [],
      ),
    ).toEqual(['r-elder']);
  });
});
