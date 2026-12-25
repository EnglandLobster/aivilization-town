import { describe, expect, test } from 'vitest';
import {
  assertSpatialTerms,
  extendRoads,
  joinedLot,
  openLand,
  roadHeads,
  roadsAndWater,
  roadTravelSeconds,
  type RoadNetworkGround,
  type RoadNetworkSpatial,
} from '@aivilization/world';
import { COUNTY_LAND_GRANT } from '../base/w3/clauses/land';
import { TOWN_ENDOWMENTS } from '../endowments';
import { endowedTownOpening } from '../townOpening';
import { STREET_TOWN, townMapOf, type TownId } from '.';

const mapOf = (town: TownId, size = 100): RoadNetworkSpatial =>
  townMapOf({
    town,
    opening: endowedTownOpening({ ...town, size, seed: 'map' }),
    homeCapacity: 20,
    includeWater: true,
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

const towns = Object.keys(TOWN_ENDOWMENTS).flatMap((endowment) =>
  ['t03-', 't47-'].map((idPrefix) => ({ endowment, idPrefix })),
);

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
      // What is in town is reached from the market in the time a town takes to cross.
      for (const { locationId } of map.places) {
        const minutes = roadTravelSeconds(map, 'county-market', locationId)! / 60;
        expect(minutes, locationId).toBeLessThan(70);
      }
    },
    30_000,
  );

  test('towns of one landform are not one map', () => {
    const shape = ({ endowment, idPrefix }: TownId) =>
      JSON.stringify(mapOf({ endowment, idPrefix }).roadNodes.map(({ x, y }) => [x, y]));
    expect(new Set(towns.slice(0, 8).map(shape)).size).toBe(8);
    expect(shape(STREET_TOWN)).toBe(shape(STREET_TOWN));
  });

  test('the roads go on stretch by stretch as far as the land allows', () => {
    for (const endowment of ['chengguan', 'hewan', 'lingkou']) {
      const opened = mapOf({ endowment, idPrefix: 'g-' });
      const roads = ({ roadSegments }: RoadNetworkSpatial) => roadSegments.length;
      const room = (map: RoadNetworkSpatial) =>
        openLand(map).reduce((sum, { columns }) => sum + columns.length, 0);
      expect(room(opened)).toBeGreaterThan(0);
      let map = opened;
      for (let next = roadHeads(map)[0]; next !== undefined; next = roadHeads(map)[0]) {
        map = extendRoads(map, next.stretchId);
        assertSpatialTerms(map);
      }
      expect(map.growth!.roadSegments).toEqual([]);
      expect(roads(map)).toBe(roads(opened) + opened.growth!.roadSegments.length);
      expect(room(map)).toBeGreaterThan(room(opened));
      // Whatever lot is joined from the open cells stands clear of all there is.
      const covered = roadsAndWater(map);
      for (const place of map.places) covered.cover(inside(place.ground!));
      for (const parcel of map.parcels) covered.cover(inside(lotOf(parcel)));
      let lots = 0;
      for (const strip of openLand(map))
        for (let from = 0; from + 3 <= strip.columns.length; from += 3) {
          const lot = joinedLot(strip, from, 3, 4)!;
          if (lot.depthM < 15) continue;
          lots += 1;
          const room_ = { ...lot, widthM: lot.widthM - 1.5, depthM: lot.depthM - 1.5 };
          expect(covered.free(room_), strip.street).toBe(true);
          covered.cover(room_);
        }
      expect(lots).toBeGreaterThan(100);
    }
  }, 60_000);
});
