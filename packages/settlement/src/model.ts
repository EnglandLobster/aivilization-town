/**
 * Ordinary households, the shops and workshops they live by, and their houses. They belong to the
 * world outside: nobody decides for one of them, they have no name and no account, and the town
 * knows them by the house. What they do follows from a few rules once a day (`growth.ts`); whatever
 * they buy of residents or pay them is booked by the world like any trade with the outside.
 */
import type { OpenedRoad } from './road';
import type { RoadNetworkGround, RoadNetworkSegment } from './roads';

export const SETTLEMENT_VERSION = 'settlement-v1' as const;

export type Zone = NonNullable<RoadNetworkSegment['zone']>;
export type HouseUse = Zone | 'civic';
export type Side = 'north' | 'south' | 'east' | 'west';

/** A building that can go up. It has the name of its model. */
export type HouseModel = {
  readonly modelId: string;
  readonly use: HouseUse;
  readonly widthM: number;
  readonly depthM: number;
  readonly floors: number;
  readonly areaSqm: number;
  /** Households that can live in it, and people who have work in it. */
  readonly homes: number;
  readonly jobs: number;
  /** New houses are of the first grade; one that does well is rebuilt as one of the next. */
  readonly grade: 1 | 2 | 3;
  /** Made for a corner. */
  readonly corner?: true;
  /** Also stands behind the houses on the street, off a passage. */
  readonly behind?: true;
  /** Civic: the town gets it once so many households live there. */
  readonly from?: number;
};

export type SettlementTerms = {
  readonly version: typeof SETTLEMENT_VERSION;
  readonly models: readonly HouseModel[];
  /** Of what ordinary households and builders need, the share first looked for with residents. */
  readonly tap: number;
  /** What shops there are, and the share of each among them. */
  readonly trades: readonly { readonly trade: string; readonly share: number }[];
  /** Buildings of theirs in town when it opens, at least: streets there are get filled. */
  readonly opening: number;
  /** Households in the villages around who may still move in, against those in town at opening. */
  readonly villages: number;
  /** Square metres of floor on each metre of street, in the middle of the town and at its edge. */
  readonly floorPerM: {
    readonly inside: number;
    readonly outside: number;
    /** How far out it has fallen most of the way. */
    readonly fadesM: number;
  };
};

export type House = {
  readonly houseId: string;
  readonly modelId: string;
  readonly use: HouseUse;
  /** What a shop sells. */
  readonly trade?: string;
  /** Its door is in the middle of the front of its ground, on this street. */
  readonly street: string;
  readonly ground: RoadNetworkGround;
  readonly floors: number;
  readonly areaSqm: number;
  readonly homes: number;
  readonly jobs: number;
  readonly grade: 1 | 2 | 3;
  /** How many households live in it. */
  readonly households: number;
  /** `site`: being built, or rebuilt round those who live there; `empty`: closed, nobody in it. */
  readonly state: 'site' | 'open' | 'empty';
  /** The day its state began, and the day a site is done. */
  readonly since: number;
  readonly doneOn?: number;
  /** The day it first opened; 0 for what stood before the town began to be told of. */
  readonly openedOn?: number;
  /** Who moved in and out last, by the household, and on which day. */
  readonly movedIn?: { readonly day: number; readonly households: number };
  readonly movedOut?: { readonly day: number; readonly households: number };
  /** The first day somebody lived in it, and the first it was full; not of what stood at the start. */
  readonly firstLivedOn?: number;
  readonly firstFullOn?: number;
  /** How well it is kept: a full house gains a day at a time, a half-empty one loses. */
  readonly care: number;
};

/** The town's ordinary people on one day: what there was, what was wanting, and what they did. */
export type SettlementFigures = {
  readonly day: number;
  readonly houses: number;
  readonly households: number;
  readonly homes: number;
  /** Households in the villages who may still come. */
  readonly villages: number;
  readonly jobs: number;
  readonly workers: number;
  /** Ordinary shops, those of residents, and how many the people here could keep. */
  readonly shops: number;
  readonly residentShops: number;
  readonly shopsWanted: number;
  readonly came: number;
  readonly left: number;
  readonly started: readonly string[];
  readonly finished: readonly string[];
  readonly renewed: readonly string[];
  readonly closed: readonly string[];
  readonly gone: readonly string[];
  /** The street a new stretch of was opened. */
  readonly road?: string;
};

export type SettlementState = {
  readonly version: typeof SETTLEMENT_VERSION;
  readonly seed: string;
  readonly tap: number;
  readonly houses: Readonly<Record<string, House>>;
  readonly nextHouse: number;
  readonly villages: number;
  /** Work of theirs that is in no building here: offices, schools, lorries, fields. */
  readonly otherJobs: number;
  /** Every road opened since the map was drawn, in order, and the last day the town opened one. */
  readonly roads: readonly OpenedRoad[];
  readonly lastRoadOn: number;
  /** The last days, the latest last. */
  readonly days: readonly SettlementFigures[];
};

/** Everything one day changed, as final values. */
export type SettlementDay = {
  readonly houses: readonly House[];
  readonly gone: readonly string[];
  readonly road?: string;
  readonly villages: number;
  readonly nextHouse: number;
  readonly figures: SettlementFigures;
};

const DAYS_KEPT = 8;

export function applySettlementDay(state: SettlementState, day: SettlementDay): SettlementState {
  if (day.figures.day <= (state.days.at(-1)?.day ?? -1)) throw new Error('settlement-day-order');
  const houses: Record<string, House> = { ...state.houses };
  for (const house of day.houses) houses[house.houseId] = house;
  for (const id of day.gone) delete houses[id];
  return {
    ...state,
    houses,
    nextHouse: day.nextHouse,
    villages: day.villages,
    ...(day.road === undefined
      ? {}
      : { roads: [...state.roads, day.road], lastRoadOn: day.figures.day }),
    days: [...state.days, day.figures].slice(-DAYS_KEPT),
  };
}

/** Throws `invalid-settlement:<detail>`. */
export function assertSettlementTerms(terms: SettlementTerms): void {
  const fail = (what: string): never => {
    throw new Error(`invalid-settlement:${what}`);
  };
  if (terms.version !== SETTLEMENT_VERSION) fail('version');
  if (!(terms.tap >= 0 && terms.tap <= 1)) fail('tap');
  if (!(Number.isSafeInteger(terms.opening) && terms.opening >= 0)) fail('opening');
  if (!(terms.villages >= 0)) fail('villages');
  const seen = new Set<string>();
  for (const one of terms.models) {
    if (seen.has(one.modelId)) fail(`duplicate:${one.modelId}`);
    seen.add(one.modelId);
    if (!(one.widthM > 0 && one.depthM > 0 && one.floors > 0 && one.areaSqm > 0))
      fail(`size:${one.modelId}`);
    if (!(one.homes >= 0 && one.jobs >= 0)) fail(`room:${one.modelId}`);
  }
  for (const use of ['home', 'shop', 'work'] as const)
    if (!terms.models.some((one) => one.use === use && one.grade === 1)) fail(`no-${use}`);
  if (terms.trades.length === 0 || terms.trades.some(({ share }) => !(share > 0))) fail('trades');
}
