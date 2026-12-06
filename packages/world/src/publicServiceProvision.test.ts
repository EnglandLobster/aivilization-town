import {
  asAgentId,
  asLocationId,
  createCommandEnvelope,
  createEventEnvelope,
  type CoreCommandType,
} from '@aivilization/sim-core';
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import {
  RESIDENT_REST_POLICY,
  createPublicServicesState,
  publicLaborEscrowBalance,
  type EducationSystemPolicy,
  type PublicServiceProvisionTerms,
} from '@aivilization/society';
import { expect, test } from 'vitest';
import {
  applyWorldEvent,
  assertPublicLaborConfiguration,
  createWorldProjection,
  decideWorldPublicCare,
  dispatchWorldCommand,
  enablePublicLaborEvent,
  enableResidentStudyEvent,
  onDutyStaff,
  residentStudyEscrowBalance,
  servicePostLocations,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
} from './index';

/**
 * public-service-provision-v1 and resident-public-labor-v4 at the world boundary: staffed care and
 * courses, service-account wages, and money conserved throughout. Scripted mechanism evidence on a
 * one-district synthetic town; it says nothing about a mature run or a real population.
 */
const SIM = 'sim-provision';

const educationSystem: EducationSystemPolicy = {
  policyVersion: 'education-system-v2',
  enabled: true,
  levelScoreThresholds: [20, 70, 180, 320, 450],
  compulsoryLevels: [0, 1, 2],
  levelTuitionPerHour: { 0: 20, 1: 20, 2: 20, 3: 25, 4: 30, 5: 40 },
  employedStudyEfficiencyRatio: 0.3,
  examCycleDurationMs: 86_400_000,
  admissionQuotaByLevel: { 3: 0.5, 4: 0.25, 5: 0.1 },
  vocationalTrackShare: 0.5,
  source: 'explicit-test-scenario',
};

function provision(options: {
  readonly educationPerStaff?: number;
  readonly healthcarePerStaff?: number;
  readonly treasuryBackstop?: boolean;
}): PublicServiceProvisionTerms {
  return {
    posts: [
      {
        service: 'education',
        placeKind: 'education',
        occupations: ['Principal', 'Teacher'],
        perStaff: options.educationPerStaff ?? 10,
      },
      {
        service: 'healthcare',
        placeKind: 'healthcare',
        occupations: ['Doctor', 'Hospital Director', 'Nurse'],
        perStaff: options.healthcarePerStaff ?? 4,
      },
    ],
    treasuryBackstop: options.treasuryBackstop ?? false,
  };
}

type AgentSeed = {
  readonly id: string;
  readonly job: string | null;
  readonly location: string;
  readonly level?: 0 | 3;
  readonly health?: number;
};
function people(): readonly AgentSeed[] {
  return [
    { id: 'nurse', job: 'Nurse', location: 'clinic' },
    { id: 'nurse-away', job: 'Nurse', location: 'workshop' },
    { id: 'doctor', job: 'Doctor', location: 'clinic' },
    { id: 'teacher', job: 'Teacher', location: 'school' },
    { id: 'student-a', job: null, location: 'school', level: 0 },
    { id: 'student-b', job: null, location: 'school', level: 3 },
    { id: 'cleaner', job: 'Cleaner', location: 'workshop' },
    ...[1, 2, 3, 4, 5].map((i) => ({
      id: `patient-${i}`,
      job: 'Cleaner' as const,
      location: 'clinic',
      health: 40,
    })),
  ];
}

type Options = {
  readonly treasuryBackstop?: boolean;
  readonly educationPerStaff?: number;
  readonly healthcarePerStaff?: number;
  readonly healthcareBalance?: number;
  readonly educationBalance?: number;
  readonly capacityPerHour?: number;
  readonly teacherWage?: number;
  readonly nurseWage?: number;
  readonly withPublicServices?: boolean;
  readonly withProvision?: boolean;
  /** Leave public labor and study disabled so a test can build the activation event itself. */
  readonly skipEnable?: boolean;
};

