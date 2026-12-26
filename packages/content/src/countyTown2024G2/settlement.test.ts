import { describe, expect, test } from 'vitest';
import {
  applySettlementDay,
  CoveredGround,
  decideRoad,
  foundSettlement,
  landOf,
  roadsAndWater,
  settledMap,
  settlementDay,
  withLaidRoad,
  type LaidRoad,
  type LandMap,
  type SettlementState,
} from '@aivilization/world';
import { townSettlement } from './settlement';
import { endowedTownOpening } from './townOpening';
import { townMapOf } from './townMap';

const towns = [
  ['chengguan', 'cg-'],
  ['hewan', 'hw-'],
  ['lingkou', 'lk-'],
] as const;
const found = (endowment: string, idPrefix: string) => {
  const map = townMapOf({
    town: { endowment, idPrefix },
    opening: endowedTownOpening({ endowment, idPrefix, size: 40, seed: 'grow' }),
    homeCapacity: 20,
    includeWater: true,
  });
  const terms = townSettlement(endowment, []).town;
  const { state } = foundSettlement({ seed: 's', terms, map, land: landOf, residentShops: 10 });
  const live = (from: SettlementState, first: number, last: number) => {
    let now = from;
    for (let day = first; day <= last; day += 1)
      now = applySettlementDay(
        now,
        settlementDay(now, {
          day,
          terms,
          map: settledMap(map, now.roads),
          land: landOf,
          residentShops: 10,
        }),
      );
    return now;
  };
  return { map, state, live };
};
const housesOf = (state: SettlementState) => Object.values(state.houses);
/** Every house on ground of its own: off the roads, the water and everybody's land. */
function expectApart(map: LandMap, state: SettlementState) {
  const covered = roadsAndWater(settledMap(map, state.roads));
  const inside = <T extends { widthM: number; depthM: number }>(one: T) => ({
    ...one,
    widthM: one.widthM - 1,
    depthM: one.depthM - 1,
  });
  for (const { ground } of map.places) if (ground !== undefined) covered.cover(ground);
  for (const { x, y, widthM, heightM, facing = 0 } of map.parcels)
    covered.cover(
      inside({ x: x + widthM / 2, y: y + heightM / 2, widthM, depthM: heightM, facing }),
    );
  const among = new CoveredGround();
  for (const { houseId, ground } of housesOf(state)) {
    expect(covered.free(inside(ground)), houseId).toBe(true);
    expect(among.free(inside(ground)), houseId).toBe(true);
    among.cover(inside(ground));
  }
}

describe('a town of ordinary people', () => {
  test.each(towns)(
    '%s opens as a town and goes on growing outwards',
    (endowment, idPrefix) => {
      const { map, state, live } = found(endowment, idPrefix);
      expect(housesOf(state).length).toBeGreaterThan(200);
      expectApart(map, state);
      const later = live(state, 1, 30);
      expectApart(map, later);
      const growth = housesOf(later).length / housesOf(state).length;
      expect(growth).toBeGreaterThan(1.15);
      expect(growth).toBeLessThan(1.6);
      expect(later.roads.length).toBeGreaterThan(state.roads.length);
      // What it builds is lived in at once.
      for (const { houseId, homes, openedOn = 0, firstLivedOn = 30 } of housesOf(later))
        if (homes > 0 && openedOn > 0)
          expect(firstLivedOn - openedOn, houseId).toBeLessThanOrEqual(3);
      // The same seed, the same town.
      expect(live(found(endowment, idPrefix).state, 1, 30)).toEqual(later);
    },
    60_000,
  );

  test('along a road of any course the town builds by itself; over water or ground of somebody it is refused', () => {
    const { map, state, live } = found('chengguan', 'cg-');
    const road = (points: LaidRoad['points']): LaidRoad => ({
      roadId: 'x',
      name: '新开路',
      kind: 'street',
      widthM: 10,
      zone: 'home',
      points,
    });
    const decide = (points: LaidRoad['points']) =>
      decideRoad({
        map: settledMap(map, state.roads),
        houses: housesOf(state),
        road: road(points),
      });
    // From every corner of the town a road that leaves it aslant and bends.
    const { middle } = map;
    const ways = map.roadNodes
      .filter(({ kind }) => kind === 'intersection')
      .flatMap((node) => {
        const out = Math.atan2(node.y - middle!.y, node.x - middle!.x);
        return [-0.9, 0, 0.9].map((turn) =>
          Array.from({ length: 9 }, (_, i) => ({
            x: node.x + Math.cos(out + turn - (turn * i) / 5) * i * 22,
            y: node.y + Math.sin(out + turn - (turn * i) / 5) * i * 22,
          })),
        );
      })
      .map(decide);
    const laid = ways.find((way) => way.accepted);
    if (laid === undefined || !laid.accepted) throw new Error('no way out of town');
    const later = live(withLaidRoad(state, laid.road), 1, 12);
    expectApart(map, later);
    expect(housesOf(later).filter(({ street }) => street === '新开路').length).toBeGreaterThan(8);

    const { points } = map.waters![0]!;
    const bank = map.roadNodes.reduce((best, node) =>
      Math.abs(node.y - points[0]!.y) < Math.abs(best.y - points[0]!.y) ? node : best,
    );
    expect(decide([bank, { x: bank.x + 5, y: bank.y + 160 }])).toMatchObject({ accepted: false });
    const house = housesOf(state)[0]!.ground;
    const front = {
      x: house.x + Math.sin(house.facing) * 25,
      y: house.y + Math.cos(house.facing) * 25,
    };
    const over = decide([
      front,
      { x: house.x - Math.sin(house.facing) * 40, y: house.y - Math.cos(house.facing) * 40 },
    ]);
    expect(over).toMatchObject({ accepted: false });
  }, 60_000);
});
