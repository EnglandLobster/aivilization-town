import { describe, expect, test } from 'vitest';
import { portReferencePriceAt, portUnitPrice } from '@aivilization/economy';
import { civilizationFoundingFailures } from '@aivilization/world';
import { applyCountyFounding } from '../countyTown2024G2/base';
import { countyOpeningOfDefinition } from '../countyTown2024G2/definition';
import {
  CIVILIZATION_2024_G2_ID,
  CIVILIZATION_NTOWN_G2_ID,
  civilizationOf,
  threeTownsMap,
  ringMap,
  type CivilizationMap,
} from './index';

describe('towns that open together', () => {
  // The presets of any headcount stand on the same generator; three towns of forty used to fail.
  for (const [preset, residentsPerTown, seed] of [
    [CIVILIZATION_2024_G2_ID, 40, 'a'],
    [CIVILIZATION_2024_G2_ID, 100, 'b'],
    [CIVILIZATION_NTOWN_G2_ID, 60, 'c'],
    [CIVILIZATION_NTOWN_G2_ID, 80, 'd'],
  ] as const)
    test(`${preset}, ${residentsPerTown} people a town: founded, housed, each person of one town`, () => {
      const { definition, towns } = civilizationOf(preset, { seed, residentsPerTown });
      expect(civilizationFoundingFailures(definition, Object.values(towns))).toEqual([]);
      const ids = new Set<string>();
      for (const [townId, town] of Object.entries(towns)) {
        const opening = countyOpeningOfDefinition(town)!;
        const { namespacePrefix } = town.civ!.trade!.federation!;
        expect(opening.residents).toHaveLength(residentsPerTown);
        expect(new Set(opening.residents.map((r) => r.displayName)).size).toBe(residentsPerTown);
        for (const id of [
          ...opening.residents.map((r) => r.id),
          ...opening.households.map((h) => h.householdId),
        ]) {
          expect(id.startsWith(namespacePrefix), id).toBe(true);
          expect(ids.has(id), id).toBe(false);
          ids.add(id);
        }
        // Couples are registered once, both living in the household that names them.
        const partners = opening.households.flatMap((h) => {
          for (const id of h.partnerIds ?? []) expect(h.memberIds).toContain(id);
          return h.partnerIds ?? [];
        });
        expect(new Set(partners).size).toBe(partners.length);
        expect(partners.length).toBeGreaterThan(0);
        // Every home has the beds its families take, and one to spare.
        if (town.spatial.layout !== 'explicit-areas') throw new Error('expected explicit spatial');
        for (const place of town.spatial.places.filter(({ type }) => type === '住宅'))
          expect(
            opening.residents.filter((r) => r.residenceLocationId === place.locationId).length,
            `${townId}:${place.locationId}`,
          ).toBeLessThan(place.capacity!);
        // Its firms are founded; somebody is out of work, most are not.
        expect(applyCountyFounding(opening).enterprises.size).toBe(opening.enterprises.length);
        const adults = opening.residents.filter((r) => r.lifeStage === 'adult');
        const idle = adults.filter((r) => r.job === null).length / adults.length;
        expect(idle, townId).toBeGreaterThanOrEqual(0.1);
        expect(idle, townId).toBeLessThan(0.34);
      }
    });

  test('every map joins all its towns, none closer than an epoch of driving', () => {
    const maps: readonly CivilizationMap[] = [
      threeTownsMap(),
      ...[3, 20, 100].map((towns) => ringMap(towns, 'scale-check')),
    ];
    for (const { nodes, routes } of maps) {
      for (const route of routes) expect(route.distanceKm).toBeGreaterThanOrEqual(42);
      expect(new Set(nodes.map((node) => node.namespacePrefix)).size).toBe(nodes.length);
      const reached = new Set([nodes[0]!.townId]);
      for (let grown = true; grown; ) {
        grown = false;
        for (const { towns } of routes)
          if (reached.has(towns[0]) !== reached.has(towns[1])) {
            towns.forEach((town) => reached.add(town));
            grown = true;
          }
      }
      expect(reached.size).toBe(nodes.length);
      expect(routes.length).toBeLessThan(nodes.length * 4);
    }
    expect(ringMap(20, 'x')).toEqual(ringMap(20, 'x'));
  });
});