function fixture(options: Options = {}) {
  const terms = {
    wagesPerHour: Object.fromEntries(
      // A teacher who costs nothing keeps a staffed school open without draining the account;
      // the nurse's wage exercises the service-account path.
      [
        'Teacher',
        'Principal',
        'Doctor',
        'Hospital Director',
        'Nurse',
        'Cleaner',
        'CEO',
        'Waiter',
        'Cashier',
      ].map((name) => [
        name,
        name === 'Teacher' ? (options.teacherWage ?? 0) : (options.nurseWage ?? 30),
      ]),
    ),
    care: {
      feePerHour: 20,
      publicShare: 0.5,
      capacityPerHour: options.capacityPerHour ?? 10,
    },
  };
  const serviceBalances = {
    healthcare: options.healthcareBalance ?? 0,
    education: options.educationBalance ?? 0,
  };
  const treasury = 1_000;
  const agents = people();
  const moneySupply =
    treasury + agents.length * 200 + serviceBalances.healthcare + serviceBalances.education;
  const occupations = {
    occupations: [
      'Cleaner',
      'Nurse',
      'Teacher',
      'Doctor',
      'Principal',
      'Hospital Director',
      'CEO',
      'Waiter',
      'Cashier',
    ].map((name) => ({
      name,
      jobTier: 1,
      minResidentialTier: 1,
      educationFloor: 0,
      eligibilityShare: 1,
      baseWage: 30,
      wageRegime: 'static' as const,
      source: 'test town',
    })),
  };
  const base = createWorldProjection({
    agents: agents.map((a) => ({
      agentId: asAgentId(a.id),
      locationId: asLocationId(a.location),
      physiology: { energy: 100, satiety: 100, health: a.health ?? 100 },
      educationScore: a.level === 3 ? 200 : 0,
      ...(a.level === undefined ? {} : { educationLevel: a.level }),
      balance: 200,
      residentialTier: 1,
      job: a.job,
      inventory: {},
    })),
    locations: [
      {
        locationId: asLocationId('school'),
        name: 'School',
        kind: 'education',
        activityAffinities: ['education'],
        capacity: 50,
      },
      {
        locationId: asLocationId('clinic'),
        name: 'Clinic',
        kind: 'healthcare',
        activityAffinities: ['health', 'socialize'],
        capacity: 50,
      },
      {
        locationId: asLocationId('workshop'),
        name: 'Workshop',
        kind: 'production',
        activityAffinities: ['work'],
        capacity: 50,
      },
    ],
    treasury,
    moneySupply,
  });
  const state = {
    ...base,
    publicBudget: {
      cumulativeSpendingByService: {},
      serviceBalances,
      lastSettledAt: 0,
    },
    ...(options.withPublicServices === false
      ? {}
      : {
          publicServices: createPublicServicesStateFor(terms, options),
        }),
  };
  const policies: WorldCommandPolicies = {
    satietyRecoveryByCommodity: {},
    maxSatiety: 100,
    wageCalculator: () => 30,
    occupations,
    laborPay: { version: 'labor-proportional-pay-v1', referenceSeconds: 3600 },
    laborCost: { energyCostPerHour: 1, satietyCostPerHour: 0 },
    criticalThresholds: { energy: 0, health: 0 },
    calendar: {
      policyVersion: 'provision-calendar',
      dayLengthMs: 86_400_000,
      phases: [{ phase: 'night', startFraction: 0 }],
      physiologicalDecay: { energyPerHour: 0, satietyPerHour: 0 },
    },
    tax: {
      policyVersion: 'provision-tax',
      source: 'test',
      neutralRate: 0.1,
      incomeTaxBrackets: [{ upToAmount: null, rate: 0.1 }],
      tradeTaxRate: 0,
    },
    seeDoctor: { healthRecoveryPerSecond: 1, maxHealth: 100 },
    educationSystem,
  };
  let world: WorldProjection = state;
  let n = 0;
  const events: WorldEvent[] = [];
  const total = () =>
    Object.values(world.agents).reduce((sum, a) => sum + a.balance, 0) +
    (world.treasury ?? 0) +
    Object.values(world.publicBudget?.serviceBalances ?? {}).reduce((sum, b) => sum + b, 0) +
    residentStudyEscrowBalance(world.residentStudy) +
    publicLaborEscrowBalance(world.publicLabor?.process);
  const commit = (list: readonly WorldEvent[]) => {
    for (const event of list) {
      world = applyWorldEvent(world, event);
      events.push(event);
      expect(total(), event.type).toBeCloseTo(world.moneySupply, 6);
    }
  };
  commit([
    createEventEnvelope({
      id: 'rest',
      simulationId: SIM,
      sequence: 1,
      occurredAt: 0,
      type: 'ResidentRestEnabled',
      payload: { policy: RESIDENT_REST_POLICY },
    }),
  ]);
  let publicLaborEnabled: WorldEvent | undefined;
  if (options.withPublicServices !== false && options.skipEnable !== true) {
    publicLaborEnabled = enablePublicLaborEvent({
      projection: world,
      policies,
      simulationId: SIM,
      requestId: `enable-labor-${++n}`,
      nextSequence: events.length + 1,
    });
    commit([publicLaborEnabled]);
  }
  if (options.withPublicServices !== false && options.skipEnable !== true)
    commit([
      enableResidentStudyEvent({
        projection: world,
        policies,
        requestId: `enable-study-${++n}`,
        simulationId: SIM,
        nextSequence: events.length + 1,
      }),
    ]);
  const act = (type: CoreCommandType, payload: unknown, actorId: string) => {
    const list = dispatchWorldCommand({
      projection: world,
      policies,
      nextSequence: events.length + 1,
      command: createCommandEnvelope({
        id: `cmd-${++n}`,
        simulationId: SIM,
        type,
        payload,
        issuedAt: world.clock.now,
        ...(actorId === 'system' ? { source: 'system' as const } : { actorId }),
      }),
    });
    commit(list);
    return list;
  };
  return {
    initial: state,
    policies,
    events,
    commit,
    act,
    provisioned: options.withProvision !== false,
    get w() {
      return world;
    },
    publicLaborEnabled,
    session(actorId: string) {
      return Object.values(world.publicLabor!.process.sessions).find((s) => s.actorId === actorId)!;
    },
    study(actorId: string) {
      return Object.values(world.residentStudy!.process.sessions).find(
        (s) => s.actorId === actorId,
      )!;
    },
    replay() {
      expect(events.reduce(applyWorldEvent, state)).toEqual(world);
    },
  };
}

