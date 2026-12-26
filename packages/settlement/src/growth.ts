/**
 * How a town of ordinary people grows, one day at a time:
 *
 * 1. People come from the villages while there is a free home, work and enough shops; some always
 *    leave, more of them without work. Fewer are left to come with every household that came.
 * 2. Too few free homes, too few shops for the people, or no work left to fill: somebody builds, where
 *    ground brings the most, as long as there is a gang of builders free.
 * 3. When hardly a lot is free along the streets, the next stretch of road is opened.
 * 4. A house whose rents pay for it is kept up and one day rebuilt better; one that stands half empty,
 *    or brings too little, runs down, closes, and is pulled down.
 *
 * What ground and homes go for in each spot comes from outside (`market`): dear homes fill slowly, for
 * not every household can pay for one, and who no longer can moves to a cheaper one or away.
 *
 * Pure: state, land and terms in, the day's final values out. The town a day opens with is the same
 * rules played from one empty street until the houses there are to be stand.
 */
import { createSeededRandom, type SeededRandom } from '@aivilization/sim-core';
import { extendRoads, roadHeads, type LandMap, type MapPoint, type TownLand } from './land';
import { Lots, type Spot } from './lots';
import {
  SETTLEMENT_VERSION,
  type House,
  type HouseModel,
  type SettlementDay,
  type SettlementState,
  type SettlementTerms,
  type Side,
  type Zone,
} from './model';

/** People of working age in a household. */
const WORKERS = 1.4;
/** Households one shop lives by; those of the villages come to town to buy now and then. */
const HOUSEHOLDS_A_SHOP = 9;
const VILLAGERS_BUY = 0.25;
/** Of the villages' households, how many come on a day when all is well, and of the town's, how
 *  many leave on any day. The town's clock runs fast here as it does for a child to be born. */
const COME = 0.014;
const LEAVE = 0.0015;
/** Of those without work beyond what is usual, how many give up in a day. */
const GIVE_UP = 0.08;
const USUAL_IDLE = 0.06;
/** So many homes stand free in a town that is not short of them; with fewer, homes are built and
 *  fewer people find one. While a house goes up, some days' people come. */
const FREE_HOMES = 0.06;
const DAYS_AHEAD = 3;
/** Who comes looks about first: of the free homes only so many are taken in a day. */
const TAKEN_A_DAY = 0.4;
/** One gang of builders for so many houses, and one more. */
const HOUSES_A_GANG = 45;
/** A full house is rebuilt after so many days; one the town has too many of closes after so many. */
const RAISED_AFTER = 14;
const CLOSED_AFTER = 10;
const PULLED_DOWN_AFTER = 4;
/** Less of the frontage free than this, and the roads go on; not two days running. */
const FULL_STREETS = 0.1;
/** … while the town as a whole has hardly more than this to spare. */
const ROOM_ELSEWHERE = 0.2;
const ROAD_EVERY = 2;
/** Nobody lives within so many metres of a kiln or a pit if they can help it. */
const DUST_M = 140;
const LOTS_LOOKED_AT = 5;
/** How much what ground goes for weighs in choosing a lot. */
const PRICE_WEIGHS = 5;
/** Of the households that cannot pay for the home they are in, how many move on a day. */
const PRICED_OUT = 0.02;
/** A house brings enough to be kept up and bettered, or too little to be kept, by what its homes
 *  bring against a full house at the usual rent; a new one has some days to fill. */
const BRINGS_ENOUGH = 0.7;
const BRINGS_TOO_LITTLE = 0.3;
const DAYS_TO_FILL = 14;

/** Of the households that look for a home, how many can pay so many times the usual rent. */
const canPay = (rent: number): number => clamp(1.7 - 0.75 * rent, 0.05, 1);
const buildDays = (areaSqm: number) => Math.min(6, 2 + Math.round(areaSqm / 400));
const clamp = (value: number, from = 0, to = 1) => Math.max(from, Math.min(to, value));

