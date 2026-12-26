/**
 * The ground plan of a town before anybody opens a shop in it: its streets as its land shapes them
 * (`landforms.ts`), the lots cut along them for its places and for the land the town grants, and what
 * everything is called. It follows from the town's endowment and its id alone, so a town keeps its
 * map whoever comes to live there. Metres, one to one.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import {
  besideRoad,
  CoveredGround,
  type MapPoint,
  type RoadNetworkGround,
  type RoadNetworkMap,
  Track,
  type RoadNetworkSegment,
} from '@aivilization/world';
import { deepFreeze } from '../../deepFreeze';
import { COUNTY_LAND_GRANT } from '../base/w3/clauses/land';
import { placeOfEmployer, placeOfFirm, townEndowment } from '../endowments';
import { distance, laidThrough, type Corner } from './corners';
import { layoutOf, ROAD_WIDTHS, type Layout, type Outlying, type Way } from './landforms';
import { ROAD_NAMES, STREET_NAMES } from './names';
import { placesWith, TOWN_HOME_IDS, toLetAt, townPlace, type TownPlace } from './places';

export type RentBand = 'prime' | 'main' | 'side' | 'back' | 'outer';
/** A lot on one side of a street. */
export type Plot = {
  /** The stretch of road to come that it lies on: the town opens with it. */
  readonly stretchId?: string;
  readonly ground: RoadNetworkGround;
  /** Its street's name, or the square. */
  readonly block: string;
  readonly rentBand: RentBand;
};
/** Where the town's stations stand, by the gate, once there are other towns to go to. */
export const STATION_SITES = ['passenger-station', 'freight-station'] as const;
export type StationSite = (typeof STATION_SITES)[number];
export type SitedPlace = Plot & {
  /** The name of the street its door is on. */
  readonly street: string;
  readonly door: MapPoint;
  readonly nodeId: string;
};

export type Geography = {
  readonly sites: ReadonlyMap<string, SitedPlace>;
  /** The lots of `COUNTY_LAND_GRANT`, by parcel. */
  readonly granted: ReadonlyMap<string, Plot>;
  readonly map: Required<
    Pick<
      RoadNetworkMap,
      | 'mapBounds'
      | 'blocks'
      | 'roadNodes'
      | 'roadSegments'
      | 'landUses'
      | 'waters'
      | 'square'
      | 'middle'
      | 'bank'
      | 'growth'
    >
  > &
    Pick<RoadNetworkMap, 'rail'>;
  /** Lots for the land that comes with an opening, each as near to its place as there is room. */
  readonly surveyor: (
    lots?: RoadNetworkMap['parcels'],
  ) => (locationId: string, areaSqm: number) => Plot;
};

export const SQUARE = { widthM: 58, depthM: 35 } as const;
/** The bank on the square, along it and back from it. */
const BANK = [15, 13] as const;
/** The railway station outside the gate. */
const RAILWAY_STATION = { widthM: 50, depthM: 24 } as const;
const RAILWAY_M = 13;
/** Homesteads are given out beyond the middle of the town. */
const MIDDLE_M = 125;
const MARGIN_M = 40;
/** Fronts and corners closer together than this along a street are one point. */
const NODE_GAP_M = 2;
/** Lots of places and granted land are looked for in steps of so many metres. */
const STEP_M = 5;
const ZONES: Readonly<Record<Way['quarter'], RoadNetworkSegment['zone']>> = {
  high: 'shop',
  water: 'shop',
  home: 'home',
  work: 'work',
  gate: 'work',
  out: undefined,
};
const LOADED = /transport|warehouse|timber-yard|sawmill|carpentry/u;
const SQUARE_BLOCK = '集市广场';

type Site = { readonly way: Way; readonly s: number; readonly ground: RoadNetworkGround };