function createPublicServicesStateFor(
  terms: {
    wagesPerHour: Readonly<Record<string, number>>;
    care: { feePerHour: number; publicShare: number; capacityPerHour: number };
  },
  options: Options,
) {
  const occupations = {
    occupations: [
      'Cleaner',
      'Nurse',
      'Teacher',
      'Doctor',
      'Principal',
      'Hospital Director',
      'CEO',
      'Waiter',
      'Cashier',
    ].map((name) => ({
      name,
      jobTier: 1,
      minResidentialTier: 1,
      educationFloor: 0,
      eligibilityShare: 1,
      baseWage: 30,
      wageRegime: 'static' as const,
      source: 'test town',
    })),
  };
  // `createPublicServicesState` needs the full town catalog; the fixture keeps the same one.
  return createPublicServicesState({
    at: 0,
    terms,
    occupations,
    ...(options.withProvision === false
      ? {}
      : {
          provision: provision({
            ...(options.educationPerStaff === undefined
              ? {}
              : { educationPerStaff: options.educationPerStaff }),
            ...(options.healthcarePerStaff === undefined
              ? {}
              : { healthcarePerStaff: options.healthcarePerStaff }),
            ...(options.treasuryBackstop === undefined
              ? {}
              : { treasuryBackstop: options.treasuryBackstop }),
          }),
        }),
  });
}

const rejected = (events: readonly WorldEvent[]) =>
  events.find((e) => e.type === 'ActionRejected')?.payload as { reason: string } | undefined;
const careEvent = (events: readonly WorldEvent[]) => {
  const event = events.find((e) => e.type === 'PublicCareCharged');
  if (event?.type !== 'PublicCareCharged') throw Error('no-care-event');
  return event;
};

