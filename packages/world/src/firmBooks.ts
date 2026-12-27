/**
 * A firm's own books, a page a day: what it had when the day began, what came of its goods, and what
 * became of the time its people were at work. Every number on a page is one the town went by when it
 * happened: what stopped the work is what the planner said (`industryFactory.ts`), who bought and who
 * went elsewhere is in the custom book (`custom.ts`), and the money is the firm's own.
 *
 * A page is closed at the town's midnight, when the day's spoilage is taken; the last few closed ones
 * are kept. `firmResults.ts` reads out of them how the firm did and why.
 */
import { earnedPayrollArrears, type EnterpriseState } from '@aivilization/enterprise';
import { practisedShare } from '@aivilization/industry';
import type { GoodsSpoiledPayload } from './events';
import { freightOf } from './freight';
import { readInterTownTradeState } from './handlers/interTownTrade';
import {
  factorySessionsOf,
  factoryStateOf,
  type FactorySessionRecord,
  type WorkStop,
} from './industryFactoryModel';
import type { WorldProjection } from './projection';

type Goods = Readonly<Record<string, number>>;

/** What became of the time people were at work, in milliseconds of one person. */
export type FirmWork = {
  readonly making: number;
  /** Of that, what a practised hand would not have needed. */
  readonly slow: number;
  readonly stood: Readonly<Partial<Record<WorkStop, number>>>;
  /** The materials they stood waiting for. */
  readonly lacked: readonly string[];
};
/** What the firm had taken in and paid out in all its days until then, in cents. */
export type FirmTotals = {
  readonly sold: number;
  readonly bought: number;
  /** Paid, and earned but not paid yet. */
  readonly wages: number;
  /** What its machines have lost in worth. */
  readonly wear: number;
  /** All of it together, before anybody took a share out; what was put in by hand is none. */
  readonly profit: number;
  /** Money put in by hand, less what was taken out so. */
  readonly handed: number;
};
export type FirmDay = {
  /** Everything it had when the day began: behind the counter, on it, in hand and on the way. */
  readonly opened: Goods;
  readonly totals: FirmTotals;
  readonly made: Goods;
  /** What it bought, by the good. */
  readonly paid: Readonly<Record<string, { readonly units: number; readonly cents: number }>>;
  /** Goods somebody brought in unpaid, less what was taken out so. */
  readonly handed: Goods;
  readonly work: FirmWork;
};
export type ClosedFirmDay = FirmDay & {
  readonly closedAt: number;
  readonly spoiled: Goods;
  readonly left: Goods;
};
export type FirmBook = {
  readonly today: FirmDay;
  /** The last closed days, the latest last. */
  readonly closed: readonly ClosedFirmDay[];
  /** Every good it has made since it has books: whose maker it is. */
  readonly makes: readonly string[];
  /** What a unit of each good had cost it last, before those days. */
  readonly costBefore: Goods;
};
/** By the day that began then, what each firm had sold for until then, in cents. */
type SoldByDawn = Readonly<Record<string, Readonly<Record<string, number>>>>;
type WithBooks = WorldProjection & {
  readonly firmBooks?: Readonly<Record<string, FirmBook>>;
  readonly soldByDawn?: SoldByDawn;
};
const DAY_MS = 86_400_000;
/** How many closed days a firm is judged by. */
export const FIRM_DAYS_KEPT = 3;

const round = (value: number): number => Math.round(value * 1e6) / 1e6;
const NO_WORK: FirmWork = { making: 0, slow: 0, stood: {}, lacked: [] };

export const firmBookOf = (w: WorldProjection, enterpriseId: string): FirmBook | undefined =>
  (w as WithBooks).firmBooks?.[enterpriseId];
export const lastClosedDay = (book: FirmBook | undefined): ClosedFirmDay | undefined =>
  book?.closed.at(-1);

export const firmTotals = (firm: EnterpriseState): FirmTotals => {
  const owed =
    firm.earnedPayroll === undefined
      ? (firm.wageArrears ?? 0)
      : earnedPayrollArrears(firm.earnedPayroll);
  return {
    sold: firm.cumulativeSales,
    bought: firm.cumulativePurchases,
    wages: firm.cumulativeWages + owed,
    wear: firm.equipmentDepreciation ?? 0,
    profit:
      (firm.retainedEarnings ?? 0) +
      (firm.cumulativeDividends ?? 0) -
      (firm.cumulativeHanded ?? 0) -
      owed,
    handed: firm.cumulativeHanded ?? 0,
  };
};

/** The materials of work under way that nothing was made of yet. */
function inHand({ evaluation, handedOver = 0, madeFor }: FactorySessionRecord): Goods {
  if (evaluation.kind === 'recipe') {
    const left = (evaluation.batches - handedOver) / evaluation.batches;
    return Object.fromEntries(
      Object.entries(evaluation.consumed)
        .filter(([good]) => madeFor?.materials[good] === undefined)
        .map(([good, quantity]) => [good, quantity * left]),
    );
  }
  const goods: Record<string, number> = {};
  for (const { definitionId, quantity } of evaluation.evaluation.consumed)
    if (definitionId !== undefined) goods[definitionId] = (goods[definitionId] ?? 0) + quantity;
  return goods;
}

