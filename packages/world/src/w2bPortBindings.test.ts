import { describe, expect, test } from 'vitest';
import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  createWorldProjection,
  masteryReadPortOf,
  artifactRegistryPortOf,
  knowledgeHoldingPortOf,
  w2bUpstreamPortsOf,
} from './index';

const event = (type: string, payload: unknown, sequence: number) =>
  createEventEnvelope({
    id: `event-${sequence}`,
    simulationId: 'sim',
    type,
    payload,
    occurredAt: 0,
    sequence,
  }) as never;

function projection() {
  let world = createWorldProjection({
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
    ],
    treasury: 0,
  });
  world = applyWorldEvent(
    world,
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
          secrecy: 'secret',
          registeredAt: 1,
          publishedHash: 'hash-one',
        },
      },
      1,
    ),
  );
  world = applyWorldEvent(
    world,
    event(
      'MasterySettled',
      {
        period: '2024-01',
        readings: [
          {
            version: 'craft-mastery-v1',
            residentId: 'r-a',
            occupation: '厨师',
            tier: 'general',
            mastery: 0.7,
            floor: 0.4,
            projectedNextDeclineAt: 100,
          },
        ],
        at: 0,
      },
      2,
    ),
  );
  return world;
}

describe('real W2b port bindings', () => {
  test('the registry answers content and parent from committed facts', () => {
    const world = projection();
    expect(artifactRegistryPortOf(world).findByContent('hash-one')).toBe('artifact:one');
    expect(artifactRegistryPortOf(world).parentOf('artifact:one')).toBe('recipe:noodles');
    expect(artifactRegistryPortOf(world).parentOf('artifact:missing')).toBeUndefined();
  });

  test('holding is a committed fact, not the public readability of a secret artifact', () => {
    const world = projection();
    const holdings = knowledgeHoldingPortOf(world);
    expect(holdings.holds('r-a', 'artifact:one')).toBe(true);
    expect(holdings.holds('r-b', 'artifact:one')).toBe(false);
    expect(holdings.holderCount('artifact:one')).toBe(1);
  });

  test('the mastery port reports the resident own reading and invents nothing', () => {
    const world = projection();
    const port = masteryReadPortOf(world);
    expect(port.readingFor({ residentId: 'r-a', occupation: '厨师' })?.mastery).toBe(0.7);
    expect(port.readingFor({ residentId: 'r-z', occupation: '厨师' })).toBeUndefined();
    expect(w2bUpstreamPortsOf(world).artifacts.findByContent('hash-one')).toBe('artifact:one');
  });
});
