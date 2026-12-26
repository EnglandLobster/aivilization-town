/**
 * Ordinary households at the town's boundary (`packages/settlement` has their own rules). They are
 * part of the world outside. What they need they get in their own shops, of which only the sums are
 * known, except for what they buy from residents and pay residents for: that is booked piece by
 * piece, at the price the resident asks.
 *
 * - Households go round the shops; those of residents get the share of them that is theirs among all
 *   the shops in town. A serving is a `PassersByServed` fact like any sale to somebody from outside.
 * - Whoever has a house built puts the money for its local part into an account of the town before
 *   work begins: wages of hands taken on here, and materials bought here. What is left goes back
 *   when the house is done. Everything else for it comes from outside and never enters the town.
 * - Their workers from outside sleep at a resident's inn, at its price.
 *
 * `tap` turns all three down together; at 0 the town's own books do not know ordinary people at all.
 */
import {
  calculateCirculatingMoneyDelta,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import { applyEnterpriseCommerceCash } from '@aivilization/enterprise';
import {
  applySettlementDay,
  assertSettlementTerms,
  openRoad,
  townLand,
  type House,
  type LaidRoad,
  type LandMap,
  type OpenedRoad,
  withLaidRoad,
  type SettlementDay,
  type SettlementState,
  type SettlementTerms,
  type TownLand,
} from '@aivilization/settlement';
import { registerWorldEventApplier } from './applierRegistry';
import { BUILDERS_OUTSIDE } from './goodsAccounts';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { movePublicServiceBalance, publicServiceBalance } from './publicServices';
import { serviceStateOf } from './serviceProjection';
import { withBuildingPlace } from './townFacilities';
import { withRoadOpened } from './traffic';
import type { BuildingPlace } from './w3PropertyEvents';

/** The town's account that holds what builders have paid in. */
export const BUILDERS_FUND = 'house-builders';
export const HOUSEHOLDS_OUTSIDE = 'external:ordinary-households';

/** Something ordinary households spend on, by the goods that are that. */
export type HouseholdSpending = {
  readonly what: string;
  /** What a household has for it when it goes out for it. */
  readonly cents: number;
  /** One household in so many goes out for it on a day. */
  readonly oneIn: number;
  readonly commodities: readonly string[];
  /** Food made here by a recipe of somebody's own is that too. */
  readonly madeFood?: true;
};
export type SettlementTradeTerms = {
  readonly households: {
    /** When they go out; each household goes once a day. */
    readonly atMinutes: readonly number[];
    readonly spending: readonly HouseholdSpending[];
    /** What they pay at most over what the good costs at the port. */
    readonly mostOverPort: number;
  };
  readonly builders: {
    readonly atMinute: number;
    /** The floor of a house whose materials are looked for here first. */
    readonly floorSqm: number;
    /** The public post its hands are taken on for, how many a house, and their day's wage. */
    readonly post: string;
    readonly handsAHouse: number;
    /** Workers from outside a house has in town, and what a night may cost each. */
    readonly lodgersAHouse: number;
    readonly nightCents: number;
    /** What an inn asks a night that has said no other price. */
    readonly usualNightCents: number;
  };
};
export type TownSettlementTerms = {
  readonly town: SettlementTerms;
  readonly trade: SettlementTradeTerms;
  /** A home let to a resident: how many sleep there, and the rent of a plain one in the usual spot. */
  readonly home: { readonly beds: number; readonly monthlyCents: number };
};

/** What of a house being built is still to be spent in town. */
export type HouseSite = {
  readonly goodsCents: number;
  readonly wagesCents: number;
  readonly hands: number;
  /** Materials still looked for here. */
  readonly needs: Readonly<Record<string, number>>;
};
/** What ordinary people brought residents on one day, in cents. */
export type SettlementTrade = {
  readonly day: number;
  readonly households: number;
  readonly builders: number;
  readonly wages: number;
  readonly nights: number;
};
export type SettlementWorldState = {
  readonly town: SettlementState;
  readonly sites: Readonly<Record<string, HouseSite>>;
  /** Homes in ordinary houses that residents rent or rented, by the place on the map each is. */
  readonly flats: Readonly<Record<string, string>>;
  /** The last days, the latest last. */
  readonly trade: readonly SettlementTrade[];
  /** When a lorry was last at an ordinary house, by the house: at a shop's, or at a site. */
  readonly supplied?: Readonly<Record<string, number>>;
  /** The last instant they were out buying, or their workers lodged. */
  readonly servedAt?: number;
};

export type SettlementDayPassedPayload = {
  readonly at: number;
  readonly day: SettlementDay;
  /** Houses begun, with what is paid in for them. */
  readonly sites: Readonly<Record<string, HouseSite>>;
  readonly paidIn?: AccountingTransaction;
  readonly paidBack?: AccountingTransaction;
};
/** One night of builders from outside at a resident's inn. */
export type BuildersLodgedPayload = {
  readonly at: number;
  readonly placeId: string;
  readonly enterpriseId: string;
  readonly beds: number;
  readonly bedCents: number;
  readonly transaction: AccountingTransaction;
};
/** A home in an ordinary house becomes a place on the map, for a resident who rents it. */
export type OrdinaryHomeOpenedPayload = {
  readonly at: number;
  readonly houseId: string;
  readonly place: BuildingPlace;
};
/** Whoever runs the simulation opens or closes the tap. */
export type SettlementTapSetPayload = { readonly at: number; readonly tap: number };
/** A road was laid by hand, as it lies: the town builds along it from the next day on. */
export type RoadLaidPayload = { readonly at: number; readonly road: LaidRoad };
export type SettlementEventPayloadByType = {
  readonly RoadLaid: RoadLaidPayload;
  readonly SettlementDayPassed: SettlementDayPassedPayload;
  readonly BuildersLodged: BuildersLodgedPayload;
  readonly OrdinaryHomeOpened: OrdinaryHomeOpenedPayload;
  readonly SettlementTapSet: SettlementTapSetPayload;
};

type WithSettlement = WorldProjection & { readonly settlement?: SettlementWorldState };
export const settlementOf = (w: WorldProjection): SettlementWorldState | undefined =>
  (w as WithSettlement).settlement;
export const writeSettlement = (
  w: WorldProjection,
  settlement: SettlementWorldState,
): WorldProjection => ({ ...w, settlement }) as WorldProjection;

export function assertTownSettlementTerms({ town, trade }: TownSettlementTerms): void {
  assertSettlementTerms(town);
  const { households, builders } = trade;
  const minutes = [...households.atMinutes, builders.atMinute];
  if (
    minutes.length < 2 ||
    minutes.some((minute) => !Number.isSafeInteger(minute) || minute < 0 || minute >= 1440) ||
    households.spending.some(({ cents, oneIn }) => !(cents > 0 && oneIn >= 1)) ||
    ![builders.floorSqm, builders.handsAHouse, builders.lodgersAHouse, builders.nightCents].every(
      (n) => Number.isFinite(n) && n >= 0,
    )
  )
    throw new Error('invalid-settlement:trade');
}

const roads = new WeakMap<object, WeakMap<readonly OpenedRoad[], LandMap>>();
/** The town's map with the roads that were opened since it was founded, whoever opened them. */
export function settledMap<T extends LandMap>(map: T, opened: readonly OpenedRoad[]): T {
  if (opened.length === 0) return map;
  const known = roads.get(map) ?? new WeakMap<readonly OpenedRoad[], LandMap>();
  roads.set(map, known);
  const now = known.get(opened) ?? opened.reduce<LandMap>(openRoad, map);
  known.set(opened, now);
  return now as T;
}
const lands = new WeakMap<object, TownLand>();
/** What there is to build on along the roads of a map. */
export function landOf(map: LandMap): TownLand {
  const known = lands.get(map) ?? townLand(map);
  lands.set(map, known);
  return known;
}

/** What builders have paid in for wages that nobody has earned yet. */
export function buildersWages(w: WorldProjection): number {
  const goods = Object.values(settlementOf(w)?.sites ?? {}).reduce(
    (sum, site) => sum + site.goodsCents,
    0,
  );
  return Math.max(0, publicServiceBalance(w, BUILDERS_FUND) - goods);
}
/** How many hands the building sites in town take on now. */
export function buildersHands(w: WorldProjection): number {
  if (buildersWages(w) <= 0) return 0;
  return Math.round(
    Object.values(settlementOf(w)?.sites ?? {}).reduce((sum, site) => sum + site.hands, 0),
  );
}
/** Materials the building sites in town still look for here. */
export function buildersNeeds(w: WorldProjection): Readonly<Record<string, number>> {
  const needs: Record<string, number> = {};
  for (const site of Object.values(settlementOf(w)?.sites ?? {}))
    for (const [good, quantity] of Object.entries(site.needs))
      needs[good] = (needs[good] ?? 0) + quantity;
  return needs;
}

/** The homes in ordinary houses that residents rent now or have rented for later, by their house. */
export function flatsLet(w: WorldProjection): Readonly<Record<string, readonly string[]>> {
  const flats = settlementOf(w)?.flats ?? {};
  const let_: Record<string, string[]> = {};
  for (const { locationId = '', status, to } of Object.values(serviceStateOf(w).useRights)) {
    const houseId = flats[locationId];
    if (houseId !== undefined && status === 'active' && to > w.clock.now)
      (let_[houseId] ??= []).push(locationId);
  }
  return let_;
}
export const homesLet = (w: WorldProjection): Readonly<Record<string, number>> =>
  Object.fromEntries(Object.entries(flatsLet(w)).map(([id, places]) => [id, places.length]));

const FUND = economicAccount('public-service', BUILDERS_FUND);
export const buildersMoney = (input: {
  readonly transactionId: string;
  readonly direction: 'in' | 'back';
  readonly amount: number;
}): AccountingTransaction => {
  const outside = { accountId: BUILDERS_OUTSIDE, sector: 'external' as const };
  const [from, to] = input.direction === 'in' ? [outside, FUND] : [FUND, outside];
  return createMoneyTransfer({
    transactionId: input.transactionId,
    reason: input.direction === 'in' ? 'house-builders-paid-in' : 'house-builders-paid-back',
    from,
    to,
    amount: input.amount,
  });
};

const DAY_MS = 86_400_000;
const DAYS_KEPT = 8;
/** Ordinary people's money reached residents. */
export function withSettlementTrade(
  w: WorldProjection,
  at: number,
  more: Partial<Omit<SettlementTrade, 'day'>>,
): WorldProjection {
  const state = settlementOf(w);
  if (state === undefined) return w;
  const day = Math.floor(at / DAY_MS);
  const before = state.trade.at(-1);
  const today =
    before?.day === day ? before : { day, households: 0, builders: 0, wages: 0, nights: 0 };
  const next: SettlementTrade = {
    day,
    households: today.households + (more.households ?? 0),
    builders: today.builders + (more.builders ?? 0),
    wages: today.wages + (more.wages ?? 0),
    nights: today.nights + (more.nights ?? 0),
  };
  return writeSettlement(w, {
    ...state,
    trade: [...state.trade.filter((one) => one.day !== day), next].slice(-DAYS_KEPT),
    ...(more.wages === undefined ? { servedAt: at } : {}),
  });
}

/** A site bought materials: they are looked for no longer, and its money is spent. */
export function withSiteSupplied(
  w: WorldProjection,
  houseId: string,
  servings: readonly {
    readonly commodity: string;
    readonly quantity: number;
    readonly amount: number;
  }[],
): WorldProjection {
  const state = settlementOf(w);
  const site = state?.sites[houseId];
  if (state === undefined || site === undefined) throw new Error('settlement-site-unknown');
  const needs: Record<string, number> = { ...site.needs };
  let { goodsCents } = site;
  for (const { commodity, quantity, amount } of servings) {
    const left = (needs[commodity] ?? 0) - quantity;
    goodsCents -= amount;
    if (left < -1 || goodsCents < 0) throw new Error('settlement-site-overbought');
    if (left > 1e-9) needs[commodity] = left;
    else delete needs[commodity];
  }
  return writeSettlement(w, {
    ...state,
    sites: { ...state.sites, [houseId]: { ...site, needs, goodsCents } },
  });
}

/** A lorry is at an ordinary house. */
export function withHouseSupplied(w: WorldProjection, houseId: string, at: number) {
  const state = settlementOf(w);
  if (state?.town.houses[houseId] === undefined) return w;
  return writeSettlement(w, { ...state, supplied: { ...state.supplied, [houseId]: at } });
}

/** Sites still open after a day's changes. */
export const openSites = (
  sites: SettlementWorldState['sites'],
  day: SettlementDay,
): SettlementWorldState['sites'] => {
  const over = new Set([
    ...day.gone,
    ...day.houses.filter((house: House) => house.state !== 'site').map(({ houseId }) => houseId),
  ]);
  return Object.fromEntries(Object.entries(sites).filter(([id]) => !over.has(id)));
};

function applySettlementEvent(w: WorldProjection, event: WorldEvent): WorldProjection | undefined {
  if (event.type === 'SettlementTapSet') {
    const state = settlementOf(w);
    const { tap } = event.payload;
    if (state === undefined || !(tap >= 0 && tap <= 1)) throw new Error('settlement-tap');
    return writeSettlement(w, { ...state, town: { ...state.town, tap } });
  }
  if (event.type === 'OrdinaryHomeOpened') {
    const state = settlementOf(w);
    const { houseId, place } = event.payload;
    if (state?.town.houses[houseId] === undefined) throw new Error('settlement-house-unknown');
    return writeSettlement(withBuildingPlace(w, place, `ordinary-house:${houseId}`), {
      ...state,
      flats: { ...state.flats, [place.locationId]: houseId },
    });
  }
  if (event.type === 'RoadLaid') {
    const state = settlementOf(w);
    if (state === undefined) throw new Error('settlement-not-founded');
    return withRoadOpened(
      writeSettlement(w, { ...state, town: withLaidRoad(state.town, event.payload.road) }),
      event.payload.road,
    );
  }
  if (event.type === 'SettlementDayPassed') {
    const state = settlementOf(w);
    if (state === undefined) throw new Error('settlement-not-founded');
    const { day, sites, paidIn, paidBack } = event.payload;
    const gone = new Set(day.gone);
    let next = writeSettlement(day.road === undefined ? w : withRoadOpened(w, day.road), {
      ...state,
      town: applySettlementDay(state.town, day),
      ...(state.supplied === undefined
        ? {}
        : {
            supplied: Object.fromEntries(
              Object.entries(state.supplied).filter(([id]) => !gone.has(id)),
            ),
          }),
      sites: { ...openSites(state.sites, day), ...sites },
    });
    for (const transaction of [paidBack, paidIn]) {
      if (transaction === undefined) continue;
      const delta = calculateCirculatingMoneyDelta(transaction);
      if (
        !transaction.entries.some(({ account }) => account.accountId === FUND.accountId) ||
        !transaction.entries.some(({ account }) => account.accountId === BUILDERS_OUTSIDE)
      )
        throw new Error('settlement-fund-accounts');
      next = {
        ...movePublicServiceBalance(next, BUILDERS_FUND, delta),
        moneySupply: next.moneySupply + delta,
      };
    }
    return next;
  }
  if (event.type === 'BuildersLodged') {
    const { enterpriseId, beds, bedCents, transaction, at } = event.payload;
    const firm = w.enterprises[enterpriseId];
    const amount = beds * bedCents;
    if (firm === undefined || calculateCirculatingMoneyDelta(transaction) !== amount)
      throw new Error('settlement-lodging');
    return withSettlementTrade(
      {
        ...w,
        enterprises: {
          ...w.enterprises,
          [enterpriseId]: applyEnterpriseCommerceCash(firm, amount, 'sale'),
        },
        moneySupply: w.moneySupply + amount,
      },
      at,
      { nights: amount },
    );
  }
  return undefined;
}
registerWorldEventApplier(applySettlementEvent);
