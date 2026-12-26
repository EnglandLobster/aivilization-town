import { asAgentId, asLocationId, createCommandEnvelope } from '@aivilization/sim-core';
import { foundTraffic } from '@aivilization/traffic';
import { writeTraffic } from './traffic';
import { V0_OCCUPATIONS } from '@aivilization/content';
import type { EducationSystemPolicy, ResidentialPhysiologyCapPolicy } from '@aivilization/society';
import { describe, expect, test } from 'vitest';
import {
  applyWorldEvent,
  createWorldProjection,
  dispatchWorldCommand,
  handleAgentEatCommand,
  handleAgentApplyJobCommand,
  handleAgentMoveToCommand,
  handleAgentSeeDoctorCommand,
  handleAgentUpgradeResidentialTierCommand,
  handleAgentGiveResourceCommand,
  handleAdvanceSimulationTimeCommand,
  type WorldAgentStateInput,
  type WorldProjection,
} from './index';

/** A command in the test simulation `sim-1`, issued by `agent-1` unless another actor is named. */
const command = <TType extends string, TPayload>(
  id: string,
  type: TType,
  issuedAt: number,
  payload: TPayload,
  actorId = 'agent-1',
) => createCommandEnvelope({ id, simulationId: 'sim-1', actorId, type, payload, issuedAt });

/** A resident with the common defaults; each test states only what differs. */
const agentState = (
  id: string,
  overrides: Partial<WorldAgentStateInput> = {},
): WorldAgentStateInput => ({
  agentId: asAgentId(id),
  physiology: { energy: 100, satiety: 80, health: 100 },
  educationScore: 0,
  balance: 0,
  residentialTier: 1,
  job: null,
  inventory: {},
  ...overrides,
});

const residentialPhysiologyCaps: ResidentialPhysiologyCapPolicy = {
  caps: [
    { residentialTier: 1, maxEnergy: 80, maxSatiety: 70, maxHealth: 90 },
    { residentialTier: 2, maxEnergy: 120, maxSatiety: 90, maxHealth: 110 },
  ],
};

describe('agent action command handlers', () => {
  test('AgentEat consumes inventory, restores satiety, and records STM', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('agent-1', {
          physiology: { energy: 100, satiety: 40, health: 100 },
          educationScore: 10,
          balance: 50,
          job: 'Cleaner',
          inventory: { Bread: 2 },
        }),
      ],
    });

    const events = handleAgentEatCommand({
      command: command('command-eat', 'AgentEat', 10, { commodityName: 'Bread', quantity: 1 }),
      projection,
      satietyRecoveryByCommodity: { Bread: 15 },
      maxSatiety: 100,
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'InventoryChanged',
      'PhysiologyChanged',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[1]?.payload).toMatchObject({
      agentId: 'agent-1',
      next: { energy: 100, satiety: 55, health: 100 },
      reason: 'eat',
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents['agent-1']?.inventory).toEqual({ Bread: 1 });
    expect(updated.memoryRecords[0]?.status).toBe('succeeded');
  });

  test('AgentEat caps satiety recovery by residential tier when configured', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('agent-1', {
          physiology: { energy: 100, satiety: 60, health: 100 },
          educationScore: 10,
          balance: 50,
          residentialTier: 2,
          job: 'Cleaner',
          inventory: { Bread: 3 },
        }),
      ],
    });

    const events = handleAgentEatCommand({
      command: command('command-eat-tier-cap', 'AgentEat', 10, {
        commodityName: 'Bread',
        quantity: 3,
      }),
      projection,
      satietyRecoveryByCommodity: { Bread: 15 },
      maxSatiety: 500,
      residentialPhysiologyCaps,
      nextSequence: 1,
    });

    expect(events[1]?.payload).toMatchObject({
      agentId: 'agent-1',
      next: { energy: 100, satiety: 90, health: 100 },
      reason: 'eat',
    });
  });

  test('invalid AgentEat emits rejection and failed STM without mutating inventory', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('agent-1', {
          physiology: { energy: 100, satiety: 40, health: 100 },
          educationScore: 10,
          balance: 50,
          job: 'Cleaner',
        }),
      ],
    });

    const events = handleAgentEatCommand({
      command: command('command-eat', 'AgentEat', 10, { commodityName: 'Bread', quantity: 1 }),
      projection,
      satietyRecoveryByCommodity: { Bread: 15 },
      maxSatiety: 100,
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'ActionRejected',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toMatchObject({
      agentId: 'agent-1',
      commandType: 'AgentEat',
      reason: 'goods-short',
      refusal: { code: 'goods-short', facts: { commodity: 'Bread', required: 1, available: 0 } },
    });
    expect(events[1]).toMatchObject({
      type: 'ShortTermMemoryRecorded',
      payload: { record: { status: 'failed' } },
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents['agent-1']?.inventory).toEqual({});
    expect(updated.rejectedActions).toHaveLength(1);
  });
});