export type DayInput = {
  readonly day: number;
  readonly terms: SettlementTerms;
  /** The map with the roads opened so far, and the land along them. */
  readonly map: LandMap;
  readonly land: (map: LandMap) => TownLand;
  /** Shops residents trade in or are about to open. */
  readonly residentShops: number;
  /** Homes of theirs that residents rent, by house: nobody else moves into those. */
  readonly let?: Readonly<Record<string, number>>;
  /** Sites yesterday's lorry did not get to: nobody could go on there. */
  readonly late?: ReadonlySet<string>;
  /** What the town lets be built on, and which way it wants its roads to go; absent: any. */
  readonly zones?: readonly Zone[];
  readonly towards?: Side | 'crowded';
  /**
   * What things go for, once the town has streets and a day behind it; before that a lot is as good
   * as it is near to the middle, as the bird flies.
   */
  readonly market?: {
    /** Ground on a street for a use, against the usual spot. */
    readonly price: (use: Zone, p: MapPoint, street: string) => number;
    /** A home of a house, by the month, against the usual one. */
    readonly rent: (house: House) => number;
  };
  /** How the town gets about, once it does. */
  readonly ways?: {
    /** Metres along the streets from one corner to another. */
    readonly between: (nodeId: string, other: string) => number;
    /** People and vehicles past a corner in its busiest hour of late. */
    readonly crowd: (nodeId: string) => number;
  };
};

/** A town's day in the making. */
class Day {
  readonly houses: Map<string, House>;
  readonly changed = new Set<string>();
  readonly gone: string[] = [];
  villages: number;
  nextHouse: number;
  map: LandMap;
  /** Stretches opened, in order. */
  readonly roads: { readonly stretchId: string; readonly street: string }[] = [];
  readonly started: string[] = [];
  readonly finished: string[] = [];
  readonly renewed: string[] = [];
  readonly closed: string[] = [];
  came = 0;
  left = 0;
  private lots: Lots;
  private readonly narrowestM: number;

  constructor(
    private readonly state: SettlementState,
    private readonly input: DayInput,
    private readonly rng: SeededRandom,
  ) {
    this.houses = new Map(Object.entries(state.houses));
    this.villages = state.villages;
    this.nextHouse = state.nextHouse;
    this.map = input.map;
    this.narrowestM = Math.min(...input.terms.models.map((one) => one.widthM));
    this.lots = this.newLots();
  }
  private newLots(): Lots {
    return new Lots(this.input.land(this.map), [...this.houses.values()], this.narrowestM);
  }
  put(house: House): void {
    this.houses.set(house.houseId, house);
    this.changed.add(house.houseId);
  }
  private roomIn(house: House): number {
    return house.homes - house.households - (this.input.let?.[house.houseId] ?? 0);
  }
  /** A home's rent there against the usual one, once anybody knows. */
  private rentOf(house: House): number {
    return this.input.market?.rent(house) ?? 1;
  }
  /** Of a house's free homes, those somebody who comes can pay for. */
  private roomToPay(house: House): number {
    return Math.max(0, this.roomIn(house)) * canPay(this.rentOf(house));
  }
  /** A whole number that is `value` on average. */
  private whole(value: number): number {
    return Math.floor(value + this.rng.nextFloat());
  }

  count() {
    const n = {
      households: 0,
      homes: 0,
      room: 0,
      roomToPay: 0,
      homesToCome: 0,
      jobs: this.state.otherJobs,
      jobsToCome: 0,
      shops: 0,
      shopsToCome: 0,
      sites: 0,
    };
    for (const house of this.houses.values()) {
      if (house.state === 'empty') continue;
      n.households += house.households;
      const isNew = house.state === 'site' && house.openedOn === undefined;
      if (house.state === 'site') n.sites += 1;
      n.homes += isNew ? 0 : house.homes;
      n.room += isNew ? 0 : Math.max(0, this.roomIn(house));
      n.roomToPay += isNew ? 0 : this.roomToPay(house);
      n.jobs += isNew ? 0 : house.jobs;
      n.homesToCome += isNew ? house.homes : 0;
      n.jobsToCome += isNew ? house.jobs : 0;
      if (house.use === 'shop') n[isNew ? 'shopsToCome' : 'shops'] += 1;
    }
    const workers = Math.round(n.households * WORKERS);
    const customers = n.households + VILLAGERS_BUY * this.villages;
    return { ...n, workers, shopsWanted: Math.round(customers / HOUSEHOLDS_A_SHOP) };
  }