/** Everything each firm has, wherever it is. */
function holdings(w: WorldProjection): ReadonlyMap<string, Record<string, number>> {
  const all = new Map<string, Record<string, number>>(
    Object.values(w.enterprises)
      .filter(({ status }) => status !== 'closed')
      .map(({ enterpriseId, inventory }) => [enterpriseId, { ...inventory }]),
  );
  const add = (firmId: string | undefined, good: string, quantity: number) => {
    const goods = firmId === undefined ? undefined : all.get(firmId);
    if (goods !== undefined && quantity > 0) goods[good] = round((goods[good] ?? 0) + quantity);
  };
  for (const offer of Object.values(w.residentCommerce?.offers ?? {}))
    if (offer.active && offer.counter === true && offer.sellerAccount?.kind === 'enterprise')
      add(offer.sellerAccount.id, offer.commodity, offer.shelf ?? 0);
  for (const one of Object.values(freightOf(w)))
    if (one.for.kind === 'enterprise') add(one.for.id, one.goods, one.quantity);
  for (const order of Object.values(readInterTownTradeState(w)?.orders ?? {}))
    if (order.side === 'buyer' && order.status === 'ordered')
      add(order.buyerEnterpriseId, order.commodity, order.quantity);
  for (const session of factorySessionsOf(w))
    if (session.status === 'active')
      for (const [good, quantity] of Object.entries(inHand(session)))
        add(session.enterpriseId, good, quantity);
  return all;
}

const newPage = (opened: Goods, totals: FirmTotals): FirmDay => ({
  opened,
  totals,
  made: {},
  paid: {},
  handed: {},
  work: NO_WORK,
});

/** The first page of every firm that has none: what it has now. */
export function withFirmBooksOpened(w: WorldProjection): WorldProjection {
  const books = (w as WithBooks).firmBooks ?? {};
  const fresh = Object.values(w.enterprises).filter(
    ({ enterpriseId, status }) => status !== 'closed' && books[enterpriseId] === undefined,
  );
  if (fresh.length === 0) return w;
  const all = holdings(w);
  return {
    ...w,
    firmBooks: {
      ...books,
      ...Object.fromEntries(
        fresh.map((firm): [string, FirmBook] => [
          firm.enterpriseId,
          {
            today: newPage(all.get(firm.enterpriseId) ?? {}, firmTotals(firm)),
            closed: [],
            makes: [],
            costBefore: {},
          },
        ]),
      ),
    },
  } as WithBooks;
}

function onToday(
  before: WorldProjection,
  enterpriseId: string,
  change: (today: FirmDay) => FirmDay,
): WorldProjection {
  const w = withFirmBooksOpened(before) as WithBooks;
  const book = w.firmBooks?.[enterpriseId];
  if (book === undefined) return before;
  return {
    ...w,
    firmBooks: { ...w.firmBooks, [enterpriseId]: { ...book, today: change(book.today) } },
  } as WithBooks;
}

export function withGoodsMade(
  w: WorldProjection,
  enterpriseId: string,
  goods: Goods,
): WorldProjection {
  const lots = Object.entries(goods).filter(([, quantity]) => quantity > 0);
  if (lots.length === 0) return w;
  return onToday(w, enterpriseId, (today) => {
    const made: Record<string, number> = { ...today.made };
    for (const [good, quantity] of lots) made[good] = round((made[good] ?? 0) + quantity);
    return { ...today, made };
  });
}

/** What a firm paid for a lot of some good; a lot given back has both numbers below nothing. */
export function withGoodsBought(
  w: WorldProjection,
  enterpriseId: string,
  good: string,
  units: number,
  cents: number,
): WorldProjection {
  if (units === 0) return w;
  return onToday(w, enterpriseId, (today) => {
    const before = today.paid[good] ?? { units: 0, cents: 0 };
    return {
      ...today,
      paid: {
        ...today.paid,
        [good]: { units: round(before.units + units), cents: Math.round(before.cents + cents) },
      },
    };
  });
}

/** Goods put into a firm by hand, or taken out: nobody paid for them. */
export function withGoodsHanded(
  w: WorldProjection,
  enterpriseId: string,
  goods: Goods,
): WorldProjection {
  const lots = Object.entries(goods).filter(([, units]) => units !== 0);
  if (lots.length === 0) return w;
  return onToday(w, enterpriseId, (today) => {
    const handed: Record<string, number> = { ...today.handed };
    for (const [good, units] of lots) handed[good] = round((handed[good] ?? 0) + units);
    return { ...today, handed };
  });
}

