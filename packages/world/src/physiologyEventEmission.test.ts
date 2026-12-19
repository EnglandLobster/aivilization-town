import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { V0_OCCUPATIONS } from '@aivilization/content';
import { buildLossFact } from '@aivilization/materials';
import { emptyEnvironmentFieldLedger, type EnvironmentFieldLaw } from '@aivilization/premises';
import {
  asAgentId,
  asLocationId,
  createCommandEnvelope,
  createEventEnvelope,
  type CoreCommandType,
} from '@aivilization/sim-core';
import { INJURY_HEALTH_MAX, RESIDENT_REST_POLICY } from '@aivilization/society';
import {
  applyWorldEvent,
  createWorldProjection,
  dispatchWorldCommand,
  enablePublicLaborEvent,
  environmentExposureFact,
  isPassiveResidentTimeEvent,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
} from './index';

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

const fieldLaw: EnvironmentFieldLaw = {
  version: 'environment-field-v1',
  readings: [
    {
      locationId: 'law',
      kind: 'waste-pile',
      reading: 0,
      ceiling: 12,
      decayPerDay: 0.4,
      at: 0,
    },
    {
      locationId: 'law',
      kind: 'pollution',
      reading: 0,
      ceiling: 10,
      decayPerDay: 0.3,
      at: 0,
    },
  ],
  doseResponses: [
    { fieldKind: 'waste-pile', threshold: 1, maxEffect: 0.5, diffusion: 'none' },
    { fieldKind: 'pollution', threshold: 2, maxEffect: 0.4, diffusion: 'none' },
  ],
};

function makeExposureProjection(): WorldProjection {
  const base = createWorldProjection({
    agents: [
      {
        agentId: asAgentId('alice'),
        balance: 0,
        inventory: {},
        job: 'Cleaner',
        residentialTier: 1,
        educationScore: 100,
        locationId: asLocationId('clinic'),
        physiology: { energy: 80, satiety: 70, health: 100 },
      },
    ],
    locations: [
      {
        locationId: asLocationId('clinic'),
        name: 'Clinic',
        kind: 'healthcare',
        activityAffinities: ['health'],
        capacity: 10,
      },
    ],
    treasury: 0,
    moneySupply: 0,
    clock: { now: 86_400_000, tickDurationMs: 1000 },
  });
  const fields = {
    ...emptyEnvironmentFieldLedger(fieldLaw),
    entries: {
      'clinic\u0000waste-pile': {
        locationId: 'clinic',
        kind: 'waste-pile' as const,
        reading: 12,
        at: 86_400_000,
        lastSettledAt: 86_400_000,
      },
    },
  };
  return {
    ...base,
    premises: {
      environmentFields: fields,
    } as unknown as NonNullable<WorldProjection['premises']>,
  };
}

test('EnvironmentExposureRecorded: new paired PhysiologyChanged matches legacy apply without double deduction', () => {
  const base = makeExposureProjection();
  const exposure = environmentExposureFact(base, {
    residentId: 'alice',
    locationId: 'clinic',
    kind: 'waste-pile',
    at: 86_400_000,
    dwellMs: 8 * 3_600_000,
  });
  expect(exposure.healthDelta).toBeGreaterThan(0);

  const legacyEvent = createEventEnvelope({
    id: 'legacy-exposure',
    simulationId: 'sim',
    sequence: 1,
    occurredAt: 86_400_000,
    type: 'EnvironmentExposureRecorded',
    payload: exposure,
  });
  const legacyAfter = applyWorldEvent(base, legacyEvent);
  expect(legacyAfter.agents.alice!.physiology.health).toBeCloseTo(100 - exposure.healthDelta, 10);

  const pairedExposure = createEventEnvelope({
    id: 'paired-exposure',
    simulationId: 'sim',
    sequence: 1,
    occurredAt: 86_400_000,
    type: 'EnvironmentExposureRecorded',
    payload: { ...exposure, physiologyEventEmitted: true as const },
  });
  const afterExposureOnly = applyWorldEvent(base, pairedExposure);
  // Paired flag prevents uApplier from mutating health directly.
  expect(afterExposureOnly.agents.alice!.physiology.health).toBe(100);
  // Optional marker must not leak into the domain ledger.
  const ledgerEntry = afterExposureOnly.premises?.environmentFields?.exposures.at(-1);
  expect(ledgerEntry).toBeDefined();
  expect(Object.hasOwn(ledgerEntry!, 'physiologyEventEmitted')).toBe(false);

  const physiologyEvent = createEventEnvelope({
    id: 'paired-exposure-physiology',
    simulationId: 'sim',
    sequence: 2,
    occurredAt: 86_400_000,
    type: 'PhysiologyChanged',
    payload: {
      agentId: asAgentId('alice'),
      previous: base.agents.alice!.physiology,
      next: {
        ...base.agents.alice!.physiology,
        health: Math.max(0, 100 - exposure.healthDelta),
      },
      reason: 'environment-exposure:waste-pile',
    },
  });
  const pairedAfter = applyWorldEvent(afterExposureOnly, physiologyEvent);
  const replayed = [pairedExposure, physiologyEvent].reduce(applyWorldEvent, base);

  expect(pairedAfter.agents.alice!.physiology).toEqual(legacyAfter.agents.alice!.physiology);
  expect(digest(replayed)).toBe(digest(pairedAfter));
  expect(digest(pairedAfter.agents.alice!.physiology)).toBe(
    digest(legacyAfter.agents.alice!.physiology),
  );
});