test('A-T3: staffed care takes the patient share into the healthcare account until the staff cap, then falls back to the outside', () => {
  const t = fixture({ healthcareBalance: 100 });
  t.act('AgentWork', { occupationName: 'Nurse', laborSeconds: 3600 }, 'nurse');
  const treasury = t.w.treasury,
    supply = t.w.moneySupply;
  for (let i = 1; i <= 4; i++) {
    const events = t.act('AgentSeeDoctor', { durationSeconds: 3600 }, `patient-${i}`);
    expect(rejected(events)).toBeUndefined();
    const quote = careEvent(events).payload.quote;
    expect(quote.provider).toBe('public-staffed');
    expect(quote).toMatchObject({
      accountMicros: 0,
      treasuryMicros: 0,
      residentMicros: 10_000_000,
    });
  }
  expect(t.w.treasury).toBe(treasury);
  expect(t.w.publicBudget!.serviceBalances.healthcare).toBeCloseTo(140, 6);
  expect(t.w.moneySupply).toBeCloseTo(supply, 6);
  // The fifth admission is beyond perStaff × on-duty staff: an outside provider, as under v1.
  const fifth = careEvent(t.act('AgentSeeDoctor', { durationSeconds: 3600 }, 'patient-5'));
  expect(fifth.payload.quote.provider).toBeUndefined();
  expect(fifth.payload.quote).toMatchObject({
    accountMicros: 10_000_000,
    treasuryMicros: 0,
    residentMicros: 10_000_000,
  });
  expect(t.w.publicBudget!.serviceBalances.healthcare).toBeCloseTo(130, 6);
  expect(t.w.moneySupply).toBeCloseTo(supply - 20, 6);
  expect(t.w.treasury).toBe(treasury);
  t.replay();
});

test('A-T3: the hourly admissions cap is checked before the staff cap', () => {
  const t = fixture({ capacityPerHour: 1 });
  t.act('AgentWork', { occupationName: 'Nurse', laborSeconds: 3600 }, 'nurse');
  expect(rejected(t.act('AgentSeeDoctor', { durationSeconds: 3600 }, 'patient-1'))).toBeUndefined();
  expect(rejected(t.act('AgentSeeDoctor', { durationSeconds: 3600 }, 'patient-2'))?.reason).toBe(
    'public-care-capacity-full',
  );
});

test('A-T4: on-duty staff means an active session, the right occupation, at the post place, while present', () => {
  const t = fixture();
  expect(onDutyStaff(t.w, 'healthcare', 'clinic', 0)).toBe(0);
  t.act('AgentWork', { occupationName: 'Nurse', laborSeconds: 7200 }, 'nurse');
  expect(onDutyStaff(t.w, 'healthcare', 'clinic', 0)).toBe(1);
  expect(onDutyStaff(t.w, 'healthcare', undefined, 0)).toBe(1);
  expect(onDutyStaff(t.w, 'healthcare', 'clinic', 1)).toBe(1);
  const process = t.w.publicLabor!.process,
    id = process.activeByActor.nurse!,
    session = process.sessions[id]!;
  const variant = (patch: Partial<typeof session>, agentLocation = 'clinic') => ({
    ...t.w,
    agents: {
      ...t.w.agents,
      nurse: { ...t.w.agents.nurse!, locationId: asLocationId(agentLocation) },
    },
    publicLabor: {
      ...t.w.publicLabor!,
      process: { ...process, sessions: { ...process.sessions, [id]: { ...session, ...patch } } },
    },
  });
  // Ended, not yet started, other service, away from the post, and a non-post occupation.
  expect(
    onDutyStaff(
      variant({ status: 'interrupted', endReason: 'participant-left' }),
      'healthcare',
      'clinic',
      0,
    ),
  ).toBe(0);
  expect(onDutyStaff(variant({ startedAt: 1 }), 'healthcare', 'clinic', 0)).toBe(0);
  expect(
    onDutyStaff(
      variant({ terms: { ...session.terms, service: 'education' } }),
      'healthcare',
      'clinic',
      0,
    ),
  ).toBe(0);
  expect(onDutyStaff(variant({}, 'workshop'), 'healthcare', 'clinic', 0)).toBe(0);
  expect(
    onDutyStaff(
      variant({ terms: { ...session.terms, occupation: 'Cleaner' } }),
      'healthcare',
      'clinic',
      0,
    ),
  ).toBe(0);
});

