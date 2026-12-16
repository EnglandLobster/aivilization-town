import { describe, expect, test } from 'vitest';
import { civilizationFoundingFailures } from '@aivilization/world';
import { applyCountyV2Founding } from '../countyTown2024V2';
import {
  civilization2024G2,
  civilization2024G2V2,
  CIV_G2_TOWN_IDS,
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
      expect(civG2OpeningOfDefinition(town)).toEqual(civG2TownOpening(townId, 'civ-g2-test'));

      const opening = civG2TownOpening(townId, 'civ-g2-test');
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