  finishSites(): void {
    const { day } = this.input;
    for (const house of this.houses.values()) {
      if (house.state !== 'site' || house.doneOn! > day) continue;
      if (this.input.late?.has(house.houseId) === true) continue;
      const { doneOn: _done, ...rest } = house;
      void _done;
      const isNew = house.openedOn === undefined;
      this.put({ ...rest, state: 'open', since: day, openedOn: house.openedOn ?? day });
      (isNew ? this.finished : this.renewed).push(house.houseId);
    }
  }

  comeAndGo(): void {
    const n = this.count();
    const idle = clamp(1 - n.jobs / Math.max(1, n.workers));
    const jobs = clamp((n.jobs / Math.max(1, n.workers) - 0.85) / 0.12);
    const shops = clamp((n.shops + this.input.residentShops) / Math.max(1, n.shopsWanted));
    this.left = Math.min(
      n.households,
      this.whole(n.households * (LEAVE + GIVE_UP * Math.max(0, idle - USUAL_IDLE))),
    );
    this.came = Math.min(
      this.villages,
      Math.ceil(n.roomToPay * TAKEN_A_DAY),
      this.whole(
        this.villages *
          COME *
          jobs *
          (0.4 + 0.6 * shops) *
          clamp(n.roomToPay / Math.max(1, FREE_HOMES * n.homes)),
      ),
    );
    this.villages += this.left - this.came;
    // Whoever came today does not leave today.
    this.moveOut(this.left);
    this.moveIn(this.came);
    this.moveWhereItIsCheaper();
  }
  /** Who can no longer pay for the home they have takes a cheaper one, or leaves. */
  private moveWhereItIsCheaper(): void {
    if (this.input.market === undefined) return;
    const dear = [...this.houses.values()]
      .filter((one) => one.households > 0 && canPay(this.rentOf(one)) < 1)
      .sort((a, b) => this.rentOf(b) - this.rentOf(a) || order(a, b));
    let going = this.whole(
      dear.reduce(
        (sum, one) => sum + one.households * PRICED_OUT * (1 - canPay(this.rentOf(one))),
        0,
      ),
    );
    for (const { houseId } of dear) {
      if (going <= 0) break;
      const from = this.houses.get(houseId)!;
      const to = [...this.houses.values()]
        .filter(
          (one) =>
            one.state === 'open' &&
            this.roomIn(one) > 0 &&
            this.rentOf(one) < 0.85 * this.rentOf(from),
        )
        .sort((a, b) => this.rentOf(b) - this.rentOf(a) || order(a, b))[0];
      this.put(this.moved(from, -1));
      if (to === undefined) {
        this.left += 1;
        this.villages += 1;
      } else this.put(this.moved(to, 1));
      going -= 1;
    }
  }
  /**
   * New houses nobody lived in yet first, the longest waiting before the others; then what stands
   * empty, then the best kept with room. A large house fills over some days.
   */
  moveIn(households: number): void {
    let rest = households;
    const waiting = ({ openedOn = 0, firstLivedOn }: House): number =>
      openedOn > 0 && firstLivedOn === undefined ? openedOn : Infinity;
    const open = [...this.houses.values()]
      .filter((one) => one.state === 'open' && this.roomIn(one) > 0)
      .sort(
        (a, b) =>
          (waiting(a) < waiting(b) ? -1 : waiting(a) > waiting(b) ? 1 : 0) ||
          Number(b.households === 0) - Number(a.households === 0) ||
          b.care - a.care ||
          a.since - b.since ||
          order(a, b),
      );
    for (const house of open) {
      if (rest <= 0) break;
      const n = Math.min(
        rest,
        this.roomIn(house),
        Math.ceil((house.homes / 4) * canPay(this.rentOf(house))),
      );
      this.put(this.moved(house, n));
      rest -= n;
    }
    // Whoever found nothing goes back.
    this.came -= rest;
    this.villages += rest;
  }
  /** The house after some households came, or left it. */
  private moved(house: House, by: number): House {
    const { day } = this.input;
    const households = house.households + by;
    const key = by > 0 ? 'movedIn' : 'movedOut';
    const today = house[key]?.day === day ? house[key].households : 0;
    return { ...house, households, [key]: { day, households: today + Math.abs(by) } };
  }
  private moveOut(households: number): void {
    const lived = [...this.houses.values()]
      .filter((one) => one.households > 0)
      .sort((a, b) => a.care - b.care || order(a, b));
    for (let rest = households, i = 0; rest > 0 && lived.length > 0; i += 1) {
      const house = this.houses.get(lived[i % lived.length]!.houseId)!;
      if (house.households === 0) continue;
      this.put(this.moved(house, -1));
      rest -= 1;
    }
  }