test('PublicLaborCommitted: fatigue emits paired PhysiologyChanged, stays non-passive, and matches legacy replay', () => {
  const policies: WorldCommandPolicies = {
    satietyRecoveryByCommodity: {},
    maxSatiety: 100,
    wageCalculator: () => 10_100,
    occupations: V0_OCCUPATIONS,
    laborPay: { version: 'labor-proportional-pay-v1', referenceSeconds: 3600 },
    laborCost: { energyCostPerHour: 20, satietyCostPerHour: 5 },
    criticalThresholds: { energy: 0, health: 0 },
    calendar: {
      policyVersion: 'public-work-calendar',
      dayLengthMs: 86_400_000,
      phases: [{ phase: 'night', startFraction: 0 }],
      physiologicalDecay: { energyPerHour: 2, satietyPerHour: 3 },
    },
    sleepDeprivation: {
      energyThreshold: 30,
      healthDecayPerSecond: 1 / 3600,
      minHealth: 0,
    },
    tax: {
      policyVersion: 'public-work-tax',
      source: 'test',
      neutralRate: 0.1,
      incomeTaxBrackets: [{ upToAmount: null, rate: 0.1 }],
      tradeTaxRate: 0,
    },
  };
  const initial = createWorldProjection({
    agents: [
      {
        agentId: asAgentId('alice'),
        balance: 0,
        inventory: {},
        job: 'Cleaner',
        residentialTier: 1,
        educationScore: 100,
        locationId: asLocationId('place'),
        physiology: { energy: 25, satiety: 100, health: 100 },
      },
    ],
    locations: [
      {
        locationId: asLocationId('place'),
        name: 'Initial workplace',
        kind: 'production',
        activityAffinities: ['work'],
        capacity: 10,
      },
    ],
    treasury: 20_000,
    moneySupply: 20_000,
  });

  let w = initial;
  let seq = 0;
  const events: WorldEvent[] = [];
  const commit = (batch: readonly WorldEvent[]) => {
    for (const ev of batch) w = applyWorldEvent(w, ev);
    events.push(...batch);
    seq += batch.length;
  };
  const run = <T extends CoreCommandType>(
    type: T,
    payload: unknown,
    actor: 'alice' | 'system' = 'alice',
  ) => {
    const batch = dispatchWorldCommand({
      projection: w,
      command: createCommandEnvelope({
        id: `cmd-${seq}`,
        simulationId: 'sim',
        issuedAt: w.clock.now,
        ...(actor === 'system' ? { source: 'system' as const } : { actorId: asAgentId(actor) }),
        type,
        payload,
      }),
      policies,
      nextSequence: seq + 1,
    });
    expect(
      batch.some((e) => e.type === 'ActionRejected'),
      JSON.stringify(batch),
    ).toBe(false);
    commit(batch);
  };

  commit([
    createEventEnvelope({
      id: 'rest',
      simulationId: 'sim',
      sequence: ++seq,
      occurredAt: 0,
      type: 'ResidentRestEnabled',
      payload: { policy: RESIDENT_REST_POLICY },
    }),
  ]);
  commit([
    enablePublicLaborEvent({
      projection: w,
      simulationId: 'sim',
      requestId: 'en',
      nextSequence: seq + 1,
      policies,
    }),
  ]);
  run('AgentWork', { occupationName: 'Cleaner', laborSeconds: 3600 });

  const startEvents = events.length;
  run('AdvanceSimulationTime', { deltaMs: 3_600_000 }, 'system');
  const stepEvents = events.slice(startEvents);
  const laborIdx = stepEvents.findIndex((e) => e.type === 'PublicLaborCommitted');
  expect(laborIdx).toBeGreaterThanOrEqual(0);
  const laborEvent = stepEvents[laborIdx]!;
  const physEvent = stepEvents[laborIdx + 1];
  expect(laborEvent.type).toBe('PublicLaborCommitted');
  if (laborEvent.type !== 'PublicLaborCommitted') throw new Error('expected PublicLaborCommitted');
  expect(laborEvent.payload.physiologyEventEmitted).toBe(true);
  expect(isPassiveResidentTimeEvent(laborEvent)).toBe(false);
  expect(physEvent?.type).toBe('PhysiologyChanged');
  if (physEvent?.type !== 'PhysiologyChanged') throw new Error('expected PhysiologyChanged');
  expect(physEvent.payload.reason).toBe('public-labor-fatigue');
  expect(physEvent.payload.next.health).toBeLessThan(physEvent.payload.previous.health);
  expect(physEvent.payload.next).toEqual(laborEvent.payload.body!.after);

  // Replay exact committed stream.
  const replayed = events.reduce(applyWorldEvent, initial);
  expect(digest(replayed)).toBe(digest(w));

  // Verify legacy PublicLaborCommitted (without physiologyEventEmitted) applies identically.
  const beforeLabor = events.slice(0, startEvents + laborIdx).reduce(applyWorldEvent, initial);
  const { physiologyEventEmitted, ...legacyPayload } = laborEvent.payload;
  void physiologyEventEmitted;
  const legacyLabor = { ...laborEvent, payload: legacyPayload } as WorldEvent;
  expect(isPassiveResidentTimeEvent(legacyLabor)).toBe(true);
  const legacyAfter = applyWorldEvent(beforeLabor, legacyLabor);
  const pairedAfter = applyWorldEvent(applyWorldEvent(beforeLabor, laborEvent), physEvent);
  expect(legacyAfter.agents.alice!.physiology).toEqual(pairedAfter.agents.alice!.physiology);
});