test('A-T5: a staffed course is free while compulsory, full tuition into education otherwise, refunded on interruption', () => {
  const t = fixture({ educationBalance: 0 });
  t.act('AgentWork', { occupationName: 'Teacher', laborSeconds: 7200 }, 'teacher');
  const free = t.act(
    'AgentStudy',
    { durationSeconds: 3600, educationRatePerSecond: 999 },
    'student-a',
  );
  expect(rejected(free)).toBeUndefined();
  expect(t.study('student-a').terms.provider).toBe('public-staffed');
  expect(t.study('student-a').terms.allocation.residentMicros).toBe(0);
  expect(t.w.agents['student-a']!.balance).toBe(200);
  const paid = t.act(
    'AgentStudy',
    { durationSeconds: 3600, educationRatePerSecond: 999 },
    'student-b',
  );
  expect(rejected(paid)).toBeUndefined();
  expect(t.study('student-b').terms.provider).toBe('public-staffed');
  expect(t.study('student-b').terms.allocation.residentMicros).toBe(25_000_000);
  expect(t.w.agents['student-b']!.balance).toBeCloseTo(175, 6);
  expect(residentStudyEscrowBalance(t.w.residentStudy)).toBeCloseTo(25, 6);
  const revenueBefore = t.w.publicServices!.provision!.revenue.education;
  t.act('AdvanceSimulationTime', { deltaMs: 1_800_000 }, 'system');
  expect(t.w.publicServices!.provision!.revenue.education).toBeCloseTo(revenueBefore + 12.5, 6);
  const { id, revision } = t.study('student-b');
  t.act('AgentStopStudy', { id, expectedRevision: revision }, 'student-b');
  expect(t.w.agents['student-b']!.balance).toBeCloseTo(187.5, 6);
  expect(residentStudyEscrowBalance(t.w.residentStudy)).toBe(0);
  t.replay();
});

test('A-T5: staffed courses are capped at perStaff times on-duty teachers; beyond it the v1 path is used', () => {
  const t = fixture({ educationPerStaff: 1 });
  t.act('AgentWork', { occupationName: 'Teacher', laborSeconds: 7200 }, 'teacher');
  expect(
    rejected(
      t.act('AgentStudy', { durationSeconds: 3600, educationRatePerSecond: 999 }, 'student-b'),
    ),
  ).toBeUndefined();
  expect(t.study('student-b').terms.provider).toBe('public-staffed');
  expect(
    rejected(
      t.act('AgentStudy', { durationSeconds: 3600, educationRatePerSecond: 999 }, 'student-a'),
    ),
  ).toBeUndefined();
  expect(t.study('student-a').terms.provider).toBeUndefined();
  // public-service-provision-v1: one staffed course and one bought outside, counted as they start.
  expect(t.w.publicServices!.provision!.served.education).toEqual({ staffed: 1, external: 1 });
  t.replay();
});

test('A-T5: a course with nobody on duty is served from outside, and says so', () => {
  const t = fixture();
  expect(
    rejected(
      t.act('AgentStudy', { durationSeconds: 3600, educationRatePerSecond: 999 }, 'student-a'),
    ),
  ).toBeUndefined();
  expect(t.study('student-a').terms.provider).toBeUndefined();
  expect(t.w.publicServices!.provision!.served.education).toEqual({ staffed: 0, external: 1 });
  t.replay();
});

test('A-T6: only service posts do public work, the service account pays first, lapsed pay never ends the session, the treasury is not drained', () => {
  const t = fixture({ healthcareBalance: 0 });
  const nonPost = rejected(
    t.act('AgentWork', { occupationName: 'Cleaner', laborSeconds: 3600 }, 'cleaner'),
  );
  expect(nonPost?.reason).toContain('public-labor-requires-service-post');
  expect(nonPost?.reason).toContain('education: Principal, Teacher');
  expect(nonPost?.reason).toContain('healthcare: Doctor, Hospital Director, Nurse');
  expect(
    rejected(t.act('AgentWork', { occupationName: 'Nurse', laborSeconds: 3600 }, 'nurse-away'))
      ?.reason,
  ).toContain('actual-public-workplace-required:clinic');
  // Nothing in the account: starting is allowed.
  const started = t.act('AgentWork', { occupationName: 'Nurse', laborSeconds: 7200 }, 'nurse');
  expect(rejected(started)).toBeUndefined();
  const treasury = t.w.treasury;
  t.act('AdvanceSimulationTime', { deltaMs: 3_600_000 }, 'system');
  expect(t.session('nurse')).toMatchObject({ status: 'active', paidMicros: 0 });
  expect(t.session('nurse').lapsedMicros).toBeGreaterThan(0);
  expect(t.w.treasury).toBe(treasury);
  t.replay();
});