  /** What is wanting, the most urgent first. */
  wanted(): readonly HouseModel['use'][] {
    const { terms, residentShops } = this.input;
    const n = this.count();
    const shops = n.shops + n.shopsToCome + residentShops;
    const civic = terms.models.some((one) => this.isDue(one, n.households));
    return [
      ...(shops < n.shopsWanted ? (['shop'] as const) : []),
      ...(n.room + n.homesToCome < FREE_HOMES * n.homes + DAYS_AHEAD * COME * this.villages
        ? (['home'] as const)
        : []),
      ...(n.jobs + n.jobsToCome < n.workers * 1.02 ? (['work'] as const) : []),
      ...(civic ? (['civic'] as const) : []),
    ];
  }
  private isDue(one: HouseModel, households: number): boolean {
    return (
      one.use === 'civic' &&
      households >= (one.from ?? 0) &&
      ![...this.houses.values()].some((house) => house.modelId === one.modelId)
    );
  }
  gangsFree(): number {
    return 1 + Math.floor(this.houses.size / HOUSES_A_GANG) - this.count().sites;
  }

  /** The best lot in town for a new house of a kind, and the house that suits it. */
  private choice(use: HouseModel['use']) {
    const { terms, zones } = this.input;
    const { square } = this.map;
    const households = use === 'civic' ? this.count().households : 0;
    const models = terms.models.filter((one) =>
      use === 'civic' ? this.isDue(one, households) : one.use === use && one.grade === 1,
    );
    const looked = shuffled(models, this.rng).slice(0, use === 'civic' ? 1 : LOTS_LOOKED_AT);
    const corner = models.filter((one) => one.corner === true && !looked.includes(one));
    if (corner.length > 0 && use !== 'civic')
      looked.push(corner[Math.floor(this.rng.nextFloat() * corner.length)]!);
    const work = [...this.houses.values()].filter((one) => one.use === 'work');
    const shops = [...this.houses.values()].filter((one) => one.use === 'shop');
    const dust = this.map.landUses.filter(({ kind }) => /kiln|pit/u.test(kind));
    const value = (model: HouseModel, spot: Spot): number => {
      const { ground, frontage, corner: atCorner, lost, behind } = spot;
      const { zone } = frontage;
      const { market } = this.input;
      const out = square === undefined ? 0 : far(square, ground);
      const price = (of: Zone) => market!.price(of, ground, frontage.street);
      // The dearer the ground, the more floor is put on every metre of the street.
      const { inside, outside, fadesM } = terms.floorPerM;
      const middle =
        market === undefined
          ? Math.exp(-((out / fadesM) ** 2))
          : clamp((price('shop') - 0.9) / 1.1);
      const floor = outside + (inside - outside) * middle;
      const suits = Math.abs(Math.log(model.areaSqm / model.widthM / floor));
      let worth =
        (market === undefined
          ? -out / 100
          : PRICE_WEIGHS * Math.log(price(use === 'civic' ? 'shop' : use))) -
        lost * 0.12 -
        (use === 'civic' ? 0 : 0.45 * suits);
      // Behind other houses one builds where ground is dear, along a country road last of all.
      if (behind) worth -= 0.3 + (market === undefined ? out / 150 : 1.5 * (1 - middle));
      if (frontage.country) worth -= 0.8;
      if (model.corner === true) worth += atCorner ? 0.7 : -0.9;
      if (use === 'work') worth += zone === 'work' ? 1.5 : -1.2;
      else if (zone === 'work') worth -= 2.5;
      else if (use === 'shop') worth += zone === 'shop' ? 0.5 : atCorner ? 0 : -0.35;
      else if (use === 'home' && zone === 'shop') worth -= 0.35;
      if (use === 'home') {
        const near = (all: readonly House[], within: number) =>
          all.reduce((best, one) => Math.min(best, far(one.ground, ground)), within) / within;
        if (market === undefined) worth -= 0.3 * near(shops, 120) + 0.15 * near(work, 300);
        if (work.some((one) => far(one.ground, ground) < 30)) worth -= 0.4;
      }
      if (use !== 'work' && market === undefined)
        for (const { x, y, widthM, heightM } of dust) {
          const off = far({ x: x + widthM / 2, y: y + heightM / 2 }, ground) - widthM / 2;
          worth -= 1.5 * clamp(1 - off / DUST_M);
        }
      return worth;
    };
    return looked
      .flatMap((model) => {
        const whim = this.rng.nextFloat() * 0.12;
        return this.lots
          .spots(model)
          .filter(({ frontage }) => zones === undefined || zones.includes(frontage.zone))
          .map((spot) => ({ model, spot, worth: value(model, spot) + whim }));
      })
      .sort((a, b) => b.worth - a.worth);
  }