/** How far each point of the open streets is from the middle of the town, along the streets. */
function distancesFrom(layout: Layout, open: readonly Way[], corners: readonly Corner[]) {
  const stops = open.map((way) =>
    corners
      .flatMap((corner, id) => (corner.on.has(way.key) ? [{ id, s: corner.on.get(way.key)! }] : []))
      .sort((a, b) => a.s - b.s),
  );
  const main = open.find((way) => way.key === 'main')!;
  const start = main.track.nearest(layout.centre).s;
  const reached = new Map(
    stops[open.indexOf(main)]!.map(({ id, s }) => [id, Math.abs(s - start)] as const),
  );
  for (let changed = true; changed; ) {
    changed = false;
    for (const line of stops)
      for (let i = 1; i < line.length; i += 1) {
        const [a, b] = [line[i - 1]!, line[i]!];
        for (const [from, to] of [
          [a, b],
          [b, a],
        ] as const) {
          const far = (reached.get(from.id) ?? Infinity) + Math.abs(b.s - a.s);
          if (far < (reached.get(to.id) ?? Infinity) - 1e-6) {
            reached.set(to.id, far);
            changed = true;
          }
        }
      }
  }
  return (way: Way, s: number): number =>
    Math.min(
      way === main ? Math.abs(s - start) : Infinity,
      ...stops[open.indexOf(way)]!.map((stop) => reached.get(stop.id)! + Math.abs(stop.s - s)),
    );
}