test('PublicLaborCommitted: non-fatigue interval emits no extra PhysiologyChanged and remains passive', () => {
  const policies: WorldCommandPolicies = {
    satietyRecoveryByCommodity: {},
    maxSatiety: 100,
    wageCalculator: () => 10_100,
    occupations: V0_OCCUPATIONS,
    laborPay: { version: 'labor-proportional-pay-v1', referenceSeconds: 3600 },
    laborCost: { energyCostPerHour: 10, satietyCostPerHour: 5 },
    criticalThresholds: { energy: 0, health: 0 },
    calendar: {
      policyVersion: 'public-work-calendar',
      dayLengthMs: 86_400_000,
      phases: [{ phase: 'night', startFraction: 0 }],
      physiologicalDecay: { energyPerHour: 2, satietyPerHour: 3 },
    },
    tax: {
      policyVersion: 'public-work-tax',
      source: 'test',
      neutralRate: 0.1,
      incomeTaxBrackets: [{ upToAmount: null, rate: 0.1 }],
      tradeTaxRate: 0,
    },
  };
  const initial = createWorldProjection({
    agents: [
      {
        agentId: asAgentId('alice'),
        balance: 0,
        inventory: {},
        job: 'Cleaner',
        residentialTier: 1,
        educationScore: 100,
        locationId: asLocationId('place'),
        physiology: { energy: 100, satiety: 100, health: 100 },
      },
    ],
    locations: [
      {
        locationId: asLocationId('place'),
        name: 'Initial workplace',
        kind: 'production',
        activityAffinities: ['work'],
        capacity: 10,
      },
    ],
    treasury: 20_000,
    moneySupply: 20_000,
  });
  let w = initial;
  let seq = 0;
  const commit = (batch: readonly WorldEvent[]) => {
    for (const ev of batch) w = applyWorldEvent(w, ev);
    seq += batch.length;
  };
  commit([
    createEventEnvelope({
      id: 'rest',
      simulationId: 'sim',
      sequence: ++seq,
      occurredAt: 0,
      type: 'ResidentRestEnabled',
      payload: { policy: RESIDENT_REST_POLICY },
    }),
  ]);
  commit([
    enablePublicLaborEvent({
      projection: w,
      simulationId: 'sim',
      requestId: 'en',
      nextSequence: seq + 1,
      policies,
    }),
  ]);
  commit(
    dispatchWorldCommand({
      projection: w,
      command: createCommandEnvelope({
        id: 'start',
        simulationId: 'sim',
        issuedAt: 0,
        actorId: asAgentId('alice'),
        type: 'AgentWork',
        payload: { occupationName: 'Cleaner', laborSeconds: 3600 },
      }),
      policies,
      nextSequence: seq + 1,
    }),
  );
  const step = dispatchWorldCommand({
    projection: w,
    command: createCommandEnvelope({
      id: 'adv',
      simulationId: 'sim',
      issuedAt: 0,
      source: 'system' as const,
      type: 'AdvanceSimulationTime',
      payload: { deltaMs: 3_600_000 },
    }),
    policies,
    nextSequence: seq + 1,
  });
  const laborEvent = step.find((e) => e.type === 'PublicLaborCommitted');
  expect(laborEvent?.type).toBe('PublicLaborCommitted');
  if (laborEvent?.type !== 'PublicLaborCommitted') throw new Error('expected PublicLaborCommitted');
  expect(laborEvent.payload.physiologyEventEmitted).toBeUndefined();
  expect(isPassiveResidentTimeEvent(laborEvent)).toBe(true);
  expect(
    step.some((e) => e.type === 'PhysiologyChanged' && e.payload.reason === 'public-labor-fatigue'),
  ).toBe(false);
});

