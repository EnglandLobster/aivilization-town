/**
 * What became of a firm's goods, day by day: what it had, made, lost to spoiling and has left. The
 * rest went to somebody, sold or taken. A day is closed at the town's midnight, when its spoilage
 * is taken; the firm keeps the last one closed and the one it is in.
 */
import type { WorldProjection } from './projection';
import type { GoodsSpoiledPayload } from './events';

type Goods = Readonly<Record<string, number>>;
export type FirmDay = {
  /** What there was of each good it makes when the day began. */
  readonly opened: Goods;
  readonly made: Goods;
};
export type ClosedFirmDay = FirmDay & {
  readonly closedAt: number;
  readonly spoiled: Goods;
  readonly left: Goods;
};
export type FirmBook = { readonly today: FirmDay; readonly yesterday?: ClosedFirmDay };
type WithBooks = WorldProjection & { readonly firmBooks?: Readonly<Record<string, FirmBook>> };

const round = (value: number): number => Math.round(value * 1e6) / 1e6;
const EMPTY: FirmDay = { opened: {}, made: {} };

export const firmBookOf = (w: WorldProjection, enterpriseId: string): FirmBook | undefined =>
  (w as WithBooks).firmBooks?.[enterpriseId];

export function withGoodsMade(
  w: WorldProjection,
  enterpriseId: string,
  goods: Goods,
): WorldProjection {
  const lots = Object.entries(goods).filter(([, quantity]) => quantity > 0);
  if (lots.length === 0) return w;
  const books = (w as WithBooks).firmBooks ?? {};
  const book = books[enterpriseId] ?? { today: EMPTY };
  const made: Record<string, number> = { ...book.today.made };
  const opened: Record<string, number> = { ...book.today.opened };
  for (const [good, quantity] of lots) {
    // The first of it on a day nobody opened a page for: what was there before it was made.
    if (made[good] === undefined && opened[good] === undefined)
      opened[good] = round(heldBy(w, enterpriseId)(good));
    made[good] = round((made[good] ?? 0) + quantity);
  }
  return {
    ...w,
    firmBooks: { ...books, [enterpriseId]: { ...book, today: { opened, made } } },
  } as WithBooks;
}

/** What a firm holds of a good, behind the counter and on it. */
const heldBy =
  (w: WorldProjection, enterpriseId: string) =>
  (good: string): number =>
    Object.values(w.residentCommerce?.offers ?? {}).reduce(
      (sum, offer) =>
        offer.active &&
        offer.counter === true &&
        offer.commodity === good &&
        offer.sellerAccount?.id === enterpriseId
          ? sum + (offer.shelf ?? 0)
          : sum,
      w.enterprises[enterpriseId]?.inventory[good] ?? 0,
    );

/** Closes the day of every firm that makes something; `w` has the day's spoilage taken out already. */
export function withFirmDaysClosed(
  w: WorldProjection,
  { at, items }: GoodsSpoiledPayload,
): WorldProjection {
  const books = (w as WithBooks).firmBooks;
  if (books === undefined) return w;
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
      Object.entries(books).map(([enterpriseId, { today }]) => {
        const goods = Object.keys({ ...today.opened, ...today.made });
        const left = Object.fromEntries(
          goods.map((good) => [good, round(heldBy(w, enterpriseId)(good))]),
        );
        const gone = lost.get(enterpriseId) ?? {};
        const spoiled = Object.fromEntries(
          goods.filter((good) => gone[good] !== undefined).map((good) => [good, gone[good]!]),
        );
        return [
          enterpriseId,
          {
            yesterday: { ...today, closedAt: at, spoiled, left },
            today: { opened: left, made: {} },
          },
        ];
      }),
    ),
  } as WithBooks;
}

/** What went to somebody in a closed day: had and made, less what spoiled and what is left. */
export const goneToSomebody = (day: ClosedFirmDay, good: string): number =>
  Math.max(
    0,
    round(
      (day.opened[good] ?? 0) +
        (day.made[good] ?? 0) -
        (day.spoiled[good] ?? 0) -
        (day.left[good] ?? 0),
    ),
  );