describe('agent see doctor command handling', () => {
  test('AgentSeeDoctor restores health, keeps energy and satiety stable, and records STM', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('agent-1', {
          physiology: { energy: 40, satiety: 70, health: 30 },
          educationScore: 10,
          balance: 50,
          job: 'Cleaner',
        }),
      ],
    });

    const events = handleAgentSeeDoctorCommand({
      command: command('command-see-doctor', 'AgentSeeDoctor', 25, { durationSeconds: 1800 }),
      projection,
      healthRecoveryPerSecond: 0.05,
      maxHealth: 100,
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'PhysiologyChanged',
      'AgentActivityTimeCommitted',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toMatchObject({
      agentId: 'agent-1',
      previous: { energy: 40, satiety: 70, health: 30 },
      next: { energy: 40, satiety: 70, health: 100 },
      reason: 'see-doctor',
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents['agent-1']?.physiology).toEqual({
      energy: 40,
      satiety: 70,
      health: 100,
    });
    expect(updated.memoryRecords[0]?.status).toBe('succeeded');
  });

  test('AgentSeeDoctor charges medical treatment before restoring health', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('agent-1', {
          physiology: { energy: 40, satiety: 70, health: 30 },
          educationScore: 10,
          balance: 100,
          job: 'Cleaner',
        }),
      ],
      moneySupply: 1000,
    });

    const events = handleAgentSeeDoctorCommand({
      command: command('command-see-doctor-paid', 'AgentSeeDoctor', 25, { durationSeconds: 1800 }),
      projection,
      healthRecoveryPerSecond: 0.05,
      maxHealth: 100,
      treatmentCost: { currencyCostPerSecond: 0.02 },
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'MedicalTreatmentCharged',
      'PhysiologyChanged',
      'AgentActivityTimeCommitted',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]).toMatchObject({
      type: 'MedicalTreatmentCharged',
      payload: {
        agentId: 'agent-1',
        amount: 36,
        previousBalance: 100,
        nextBalance: 64,
        reason: 'medical-treatment',
      },
    });
    expect(events[1]).toMatchObject({
      type: 'PhysiologyChanged',
      payload: {
        previous: { energy: 40, satiety: 70, health: 30 },
        next: { energy: 40, satiety: 70, health: 100 },
        reason: 'see-doctor',
      },
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents['agent-1']?.balance).toBe(64);
    expect(updated.agents['agent-1']?.physiology.health).toBe(100);
    expect(updated.moneySupply).toBe(964);
  });

  test('AgentSeeDoctor rejects unaffordable medical treatment without restoring health', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('agent-1', {
          physiology: { energy: 40, satiety: 70, health: 30 },
          educationScore: 10,
          balance: 10,
          job: 'Cleaner',
        }),
      ],
      moneySupply: 1000,
    });

    const events = handleAgentSeeDoctorCommand({
      command: command('command-see-doctor-unaffordable', 'AgentSeeDoctor', 25, {
        durationSeconds: 1800,
      }),
      projection,
      healthRecoveryPerSecond: 0.05,
      maxHealth: 100,
      treatmentCost: { currencyCostPerSecond: 0.02 },
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'ActionRejected',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]).toMatchObject({
      payload: {
        commandType: 'AgentSeeDoctor',
        refusal: { code: 'balance-short', facts: { requiredCents: 36, availableCents: 10 } },
      },
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents['agent-1']?.balance).toBe(10);
    expect(updated.agents['agent-1']?.physiology.health).toBe(30);
    expect(updated.moneySupply).toBe(1000);
  });

  test('AgentSeeDoctor caps health recovery by residential tier when configured', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('agent-1', {
          physiology: { energy: 40, satiety: 70, health: 30 },
          educationScore: 10,
          balance: 50,
          residentialTier: 2,
          job: 'Cleaner',
        }),
      ],
    });

    const events = handleAgentSeeDoctorCommand({
      command: command('command-see-doctor-tier-cap', 'AgentSeeDoctor', 25, {
        durationSeconds: 1800,
      }),
      projection,
      healthRecoveryPerSecond: 0.1,
      maxHealth: 500,
      residentialPhysiologyCaps,
      nextSequence: 1,
    });

    expect(events[0]?.payload).toMatchObject({
      agentId: 'agent-1',
      previous: { energy: 40, satiety: 70, health: 30 },
      next: { energy: 40, satiety: 70, health: 110 },
      reason: 'see-doctor',
    });
  });

  test('AgentSeeDoctor rejects invalid payloads without changing physiology', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('agent-1', {
          physiology: { energy: 40, satiety: 70, health: 30 },
          educationScore: 10,
          balance: 50,
          job: 'Cleaner',
        }),
      ],
    });

    const events = handleAgentSeeDoctorCommand({
      command: command('command-see-doctor', 'AgentSeeDoctor', 25, { durationSeconds: -1 }),
      projection,
      healthRecoveryPerSecond: 0.05,
      maxHealth: 100,
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'ActionRejected',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toMatchObject({
      commandType: 'AgentSeeDoctor',
      reason: 'AgentSeeDoctor durationSeconds must be non-negative',
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents['agent-1']?.physiology.health).toBe(30);
  });

  test('AgentSeeDoctor rejects invalid recovery policy as an observable failed action', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('agent-1', {
          physiology: { energy: 40, satiety: 70, health: 30 },
          educationScore: 10,
          balance: 50,
          job: 'Cleaner',
        }),
      ],
    });

    const events = handleAgentSeeDoctorCommand({
      command: command('command-see-doctor', 'AgentSeeDoctor', 25, { durationSeconds: 10 }),
      projection,
      healthRecoveryPerSecond: -1,
      maxHealth: 100,
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'ActionRejected',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toMatchObject({
      commandType: 'AgentSeeDoctor',
      reason: 'healthRecoveryPerSecond must be non-negative',
    });
  });

  test('dispatchWorldCommand rejects AgentSeeDoctor when policy is missing', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('agent-1', {
          physiology: { energy: 40, satiety: 70, health: 30 },
          educationScore: 10,
          balance: 50,
          job: 'Cleaner',
        }),
      ],
    });

    const events = dispatchWorldCommand({
      command: command('command-see-doctor', 'AgentSeeDoctor', 25, { durationSeconds: 10 }),
      projection,
      policies: {
        satietyRecoveryByCommodity: {},
        maxSatiety: 100,
        wageCalculator: () => 0,
        laborCost: { energyCostPerHour: 10, satietyCostPerHour: 10 },
        criticalThresholds: { energy: 1, health: 1 },
      },
      nextSequence: 1,
    });

    expect(events[0]?.payload).toMatchObject({
      commandType: 'AgentSeeDoctor',
      reason: 'missing see doctor policy',
    });
  });

  test('dispatchWorldCommand routes AgentSeeDoctor through the world handler', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('agent-1', {
          physiology: { energy: 40, satiety: 70, health: 30 },
          educationScore: 10,
          balance: 50,
          job: 'Cleaner',
        }),
      ],
    });

    const events = dispatchWorldCommand({
      command: command('command-see-doctor', 'AgentSeeDoctor', 25, { durationSeconds: 10 }),
      projection,
      policies: {
        satietyRecoveryByCommodity: {},
        maxSatiety: 100,
        wageCalculator: () => 0,
        laborCost: { energyCostPerHour: 10, satietyCostPerHour: 10 },
        criticalThresholds: { energy: 1, health: 1 },
        seeDoctor: {
          healthRecoveryPerSecond: 1,
          maxHealth: 100,
        },
      },
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'PhysiologyChanged',
      'AgentActivityTimeCommitted',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toMatchObject({
      next: { energy: 40, satiety: 70, health: 40 },
      reason: 'see-doctor',
    });
  });

  test('dispatchWorldCommand routes AgentSeeDoctor treatment costs through the world handler', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('agent-1', {
          physiology: { energy: 40, satiety: 70, health: 30 },
          educationScore: 10,
          balance: 100,
          job: 'Cleaner',
        }),
      ],
      moneySupply: 1000,
    });

    const events = dispatchWorldCommand({
      command: command('command-see-doctor-paid-dispatch', 'AgentSeeDoctor', 25, {
        durationSeconds: 1800,
      }),
      projection,
      policies: {
        satietyRecoveryByCommodity: {},
        maxSatiety: 100,
        wageCalculator: () => 0,
        laborCost: { energyCostPerHour: 10, satietyCostPerHour: 10 },
        criticalThresholds: { energy: 1, health: 1 },
        seeDoctor: {
          healthRecoveryPerSecond: 0.05,
          maxHealth: 100,
          treatmentCost: { currencyCostPerSecond: 0.02 },
        },
      },
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'MedicalTreatmentCharged',
      'PhysiologyChanged',
      'AgentActivityTimeCommitted',
      'ShortTermMemoryRecorded',
    ]);
    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents['agent-1']?.balance).toBe(64);
    expect(updated.moneySupply).toBe(964);
  });
});

