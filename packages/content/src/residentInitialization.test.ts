import { expect, test } from 'vitest';
import { createAivilizationPopulationScenarioPreset } from './scenarios';
import { initializeResidentPopulation } from './residentInitialization';
import {
  allocateTownDistrictResidents,
  createTownDistrictLocations,
  townDistrictCount,
} from './townDistricts';
test('settled population has deterministic varied starting resources, optional jobs and reciprocal acquaintances without fabricated memories', () => {
  const preset = createAivilizationPopulationScenarioPreset({
    id: 'test',
    name: 'test',
    description: 'test',
    agentCount: 20,
  });
  const a = initializeResidentPopulation(preset, 'one', 'settled'),
    b = initializeResidentPopulation(preset, 'one', 'settled');
  expect(a).toEqual(b);
  expect(a).not.toEqual(initializeResidentPopulation(preset, 'two', 'settled'));
  expect(new Set(Object.values(a.backgrounds)).size).toBeGreaterThan(10);
  expect(a.preset.agentSeeds.some((r) => r.job === null)).toBe(true);
  expect(a.preset.agentSeeds.some((r) => r.job !== null)).toBe(true);
  for (const r of a.preset.agentSeeds) {
    expect(r.balance).toBeGreaterThanOrEqual(300);
    expect(r.inventory.Apple).toBeGreaterThanOrEqual(4);
    expect(r.physiology.energy).toBe(100);
    expect(r.residenceLocationId).toBeTruthy();
    for (const other of a.acquaintances[r.agentId]!)
      expect(a.acquaintances[other]).toContain(r.agentId);
  }
  const newcomers = initializeResidentPopulation(preset, 'one', 'newcomers');
  expect(
    newcomers.preset.agentSeeds.every(
      (r) => r.job === null && Object.keys(r.inventory).length === 0,
    ),
  ).toBe(true);
  expect(Object.values(newcomers.acquaintances).every((ids) => ids.length === 0)).toBe(true);
});
test('settled acquaintances are neighbours who share a home district', () => {
  const preset = createAivilizationPopulationScenarioPreset({
    id: 'test',
    name: 'test',
    description: 'test',
    agentCount: 120,
    locations: createTownDistrictLocations(townDistrictCount(120)),
    ...allocateTownDistrictResidents(120, 'settled'),
  });
  const { acquaintances } = initializeResidentPopulation(preset, 'one', 'settled');
  const home = new Map<string, unknown>(
    preset.agentSeeds.map((r) => [r.agentId, r.residenceLocationId]),
  );
  expect(new Set(home.values()).size).toBe(3);
  for (const r of preset.agentSeeds) {
    expect(acquaintances[r.agentId]).toHaveLength(2);
    for (const other of acquaintances[r.agentId]!)
      expect(home.get(other)).toBe(r.residenceLocationId);
  }
});
