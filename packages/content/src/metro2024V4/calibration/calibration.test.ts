/**
 * Block Ⅱ's metro calibration: the opening sector follows the scale table, the assembled definition
 * is a valid `TownDefinition`, and the static founding gates hold over the data (FS1 the opening
 * revenue against the opening tax base, MT1 five connected districts and network capacity at or
 * above the opening load). Evidence: static proofs over definition data.
 */
import { describe, expect, test } from 'vitest';
import { assertTownDefinition } from '@aivilization/world';
import { metroTownV4DefinitionFor, metroTownV4SkeletonFor } from '../definition';
import { metroV4ScaleRow } from '../scale';
import { METRO_V4_DISTRICTS, metroV4Places } from '../spatial';
import { metroV4OpeningPropertyYield } from '../clauses/fiscal';
import { metroV4OpeningConnections } from '../clauses/w3Adapt';
import { metroTownV4BlockIIDefinitionFor } from './definition';
import { metroV4OpeningSector } from './openingSector';

describe('metro-town-2024-v4 block Ⅱ calibration', () => {
  test('the N = 500 opening sector follows the scale table and books nobody twice', () => {
    const sector = metroV4OpeningSector(500, 'metro-town-2024-v4');
    const row = metroV4ScaleRow(500);
    expect(sector.enterprises).toHaveLength(row.enterprises);
    expect(sector.networks).toHaveLength(row.multiBranchEnterprises);
    for (const network of sector.networks) {
      expect(network.branches.length).toBeGreaterThanOrEqual(2);
      expect(network.branches.length).toBeLessThanOrEqual(4);
    }
    const jobs = sector.enterprises.flatMap((enterprise) => enterprise.employeeIds);
    expect(new Set(jobs).size).toBe(jobs.length);
    const places = new Set(metroV4Places(500).map((place) => place.locationId));
    for (const enterprise of sector.enterprises) expect(places.has(enterprise.placeId)).toBe(true);
    // Every branch place is a registered holding of its enterprise (the control fact branch.open reads).
    for (const network of sector.networks)
      for (const branch of network.branches)
        expect(
          sector.register.some(
            (holding) =>
              holding.holderId === network.enterpriseId && holding.placeId === branch.placeId,
          ),
        ).toBe(true);
    expect(metroV4OpeningSector(500, 'metro-town-2024-v4')).toEqual(sector);
  });

  test('the assembled definition is valid and the skeleton is untouched', () => {
    const skeleton = metroTownV4SkeletonFor(500);
    expect(skeleton.w3).toBeUndefined();
    expect(skeleton.w4).toBeUndefined();
    const definition = metroTownV4BlockIIDefinitionFor(500);
    expect(() => assertTownDefinition(definition)).not.toThrow();
    expect(definition.id).toBe(skeleton.id);
    expect(Object.keys(definition.w4!.metro!).sort()).toEqual([
      'branches',
      'districtAdmin',
      'openingSector',
      'publicServices',
      'tax',
    ]);
    expect(definition.w3!.districts!.districts.map((district) => district.districtId)).toEqual(
      METRO_V4_DISTRICTS.map((district) => district.districtId),
    );
  });

  test('W3 soak fixes in the canonical metro data: housing reads domestic cash, repair shops are roomy', () => {
    const metro = metroTownV4DefinitionFor(500);
    // P1-1: the land-value signal never reads the outside AMM pools; one point is 0.03 yuan/hour.
    expect(metro.society.survival.landValue.liquiditySource).toBe('domestic-cash');
    expect(metro.society.survival.residentialUpkeep.landValueCoefficientPerHour).toBe(0.03);
    // A full index (100) costs 3 yuan an hour at most: far under a 120 yuan opening day wage.
    expect(100 * 0.03 * 24).toBeLessThan(120);
    // P2-4: the county's single 16-seat repair shop was the soak's commonest refusal; the metro has
    // several repair shops, each 120 places.
    if (metro.spatial.layout !== 'explicit-areas') throw new Error('explicit layout expected');
    const repair = metro.spatial.places.filter((place) => place.type === '修理铺');
    expect(repair.length).toBeGreaterThanOrEqual(2);
    for (const place of repair) expect(place.capacity).toBeGreaterThanOrEqual(120);
  });

  test('FS1: the opening revenue is the opening tax base’s yield (within ±10%)', () => {
    const definition = metroTownV4BlockIIDefinitionFor(500);
    const tax = definition.w4!.metro!.tax!;
    const yieldOfBase = metroV4OpeningPropertyYield({ register: tax.openingRegister ?? [] });
    expect(yieldOfBase).toBeGreaterThan(0);
    expect(Math.abs(tax.openingAnnualRevenue - yieldOfBase)).toBeLessThanOrEqual(yieldOfBase * 0.1);
    expect(definition.w3!.publicDebt!.openingTrailingRevenue).toBe(tax.openingAnnualRevenue);
  });

  test('MT1: five districts cover every place, hubs link, networks carry the opening load', () => {
    const definition = metroTownV4BlockIIDefinitionFor(500);
    const districts = definition.w3!.districts!;
    const allPlaces = metroV4Places(500).map((place) => place.locationId);
    expect(districts.districts.flatMap((district) => district.placeIds).sort()).toEqual(
      [...allPlaces].sort(),
    );
    const spatial = definition.spatial;
    if (spatial.layout !== 'explicit-areas') throw new Error('explicit layout expected');
    // Connectivity: a walk over the links from the old core's hub reaches every place.
    const adjacency = new Map<string, string[]>();
    for (const link of spatial.links) {
      adjacency.set(link.from, [...(adjacency.get(link.from) ?? []), link.to]);
      adjacency.set(link.to, [...(adjacency.get(link.to) ?? []), link.from]);
    }
    const seen = new Set(['old-hub']);
    const queue = ['old-hub'];
    while (queue.length > 0)
      for (const next of adjacency.get(queue.shift()!) ?? [])
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
    expect(seen.size).toBe(allPlaces.length);
    const sector = metroV4OpeningSector(500, 'metro-town-2024-v4');
    const connections = metroV4OpeningConnections(sector);
    const law = districts.utilityLaw!;
    for (const network of law.networks)
      expect(
        network.capacityPerDay,
        `${network.districtId}/${network.carrier}`,
      ).toBeGreaterThanOrEqual(
        connections[network.districtId as keyof typeof connections] * law.demandPerConnectionPerDay,
      );
  });
});