  /** The trade the town has the fewest shops of, against its share. */
  private tradeWanted(): string {
    const has = new Map<string, number>();
    for (const { trade } of this.houses.values())
      if (trade !== undefined) has.set(trade, (has.get(trade) ?? 0) + 1);
    return [...this.input.terms.trades].sort(
      (a, b) => (has.get(a.trade) ?? 0) / a.share - (has.get(b.trade) ?? 0) / b.share,
    )[0]!.trade;
  }

  build(use: HouseModel['use']): House | undefined {
    const { day } = this.input;
    for (const { model, spot } of this.choice(use)) {
      const ground = this.lots.fitted(spot);
      if (ground === undefined) continue;
      const house: House = {
        houseId: `h${this.nextHouse}`,
        ...built(model),
        ...(use === 'shop' ? { trade: this.tradeWanted() } : {}),
        street: spot.frontage.street,
        ground,
        households: 0,
        state: 'site',
        since: day,
        doneOn: day + buildDays(model.areaSqm),
        care: 0,
      };
      this.nextHouse += 1;
      this.put(house);
      this.lots.take(house);
      this.started.push(house.houseId);
      return house;
    }
    return undefined;
  }

  /** Whether lots of a kind are running out, among the streets that may be built on. */
  isFull(use: HouseModel['use']): boolean {
    const { zones } = this.input;
    const zone = use === 'civic' ? 'home' : use;
    if (zones !== undefined && !zones.includes(zone)) return false;
    return this.lots.freeShare(zone) < FULL_STREETS && this.lots.freeShare() < ROOM_ELSEWHERE;
  }
  /** Whether much of the frontage of the town is still open. */
  hasGaps(): boolean {
    return this.lots.freeShare() >= FULL_STREETS;
  }
  /** Opens the stretch of road nearest to the middle, or to the side the town wants to go. */
  openRoad(use: HouseModel['use']): boolean {
    const { square, growth } = this.map;
    const { towards, ways: about } = this.input;
    if (square === undefined || growth === undefined) return false;
    const at = new Map(
      [...growth.roadNodes, ...this.map.roadNodes].map((node) => [node.nodeId, node]),
    );
    const ways = roadHeads(this.map).map(({ stretchId, nodeIds }) => {
      const segments = growth.roadSegments.filter((one) => one.stretchId === stretchId);
      const middle = segments[Math.floor(segments.length / 2)]!;
      const [a, b] = [at.get(middle.fromNodeId)!, at.get(middle.toNodeId)!];
      const p = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const zone = use === 'civic' ? 'home' : use;
      return {
        stretchId,
        street: middle.name ?? '',
        cost:
          far(square, p) +
          (middle.zone === zone ? 0 : 150) -
          // One that joins two streets saves the way round, and comes before one into the fields.
          (nodeIds.length < 2
            ? 0
            : about === undefined
              ? 120
              : 60 + 0.4 * Math.min(400, about.between(nodeIds[0]!, nodeIds[1]!))) -
          (towards === undefined
            ? 0
            : towards === 'crowded'
              ? 0.5 * Math.min(600, Math.max(...nodeIds.map((id) => about?.crowd(id) ?? 0)))
              : 1.5 * along(towards, square, p)),
      };
    });
    const next = ways.sort((a, b) => a.cost - b.cost || (a.stretchId < b.stretchId ? -1 : 1))[0];
    if (next === undefined) return false;
    this.map = extendRoads(this.map, next.stretchId);
    this.roads.push(next);
    this.lots = this.newLots();
    return true;
  }