function drawGeography(endowment: string, idPrefix: string): Geography {
  const { land, firms, posts } = townEndowment(endowment);
  // Ground for all its trades and premises may need, however many people it opens with.
  const places = placesWith(
    [
      ...firms.map(placeOfFirm),
      ...posts.map(({ employer }) => placeOfEmployer(employer)),
      'county-appliance',
      'county-water',
    ],
    toLetAt(Infinity),
  );
  const rng = createSeededRandom(`town-map:${endowment}:${idPrefix}`);
  const layout = layoutOf(land.form, land.faces, rng);
  const widths = ROAD_WIDTHS[land.form];
  const { waters, centre } = layout;
  const { ways, corners } = laidThrough(layout.ways);
  const open = ways.filter((way) => way.later !== true);
  const farFrom = distancesFrom(layout, open, corners);

  // Nothing is laid out where a road runs or may come to run, in the water, or on the square.
  const covered = new CoveredGround();
  const taken: RoadNetworkGround[] = [];
  const cover = (ground: RoadNetworkGround) => {
    covered.cover(ground);
    taken.push(ground);
  };
  const surroundings = (into: CoveredGround) => {
    for (const way of ways) into.coverLine(way.track.points, widths[way.kind]);
    for (const water of waters) into.coverLine(water.track.points, water.widthM + 3);
  };
  surroundings(covered);

  // The square opens beside the main street, where there is the more room, else to the north.
  const main = open.find((way) => way.key === 'main')!;
  const middle = main.track.nearest(centre).s;
  const onSquare = (side: 1 | -1, along: number, back: number, widthM: number, depthM: number) => {
    const front = main.track.sample(middle);
    const flat = { x: front.x + front.tx * along, y: front.y + front.ty * along };
    const [nx, ny] = [-front.ty * side, front.tx * side];
    const off = widths.main / 2 + back + depthM / 2;
    return {
      x: flat.x + nx * off,
      y: flat.y + ny * off,
      widthM,
      depthM,
      facing: Math.atan2(-nx, -ny),
    };
  };
  const squareOn = (side: 1 | -1, back: number) => {
    const hall = townPlace('county-office').ground;
    const market = townPlace('county-market').ground;
    const square = onSquare(side, 0, back, SQUARE.widthM, SQUARE.depthM);
    const office = onSquare(side, 0, back + SQUARE.depthM, ...hall);
    // The market looks onto the square from its side.
    const beside = [0.1, 2, 4, 6, 8, 10].map((more) =>
      onSquare(side, (SQUARE.widthM + market[1]) / 2, back + more, market[1], market[0]),
    );
    const lane = beside.find((one) => covered.free(one)) ?? beside[0]!;
    const across = Math.atan2(square.x - lane.x, square.y - lane.y);
    const facing = [square.facing + Math.PI / 2, square.facing - Math.PI / 2].sort(
      (a, b) => Math.cos(b - across) - Math.cos(a - across),
    )[0]!;
    const vault = [0.1, 2, 4, 6, 8, 10, 14, 18]
      .map((more) =>
        onSquare(side, -(SQUARE.widthM + BANK[1]) / 2 - 0.2, back + more, BANK[1], BANK[0]),
      )
      .find((one) => covered.free(one));
    return {
      side,
      square,
      // It looks across the square at the market.
      bank:
        vault === undefined
          ? undefined
          : { ...vault, widthM: BANK[0], depthM: BANK[1], facing: facing + Math.PI },
      office,
      market: { ...lane, widthM: market[0], depthM: market[1], facing },
      north: Math.cos(square.facing),
    };
  };
  // On a bend it keeps back until its corners are clear of the street.
  const place = [0.1, 1, 2, 3, 4, 5]
    .flatMap((back) => ([1, -1] as const).map((side) => ({ back, ...squareOn(side, back) })))
    .filter(
      ({ square, office, market, bank }) =>
        bank !== undefined && [square, office, market].every((one) => covered.free(one)),
    )
    .sort((a, b) => Math.sign(b.north) - Math.sign(a.north) || a.back - b.back)[0];
  if (place === undefined) throw new Error(`town-map-no-square:${endowment}:${idPrefix}`);
  cover(place.square);
  cover(place.bank!);

  // Every lot any street has, as somebody looking for ground finds them.
  const fronts = new Map<string, number[]>();
  const corner = new Map(
    ways.map((way) => [way.key, corners.flatMap((one) => one.on.get(way.key) ?? [])]),
  );
  const freeFront = (way: Way, s: number, gap: number) =>
    [...corner.get(way.key)!, ...(fronts.get(way.key) ?? [])].every(
      (other) => Math.abs(other - s) >= gap,
    );
  const candidates = (
    [widthM, depthM]: readonly [number, number],
    list: readonly Way[],
    cost: (way: Way, s: number, ground: RoadNetworkGround) => number,
    /** Metres behind the front of the street, for what needs no front of its own. */
    backs: readonly number[] = [0],
  ) =>
    list
      .flatMap((way) => {
        const out: (Site & { readonly cost: number })[] = [];
        for (let s = widthM / 2; s <= way.track.length - widthM / 2; s += STEP_M)
          for (const side of [1, -1] as const)
            for (const back of backs) {
              const ground = besideRoad(way.track, s, side, widths[way.kind], {
                widthM,
                depthM,
                back,
              });
              out.push({ way, s, ground, cost: cost(way, s, ground) });
            }
        return out;
      })
      .sort((a, b) => a.cost - b.cost);
  /** Where a street bends towards a lot, the lot keeps back from it. */
  const fitted = (found: Site, on: CoveredGround): Site | undefined => {
    for (const back of [0.05, 0.5, 1.2, 2.5]) {
      const { ground } = found;
      const moved = {
        ...ground,
        x: ground.x - Math.sin(ground.facing) * back,
        y: ground.y - Math.cos(ground.facing) * back,
      };
      if (on.free({ ...moved, widthM: moved.widthM - 0.1, depthM: moved.depthM - 0.05 }))
        return { ...found, ground: moved };
    }
    return undefined;
  };
  const firstFit = (list: readonly Site[], on: CoveredGround): Site | undefined => {
    for (const one of list) {
      const site = fitted(one, on);
      if (site !== undefined) return site;
    }
    return undefined;
  };

  // Places choose in turn: the quarter a trade belongs in first, then how far out it stands.
  const sites = new Map<string, Site>();
  /** Its door opens on the street at a point no other door or corner has. */
  const doorAt = (locationId: string, site: Site) => {
    const at = [0, 2.5, -2.5, 5, -5, 7.5, -7.5, 10, -10]
      .map((step) => site.s + step)
      .find(
        (s) =>
          Math.abs(s - site.s) <= Math.max(5, site.ground.widthM / 2) &&
          s > 0 &&
          s < site.way.track.length &&
          freeFront(site.way, s, NODE_GAP_M + 0.4),
      );
    if (at === undefined) return false;
    fronts.set(site.way.key, [...(fronts.get(site.way.key) ?? []), at]);
    sites.set(locationId, { ...site, s: at });
    return true;
  };
  for (const [id, along, ground] of [
    ['county-office', 0, place.office],
    ['county-market', SQUARE.widthM / 2 + 3, place.market],
  ] as const) {
    doorAt(id, { way: main, s: middle + along, ground });
    cover(ground);
  }
  const home = new Set(TOWN_HOME_IDS);
  const shore = (p: MapPoint) =>
    Math.min(...waters.map((water) => water.track.nearest(p).distance - water.widthM / 2));
  const costOf = ({ locationId, site }: TownPlace) => {
    if (typeof site === 'string') {
      const end = layout.outlying[site];
      return (_: Way, __: number, ground: RoadNetworkGround) => distance(ground, end);
    }
    const whim = new Map(open.map((way) => [way, rng.nextFloat() * 22]));
    return (way: Way, s: number, ground: RoadNetworkGround) => {
      const rank = site.quarters.indexOf(way.quarter);
      const others = home.has(locationId)
        ? [...sites].filter(([id]) => home.has(id)).map(([, one]) => distance(one.ground, ground))
        : [];
      return (
        (rank < 0 ? 400 : rank * 45) +
        0.6 * Math.abs(farFrom(way, s) - site.nearM) +
        whim.get(way)! -
        // Homes keep apart, so that every part of the town has its own.
        0.5 * (others.length === 0 ? 0 : Math.min(130, ...others)) +
        // Where people live on the water, what is heavy is loaded from the bank.
        (locationId === 'county-fishpond' || (land.form === 'bend' && LOADED.test(locationId))
          ? 1.5 * shore(ground)
          : 0)
      );
    };
  };
  const settle = (locationId: string, size: readonly [number, number], list: readonly Site[]) => {
    for (const one of list) {
      const site = fitted(one, covered);
      if (site === undefined || !doorAt(locationId, site)) continue;
      cover(site.ground);
      return;
    }
    throw new Error(`town-map-no-room:${endowment}:${idPrefix}:${locationId}:${size.join('x')}`);
  };
  const inTown = open.filter((way) => way.quarter !== 'out');
  const roadTo = (site: Outlying) => open.filter((way) => way.key === site);
  for (const one of places) {
    if (sites.has(one.locationId)) continue;
    settle(
      one.locationId,
      one.ground,
      candidates(
        one.ground,
        typeof one.site === 'string'
          ? roadTo(one.site)
          : inTown.filter((way) => way.kind !== 'rural'),
        costOf(one),
      ),
    );
    if (one.locationId === 'county-gate')
      for (const station of STATION_SITES) {
        const gate = sites.get('county-gate')!.ground;
        settle(
          station,
          [30, 20],
          candidates([30, 20], inTown, (_, __, ground) => distance(ground, gate)),
        );
      }
  }

  // The land the town grants: shops by the square, homesteads together at the quiet edge, sites
  // for workshops where the others are.
  const granted = new Map<string, Site>();
  const together: Partial<Record<string, RoadNetworkGround>> = {};
  for (const { parcelId, areaSqm, use } of COUNTY_LAND_GRANT.parcels) {
    const size = LOT_SIZES[areaSqm];
    if (size === undefined) throw new Error(`town-map-lot-size:${areaSqm}`);
    const site = firstFit(
      candidates(size, inTown, (way, s, ground) => {
        const first = together[use];
        const wanted = use === 'commercial' ? 'high' : use === 'industrial' ? 'work' : 'home';
        const near = use === 'commercial' ? 30 : use === 'industrial' ? 200 : 190;
        return (
          (way.quarter === wanted ? 0 : 150) +
          0.5 * Math.abs(farFrom(way, s) - near) +
          (use !== 'residential' ? 0 : distance(ground, centre) < MIDDLE_M ? 80 : 0) +
          (first === undefined ? 0 : distance(first, ground))
        );
      }),
      covered,
    );
    if (site === undefined)
      throw new Error(`town-map-no-room:${endowment}:${idPrefix}:${parcelId}`);
    together[use] ??= site.ground;
    cover(site.ground);
    granted.set(parcelId, site);
  }

  /**
   * The railway passes across the road that leaves, beyond all the town may come to build on, with a
   * station on the town's side. A town in the bend of a river has none: ships came first.
   */
  const railway = ((): { points: MapPoint[]; station: RoadNetworkGround } | undefined => {
    const away = ways.find((way) => way.key === 'away')?.track;
    if (land.form === 'bend' || away === undefined) return undefined;
    const streets = ways.filter((way) => way.quarter !== 'out').flatMap((way) => way.track.points);
    for (let far = 20; far < away.length - 20; far += 8) {
      const p = away.sample(far);
      const from = away.sample(0);
      const out = { x: p.x - from.x, y: p.y - from.y };
      const length = Math.hypot(out.x, out.y);
      const [ox, oy] = [out.x / length, out.y / length];
      const line = new Track(
        [-1250, -500, 0, 500, 1250].map((t) => {
          const more = Math.abs(t) > 600 ? 60 : 0;
          return { x: p.x + ox * more - oy * t, y: p.y + oy * more + ox * t };
        }),
      );
      const isClear =
        streets.every((one) => line.nearest(one).distance > 45) &&
        taken.every((one) => line.nearest(one).distance > 12 + one.widthM / 2) &&
        Object.values(layout.outlying).every((one) => line.nearest(one).distance > LAND_USE_M);
      if (!isClear) continue;
      const middleAt = line.nearest(p).s;
      for (const t of [40, -40, 56, -56, 76, -76]) {
        const q = line.sample(middleAt + t);
        const back = RAILWAY_STATION.depthM / 2 + RAILWAY_M / 2 + 0.5;
        const station = {
          x: q.x - ox * back,
          y: q.y - oy * back,
          ...RAILWAY_STATION,
          facing: Math.atan2(-ox, -oy),
        };
        if (covered.free(station)) return { points: [...line.points], station };
      }
    }
    return undefined;
  })();
  if (railway !== undefined) {
    cover(railway.station);
    covered.coverLine(railway.points, RAILWAY_M);
  }

  // Names: a street is called after the school, the office or the gate on it, else as people of
  // such land call their streets.
  const pool = STREET_NAMES[land.form];
  const start = Math.floor(rng.nextFloat() * pool.others.length);
  const spare = pool.others.map((_, i) => pool.others[(start + i) % pool.others.length]!);
  const pick = (list: readonly string[]) => list[Math.floor(rng.nextFloat() * list.length)]!;
  const called = new Map<string, string>([
    ['main', pick(pool.main)],
    [land.form === 'plain' ? 'bank' : land.form === 'bend' ? 'far' : 'over', pick(pool.water)],
    ...ROAD_OF.map(([key, road]) => [key, ROAD_NAMES[road]] as const),
  ]);
  for (const [locationId, name] of [
    ['county-gate', '车站路'],
    ['county-school', '学前街'],
  ] as const) {
    const { key, of = key } = sites.get(locationId)!.way;
    if (!called.has(of)) called.set(of, name);
  }
  const nameOf = ({ key, of = key }: Way): string => {
    if (!called.has(of)) called.set(of, spare.shift() ?? `新开${of}巷`);
    return called.get(of)!;
  };
  open.forEach(nameOf);
  ways.forEach(nameOf);

  // Doors, corners and bends become the nodes of the road network.
  const all: MapPoint[] = [
    ...ways.flatMap((way) => way.track.points),
    ...taken,
    ...Object.values(layout.outlying).map((p) => p),
  ];
  const west = Math.min(...all.map((p) => p.x)) - MARGIN_M - LAND_USE_M;
  const north = Math.min(...all.map((p) => p.y)) - MARGIN_M - LAND_USE_M;
  const mapBounds = {
    widthM: Math.ceil(Math.max(...all.map((p) => p.x)) - west + MARGIN_M + LAND_USE_M),
    heightM: Math.ceil(Math.max(...all.map((p) => p.y)) - north + MARGIN_M + LAND_USE_M),
  };
  const cm = (value: number) => Math.round(value * 100) / 100;
  const shifted = <T extends MapPoint>(p: T): T => ({
    ...p,
    x: cm(p.x - west),
    y: cm(p.y - north),
  });
  const laid = (ground: RoadNetworkGround): RoadNetworkGround => ({
    ...shifted(ground),
    facing: Math.round(ground.facing * 1e4) / 1e4,
  });
  type Node = Geography['map']['roadNodes'][number];
  const nodes = new Map<string, Node>();
  const later = new Map<string, Node>();
  const put = (into: Map<string, Node>, nodeId: string, p: MapPoint, kind: Node['kind']) => {
    if (!nodes.has(nodeId) && !later.has(nodeId))
      into.set(nodeId, {
        nodeId,
        ...shifted({ x: p.x, y: p.y }),
        kind,
        ...(layout.height === undefined ? {} : { elevationM: cm(layout.height(p)) }),
      });
    return nodeId;
  };
  const roadSegments: RoadNetworkSegment[] = [];
  const toCome: Geography['map']['growth']['roadSegments'][number][] = [];
  const stretches = new Map<string, { readonly stretchId: string; readonly to: number }[]>();
  const doorsOn = new Map<string, { readonly id: string; readonly s: number }[]>();
  for (const [id, site] of sites)
    doorsOn.set(site.way.key, [...(doorsOn.get(site.way.key) ?? []), { id, s: site.s }]);
  for (const way of [...open, ...ways.filter((one) => one.later === true)]) {
    const into = way.later === true ? later : nodes;
    const cornerAt = new Map(
      corners.flatMap((one, i) => {
        const s = one.on.get(way.key);
        return s === undefined ? [] : [[s, i + 1] as const];
      }),
    );
    const line = [
      ...way.track.points.map((p, i) => {
        const s = way.track.at[i]!;
        const corner = cornerAt.get(s);
        return corner === undefined
          ? { s, p, id: `node-${way.key}-${i}`, rank: 2 }
          : { s, p, id: `node-j-${corner}`, rank: 0 };
      }),
      ...(doorsOn.get(way.key) ?? []).map(({ id, s }) => ({
        s,
        p: way.track.sample(s) as MapPoint,
        id: `node-${id}`,
        rank: 1,
      })),
    ]
      .sort((a, b) => a.s - b.s)
      // A door by a bend takes the bend's place.
      .filter(
        (one, i, all_) =>
          one.rank !== 2 ||
          all_.every(
            (other) => other === one || other.rank === 2 || Math.abs(other.s - one.s) >= 1,
          ),
      );
    const zone = ZONES[way.quarter];
    let stretch = 0;
    line.forEach((cut, i) => {
      const last = i === 0 || i === line.length - 1;
      put(
        into,
        cut.id,
        cut.p,
        cut.rank === 1 ? 'frontage' : cut.rank === 2 && last ? 'end' : 'intersection',
      );
      if (i === 0) return;
      const before = line[i - 1]!;
      const [from, to] = [before.id, cut.id].map((id) => nodes.get(id) ?? later.get(id)!) as [
        Node,
        Node,
      ];
      const segment = {
        segmentId: `seg-${way.key}-${i}`,
        fromNodeId: before.id,
        toNodeId: cut.id,
        lengthM: cm(distance(from, to)),
        name: nameOf(way),
        kind: way.kind,
        widthM: widths[way.kind],
        ...(zone === undefined ? {} : { zone }),
      };
      if (way.later === true) {
        const stretchId = `stretch-${way.key}-${stretch}`;
        toCome.push({ ...segment, stretchId });
        stretches.set(way.key, [...(stretches.get(way.key) ?? []), { stretchId, to: cut.s }]);
      } else roadSegments.push(segment);
      if (cut.rank === 0) stretch += 1;
    });
  }

  const banded = (site: Site): RentBand => {
    if (site.way.quarter === 'out') return 'outer';
    if (site.way.later === true) return 'back';
    const far = farFrom(site.way, site.s);
    if (site.way.key === 'main') return far < 75 ? 'prime' : 'main';
    if (site.way.quarter === 'gate' || site.way.quarter === 'work') return 'main';
    return far < 170 ? 'side' : 'back';
  };
  const plotOf = (site: Site): Plot => {
    const rentBand = banded(site);
    const stretchId = stretches.get(site.way.key)?.find(({ to }) => site.s <= to)?.stretchId;
    return {
      ...(stretchId === undefined ? {} : { stretchId }),
      ground: laid(site.ground),
      block: rentBand === 'prime' ? SQUARE_BLOCK : nameOf(site.way),
      rentBand,
    };
  };
  const blocks = new Map<string, Geography['map']['blocks'][number]>([
    [SQUARE_BLOCK, { blockId: SQUARE_BLOCK, name: SQUARE_BLOCK, kind: 'square' }],
  ]);
  for (const way of ways) {
    const name = nameOf(way);
    if (!blocks.has(name))
      blocks.set(name, {
        blockId: name,
        name,
        kind:
          way.kind === 'rural'
            ? 'outer'
            : way.quarter === 'water'
              ? 'riverside'
              : way.kind === 'main' || way.kind === 'street'
                ? 'street'
                : 'lane',
      });
  }
  const landUse = (
    site: Outlying,
    kind: 'farmland' | 'woodland' | 'kiln' | 'earth-pit',
    name: string,
  ) => {
    const track = roadTo(site)[0]!.track;
    const end = track.sample(track.length);
    const [w, h] = site === 'farm' || site === 'wood' ? [LAND_USE_M, 100] : [80, 65];
    const p = shifted({
      x: end.x + end.tx * (w / 2 + 12) - w / 2,
      y: end.y + end.ty * (h / 2 + 12) - h / 2,
    });
    return { useId: `land-${site}`, name, kind, ...p, widthM: w, heightM: h, areaSqm: w * h };
  };
  const own = land.name;
  const first = open.filter((way) => way.quarter !== 'out').flatMap((way) => way.track.points);
  const between_ = (of: (p: MapPoint) => number) =>
    (Math.min(...first.map(of)) + Math.max(...first.map(of))) / 2;
  const middleOf = shifted({ x: between_((p) => p.x), y: between_((p) => p.y) });
  return deepFreeze({
    sites: new Map(
      [...sites].map(([id, site]) => [
        id,
        {
          ...plotOf(site),
          street: nameOf(site.way),
          door: nodes.get(`node-${id}`)!,
          nodeId: `node-${id}`,
        },
      ]),
    ),
    granted: new Map([...granted].map(([id, site]) => [id, plotOf(site)])),
    map: {
      mapBounds,
      blocks: [...blocks.values()],
      roadNodes: [...nodes.values()],
      roadSegments,
      growth: { roadNodes: [...later.values()], roadSegments: toCome },
      square: laid(place.square),
      middle: middleOf,
      bank: laid(place.bank!),
      ...(railway === undefined
        ? {}
        : {
            rail: { points: railway.points.map(shifted), station: laid(railway.station) },
          }),
      waters: waters.map((water) => ({
        waterId: `water-${water.key}`,
        name: water.kind === 'canal' ? (water.key === 'neck' ? '市河' : '水巷') : land.water,
        kind: water.kind,
        widthM: cm(water.widthM),
        points: water.track.points.map((p) => shifted({ x: p.x, y: p.y })),
      })),
      landUses: [
        landUse('farm', 'farmland', `${own}农田`),
        landUse('wood', 'woodland', `${own}林地`),
        landUse('kiln', 'kiln', `${own}取土场`),
        landUse('cement', 'earth-pit', `${own}石料场`),
      ],
    },
    surveyor: (lots = []) => {
      const ground = new CoveredGround();
      surroundings(ground);
      taken.forEach((one) => ground.cover(one));
      for (const { x, y, widthM, heightM, facing = 0 } of lots)
        ground.cover({
          x: x + widthM / 2 + west,
          y: y + heightM / 2 + north,
          widthM: widthM - 0.1,
          depthM: heightM - 0.1,
          facing,
        });
      return (locationId: string, areaSqm: number): Plot => {
        const site = sites.get(locationId);
        if (site === undefined) throw new Error(`town-map-unknown-place:${locationId}`);
        const widthM = STEP_M * Math.max(2, Math.ceil(areaSqm / 20 / STEP_M));
        // A field or a pit reaches further back than a yard in town.
        const size: [number, number] =
          widthM > 40 ? [60, areaSqm / 60] : [widthM, cm(areaSqm / widthM)];
        const near = (list: readonly Way[], ...backs: readonly number[]) =>
          firstFit(
            candidates(size, list, (_, __, one) => distance(one, site.ground), backs),
            ground,
          );
        // A town of many people has more of its streets when it opens.
        const found =
          site.way.quarter === 'out'
            ? near(
                open.filter((way) => way.quarter === 'out'),
                0,
              )
            : // A yard lies behind the houses, and leaves the front of the street to them.
              (near(inTown, 10, 15, 20, 25, 30) ??
              near(inTown, 0) ??
              near(
                ways.filter((way) => way.later === true),
                0,
              ));
        if (found === undefined)
          throw new Error(`town-map-no-room:${endowment}:${locationId}:${areaSqm}`);
        ground.cover(found.ground);
        return plotOf(found);
      };
    },
  }) as Geography;
}