describe('agent job application command handling', () => {
  test('AgentApplyJob checks society rules, assigns the job, and records STM', () => {
    const projection = createWorldProjection({
      agents: [agentState('agent-1')],
    });

    const events = handleAgentApplyJobCommand({
      command: command('command-apply', 'AgentApplyJob', 70, { occupationName: 'Cleaner' }),
      projection,
      occupations: V0_OCCUPATIONS,
      populationEducationScores: [0, 10, 20],
      quotaByResidentialTier: [1, 1, 2],
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'JobApplicationSubmitted',
      'JobAssigned',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toMatchObject({
      agentId: 'agent-1',
      occupationName: 'Cleaner',
      residentialTier: 1,
      educationScore: 0,
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.jobApplications).toEqual([
      {
        applicationId: 'command-apply:application',
        cycleNumber: 0,
        agentId: 'agent-1',
        occupationName: 'Cleaner',
        residentialTier: 1,
        educationScore: 0,
        submittedAt: 70,
        status: 'accepted',
        resolvedAt: 70,
        resolutionReason: 'legacy-immediate-assignment',
      },
    ]);
    expect(updated.agents['agent-1']?.job).toBe('Cleaner');
    expect(updated.memoryRecords[0]?.status).toBe('succeeded');
  });

  test('AgentApplyJob rejects agents that are not eligible for the occupation', () => {
    const projection = createWorldProjection({
      agents: [agentState('agent-1')],
    });

    const events = handleAgentApplyJobCommand({
      command: command('command-apply', 'AgentApplyJob', 70, { occupationName: 'Doctor' }),
      projection,
      occupations: V0_OCCUPATIONS,
      populationEducationScores: [0, 100, 300],
      quotaByResidentialTier: [1],
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'ActionRejected',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toMatchObject({
      agentId: 'agent-1',
      commandType: 'AgentApplyJob',
      reason: 'residential-tier-too-low: residentialTier requires 5, available 1',
    });
  });

  test('AgentApplyJob rejects applications after the residential-tier quota is exhausted', () => {
    const projection = createWorldProjection({
      agents: [agentState('agent-1')],
      jobApplications: [
        {
          applicationId: 'existing-application',
          cycleNumber: 0,
          agentId: asAgentId('agent-1'),
          occupationName: 'Cleaner',
          residentialTier: 1,
          educationScore: 0,
          submittedAt: 60,
          status: 'pending',
        },
      ],
    });

    const events = handleAgentApplyJobCommand({
      command: command('command-apply', 'AgentApplyJob', 70, { occupationName: 'Cleaner' }),
      projection,
      occupations: V0_OCCUPATIONS,
      populationEducationScores: [0, 10, 20],
      quotaByResidentialTier: [1],
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'ActionRejected',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toMatchObject({
      commandType: 'AgentApplyJob',
      refusal: { code: 'job-applications-spent', facts: { allowed: 1 } },
    });
  });

  test('AgentApplyJob consumes job-tier prerequisite commodities before assignment', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('agent-1', { educationScore: 20, residentialTier: 2, inventory: { Beef: 1 } }),
      ],
    });

    const events = handleAgentApplyJobCommand({
      command: command('command-apply', 'AgentApplyJob', 70, { occupationName: 'Stock Clerk' }),
      projection,
      occupations: V0_OCCUPATIONS,
      populationEducationScores: [0, 10, 20],
      quotaByResidentialTier: [1, 1],
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'InventoryChanged',
      'JobApplicationSubmitted',
      'JobAssigned',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toEqual({
      agentId: 'agent-1',
      itemName: 'Beef',
      delta: -1,
      reason: 'job-application-prerequisite',
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents['agent-1']).toMatchObject({
      job: 'Stock Clerk',
      inventory: {},
    });
  });

  test('AgentApplyJob rejects missing job-tier prerequisite commodities without assigning job', () => {
    const projection = createWorldProjection({
      agents: [agentState('agent-1', { educationScore: 20, residentialTier: 2 })],
    });

    const events = handleAgentApplyJobCommand({
      command: command('command-apply', 'AgentApplyJob', 70, { occupationName: 'Stock Clerk' }),
      projection,
      occupations: V0_OCCUPATIONS,
      populationEducationScores: [0, 10, 20],
      quotaByResidentialTier: [1, 1],
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'ActionRejected',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toMatchObject({
      commandType: 'AgentApplyJob',
      reason: 'missing-prerequisite: Beef requires 1, available 0',
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents['agent-1']).toMatchObject({
      job: null,
      inventory: {},
    });
  });

  test('dispatchWorldCommand routes AgentApplyJob through the world handler', () => {
    const projection = createWorldProjection({
      agents: [agentState('agent-1')],
    });

    const events = dispatchWorldCommand({
      command: command('command-apply', 'AgentApplyJob', 70, { occupationName: 'Cleaner' }),
      projection,
      policies: {
        satietyRecoveryByCommodity: {},
        maxSatiety: 100,
        wageCalculator: () => 0,
        occupations: V0_OCCUPATIONS,
        laborCost: { energyCostPerHour: 10, satietyCostPerHour: 10 },
        criticalThresholds: { energy: 1, health: 1 },
        jobApplication: {
          populationEducationScores: [0, 10, 20],
          quotaByResidentialTier: [1],
        },
      },
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'JobApplicationSubmitted',
      'JobAssigned',
      'ShortTermMemoryRecorded',
    ]);
  });

  const vocationalBonusEducationSystem: EducationSystemPolicy = {
    policyVersion: 'education-system-v4',
    enabled: true,
    levelScoreThresholds: [20, 70, 180, 320, 450],
    compulsoryLevels: [1, 2],
    levelTuitionPerHour: { 0: 20, 1: 20, 2: 20, 3: 25, 4: 30, 5: 40 },
    employedStudyEfficiencyRatio: 0.3,
    examCycleDurationMs: 86_400_000,
    admissionQuotaByLevel: { 3: 0.5, 4: 0.25, 5: 0.1 },
    vocationalTrackShare: 0.5,
    vocationalTrackJobTierBonus: { 2: 20, 3: 10 },
    source: 'test-education-system-v4',
  };

  test('AgentApplyJob evaluates vocational-track applicants at their effective education score', () => {
    const createProjection = (track: 'academic' | 'vocational') =>
      createWorldProjection({
        agents: [
          {
            agentId: asAgentId('agent-1'),
            physiology: { energy: 100, satiety: 80, health: 100 },
            educationScore: 150,
            educationLevel: 3,
            educationTrack: track,
            balance: 0,
            residentialTier: 3,
            job: null,
            inventory: { Sushi: 1 },
          },
        ],
      });
    const applyInput = (projection: WorldProjection) => ({
      command: command('command-apply', 'AgentApplyJob' as const, 70, {
        occupationName: 'Cashier',
      }),
      projection,
      occupations: V0_OCCUPATIONS,
      // Cashier eligibilityShare 0.56 over a single-score population puts the
      // knowledge threshold at 160: raw score 150 fails, the 中职 tier-3 bonus
      // (+10) lifts the effective score to exactly 160.
      populationEducationScores: [160],
      quotaByResidentialTier: [1, 1, 1],
      recruitmentCycle: {
        policyVersion: 'recruitment-cycle-v1',
        cycleDurationMs: 86_400_000,
        defaultOccupationCapacity: 1,
        occupationCapacityOverrides: {},
      },
      educationSystem: vocationalBonusEducationSystem,
      nextSequence: 1,
    });

    const academicEvents = handleAgentApplyJobCommand(applyInput(createProjection('academic')));
    expect(academicEvents.map((event) => event.type)).toEqual([
      'ActionRejected',
      'ShortTermMemoryRecorded',
    ]);
    expect(academicEvents[0]?.payload).toMatchObject({
      commandType: 'AgentApplyJob',
      reason: 'education-too-low: educationScore requires 160, available 150',
    });

    const vocationalProjection = createProjection('vocational');
    const vocationalEvents = handleAgentApplyJobCommand(applyInput(vocationalProjection));
    expect(vocationalEvents.map((event) => event.type)).toEqual([
      'InventoryChanged',
      'JobApplicationSubmitted',
      'ShortTermMemoryRecorded',
    ]);
    expect(vocationalEvents[1]?.payload).toMatchObject({
      agentId: 'agent-1',
      occupationName: 'Cashier',
      educationScore: 150,
      effectiveEducationScore: 160,
    });

    const updated = vocationalEvents.reduce(applyWorldEvent, vocationalProjection);
    expect(updated.jobApplications[0]).toMatchObject({
      educationScore: 150,
      effectiveEducationScore: 160,
      status: 'pending',
    });
  });
});

describe('agent residential tier upgrade command handling', () => {
  const upgradePolicy = {
    maxResidentialTier: 4,
    costs: [
      {
        targetResidentialTier: 2,
        currencyCost: 100,
        inventoryCosts: { Wood: 2 },
        minEducationScore: 20,
      },
    ],
  };

  test('AgentUpgradeResidentialTier consumes policy costs, upgrades tier, and records STM', () => {
    const projection = createWorldProjection({
      agents: [agentState('agent-1', { educationScore: 25, balance: 150, inventory: { Wood: 3 } })],
    });

    const events = handleAgentUpgradeResidentialTierCommand({
      command: command('command-upgrade-residential', 'AgentUpgradeResidentialTier', 75, {
        targetResidentialTier: 2,
      }),
      projection,
      policy: upgradePolicy,
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'ResidentialTierUpgraded',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toEqual({
      agentId: 'agent-1',
      previousResidentialTier: 1,
      nextResidentialTier: 2,
      currencyCost: 100,
      consumedInventory: { Wood: 2 },
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents['agent-1']).toMatchObject({
      balance: 50,
      residentialTier: 2,
      inventory: { Wood: 1 },
    });
    expect(updated.memoryRecords[0]).toMatchObject({
      status: 'succeeded',
      tags: ['upgrade-residential-tier', '2'],
    });
  });

  test('AgentUpgradeResidentialTier rejects unpaid policy costs without mutating projection', () => {
    const projection = createWorldProjection({
      agents: [agentState('agent-1', { educationScore: 25, balance: 150, inventory: { Wood: 1 } })],
    });

    const events = handleAgentUpgradeResidentialTierCommand({
      command: command('command-upgrade-residential', 'AgentUpgradeResidentialTier', 75, {
        targetResidentialTier: 2,
      }),
      projection,
      policy: upgradePolicy,
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'ActionRejected',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toMatchObject({
      agentId: 'agent-1',
      commandType: 'AgentUpgradeResidentialTier',
      reason: 'goods-short',
      refusal: { code: 'goods-short', facts: { commodity: 'Wood', required: 2, available: 1 } },
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents['agent-1']).toMatchObject({
      balance: 150,
      residentialTier: 1,
      inventory: { Wood: 1 },
    });
  });

  test('dispatchWorldCommand routes AgentUpgradeResidentialTier through the world handler', () => {
    const projection = createWorldProjection({
      agents: [agentState('agent-1', { educationScore: 25, balance: 150, inventory: { Wood: 3 } })],
    });

    const events = dispatchWorldCommand({
      command: command('command-upgrade-residential', 'AgentUpgradeResidentialTier', 75, {
        targetResidentialTier: 2,
      }),
      projection,
      policies: {
        satietyRecoveryByCommodity: {},
        maxSatiety: 100,
        wageCalculator: () => 0,
        laborCost: { energyCostPerHour: 10, satietyCostPerHour: 10 },
        criticalThresholds: { energy: 1, health: 1 },
        residentialTierUpgrade: upgradePolicy,
      },
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'ResidentialTierUpgraded',
      'ShortTermMemoryRecorded',
    ]);
  });
});

describe('agent movement command handling', () => {
  /** Three places on one street, a hundred metres from door to door, walked at a metre a second. */
  const onStreet = (projection: WorldProjection, places: readonly string[]) =>
    writeTraffic(
      projection,
      foundTraffic(
        {
          version: 'traffic-v1',
          pace: { walk: 1, ebike: 4, car: 5, bus: 3, lorry: 3 },
          setOff: {},
          secondsPerYuan: 200,
          clear: { street: 1, bridge: 1, stalls: 1 },
          room: { walk: 1, ebike: 2, car: 12, bus: 20, lorry: 20 },
          lines: [],
          runCents: 0,
          outings: [],
          bikes: 0,
          cars: 0,
          carCentsPerKm: 60,
          fair: { comersPerHousehold: 0, byHour: {}, staysHours: 1, stallsWithinM: 0 },
          restock: { everyDays: 1, hours: [] },
          otherWork: {},
          siteHands: 0,
          gate: places[0]!,
          market: places[0]!,
          school: places[0]!,
          clinic: places[0]!,
        },
        {
          nodes: places.map((id, i) => ({ nodeId: id, x: 100 * i, y: 0, kind: 'frontage' })),
          pieces: places.slice(1).map((id, i) => ({
            segmentId: `piece-${i}`,
            fromNodeId: places[i]!,
            toNodeId: id,
            lengthM: 100,
            name: '老街',
            kind: 'street',
            widthM: 8,
          })),
          doors: Object.fromEntries(places.map((id, node) => [id, { node, metres: 0 }])),
          lots: {},
        },
        projection.clock.now,
      ),
    );

  test('AgentMoveTo finds the way along the street and is there when it is over', () => {
    const place = (id: string, capacity: number) => ({
      locationId: asLocationId(id),
      name: id,
      kind: 'social' as const,
      activityAffinities: ['socialize'],
      capacity,
    });
    const projection = onStreet(
      createWorldProjection({
        clock: { now: 10_000, tickDurationMs: 1_000 },
        agents: [
          agentState('agent-1', { locationId: asLocationId('home') }),
          agentState('agent-2', { locationId: asLocationId('work') }),
        ],
        locations: [place('home', 10), place('square', 10), place('work', 2)],
      }),
      ['home', 'square', 'work'],
    );

    const events = handleAgentMoveToCommand({
      command: command('command-route', 'AgentMoveTo', 10_000, {
        targetLocationId: 'work',
        reason: 'shift',
      }),
      projection,
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'AgentTravelStarted',
      'AgentActivityTimeCommitted',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toMatchObject({
      by: 'walk',
      purpose: 'errand',
      legs: [{ mode: 'walk', path: [0, 1, 2], metres: 200, seconds: 200 }],
      usualSeconds: 200,
      travelDurationSeconds: 200,
    });
    expect(events[1]?.payload).toMatchObject({
      activity: 'travel',
      commandType: 'AgentMoveTo',
      durationSeconds: 200,
      availableAt: 210_000,
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents['agent-1']?.locationId).toBe(asLocationId('home'));
    expect(updated.transitByAgent?.['agent-1']).toMatchObject({
      fromLocationId: 'home',
      toLocationId: 'work',
      arrivesAt: 210_000,
    });
    expect(updated.activityTimeByAgent['agent-1']).toMatchObject({
      activity: 'travel',
      availableAt: 210_000,
      settlementTiming: 'effects-at-completion',
    });

    const arrivalEvents = handleAdvanceSimulationTimeCommand({
      command: createCommandEnvelope({
        id: 'command-route-arrival',
        simulationId: 'sim-1',
        source: 'system',
        type: 'AdvanceSimulationTime',
        payload: { deltaMs: 200_000 },
        issuedAt: 10_000,
      }),
      projection: updated,
      nextSequence: 4,
    });
    expect(arrivalEvents.map((event) => event.type)).toEqual([
      'SimulationTimeAdvanced',
      'AgentLocationChanged',
    ]);
    const arrived = arrivalEvents.reduce(applyWorldEvent, updated);
    expect(arrived.agents['agent-1']?.locationId).toBe(asLocationId('work'));
    expect(arrived.transitByAgent?.['agent-1']).toBeUndefined();
  });

  test('AgentMoveTo rejects full or unreachable destinations', () => {
    const createProjection = (connected: boolean) =>
      onStreet(
        createWorldProjection({
          agents: [
            agentState('agent-1', { locationId: asLocationId('home') }),
            agentState('agent-2', { locationId: asLocationId('target') }),
          ],
          locations: [
            {
              locationId: asLocationId('home'),
              name: 'Home',
              kind: 'residence',
              activityAffinities: ['sleep'],
              capacity: 10,
            },
            {
              locationId: asLocationId('target'),
              name: 'Target',
              kind: 'social',
              activityAffinities: ['socialize'],
              capacity: connected ? 1 : 2,
            },
          ],
        }),
        connected ? ['home', 'target'] : ['home'],
      );
    const move = (projection: ReturnType<typeof createProjection>) =>
      handleAgentMoveToCommand({
        command: command('command-constrained-move', 'AgentMoveTo', 80, {
          targetLocationId: 'target',
        }),
        projection,
        nextSequence: 1,
      });

    expect(move(createProjection(true))[0]?.payload).toMatchObject({
      reason: 'place-full',
      refusal: { code: 'place-full', facts: { placeId: 'target', room: 1 } },
    });
    expect(move(createProjection(false))[0]?.payload).toMatchObject({
      reason: 'route-unavailable',
    });
  });

  test('AgentMoveTo updates agent location and records STM', () => {
    const projection = createWorldProjection({
      agents: [agentState('agent-1', { locationId: asLocationId('residential-block') })],
      locations: [
        {
          locationId: asLocationId('residential-block'),
          name: 'Residential Block',
          kind: 'residence',
          activityAffinities: ['sleep', 'socialize'],
          capacity: null,
        },
        {
          locationId: asLocationId('school'),
          name: 'School',
          kind: 'education',
          activityAffinities: ['study', 'socialize'],
          capacity: null,
        },
      ],
    });

    const events = handleAgentMoveToCommand({
      command: command('command-move', 'AgentMoveTo', 80, {
        targetLocationId: 'school',
        reason: 'study',
      }),
      projection,
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'AgentLocationChanged',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toMatchObject({
      agentId: 'agent-1',
      previousLocationId: 'residential-block',
      nextLocationId: 'school',
      reason: 'study',
    });
    expect(events[1]).toMatchObject({
      type: 'ShortTermMemoryRecorded',
      payload: {
        record: {
          summary: 'Moved to School.',
          status: 'succeeded',
          tags: ['move', 'school', 'education'],
        },
      },
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents['agent-1']?.locationId).toBe(asLocationId('school'));
  });

  test('AgentMoveTo rejects unknown target locations', () => {
    const projection = createWorldProjection({
      agents: [agentState('agent-1', { locationId: asLocationId('residential-block') })],
      locations: [
        {
          locationId: asLocationId('residential-block'),
          name: 'Residential Block',
          kind: 'residence',
          activityAffinities: ['sleep', 'socialize'],
          capacity: null,
        },
      ],
    });

    const events = handleAgentMoveToCommand({
      command: command('command-move', 'AgentMoveTo', 80, { targetLocationId: 'missing-location' }),
      projection,
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'ActionRejected',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toMatchObject({
      commandType: 'AgentMoveTo',
      reason: 'unknown target location missing-location',
    });
  });

  test('dispatchWorldCommand routes AgentMoveTo through the world handler', () => {
    const projection = createWorldProjection({
      agents: [agentState('agent-1', { locationId: asLocationId('market') })],
      locations: [
        {
          locationId: asLocationId('market'),
          name: 'Market',
          kind: 'market',
          activityAffinities: ['trade', 'socialize'],
          capacity: null,
        },
        {
          locationId: asLocationId('restaurant'),
          name: 'Restaurant',
          kind: 'food',
          activityAffinities: ['eat', 'socialize', 'trade'],
          capacity: null,
        },
      ],
    });

    const events = dispatchWorldCommand({
      command: command('command-move', 'AgentMoveTo', 80, {
        targetLocationId: 'restaurant',
        reason: 'eat',
      }),
      projection,
      policies: {
        satietyRecoveryByCommodity: {},
        maxSatiety: 100,
        wageCalculator: () => 0,
        laborCost: { energyCostPerHour: 10, satietyCostPerHour: 10 },
        criticalThresholds: { energy: 1, health: 1 },
      },
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'AgentLocationChanged',
      'ShortTermMemoryRecorded',
    ]);
  });
});

describe('peer resource transfer command handling', () => {
  test('atomically transfers inventory and grounds recipient trust in the replayed transfer', () => {
    const agent1 = asAgentId('agent-1');
    const agent2 = asAgentId('agent-2');
    const locationId = asLocationId('town-square');
    const projection = createWorldProjection({
      agents: [
        {
          agentId: agent1,
          locationId,
          physiology: { energy: 100, satiety: 100, health: 100 },
          educationScore: 0,
          balance: 0,
          residentialTier: 1,
          job: null,
          inventory: { Apple: 5 },
        },
        {
          agentId: agent2,
          locationId,
          physiology: { energy: 100, satiety: 100, health: 100 },
          educationScore: 0,
          balance: 0,
          residentialTier: 1,
          job: null,
          inventory: {},
        },
      ],
      locations: [
        {
          locationId,
          name: 'Town Square',
          kind: 'social',
          activityAffinities: ['socialize'],
          capacity: null,
        },
      ],
    });
    const events = handleAgentGiveResourceCommand({
      command: command(
        'command-give-resource',
        'AgentGiveResource',
        10,
        {
          targetAgentId: agent2,
          commodityName: 'Apple',
          quantity: 3,
          note: 'For dinner.',
        },
        agent1,
      ),
      projection,
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'ResourceTransferred',
      'SocialInteractionCompleted',
      'ShortTermMemoryRecorded',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[1]).toMatchObject({
      payload: {
        sourceAgentId: agent2,
        targetAgentId: agent1,
        relationDelta: 0.07,
        attitudeDelta: 0.09,
        outcomePolicyVersion: 'resource-transfer-social-outcome-v1',
        outcomeSignals: ['resource-help-received'],
      },
    });
    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents[agent1]?.inventory).toEqual({ Apple: 2 });
    expect(updated.agents[agent2]?.inventory).toEqual({ Apple: 3 });
    expect(updated.socialRelations['agent-2->agent-1']).toMatchObject({
      relationScore: 0.07,
      attitudeScore: 0.09,
    });
    expect(updated.socialRelations['agent-1->agent-2']).toBeUndefined();
    expect(updated.memoryRecords.map((record) => record.agentId)).toEqual([agent1, agent2]);
  });
});

function createConversationTestProjection() {
  return createWorldProjection({
    agents: [
      agentState('agent-1', {
        locationId: asLocationId('school'),
        educationScore: 20,
        balance: 50,
      }),
      agentState('agent-2', {
        locationId: asLocationId('school'),
        physiology: { energy: 90, satiety: 70, health: 100 },
        educationScore: 30,
        balance: 80,
      }),
    ],
    locations: [
      {
        locationId: asLocationId('school'),
        name: 'School',
        kind: 'education',
        activityAffinities: ['study', 'socialize'],
        capacity: null,
      },
    ],
  });
}