test('A-T6: the service account pays gross before the treasury backstop, and the tax split sums to zero', () => {
  const funded = fixture({ healthcareBalance: 100 });
  funded.act('AgentWork', { occupationName: 'Nurse', laborSeconds: 7200 }, 'nurse');
  const before = funded.w.publicBudget!.serviceBalances.healthcare!;
  const treasury = funded.w.treasury!;
  const settled = funded.act('AdvanceSimulationTime', { deltaMs: 3_600_000 }, 'system');
  const committed = settled.filter((e) => e.type === 'PublicLaborCommitted').at(-1)!;
  if (committed.type !== 'PublicLaborCommitted') throw Error('no-labor-event');
  const entries = committed.payload.transactions.flatMap((transaction) => transaction.entries);
  expect(entries.reduce((sum, entry) => sum + entry.amount, 0)).toBeCloseTo(0, 9);
  expect(funded.w.publicBudget!.serviceBalances.healthcare).toBeCloseTo(before - 30, 6);
  expect(funded.w.treasury).toBeCloseTo(treasury + 3, 6);
  expect(funded.w.agents.nurse!.balance).toBeCloseTo(227, 6);
  expect(funded.session('nurse').paidFromAccountMicros).toBe(30_000_000);

  const backstopped = fixture({ healthcareBalance: 0, treasuryBackstop: true });
  backstopped.act('AgentWork', { occupationName: 'Nurse', laborSeconds: 7200 }, 'nurse');
  const treasuryBefore = backstopped.w.treasury!;
  backstopped.act('AdvanceSimulationTime', { deltaMs: 3_600_000 }, 'system');
  expect(backstopped.w.treasury).toBeCloseTo(treasuryBefore - 27, 6);
  expect(backstopped.w.agents.nurse!.balance).toBeCloseTo(227, 6);
  expect(backstopped.session('nurse').paidFromAccountMicros).toBe(0);
});

test('A-T6: with no backstop a full day of unpayable work leaves the treasury exactly where it was', () => {
  const t = fixture({ healthcareBalance: 0 });
  t.act('AgentWork', { occupationName: 'Nurse', laborSeconds: 86_400 }, 'nurse');
  const treasury = t.w.treasury;
  t.act('AdvanceSimulationTime', { deltaMs: 86_400_000 }, 'system');
  expect(t.w.treasury).toBe(treasury);
  expect(t.session('nurse')).toMatchObject({ status: 'completed', paidMicros: 0 });
  expect(t.session('nurse').lapsedMicros).toBe(720_000_000);
  t.replay();
});

test('A-T7: v4 accepts the service places and rejects work places; v2/v3 keep their old work-affinity rule', () => {
  const t = fixture();
  const payload = t.publicLaborEnabled;
  if (payload?.type !== 'PublicLaborEnabled') throw Error('no-labor-enablement');
  expect(() => assertPublicLaborConfiguration(t.w, payload.payload)).not.toThrow();
  const config = payload.payload;
  expect(config.policy.version).toBe('resident-public-labor-v4');
  expect(servicePostLocations(t.w, 'education')).toEqual(['school']);
  expect(servicePostLocations(t.w, 'healthcare')).toEqual(['clinic']);
  expect(() =>
    assertPublicLaborConfiguration(t.w, {
      ...config,
      posts: config.posts!.map((post, i) =>
        i === 0 ? { ...post, locationIds: ['workshop'] } : post,
      ),
    }),
  ).toThrow('invalid-public-labor-configuration');
  expect(() => assertPublicLaborConfiguration(t.w, { ...config, locationIds: ['clinic'] })).toThrow(
    'invalid-public-labor-configuration',
  );

  for (const withServices of [false, true]) {
    const plain = fixture({
      withPublicServices: withServices,
      withProvision: false,
      skipEnable: true,
    });
    const enable = enablePublicLaborEvent({
      projection: plain.w,
      policies: plain.policies,
      simulationId: SIM,
      requestId: 'plain-enable',
      nextSequence: 1,
    });
    if (enable.type !== 'PublicLaborEnabled') throw Error('no-enablement');
    expect(enable.payload.policy.version).toBe(
      withServices ? 'resident-public-labor-v3' : 'resident-public-labor-v2',
    );
    expect(enable.payload.locationIds).toEqual(['workshop']);
    expect(enable.payload.posts).toBeUndefined();
    expect(() => assertPublicLaborConfiguration(plain.w, enable.payload)).not.toThrow();
    expect(() =>
      assertPublicLaborConfiguration(plain.w, {
        ...enable.payload,
        locationIds: ['school'],
      }),
    ).toThrow('invalid-public-labor-configuration');
  }
});

