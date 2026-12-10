import { describe, expect, test } from 'vitest';
import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import type { AttributeDimension } from '@aivilization/economy';
import type { CombinationLaw } from '@aivilization/materials';
import { artifactLineage, lineageIsIntact } from '@aivilization/knowledge';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './index';
import {
  handleCompleteResearchTrial,
  handleRegisterInvention,
  handleStartResearchTrial,
} from './handlers/research';
import { registryStateOf } from './w2bProjection';

const law: CombinationLaw = {
  version: 'combination-law-v1',
  lawId: 'law:noodle',
  outputCommodity: 'noodles',
  primitives: [{ kind: 'weighted', inputIds: ['flour'], weights: [1] }],
  extensiveAttributeIds: [],
  intensiveAttributeIds: ['taste'],
  technique: { knobId: 'technique', value: 0.5, min: 0, max: 1 },
  hiddenParameterSlot: 'definition-seed-v1',
  masterySlot: 'tier-nominal-v1',
};

const dimensions: readonly AttributeDimension[] = [
  { id: 'taste', kind: 'intensive', min: 0, max: 1 },
];

const setting = {
  version: 'research-trials-v1' as const,
  trialId: 'trial-1',
  researcherId: 'r-a',
  parentArtifactId: 'recipe:noodles',
  lawId: 'law:noodle',
  technique: { technique: 0.5 },
  substitutions: [{ commodity: 'flour', quantity: 4 }],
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
        inventory: { flour: 10 },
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
    occurredAt: 1,
    sequence,
  }) as never;