/** What became of the time somebody was at work on their firm's line, from one instant to another. */
export function withWorkTime(
  w: WorldProjection,
  shift: {
    readonly enterpriseId: string;
    readonly laborId: string;
    readonly from: number;
    readonly to: number;
  },
): WorldProjection {
  const { enterpriseId, laborId, from, to } = shift;
  const { sessions, stands } = factoryStateOf(w);
  const stand = stands?.[laborId];
  let making = 0;
  let slow = 0;
  for (const one of Object.values(sessions)) {
    if (one.laborSessionId !== laborId) continue;
    const ms = Math.min(to, one.completedAt ?? one.endsAt) - Math.max(from, one.startedAt);
    if (ms <= 0) continue;
    making += ms;
    slow += ms * (1 - practisedShare(one.source.kind, one.workerProficiency));
  }
  const idle = stand === undefined ? 0 : to - from - making;
  if (making === 0 && idle <= 0) return w;
  return onToday(w, enterpriseId, (today) => {
    const { work } = today;
    return {
      ...today,
      work: {
        making: work.making + making,
        slow: Math.round(work.slow + slow),
        stood:
          stand === undefined || idle <= 0
            ? work.stood
            : { ...work.stood, [stand.stop]: (work.stood[stand.stop] ?? 0) + idle },
        lacked:
          stand?.stop === 'materials'
            ? [...new Set([...work.lacked, ...(stand.goods ?? [])])].sort()
            : work.lacked,
      },
    };
  });
}

/** What a firm sold for in the days from `fromDay` up to but not `toDay`, whoever bought. */
export function firmSalesBetween(
  w: WorldProjection,
  enterpriseId: string,
  fromDay: number,
  toDay: number,
): number {
  const dawns = (w as WithBooks).soldByDawn ?? {};
  const lastDawn = Math.max(0, ...Object.keys(dawns).map(Number));
  // Nothing noted at a dawn gone by: the firm was not there yet. No dawn yet: as far as it is now.
  const soldBy = (day: number): number =>
    dawns[day]?.[enterpriseId] ??
    (day <= lastDawn ? 0 : (w.enterprises[enterpriseId]?.cumulativeSales ?? 0));
  return soldBy(toDay) - soldBy(fromDay);
}

function withDawnNoted(w: WorldProjection, at: number): WithBooks {
  return {
    ...w,
    soldByDawn: {
      ...(w as WithBooks).soldByDawn,
      [Math.floor(at / DAY_MS)]: Object.fromEntries(
        Object.values(w.enterprises)
          .filter(({ cumulativeSales }) => cumulativeSales !== 0)
          .map(({ enterpriseId, cumulativeSales }) => [enterpriseId, cumulativeSales]),
      ),
    },
  };
}

/** Closes the day of every firm; `w` has the day's spoilage taken out already. */
export function withFirmDaysClosed(
  before: WorldProjection,
  { at, items }: GoodsSpoiledPayload,
): WorldProjection {
  const w = withDawnNoted(withFirmBooksOpened(before), at);
  const all = holdings(w);
  const offers = w.residentCommerce?.offers ?? {};
  const lost = new Map<string, Record<string, number>>();
  for (const { holder, id, commodity, quantity } of items) {
    const firmId = holder === 'shelf' ? offers[id]?.sellerAccount?.id : id;
    if (holder === 'agent' || firmId === undefined) continue;
    const goods = lost.get(firmId) ?? {};
    goods[commodity] = round((goods[commodity] ?? 0) + quantity);
    lost.set(firmId, goods);
  }
  return {
    ...w,
    firmBooks: Object.fromEntries(
      Object.entries(w.firmBooks ?? {}).flatMap(([enterpriseId, book]) => {
        const firm = w.enterprises[enterpriseId];
        const left = all.get(enterpriseId);
        // A firm that is no more keeps no books.
        if (firm === undefined || left === undefined) return [];
        const page = { ...book.today, closedAt: at, spoiled: lost.get(enterpriseId) ?? {}, left };
        const pages = [...book.closed, page];
        const over = pages.slice(0, -FIRM_DAYS_KEPT);
        return [
          [
            enterpriseId,
            {
              today: newPage(left, firmTotals(firm)),
              closed: pages.slice(-FIRM_DAYS_KEPT),
              makes: [...new Set([...book.makes, ...Object.keys(book.today.made)])].sort(),
              costBefore: over.reduce<Goods>(
                (cost, day) => ({ ...cost, ...unitCosts(day) }),
                book.costBefore,
              ),
            },
          ],
        ];
      }),
    ),
  } as WithBooks;
}

/** What a unit of each good a firm bought on a day cost it. */
export const unitCosts = ({ paid }: Pick<FirmDay, 'paid'>): Goods =>
  Object.fromEntries(
    Object.entries(paid)
      .filter(([, { units, cents }]) => units > 0 && cents > 0)
      .map(([good, { units, cents }]) => [good, cents / units]),
  );

/** What went in a closed day, sold, taken or used: had, bought, made and handed in, less spoiled and left. */
export const goneToSomebody = (day: ClosedFirmDay, good: string): number =>
  Math.max(
    0,
    round(
      (day.opened[good] ?? 0) +
        (day.paid[good]?.units ?? 0) +
        (day.made[good] ?? 0) +
        (day.handed[good] ?? 0) -
        (day.spoiled[good] ?? 0) -
        (day.left[good] ?? 0),
    ),
  );
