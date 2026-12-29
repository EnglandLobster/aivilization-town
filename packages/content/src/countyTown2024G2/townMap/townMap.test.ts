import { describe, expect, test } from 'vitest';
import {
  assertSpatialTerms,
  extendRoads,
  LAND_DEPTH_M,
  roadHeads,
  roadsAndWater,
  metresBetween,
  streetsOf,
  townLand,
  type RoadNetworkGround,
  type RoadNetworkSpatial,
} from '@aivilization/world';
import { COUNTY_LAND_GRANT } from '../base/w3/clauses/land';
import { TOWN_ENDOWMENTS } from '../endowments';
import { endowedTownOpening } from '../townOpening';
import { townTraffic } from '../traffic';
import { STREET_TOWN, townMapOf, type TownId } from '.';

const mapOf = (town: TownId, size = 100): RoadNetworkSpatial =>
  townMapOf({
    town,
    opening: endowedTownOpening({ ...town, size, seed: 'map' }),
    homeCapacity: 20,
  });
const lotOf = (parcel: RoadNetworkSpatial['parcels'][number]): RoadNetworkGround => ({
  x: parcel.x + parcel.widthM / 2,
  y: parcel.y + parcel.heightM / 2,
  widthM: parcel.widthM,
  depthM: parcel.heightM,
  facing: parcel.facing ?? 0,
});
/** Lots are laid edge to edge, and a bend of the road is drawn in short straight pieces. */
const inside = (ground: RoadNetworkGround) => ({
  ...ground,
  widthM: ground.widthM - 1,
  depthM: ground.depthM - 1,
});

const towns = Object.keys(TOWN_ENDOWMENTS).map((endowment, index) => ({
  endowment,
  idPrefix: index % 2 === 0 ? 't03-' : 't47-',
}));

describe('a map for every town', () => {
  test.each(towns)(
    '$endowment $idPrefix: lots, roads and water keep clear of each other',
    (town) => {
      const map = mapOf(town, town.idPrefix === 't03-' ? 40 : 300);
      assertSpatialTerms(map);
      const covered = roadsAndWater(map);
      const commons = map.parcels.filter(({ use }) => use === 'commons');
      const lots = [
        ...map.places.map((place) => [place.locationId, place.ground!] as const),
        ...map.parcels
          .filter((parcel) => !commons.includes(parcel))
          .map((parcel) => [parcel.parcelId, lotOf(parcel)] as const),
      ];
      for (const [id, ground] of lots) {
        expect(covered.free(inside(ground)), id).toBe(true);
        covered.cover(inside(ground));
      }
      for (const { parcelId, areaSqm } of COUNTY_LAND_GRANT.parcels) {
        const lot = map.parcels.find((one) => one.parcelId === parcelId)!;
        expect(Math.round(lot.widthM * lot.heightM), parcelId).toBe(areaSqm);
      }
      const streets = streetsOf(map);
      // What is in town is reached from the market in the time a town takes to cross.
      for (const { locationId } of map.places) {
        const metres = metresBetween(
          streets,
          streets.doors['county-market']!,
          streets.doors[locationId]!,
        )!;
        const minutes = metres / townTraffic(town).pace.walk / 60;
        expect(minutes, locationId).toBeLessThan(70);
      }
    },
    30_000,
  );

  test('towns of one landform are not one map', () => {
    const shape = ({ endowment, idPrefix }: TownId) =>
      JSON.stringify(mapOf({ endowment, idPrefix }).roadNodes.map(({ x, y }) => [x, y]));
    const [{ endowment }] = towns as [TownId];
    const alike = ['t03-', 't47-', 't48-'].map((idPrefix) => shape({ endowment, idPrefix }));
    expect(new Set(alike).size).toBe(3);
    expect(shape(STREET_TOWN)).toBe(shape(STREET_TOWN));
  }, 30_000);

  test('the roads go on stretch by stretch as far as the land allows', () => {
    for (const endowment of ['chengguan', 'hewan', 'lingkou']) {
      const opened = mapOf({ endowment, idPrefix: 'g-' });
      const roads = ({ roadSegments }: RoadNetworkSpatial) => roadSegments.length;
      const room = (map: RoadNetworkSpatial) =>
        townLand(map).frontages.reduce(
          (sum, { depth }) => sum + depth.filter((metres) => metres >= 12).length,
          0,
        );
      expect(room(opened)).toBeGreaterThan(0);
      let map = opened;
      for (let next = roadHeads(map)[0]; next !== undefined; next = roadHeads(map)[0]) {
        map = extendRoads(map, next.stretchId);
        assertSpatialTerms(map);
      }
      expect(map.growth!.roadSegments).toEqual([]);
      expect(roads(map)).toBe(roads(opened) + opened.growth!.roadSegments.length);
      expect(room(map)).toBeGreaterThan(room(opened));
      expect(Math.max(...townLand(map).frontages.flatMap(({ depth }) => depth))).toBe(LAND_DEPTH_M);
    }
  }, 60_000);
});