  /** How each house fared today, and what follows from it. */
  age(): void {
    const { day, residentShops } = this.input;
    const n = this.count();
    const tooMany = n.shops + residentShops - n.shopsWanted > Math.max(2, 0.12 * n.shopsWanted);
    const idleWork = n.jobs > n.workers * 1.15;
    // The homes a town keeps free are not homes nobody wants.
    const tooManyHomes = n.room > 2 * FREE_HOMES * n.homes;
    /** The one in the worst spot for it; before anybody knows, the worst kept, the last to come. */
    const { market } = this.input;
    const spot = (one: House, use: Zone) => market?.price(use, one.ground, one.street) ?? 1;
    const weakest = (use: Zone): string | undefined =>
      [...this.houses.values()]
        .filter((one) => one.use === use && one.state === 'open')
        .sort(
          (a, b) =>
            spot(a, use) - spot(b, use) || a.care - b.care || b.since - a.since || order(b, a),
        )[0]?.houseId;
    const failing = new Set([
      tooMany ? weakest('shop') : undefined,
      idleWork ? weakest('work') : undefined,
    ]);
    let rebuilding = this.gangsFree();
    for (const house of [...this.houses.values()]) {
      if (house.state === 'empty') {
        if (day - house.since < PULLED_DOWN_AFTER) continue;
        this.houses.delete(house.houseId);
        this.changed.delete(house.houseId);
        this.gone.push(house.houseId);
        continue;
      }
      if (house.state === 'site') continue;
      const let_ = this.input.let?.[house.houseId] ?? 0;
      const lived = house.households + let_;
      const share = house.homes === 0 ? 1 : lived / house.homes;
      const brings = share * (house.homes === 0 ? 1 : this.rentOf(house));
      const poor =
        house.use === 'home' &&
        day - Math.max(house.openedOn ?? 0, house.since) > DAYS_TO_FILL &&
        brings < BRINGS_TOO_LITTLE;
      const unwanted = house.use === 'home' && tooManyHomes && share < 0.5;
      const step =
        failing.has(house.houseId) || unwanted || poor
          ? -1
          : share >= 0.85 && brings >= BRINGS_ENOUGH
            ? 1
            : 0;
      // Where a resident rents a home the house is not given up.
      const care = Math.max(
        let_ > 0 ? 1 - CLOSED_AFTER : -CLOSED_AFTER,
        Math.min(RAISED_AFTER, house.care + step),
      );
      // Of a new house: the day somebody first lived in it, and the day it was first full.
      const isNew = house.homes > 0 && (house.openedOn ?? 0) > 0;
      const seen: House = {
        ...house,
        care,
        ...(isNew && lived > 0 && house.firstLivedOn === undefined ? { firstLivedOn: day } : {}),
        ...(isNew && share >= 1 && house.firstFullOn === undefined ? { firstFullOn: day } : {}),
      };
      if (
        care !== house.care ||
        seen.firstLivedOn !== house.firstLivedOn ||
        seen.firstFullOn !== house.firstFullOn
      )
        this.put(seen);
      if (care === -CLOSED_AFTER) {
        this.villages += house.households;
        this.left += house.households;
        this.put({ ...seen, households: 0, state: 'empty', since: day });
        this.closed.push(house.houseId);
      } else if (care === RAISED_AFTER && rebuilding > 0) {
        const better = this.betterFor(seen);
        if (better === undefined) continue;
        rebuilding -= 1;
        this.renew(seen, better);
      }
    }
  }
  /** Begins a better house where this one stands, those who live there staying. */
  private renew(house: House, better: HouseModel): void {
    const { day } = this.input;
    this.replace(house, better, { care: 0, state: 'site', since: day, doneOn: day + 2 });
  }
  /** The better house in the place of the old, on the ground it takes: it may reach further back. */
  replace(house: House, better: HouseModel, change: Partial<House>): void {
    const renewed = { ...rebuilt(house, better), ...change };
    this.put(renewed);
    this.lots.take(renewed);
  }
  /** A house one grade better that finds room on the same lot. */
  betterFor(house: House): HouseModel | undefined {
    const { widthM, depthM } = house.ground;
    const fits = this.input.terms.models.filter(
      (one) =>
        one.use === house.use &&
        one.grade === house.grade + 1 &&
        one.homes >= house.homes &&
        one.widthM <= widthM + 0.01 &&
        one.widthM >= widthM - 1.5 &&
        (one.depthM <= depthM + 0.01 || this.lots.freeBehind(house.ground, one.depthM - depthM)),
    );
    return fits[Math.floor(this.rng.nextFloat() * fits.length)];
  }

