/**
 * Goods on the way. Whatever is bought where the buyer is not (at the port, in another town, online,
 * at a counter of the town by somebody who sent for it) is paid when it is ordered and is nobody's
 * stock until a lorry has brought it: it stands here meanwhile, with whom it is for. The lorry is one
 * of the hour's list (`packages/traffic`): when that is drawn up, whatever can be loaded within the
 * hour is put on one and gets its time, the streets being as full as they are. At that minute it is
 * there (`FreightArrived`), and whoever stood waiting for it goes on (`handlers/freight.ts`).
 */
import { isEnterpriseOperational } from '@aivilization/enterprise';
import {
  HOUR_MS,
  legBetween,
  lorryTimes,
  type End,
  type Load,
  type TrafficHour,
} from '@aivilization/traffic';
import type { WorldProjection } from './projection';
import { houseDoor, trafficOf } from './traffic';
import { settlementOf } from './settlement';
import { resolveEnterpriseTradingPlaceId } from './townFacilities';

export type FreightFor =
  /** Bought by somebody in the firm's name: theirs when the firm is no more. */
  | { readonly kind: 'enterprise'; readonly id: string; readonly buyerId: string }
  | { readonly kind: 'agent'; readonly id: string }
  /** A parcel ordered online, to where it is picked up. */
  | { readonly kind: 'online-order'; readonly id: string }
  /** The town's own works, by their target. */
  | { readonly kind: 'works'; readonly id: string }
  /** An ordinary house: a shop, or one being built. */
  | { readonly kind: 'house'; readonly id: string };
export type Freight = {
  readonly id: string;
  readonly goods: string;
  readonly quantity: number;
  readonly for: FreightFor;
  /** A place; the door it goes to is looked up when it is loaded. */
  readonly from: string;
  readonly to?: string;
  readonly orderedAt: number;
  /** From then on it can be loaded at `from`. */
  readonly readyAt: number;
  /** Somebody bought it by their own hand, and is told when it is there. */
  readonly asked?: true;
  /** Once it is on the list of an hour. */
  readonly lorry?: { readonly departsAt: number; readonly arrivesAt: number };
};
export type FreightReceiver = { readonly kind: 'enterprise' | 'agent'; readonly id: string };
export type FreightArrivedPayload = {
  readonly at: number;
  readonly arrived: readonly (Pick<Freight, 'id' | 'goods' | 'quantity' | 'for' | 'asked'> & {
    /** Whose stock it goes into; absent: a parcel, a building, or nobody is left to take it. */
    readonly receiver?: FreightReceiver;
  })[];
};

type OnTheWay = Readonly<Record<string, Freight>>;
type WithFreight = WorldProjection & { readonly freight?: OnTheWay };
const NOTHING: OnTheWay = {};
export const freightOf = (w: WorldProjection): OnTheWay => (w as WithFreight).freight ?? NOTHING;
export const writeFreight = (w: WorldProjection, freight: OnTheWay): WorldProjection =>
  ({ ...w, freight }) as WithFreight;

/** Goods are paid and go on the way. */
export function withFreight(w: WorldProjection, freight: Freight): WorldProjection {
  const all = freightOf(w);
  if (all[freight.id] !== undefined) throw new Error(`freight-twice:${freight.id}`);
  if (!(freight.quantity > 0)) throw new Error('freight-of-nothing');
  return writeFreight(w, { ...all, [freight.id]: freight });
}

/** Where goods for somebody are taken: a firm's place, a person's home, the house. */
function doorFor(w: WorldProjection, { for: whom, to }: Freight): string | End | undefined {
  if (to !== undefined) return to;
  if (whom.kind === 'enterprise') {
    const firm = w.enterprises[whom.id];
    return firm === undefined ? undefined : resolveEnterpriseTradingPlaceId(w, firm);
  }
  if (whom.kind === 'agent') return w.agents[whom.id]?.residenceLocationId ?? undefined;
  const streets = trafficOf(w)?.streets;
  const house = whom.kind === 'house' ? settlementOf(w)?.town.houses[whom.id] : undefined;
  return streets === undefined || house === undefined ? undefined : houseDoor(streets, house);
}

/** What has no lorry yet and can be loaded before the hour is over. */
export function freightToLoad(w: WorldProjection, hourAt: number): readonly Load[] {
  return Object.values(freightOf(w))
    .filter(({ lorry, readyAt }) => lorry === undefined && readyAt < hourAt + HOUR_MS)
    .map((one) => ({
      id: one.id,
      from: one.from,
      // Who has no door in town fetches it where it comes in.
      to: doorFor(w, one) ?? one.from,
      goods: one.goods,
      of: one.for.id,
      readyAt: one.readyAt,
      ...(one.for.kind === 'house' ? { house: one.for.id } : {}),
    }));
}

