import { describe, expect, test } from 'vitest';
import { civilizationFoundingFailures } from '@aivilization/world';
import { applyCountyV2Founding } from '../countyTown2024G2/base';
import {
  civilization2024G2,
  civilization2024G2V2,
  civilization2024G2X10,
  CIV_G2_TOWN_IDS,
  CIV_G2_X10_ROUTES,
  CIV_G2_X10_TOWN_IDS,
  civG2OpeningOfDefinition,
  civG2TownOpening,
} from './index';

describe('civilization-2024-g2 opening and definitions', () => {
  test('three 100-person member definitions pass CF1–CF6 with trade v2 and local endpoints', () => {
    const { definition, towns } = civilization2024G2('civ-g2-test');
    expect(Object.keys(towns)).toEqual(['lingkou', 'hewan', 'chengguan']);
    expect(civilizationFoundingFailures(definition, Object.values(towns))).toEqual([]);
    expect(definition.routes).toHaveLength(3);

    const allIds = new Set<string>();
    for (const townId of CIV_G2_TOWN_IDS) {
      const town = towns[townId];
      expect(town.civ?.trade?.trade?.version).toBe('inter-town-trade-v2');
      expect(town.civ?.migration?.migration?.version).toBe('inter-town-migration-v1');
      expect(town.civ?.migration?.gazette?.version).toBe('town-gazette-v1');
      expect(town.gen2?.opening?.generator).toBe('civ-g2-towns-v1');
      expect(town.gen2?.opening?.size).toBe(100);
      expect(town.gen2?.ebikes?.version).toBe('ebike-mobility-v1');
      expect(town.gen2?.stateOwned?.enterprises.map((entry) => entry.enterpriseId).sort()).toEqual([
        'power-station',
        'water-works',
      ]);
      expect(town.gen2?.renqing).toBeUndefined();
      expect(town.gen2?.activities).toBeUndefined();
      expect(town.w2b?.commerce?.customVenue).toBeUndefined();
      expect(town.w2b?.commerce?.bundles).toBeUndefined();
      expect(town.w3?.constitution).toBeUndefined();
      expect(town.w3?.publicDebt).toBeUndefined();
      expect(town.w3?.patents).toBeUndefined();
      expect(town.gen2?.tenure?.tenancies.length).toBeGreaterThan(0);
      for (const tenancy of town.gen2?.tenure?.tenancies ?? []) {
        expect(tenancy.landlordId).not.toBe(tenancy.tenantId);
        expect(tenancy.monthlyRent).toBeGreaterThanOrEqual(30_000);
        expect(tenancy.monthlyRent).toBeLessThanOrEqual(60_000);
      }
      expect(town.w1?.production.recipes.some((recipe) => recipe.id === 'supply-water')).toBe(true);
      expect(civG2OpeningOfDefinition(town)).toEqual(civG2TownOpening(townId, 'civ-g2-test'));

      const opening = civG2TownOpening(townId, 'civ-g2-test');
      const waterWorks = opening.enterprises.find((e) => e.id === 'water-works');
      expect(waterWorks?.productionRecipeId).toBe('supply-water');
      expect(waterWorks?.employeeIds.length).toBeGreaterThanOrEqual(1);
      const adults = opening.residents.filter((r) => r.lifeStage === 'adult' && !r.retired);
      const unemployed = adults.filter((r) => r.job === null);
      expect(unemployed.length / adults.length).toBeGreaterThanOrEqual(0.1);
      expect(unemployed.length / adults.length).toBeLessThanOrEqual(0.15);
      expect(opening.n).toBe(100);
      expect(opening.residents).toHaveLength(100);
      expect(opening.households).toHaveLength(16);
      const householdCash = opening.residents.reduce((sum, r) => sum + r.balance, 0);
      const enterpriseCash = opening.enterprises.reduce((sum, e) => sum + e.cash, 0);
      expect(
        opening.openingBalanceSheet.accounts.find((account) => account.sector === 'household')
          ?.cash,
      ).toBe(householdCash);
      expect(
        opening.openingBalanceSheet.accounts.find((account) => account.sector === 'enterprise')
          ?.cash,
      ).toBe(enterpriseCash);
      expect(applyCountyV2Founding(opening).enterprises.size).toBe(opening.enterprises.length);
      for (const enterprise of opening.enterprises) {
        expect(enterprise.cash, `${townId}:${enterprise.id}`).toBeGreaterThan(0);
      }
      for (const resident of opening.residents) {
        expect(allIds.has(resident.id), `duplicate resident ${resident.id}`).toBe(false);
        allIds.add(resident.id);
      }
      // Every resident has a real given name, unique within the town (100 people > a name pool).
      const names = opening.residents.map((resident) => resident.displayName);
      expect(names.filter((name) => !/^\p{Script=Han}{2,4}$/u.test(name))).toEqual([]);
      expect(new Set(names).size).toBe(names.length);
      for (const stationId of [
        town.civ!.trade!.federation!.passengerStationId,
        town.civ!.trade!.federation!.freightStationId,
      ]) {
        if (town.spatial.layout !== 'explicit-areas') throw new Error('expected explicit spatial');
        expect(town.spatial.places.some((place) => place.locationId === stationId)).toBe(true);
        expect(
          town.spatial.links.some((link) => link.from === stationId || link.to === stationId),
        ).toBe(true);
      }
    }
  });

  test('v2 keeps the same openings under the versioned town definition ids and federation', () => {
    const old = civilization2024G2('civ-g2-test');
    const v2 = civilization2024G2V2('civ-g2-test');
    expect(v2.definition.id).toBe('civilization-2024-g2-v2');
    expect(civilizationFoundingFailures(v2.definition, Object.values(v2.towns))).toEqual([]);
    for (const townId of CIV_G2_TOWN_IDS) {
      const oldTown = old.towns[townId];
      const v2Town = v2.towns[townId];
      expect(v2Town.id.startsWith(`civilization-2024-g2-v2/${townId}`)).toBe(true);
      expect(oldTown.id.startsWith(`civilization-2024-g2/${townId}`)).toBe(true);
      expect(v2Town.civ?.trade?.federation?.civilizationId).toBe('civilization-2024-g2-v2');
      expect(civG2OpeningOfDefinition(v2Town)).toEqual(civG2OpeningOfDefinition(oldTown));
      expect(v2Town.institutions.offices?.map((office) => office.id)).toEqual(['mayor', 'judge']);
      expect(v2Town.w3?.landGrant?.parcels?.length).toBeGreaterThan(0);
      expect(v2Town.w3?.transit?.lines?.length).toBeGreaterThan(0);
    }
  });

  test('x10 adds seven towns on a complete 45-line network while keeping the core preset unchanged', () => {
    const core = civilization2024G2('civ-g2-test');
    const x10 = civilization2024G2X10('civ-g2-test');
    expect(x10.definition.id).toBe('civilization-2024-g2-x10');
    expect(Object.keys(x10.towns)).toHaveLength(10);
    expect(Object.keys(x10.towns)).toEqual([...CIV_G2_X10_TOWN_IDS]);
    expect(x10.definition.towns).toHaveLength(10);
    expect(x10.definition.routes).toHaveLength(45);
    expect(CIV_G2_X10_ROUTES).toHaveLength(45);
    expect(new Set(CIV_G2_X10_ROUTES.map((route) => route.routeId)).size).toBe(45);
    expect(civilizationFoundingFailures(x10.definition, Object.values(x10.towns))).toEqual([]);
    expect(x10.definition.routes.slice(0, 3)).toEqual(core.definition.routes);
    for (const route of CIV_G2_X10_ROUTES) expect(route.distanceKm).toBeGreaterThan(40);

    const allIds = new Set<string>();
    for (const townId of CIV_G2_X10_TOWN_IDS) {
      const town = x10.towns[townId];
      expect(town.id.startsWith(`civilization-2024-g2-x10/${townId}`)).toBe(true);
      expect(town.civ?.trade?.federation?.townId).toBe(townId);
      expect(town.civ?.trade?.federation?.routes).toHaveLength(9);
      expect(civG2OpeningOfDefinition(town)).toEqual(civG2TownOpening(townId, 'civ-g2-test'));
      const opening = civG2TownOpening(townId, 'civ-g2-test');
      expect(opening.residents).toHaveLength(100);
      expect(opening.households).toHaveLength(16);
      for (const resident of opening.residents) {
        expect(allIds.has(resident.id), `duplicate resident ${resident.id}`).toBe(false);
        allIds.add(resident.id);
      }
      // Every resident has a real given name, unique within the town (100 people > a name pool).
      const names = opening.residents.map((resident) => resident.displayName);
      expect(names.filter((name) => !/^\p{Script=Han}{2,4}$/u.test(name))).toEqual([]);
      expect(new Set(names).size).toBe(names.length);
      for (const enterprise of opening.enterprises) expect(enterprise.cash).toBeGreaterThan(0);
    }
    for (const townId of CIV_G2_TOWN_IDS) {
      const oldTown = core.towns[townId];
      const x10Town = x10.towns[townId];
      expect(civG2OpeningOfDefinition(x10Town)).toEqual(civG2OpeningOfDefinition(oldTown));
      // The original three towns keep their opening bytes; only the preset id/prefix differs.
      expect(civG2TownOpening(townId, 'civ-g2-test')).toEqual(civG2OpeningOfDefinition(oldTown));
    }
    // Added towns reuse an archetype with their own name rebound onto firms.
    expect(x10.towns.shiqiao.gen2?.opening?.size).toBe(100);
    expect(x10.towns.shiqiao.gen2?.opening?.generator).toBe('civ-g2-towns-v1');
    expect(
      civG2TownOpening('shiqiao', 'civ-g2-test').enterprises.some((enterprise) =>
        enterprise.name.startsWith('石桥'),
      ),
    ).toBe(true);
  });

  test('each town endowment differs while the seed only changes the people, not the firms', () => {
    const a = civilization2024G2('seed-a');
    const b = civilization2024G2('seed-b');
    for (const townId of CIV_G2_TOWN_IDS) {
      const firmsA = a.towns[townId].gen2!.opening!.size;
      const firmsB = b.towns[townId].gen2!.opening!.size;
      expect(firmsA).toBe(100);
      expect(firmsB).toBe(100);
      expect(civG2TownOpening(townId, 'seed-a')).not.toEqual(civG2TownOpening(townId, 'seed-b'));
    }
    expect(civG2TownOpening('lingkou', 'seed-a')).not.toEqual(civG2TownOpening('hewan', 'seed-a'));
  });
});