  result(): SettlementDay {
    const { day, residentShops } = this.input;
    const n = this.count();
    const [road] = this.roads;
    return {
      houses: [...this.changed].map((id) => this.houses.get(id)!),
      gone: this.gone,
      ...(road === undefined ? {} : { road: road.stretchId }),
      villages: this.villages,
      nextHouse: this.nextHouse,
      figures: {
        day,
        houses: this.houses.size,
        households: n.households,
        homes: n.homes,
        villages: this.villages,
        jobs: n.jobs,
        workers: n.workers,
        shops: n.shops,
        residentShops,
        shopsWanted: n.shopsWanted,
        came: this.came,
        left: this.left,
        started: this.started,
        finished: this.finished,
        renewed: this.renewed,
        closed: this.closed,
        gone: this.gone,
        ...(road === undefined ? {} : { road: road.street }),
      },
    };
  }
}

const order = (a: House, b: House) => Number(a.houseId.slice(1)) - Number(b.houseId.slice(1));
const far = (
  a: { readonly x: number; readonly y: number },
  b: { readonly x: number; readonly y: number },
) => Math.hypot(a.x - b.x, a.y - b.y);
/** How far `p` lies from the middle towards a side of the map, whose north is up. */
const along = (
  side: Side,
  middle: { readonly x: number; readonly y: number },
  p: { readonly x: number; readonly y: number },
) =>
  side === 'east'
    ? p.x - middle.x
    : side === 'west'
      ? middle.x - p.x
      : side === 'south'
        ? p.y - middle.y
        : middle.y - p.y;
const built = (model: HouseModel) => ({
  modelId: model.modelId,
  use: model.use,
  floors: model.floors,
  areaSqm: model.areaSqm,
  homes: model.homes,
  jobs: model.jobs,
  grade: model.grade,
});
function shuffled<T>(list: readonly T[], rng: SeededRandom): T[] {
  const out = [...list];
  for (let last = out.length - 1; last > 0; last -= 1) {
    const other = Math.floor(rng.nextFloat() * (last + 1));
    [out[last], out[other]] = [out[other]!, out[last]!];
  }
  return out;
}
/** The better house in the place of the old; its front stays where the front was. */
function rebuilt(house: House, better: HouseModel): House {
  const { widthM, depthM } = better;
  const { ground } = house;
  const back = (depthM - ground.depthM) / 2;
  const cm = (value: number) => Math.round(value * 100) / 100;
  return {
    ...house,
    ...built(better),
    ground: {
      ...ground,
      x: cm(ground.x - Math.sin(ground.facing) * back),
      y: cm(ground.y - Math.cos(ground.facing) * back),
      widthM,
      depthM,
    },
    households: Math.min(house.households, better.homes),
  };
}