test('A-T8: >200 scripted steps of care, courses, work and time conserve circulating money', () => {
  const t = fixture({ healthcareBalance: 100, educationBalance: 100 });
  let seed = 17;
  const next = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed;
  };
  const patients = [1, 2, 3, 4, 5].map((i) => `patient-${i}`);
  const started = new Set<string>();
  for (let step = 0; step < 220; step++) {
    const choose = next() % 7;
    if (choose === 0)
      t.act('AgentSeeDoctor', { durationSeconds: 60 }, patients[next() % patients.length]!);
    else if (choose === 1)
      t.act(
        'AgentStudy',
        { durationSeconds: 600, educationRatePerSecond: 999 },
        next() % 2 === 0 ? 'student-a' : 'student-b',
      );
    else if (choose === 2 && t.study('student-a')) {
      const s = t.study('student-a');
      if (s.status === 'active')
        t.act('AgentStopStudy', { id: s.id, expectedRevision: s.revision }, 'student-a');
    } else if (choose === 3)
      t.act(
        'AgentWork',
        { occupationName: next() % 2 === 0 ? 'Nurse' : 'Teacher', laborSeconds: 1200 },
        next() % 2 === 0 ? 'nurse' : 'teacher',
      );
    else if (choose === 4 && started.size < 2) {
      const id = next() % 2 === 0 ? 'nurse' : 'teacher';
      if (t.w.publicLabor!.process.activeByActor[id]) {
        const s = t.session(id);
        t.act('AgentStopWork', { id: s.id, expectedRevision: s.revision }, id);
        started.delete(id);
      } else started.add(id);
    } else t.act('AdvanceSimulationTime', { deltaMs: 60_000 }, 'system');
    expect(t.w.moneySupply).toBeCloseTo(
      Object.values(t.w.agents).reduce((sum, a) => sum + a.balance, 0) +
        (t.w.treasury ?? 0) +
        Object.values(t.w.publicBudget?.serviceBalances ?? {}).reduce((sum, b) => sum + b, 0) +
        residentStudyEscrowBalance(t.w.residentStudy),
      6,
    );
  }
  t.replay();
});

test('A-T9: the same commands replay to the same depth and session insertion order does not matter', () => {
  const run = () => {
    const t = fixture({ healthcareBalance: 100 });
    t.act('AgentWork', { occupationName: 'Nurse', laborSeconds: 3600 }, 'nurse');
    t.act('AgentSeeDoctor', { durationSeconds: 600 }, 'patient-1');
    t.act('AdvanceSimulationTime', { deltaMs: 60_000 }, 'system');
    return t;
  };
  const once = run(),
    twice = run();
  expect(twice.w).toEqual(once.w);
  expect(once.events.reduce(applyWorldEvent, once.initial)).toEqual(once.w);
  const process = once.w.publicLabor!.process;
  const reordered = {
    ...once.w,
    publicLabor: {
      ...once.w.publicLabor!,
      process: {
        ...process,
        sessions: Object.fromEntries(Object.entries(process.sessions).reverse()),
      },
    },
  };
  expect(onDutyStaff(reordered, 'healthcare', 'clinic', 0)).toBe(
    onDutyStaff(once.w, 'healthcare', 'clinic', 0),
  );
  const quoteA = decideWorldPublicCare(once.w, 'patient-2', 600);
  const quoteB = decideWorldPublicCare(reordered, 'patient-2', 600);
  expect(quoteB).toEqual(quoteA);
});

