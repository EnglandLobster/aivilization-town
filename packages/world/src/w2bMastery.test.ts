import { describe, expect, test } from 'vitest';
import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import { copyDeviation, decideTeachingCopy } from '@aivilization/knowledge';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './index';
import {
  handleAdvanceMasteryTier,
  handleLicenseKnowledge,
  handleSettleMasteryMonth,
  handleTeachKnowledge,
  readOwnMastery,
} from './handlers/mastery';
import { masteryStateOf, registryStateOf } from './w2bProjection';

const DAY = 24 * 60 * 60 * 1_000;

const terms = {
  version: 'craft-mastery-v1' as const,
  maintenanceHoursPerMonth: 40,
  monthlyRetentionBps: 8_500,
  monthlyGainBps: 500,
  floorByTier: { general: 0.4, skilled: 0.55, professional: 0.7 },
};

const transferTerms = {
  version: 'knowledge-transfer-v1' as const,
  fidelityBps: 9_000,
  maxDeviationBps: 500,
  teachingHours: 12,
};

const baseProjection = (): WorldProjection =>
  createWorldProjection({
    agents: [
      {
        agentId: asAgentId('r-a'),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 500,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
      {
        agentId: asAgentId('r-b'),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 500,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
    ],
    treasury: 0,
  });

const event = (type: string, payload: unknown, sequence: number) =>
  createEventEnvelope({
    id: `event-${sequence}`,
    simulationId: 'sim',
    type,
    payload,
    occurredAt: 0,
    sequence,
  }) as never;

const reading = {
  version: 'craft-mastery-v1' as const,
  residentId: 'r-a',
  occupation: '厨师',
  tier: 'general',
  mastery: 0.9,
  floor: 0.4,
  projectedNextDeclineAt: 30 * DAY,
};

const seedState = (): WorldProjection => {
  let projection = baseProjection();
  projection = applyWorldEvent(
    projection,
    event('MasterySettled', { period: '2024-01', readings: [reading], at: 0 }, 1),
  );
  projection = applyWorldEvent(
    projection,
    event(
      'InventionRegistered',
      {
        record: {
          version: 'invention-registry-v1',
          artifactId: 'artifact:one',
          contentHash: 'hash-one',
          kind: 'recipe-variant',
          spec: {
            version: 'invention-registry-v1',
            parentArtifactId: 'recipe:noodles',
            lawId: 'law:noodle',
            technique: { technique: 0.6 },
            substitutions: [],
          },
          registrantId: 'r-a',
          trialFactId: 'trial-1',
          secrecy: 'public',
          registeredAt: 1,
          publishedHash: 'hash-one',
        },
      },
      2,
    ),
  );
  return projection;
};

describe('mastery and transfer handlers', () => {
  test('a month without practice falls to what the retention law says, and the tier never falls', () => {
    let projection = seedState();
    const settle = handleSettleMasteryMonth({
      command: {
        id: 'cmd-1',
        simulationId: 'sim',
        actorId: 'r-a',
        issuedAt: 30 * DAY,
        payload: { terms, period: '2024-02', daysPerMonth: 30 },
      },
      projection,
      nextSequence: 3,
    });
    if (settle.status !== 'accepted') throw new Error(settle.reason);
    projection = applyWorldEvent(projection, settle.events[0]!);
    const settled = readOwnMastery(projection, 'r-a', '厨师', 30 * DAY)!;
    expect(settled.mastery).toBeCloseTo(0.825, 6);
    expect(settled.tier).toBe('general');
    expect(settled.mastery).toBeGreaterThanOrEqual(settled.floor);
    expect(masteryStateOf(projection)!.readings['r-a/厨师']?.mastery).toBeCloseTo(0.825, 6);
  });

  test('an advance keeps the reading and clamps it to the new floor', () => {
    let projection = seedState();
    const advance = handleAdvanceMasteryTier({
      command: {
        id: 'cmd-2',
        simulationId: 'sim',
        actorId: 'r-a',
        issuedAt: 10,
        payload: { residentId: 'r-a', occupation: '厨师', toTier: 'professional', terms },
      },
      projection,
      nextSequence: 3,
    });
    if (advance.status !== 'accepted') throw new Error(advance.reason);
    projection = applyWorldEvent(projection, advance.events[0]!);
    const advanced = readOwnMastery(projection, 'r-a', '厨师', 10)!;
    expect(advanced.tier).toBe('professional');
    expect(advanced.floor).toBe(0.7);
    expect(advanced.mastery).toBe(0.9);
  });

  test('a taught copy carries a bounded deviation, adds a holding and moves only existing money', () => {
    let projection = seedState();
    const taught = handleTeachKnowledge({
      command: {
        id: 'cmd-3',
        simulationId: 'sim',
        actorId: 'r-a',
        issuedAt: 20,
        payload: {
          copyId: 'copy-1',
          artifactId: 'artifact:one',
          parentArtifactId: 'recipe:noodles',
          teacherId: 'r-a',
          learnerId: 'r-b',
          parentTechnique: { technique: 0.6 },
          terms: transferTerms,
          seed: 'county-seed',
          fee: 10,
        },
      },
      projection,
      nextSequence: 3,
    });
    if (taught.status !== 'accepted') throw new Error(taught.reason);
    projection = applyWorldEvent(projection, taught.events[0]!);
    expect(projection.agents['r-a']!.balance).toBe(510);
    expect(projection.agents['r-b']!.balance).toBe(490);
    const expected = decideTeachingCopy({
      copyId: 'copy-1',
      artifactId: 'artifact:one',
      parentArtifactId: 'recipe:noodles',
      holderId: 'r-b',
      parentTechnique: { technique: 0.6 },
      terms: transferTerms,
      seed: 'county-seed',
      transferEventId: 'cmd-3:transfer',
      copiedAt: 20,
    });
    if (!expected.accepted) throw new Error(expected.reason);
    const deviation = copyDeviation(expected.copy, { technique: 0.6 });
    expect(deviation.maxAbs).toBeLessThanOrEqual((5_000 / 10_000) * (1_000 / 10_000) + 1e-9);
    expect(registryStateOf(projection)!.registry.holdings['r-b/artifact:one']).toBeDefined();
  });

  test('a licence copies the registered technique exactly and is held by the licensee', () => {
    let projection = seedState();
    const license = handleLicenseKnowledge({
      command: {
        id: 'cmd-4',
        simulationId: 'sim',
        actorId: 'r-a',
        issuedAt: 30,
        payload: { licenseId: 'license-1', artifactId: 'artifact:one', holderId: 'r-b', fee: 5 },
      },
      projection,
      nextSequence: 3,
    });
    if (license.status !== 'accepted') throw new Error(license.reason);
    projection = applyWorldEvent(projection, license.events[0]!);
    expect(registryStateOf(projection)!.registry.holdings['r-b/artifact:one']).toBeDefined();
    expect(projection.agents['r-a']!.balance).toBe(505);
    expect(projection.agents['r-b']!.balance).toBe(495);
  });
});