/** What the lorries of an hour carry gets its time; what they bring ordinary houses is on the way. */
export function withLorries(w: WorldProjection, { at, trips, there = [] }: TrafficHour) {
  const next: Record<string, Freight> = { ...freightOf(w) };
  for (const trip of trips) {
    const lorry = lorryTimes(trip);
    for (const id of trip.carries ?? []) next[id] = { ...next[id]!, lorry };
    if (trip.house !== undefined && trip.carries === undefined)
      next[trip.id] = {
        id: trip.id,
        goods: trip.goods ?? '',
        quantity: 1,
        for: { kind: 'house', id: trip.house },
        from: trip.from.place ?? '',
        orderedAt: at,
        readyAt: at,
        lorry,
      };
  }
  for (const id of there) {
    const departsAt = Math.max(at, next[id]!.readyAt);
    next[id] = { ...next[id]!, lorry: { departsAt, arrivesAt: departsAt } };
  }
  return writeFreight(w, next);
}

/**
 * When goods are there: known once they are on a lorry, before that as long as a lorry would take
 * now. Where there are no streets they are there when they come in.
 */
export function freightExpectedAt(w: WorldProjection, one: Freight): number {
  if (one.lorry !== undefined) return one.lorry.arrivesAt;
  const traffic = trafficOf(w);
  if (traffic === undefined) return one.readyAt;
  const now = w.clock.now;
  const hour = Math.floor(now / HOUR_MS) * HOUR_MS;
  const nextList = now === hour && traffic.at < now ? hour : hour + HOUR_MS;
  const listed = Math.max(nextList, Math.floor(one.readyAt / HOUR_MS) * HOUR_MS);
  const door = doorFor(w, one);
  const from = traffic.streets.doors[one.from];
  const to = typeof door === 'string' ? traffic.streets.doors[door] : door;
  const drive =
    from === undefined || to === undefined
      ? 0
      : (legBetween(traffic, 'lorry', from, to)?.seconds ?? 0);
  // They leave one after another over the hour.
  const leaves = Math.max(listed + HOUR_MS / 2, one.readyAt);
  return Math.ceil((leaves + drive * 1000) / 60_000) * 60_000;
}

/** The instant the next goods somebody waits for are there; ordinary people's are seen to hourly. */
export function nextFreightArrival(w: WorldProjection): number | undefined {
  let next: number | undefined;
  for (const one of Object.values(freightOf(w))) {
    if (one.for.kind === 'house') continue;
    const at = one.lorry?.arrivesAt ?? (trafficOf(w) === undefined ? one.readyAt : undefined);
    if (at !== undefined && at > w.clock.now && (next === undefined || at < next)) next = at;
  }
  return next;
}

/** What is on the way to somebody, the soonest first. */
export function freightFor(
  w: WorldProjection,
  whom: Pick<FreightFor, 'kind' | 'id'>,
): readonly (Freight & { readonly expectedAt: number })[] {
  return Object.values(freightOf(w))
    .filter((one) => one.for.kind === whom.kind && one.for.id === whom.id)
    .map((one) => ({ ...one, expectedAt: freightExpectedAt(w, one) }))
    .sort((a, b) => a.expectedAt - b.expectedAt || (a.id < b.id ? -1 : 1));
}

/** Whose stock goods go into when they are there; nobody's if whoever bought them is gone. */
export function freightReceiver(w: WorldProjection, whom: FreightFor): FreightReceiver | undefined {
  if (whom.kind !== 'enterprise' && whom.kind !== 'agent') return undefined;
  const firm = whom.kind === 'enterprise' ? w.enterprises[whom.id] : undefined;
  if (firm !== undefined && isEnterpriseOperational(firm))
    return { kind: 'enterprise', id: whom.id };
  const id = whom.kind === 'enterprise' ? whom.buyerId : whom.id;
  return w.agents[id] === undefined ? undefined : { kind: 'agent', id };
}

/**
 * The firm's stock as it will be, step by step, as what is on the way to it comes in until an
 * instant: when somebody who lacks something now can go on, if that is what they wait for.
 */
export function firmStockToCome(
  w: WorldProjection,
  enterpriseId: string,
  until: number,
): readonly { readonly at: number; readonly projection: WorldProjection }[] {
  const steps: { at: number; projection: WorldProjection }[] = [];
  let projection = w;
  for (const { goods, quantity, expectedAt } of freightFor(w, {
    kind: 'enterprise',
    id: enterpriseId,
  })) {
    if (expectedAt >= until) break;
    const firm = projection.enterprises[enterpriseId];
    if (firm === undefined) break;
    projection = {
      ...projection,
      enterprises: {
        ...projection.enterprises,
        [enterpriseId]: {
          ...firm,
          inventory: { ...firm.inventory, [goods]: (firm.inventory[goods] ?? 0) + quantity },
        },
      },
    };
    steps.push({ at: Math.max(expectedAt, w.clock.now), projection });
  }
  return steps;
}