test('A-T10: the whole loop works in the one-district layout (one school, one clinic, no areas)', () => {
  const t = fixture({ healthcareBalance: 100 });
  expect(t.initial.areas).toBeUndefined();
  expect(Object.values(t.initial.locations).filter((l) => l.kind === 'education')).toHaveLength(1);
  expect(Object.values(t.initial.locations).filter((l) => l.kind === 'healthcare')).toHaveLength(1);
  t.act('AgentWork', { occupationName: 'Nurse', laborSeconds: 7200 }, 'nurse');
  t.act('AgentWork', { occupationName: 'Teacher', laborSeconds: 7200 }, 'teacher');
  const care = t.act('AgentSeeDoctor', { durationSeconds: 3600 }, 'patient-1');
  expect(rejected(care)).toBeUndefined();
  expect(careEvent(care).payload.quote.provider).toBe('public-staffed');
  expect(
    rejected(
      t.act('AgentStudy', { durationSeconds: 3600, educationRatePerSecond: 999 }, 'student-b'),
    ),
  ).toBeUndefined();
  expect(t.study('student-b').terms.provider).toBe('public-staffed');
  expect(
    rejected(t.act('AgentWork', { occupationName: 'Nurse', laborSeconds: 3600 }, 'nurse-away')),
  ).toBeDefined();
});

test('P1-10: v4 replay re-checks the post and the real treasury backstop', () => {
  const t = fixture({ healthcareBalance: 0, treasuryBackstop: false });
  const startEvents = dispatchWorldCommand({
    projection: t.w,
    policies: t.policies,
    nextSequence: t.events.length + 1,
    command: createCommandEnvelope({
      id: 'p1-10-start',
      simulationId: SIM,
      type: 'AgentWork',
      actorId: 'nurse',
      payload: { occupationName: 'Nurse', laborSeconds: 7200 },
      issuedAt: t.w.clock.now,
    }),
  });
  const started = startEvents.find((e) => e.type === 'PublicLaborCommitted')!;
  if (started.type !== 'PublicLaborCommitted') throw Error('no start');
  const wrongPost = {
    ...started,
    payload: {
      ...started.payload,
      events: started.payload.events.map((event, index) =>
        index === 0
          ? {
              ...event,
              session: {
                ...event.session,
                terms: { ...event.session.terms, service: 'education' as const },
              },
            }
          : event,
      ),
    },
  };
  expect(() => applyWorldEvent(t.w, wrongPost)).toThrow('public-labor-start-source-mismatch');

  t.commit(startEvents);
  const beforeSettle = t.w;
  const settleEvents = t.act('AdvanceSimulationTime', { deltaMs: 3_600_000 }, 'system');
  const real = settleEvents.filter((e) => e.type === 'PublicLaborCommitted').at(-1)!;
  if (real.type !== 'PublicLaborCommitted') throw Error('no settlement');
  const forgedEvent = real.payload.events.at(-1)!;
  const forged = {
    ...real,
    payload: {
      ...real.payload,
      events: [
        ...real.payload.events.slice(0, -1),
        {
          ...forgedEvent,
          session: {
            ...forgedEvent.session,
            paidMicros: 30_000_000,
            lapsedMicros: 0,
            paidFromAccountMicros: 0,
          },
        },
      ],
      transactions: [
        createMoneyTransfer({
          transactionId: `${real.id}:0:earned-net`,
          reason: 'public-labor-earned-net',
          from: economicAccount('treasury', 'public-treasury'),
          to: economicAccount('agent', 'nurse'),
          amount: 30,
        }),
      ],
    },
  };
  let beforeForged = beforeSettle;
  const index = settleEvents.indexOf(real);
  for (const event of settleEvents.slice(0, index))
    beforeForged = applyWorldEvent(beforeForged, event);
  // Whatever check fires first, a treasury-paid claim under treasuryBackstop=false is rejected
  // before any money moves (the dedicated service-account proof covers the same fabricated state).
  expect(() => applyWorldEvent(beforeForged, forged)).toThrow();
});
