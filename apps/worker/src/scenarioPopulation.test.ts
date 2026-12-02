import { describe, expect, test } from 'vitest';
import { createHash } from 'node:crypto';
import { aivilizationScenarioDefaults, commodities } from '@aivilization/content';
import { asLocationId, canonicalJson } from '@aivilization/sim-core';
import {
  createAivilizationPopulationAgentSeeds,
  createAivilizationPopulationScenarioPreset,
  createCommodityMarketPoolSeeds,
} from './scenarioPopulation';

const pin = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');

describe('canonical scenario generators (moved from content)', () => {
  test('market pool seeds keep the v0 output (pin moved with its value from content)', () => {
    expect(
      pin(createCommodityMarketPoolSeeds({ commodityReserve: 100, currencyReserve: 1_000 })),
    ).toBe('1692d1c0aff1c772e195596f50eae319650fa5a96c9acfb7d9eddcfa12ae1220');
  });

  test('derives tradable market pool seeds while keeping reserves explicit', () => {
    const marketPoolSeeds = createCommodityMarketPoolSeeds({
      commodityReserve: 100,
      currencyReserve: 1000,
    });

    expect(marketPoolSeeds).toHaveLength(commodities.length - 1);
    expect(marketPoolSeeds.map((pool) => pool.commodity)).not.toContain('Gold Apple');
    expect(marketPoolSeeds.find((pool) => pool.commodity === 'Fish')).toEqual({
      commodity: 'Fish',
      commodityReserve: 100,
      currencyReserve: 1000,
      source:
        'AIvilization v0 Appendix B Table 8 trade excludes Gold Apple; reserves supplied by scenario caller',
    });
  });

  test('generates deterministic location-aware runtime population presets', () => {
    const agents = createAivilizationPopulationAgentSeeds({
      agentCount: 25,
      idPrefix: 'smoke-agent',
      displayNamePrefix: 'Smoke Agent',
      startingIndex: 1,
    });
    const uniqueAgentIds = new Set(agents.map((agent) => agent.agentId));

    expect(agents).toHaveLength(25);
    expect(uniqueAgentIds.size).toBe(25);
    expect(agents[0]).toMatchObject({
      agentId: 'smoke-agent-001',
      displayName: 'Smoke Agent 001',
      profile: { personality: { mbti: 'INTJ' } },
      physiology: { energy: 500, satiety: 500, health: 500 },
      residentialTier: 1,
      job: null,
      locationId: 'town-square',
      source: 'AIvilization v0 backend runtime scale profile for 25/100/1000 agent town modes',
      tags: ['runtime-scale', 'profile-seeded'],
    });
    expect(agents[16]?.profile.personality.mbti).toBe('INTJ');
    expect(agents.every((agent) => agent.locationId !== null)).toBe(true);

    const scenarioPreset = createAivilizationPopulationScenarioPreset({
      id: 'aivilization-smoke-25',
      name: 'AIvilization Smoke 25',
      description: 'Small runtime smoke scenario for daemon boot verification.',
      agentCount: 25,
      idPrefix: 'smoke-agent',
      displayNamePrefix: 'Smoke Agent',
    });

    expect(scenarioPreset.agentSeeds).toHaveLength(25);
    expect(scenarioPreset.timeScale).toBe(aivilizationScenarioDefaults.publicTimeScale);
    expect(scenarioPreset.locations).toHaveLength(7);
    expect(scenarioPreset.source).toBe(
      'AIvilization v0 backend runtime scale profile for 25/100/1000 agent town modes',
    );
  });

  test('accepts town-wide residence allocations for partitioned population presets', () => {
    const first = createAivilizationPopulationScenarioPreset({
      id: 'partition-one',
      name: 'Partition One',
      description: 'First partition',
      agentCount: 2,
      residenceLocationIds: ['residential-block', 'residential-block'].map(asLocationId),
    });
    const second = createAivilizationPopulationScenarioPreset({
      id: 'partition-two',
      name: 'Partition Two',
      description: 'Second partition',
      agentCount: 2,
      residenceLocationIds: [null, null],
    });

    expect(first.agentSeeds.map((agent) => agent.residenceLocationId)).toEqual([
      'residential-block',
      'residential-block',
    ]);
    expect(second.agentSeeds.map((agent) => agent.residenceLocationId)).toEqual([null, null]);
    expect(() =>
      createAivilizationPopulationScenarioPreset({
        id: 'invalid-partition',
        name: 'Invalid Partition',
        description: 'Mismatched allocation',
        agentCount: 2,
        residenceLocationIds: [null],
      }),
    ).toThrow('residenceLocationIds length must equal agentCount');
  });

  test('leaves overflow population unplaced after finite initial location capacity is exhausted', () => {
    const preset = createAivilizationPopulationScenarioPreset({
      id: 'capacity-limited',
      name: 'Capacity Limited',
      description: 'Two slots for three Agents',
      agentCount: 3,
      locations: [
        {
          locationId: asLocationId('location-a'),
          name: 'A',
          kind: 'social',
          activityAffinities: ['socialize'],
          capacity: 1,
          source: 'test',
        },
        {
          locationId: asLocationId('location-b'),
          name: 'B',
          kind: 'production',
          activityAffinities: ['work'],
          capacity: 1,
          source: 'test',
        },
      ],
    });

    expect(preset.agentSeeds.map((agent) => agent.locationId)).toEqual([
      'location-a',
      'location-b',
      null,
    ]);
  });
});