test('LossRecorded: paired PhysiologyChanged applies injury health loss once and keeps legacy replay', () => {
  const base = createWorldProjection({
    agents: [
      {
        agentId: asAgentId('alice'),
        balance: 0,
        inventory: {},
        job: 'Cleaner',
        residentialTier: 1,
        educationScore: 100,
        locationId: asLocationId('place'),
        physiology: { energy: 100, satiety: 100, health: 90 },
      },
    ],
    locations: [
      {
        locationId: asLocationId('place'),
        name: 'Shop',
        kind: 'production',
        activityAffinities: ['work'],
        capacity: 10,
      },
    ],
    treasury: 0,
    moneySupply: 0,
    clock: { now: 86_400_000, tickDurationMs: 1000 },
  });
  const loss = buildLossFact(
    {
      version: 'loss-facts-v1',
      replacementPriceByCommodity: {},
      ashCommodity: 'ash',
      scrapCommodity: 'scrap',
    },
    {
      lossId: 'loss-injury-1',
      cause: 'work-injury',
      subjectId: 'alice',
      at: 86_400_000,
      injuries: [
        { residentId: 'alice', severity: 'moderate', healthLost: 0.2, replacementValue: 10_000 },
      ],
    },
  );
  const expectedHealth = 90 - 0.2 * INJURY_HEALTH_MAX;

  const legacyLoss = createEventEnvelope({
    id: 'loss-legacy',
    simulationId: 'sim',
    sequence: 1,
    occurredAt: 86_400_000,
    type: 'LossRecorded',
    payload: { loss },
  });
  const legacyAfter = applyWorldEvent(base, legacyLoss);
  expect(legacyAfter.agents.alice!.physiology.health).toBeCloseTo(expectedHealth, 10);

  const pairedLoss = createEventEnvelope({
    id: 'loss-paired',
    simulationId: 'sim',
    sequence: 1,
    occurredAt: 86_400_000,
    type: 'LossRecorded',
    payload: { loss, physiologyEventEmitted: true as const },
  });
  const afterLossOnly = applyWorldEvent(base, pairedLoss);
  expect(afterLossOnly.agents.alice!.physiology.health).toBe(90);

  const phys = createEventEnvelope({
    id: 'loss-paired-phys',
    simulationId: 'sim',
    sequence: 2,
    occurredAt: 86_400_000,
    type: 'PhysiologyChanged',
    payload: {
      agentId: asAgentId('alice'),
      previous: base.agents.alice!.physiology,
      next: { ...base.agents.alice!.physiology, health: expectedHealth },
      reason: 'work-injury',
    },
  });
  const pairedAfter = applyWorldEvent(afterLossOnly, phys);
  expect(pairedAfter.agents.alice!.physiology).toEqual(legacyAfter.agents.alice!.physiology);
});