/** Along the street and back from it, by the area the town grants. */
const LOT_SIZES: Readonly<Record<number, readonly [number, number]>> = {
  150: [10, 15],
  200: [10, 20],
  400: [20, 20],
  1200: [40, 30],
};
const LAND_USE_M = 130;
/** The first stretch of a country road is a street of the town and bears its name. */
const ROAD_OF: readonly (readonly [string, keyof typeof ROAD_NAMES])[] = [
  ['farm', 'farm'],
  ['farm-road', 'farm'],
  ['west-road', 'farm'],
  ['wood', 'wood'],
  ['wood-road', 'wood'],
  ['north-road', 'wood'],
  ['kiln', 'kiln'],
  ['main-up', 'kiln'],
  ['cement', 'cement'],
  ['away', 'away'],
  ['gate-road', 'away'],
  ['main-down', 'away'],
];

const drawn = new Map<string, Geography>();
/** The map of a town: the same endowment and id prefix always give the same one. */
export function geographyOf({
  endowment,
  idPrefix,
}: {
  readonly endowment: string;
  readonly idPrefix: string;
}): Geography {
  const key = `${endowment}|${idPrefix}`;
  let known = drawn.get(key);
  if (known === undefined) drawn.set(key, (known = drawGeography(endowment, idPrefix)));
  return known;
}