/** What one day brings. */
export function settlementDay(state: SettlementState, input: DayInput): SettlementDay {
  const rng = createSeededRandom(`${state.seed}:settlement:${input.day}`);
  const day = new Day(state, input, rng);
  // A house finished today is dark tonight: people come to see it tomorrow.
  day.comeAndGo();
  day.finishSites();
  if (input.zones?.length !== 0) {
    for (let gangs = day.gangsFree(); gangs > 0; ) {
      const before = gangs;
      for (const use of day.wanted()) {
        if (gangs <= 0) break;
        const rested = input.day - state.lastRoadOn >= ROAD_EVERY;
        const roadDue = () => rested && day.roads.length === 0;
        if (roadDue() && day.isFull(use)) day.openRoad(use);
        if (day.build(use) !== undefined) gangs -= 1;
        else if (roadDue()) day.openRoad(use);
      }
      if (gangs === before) break;
    }
  }
  day.age();
  return day.result();
}

/**
 * The town before its first day: from the main street alone, the same rules until the houses there
 * are to be stand, each finished before the next is begun and people for it at hand.
 */
export function foundSettlement(input: {
  readonly seed: string;
  readonly terms: SettlementTerms;
  readonly map: LandMap;
  readonly land: (map: LandMap) => TownLand;
  readonly residentShops: number;
}): { readonly state: SettlementState; readonly map: LandMap } {
  const { seed, terms, residentShops, land } = input;
  let { map } = input;
  let state: SettlementState = {
    version: SETTLEMENT_VERSION,
    seed,
    tap: terms.tap,
    houses: {},
    nextHouse: 1,
    villages: 0,
    otherJobs: 0,
    roads: [],
    lastRoadOn: 0,
    days: [],
  };
  const rng = createSeededRandom(`${seed}:settlement:opening`);
  const day = new Day(state, { day: 0, terms, map, land, residentShops }, rng);
  // As many as the town is to have, and on until its streets have no more great gaps.
  for (let n = 0; n < terms.opening || (n < 2 * terms.opening && day.hasGaps()); ) {
    const { shops, jobs, workers, shopsWanted } = day.count();
    const wanted = day.wanted().find((use) => use === 'civic');
    const use: HouseModel['use'] =
      wanted ??
      (shops + residentShops < shopsWanted ? 'shop' : jobs < 0.45 * workers ? 'work' : 'home');
    if (n < terms.opening && !day.hasGaps()) day.openRoad(use);
    const house = day.build(use) ?? (use === 'home' ? undefined : day.build('home'));
    if (house === undefined) {
      if (n < terms.opening && day.openRoad(use)) continue;
      break;
    }
    n += 1;
    const { doneOn: _done, ...rest } = house;
    void _done;
    day.put({ ...rest, state: 'open', openedOn: 0, households: rest.homes });
    // The middle is the oldest and best kept part.
    const old = [...day.houses.values()][n - 1 - Math.floor(terms.opening / 3)];
    const better = old === undefined || rng.nextFloat() > 0.5 ? undefined : day.betterFor(old);
    if (better !== undefined) day.replace(old!, better, { households: better.homes });
  }
  const { houses, nextHouse } = day.result();
  // Some homes are free on any day, and who works elsewhere had that work before.
  const lived = houses.map((house) =>
    house.homes === 0
      ? { ...house, care: Math.floor(rng.nextFloat() * RAISED_AFTER) }
      : {
          ...house,
          // As many stand free, over all of them, as in a town that is not short of homes.
          households: Math.max(
            0,
            house.homes -
              Math.floor(house.homes * FREE_HOMES * 2 * rng.nextFloat() + rng.nextFloat()),
          ),
          care: Math.floor(rng.nextFloat() * RAISED_AFTER),
        },
  );
  const households = lived.reduce((sum, house) => sum + house.households, 0);
  const jobs = lived.reduce((sum, house) => sum + house.jobs, 0);
  ({ map } = day);
  state = {
    ...state,
    houses: Object.fromEntries(lived.map((house) => [house.houseId, house])),
    nextHouse,
    villages: Math.round(households * terms.villages),
    otherJobs: Math.max(0, Math.round(households * WORKERS * 0.98) - jobs),
    roads: day.roads.map(({ stretchId }) => stretchId),
  };
  return { state, map };
}