describe('research trials and registration', () => {
  test('a trial consumes its stated inputs, produces its output and registers once', () => {
    let projection = baseProjection();
    const start = handleStartResearchTrial({
      command: {
        id: 'cmd-1',
        simulationId: 'sim',
        actorId: 'r-a',
        issuedAt: 10,
        payload: { setting, maxTrialsPerResident: 3 },
      },
      projection,
      parentIsRoot: true,
      holdsParent: false,
      nextSequence: 1,
    });
    if (start.status !== 'accepted') throw new Error(start.reason);
    for (const recorded of start.events) projection = applyWorldEvent(projection, recorded);
    const complete = handleCompleteResearchTrial({
      command: {
        id: 'cmd-2',
        simulationId: 'sim',
        actorId: 'r-a',
        issuedAt: 20,
        payload: {
          trialId: 'trial-1',
          law,
          dimensions,
          inputs: [{ commodity: 'flour', quantity: 4, coordinates: { taste: 0.8 } }],
          quantity: 4,
          mastery: 1,
          seed: 'county-seed',
        },
      },
      projection,
      nextSequence: 3,
    });
    if (complete.status !== 'accepted') throw new Error(complete.reason);
    const trialFact = complete.events[0]!;
    const batch = complete.events[1]!;
    projection = applyWorldEvent(projection, trialFact);
    expect(projection.agents['r-a']!.inventory['flour']).toBe(6);
    expect(projection.agents['r-a']!.inventory['noodles']).toBe(4);
    // The quantified batch contract is emitted exactly; its K ledger needs the materials slice.
    expect(
      (batch as { payload: { key: { attributes: Record<string, number> } } }).payload.key
        .attributes,
    ).toHaveProperty('taste');
    const registration = handleRegisterInvention({
      command: {
        id: 'cmd-3',
        simulationId: 'sim',
        actorId: 'r-a',
        issuedAt: 30,
        payload: {
          spec: {
            version: 'invention-registry-v1',
            parentArtifactId: 'recipe:noodles',
            lawId: 'law:noodle',
            technique: { technique: 0.5 },
            substitutions: [{ commodity: 'flour', quantity: 4 }],
          },
          kind: 'recipe-variant',
          secrecy: 'public',
          trialFactId: 'trial-1',
          rootArtifactIds: ['recipe:noodles'],
          fee: 20,
          treasuryAccountId: 'town',
        },
      },
      projection,
      review: () => ({ ok: true }),
      nextSequence: 5,
    });
    if (registration.status !== 'accepted') throw new Error(registration.reason);
    for (const recorded of registration.events) projection = applyWorldEvent(projection, recorded);
    const registry = registryStateOf(projection)!;
    const artifactId = Object.keys(registry.registry.records)[0]!;
    expect(
      artifactLineage(
        { records: registry.registry.records, rootArtifactIds: new Set(['recipe:noodles']) },
        artifactId,
      ),
    ).toEqual([artifactId]);
    expect(
      lineageIsIntact({
        records: registry.registry.records,
        rootArtifactIds: new Set(['recipe:noodles']),
      }),
    ).toBe(true);
    expect(projection.agents['r-a']!.balance).toBe(480);
    expect(projection.treasury).toBe(20);
  });

  test('a failed review is refused and moves no money', () => {
    let projection = baseProjection();
    const start = handleStartResearchTrial({
      command: {
        id: 'cmd-1',
        simulationId: 'sim',
        actorId: 'r-a',
        issuedAt: 10,
        payload: { setting, maxTrialsPerResident: 3 },
      },
      projection,
      parentIsRoot: true,
      holdsParent: false,
      nextSequence: 1,
    });
    if (start.status !== 'accepted') throw new Error(start.reason);
    for (const recorded of start.events) projection = applyWorldEvent(projection, recorded);
    const complete = handleCompleteResearchTrial({
      command: {
        id: 'cmd-2',
        simulationId: 'sim',
        actorId: 'r-a',
        issuedAt: 20,
        payload: {
          trialId: 'trial-1',
          law,
          dimensions,
          inputs: [{ commodity: 'flour', quantity: 4, coordinates: { taste: 0.8 } }],
          quantity: 4,
          mastery: 1,
          seed: 'county-seed',
        },
      },
      projection,
      nextSequence: 3,
    });
    if (complete.status !== 'accepted') throw new Error(complete.reason);
    projection = applyWorldEvent(projection, complete.events[0]!);
    const balanceBefore = projection.agents['r-a']!.balance;
    const treasuryBefore = projection.treasury;
    const registration = handleRegisterInvention({
      command: {
        id: 'cmd-3',
        simulationId: 'sim',
        actorId: 'r-a',
        issuedAt: 30,
        payload: {
          spec: {
            version: 'invention-registry-v1',
            parentArtifactId: 'recipe:noodles',
            lawId: 'law:noodle',
            technique: { technique: 0.5 },
            substitutions: [{ commodity: 'flour', quantity: 4 }],
          },
          kind: 'recipe-variant',
          secrecy: 'public',
          trialFactId: 'trial-1',
          rootArtifactIds: ['recipe:noodles'],
          fee: 20,
          treasuryAccountId: 'town',
        },
      },
      projection,
      review: () => ({ ok: false, reason: 'T1-arbitrage' }),
      nextSequence: 5,
    });
    if (registration.status !== 'accepted') throw new Error(registration.reason);
    expect(registration.events[0]!.type).toBe('InventionRegistrationRefused');
    for (const recorded of registration.events) projection = applyWorldEvent(projection, recorded);
    expect(projection.agents['r-a']!.balance).toBe(balanceBefore);
    expect(projection.treasury).toBe(treasuryBefore);
    expect(registryStateOf(projection)!.registry.records).toEqual({});
  });

  test('applying the same registration fact twice keeps one record', () => {
    let projection = baseProjection();
    const registered = event(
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
            technique: { technique: 0.5 },
            substitutions: [],
          },
          registrantId: 'r-a',
          trialFactId: 'trial-1',
          secrecy: 'public',
          registeredAt: 1,
          publishedHash: 'hash-one',
        },
      },
      1,
    );
    projection = applyWorldEvent(projection, registered);
    projection = applyWorldEvent(projection, registered);
    const registry = registryStateOf(projection)!;
    expect(Object.keys(registry.registry.records)).toEqual(['artifact:one']);
    expect(registry.registry.byContent['hash-one']).toBe('artifact:one');
    expect(Object.keys(registry.registry.holdings)).toEqual(['r-a/artifact:one']);
  });
});
