/**
 * How a firm did over its last closed days, and what it was down to: the money out of its own books,
 * and for each thing that held it back what that thing cost. Nothing is guessed afterwards: the
 * numbers are those its work was planned by and its customers chose by when it happened (`firmBooks.ts`,
 * `customBook.ts`). This only adds them up and puts them all in one unit, cents of profit.
 *
 * Pure and read-only: no rule goes by it.
 */
import type { EnterpriseState } from '@aivilization/enterprise';
import { customBetween, type GoodCustom } from './customBook';
import {
  firmBookOf,
  goneToSomebody,
  unitCosts,
  type ClosedFirmDay,
  type FirmBook,
  type FirmTotals,
} from './firmBooks';
import { resolveFactoryLine } from './industryFactory';
import type { WorkStop } from './industryFactoryModel';
import { keptOf } from './keptStock';
import type { WorldProjection } from './projection';

export type FirmCauseKind =
  /** Too few people at work, for too short. */
  | 'hands'
  /** Hands that are new to the trade. */
  | 'skill'
  /** What work stood still for. */
  | 'materials'
  | 'tool'
  | 'room'
  | 'power'
  | 'shift'
  | 'barred'
  /** Nothing on the counter when somebody came for it. */
  | 'stock'
  /** Dearer than others here, or cheaper. */
  | 'price'
  /** Few people past the door, or many. */
  | 'spot'
  /** People paid while there was nothing left to make. */
  | 'idle'
  /** What it buys costs more than it did. */
  | 'dearer'
  | 'spoiled'
  /** What it sold for does not cover what its goods cost. */
  | 'under-cost'
  /** Rent, power, taxes and fees that fell in these days. */
  | 'bills';
export type FirmCause = {
  readonly kind: FirmCauseKind;
  /** What it took from the profit; below nothing: what it brought. */
  readonly cents: number;
  /** The goods it is about, the weightiest first. */
  readonly goods: readonly string[];
  /** Hours people stood, or were paid for nothing. */
  readonly hours?: number;
  /** A price against the others', or against what it was. */
  readonly times?: number;
};
export type FirmResults = {
  readonly fromDay: number;
  readonly days: number;
  /** All of it: money in and out, and what more or less it has in stock. */
  readonly profitCents: number;
  readonly soldCents: number;
  readonly boughtCents: number;
  readonly wagesCents: number;
  /** What its machines lost in worth. */
  readonly wearCents: number;
  /** Rent, power, taxes, fees; above nothing where grants and the like were more. */
  readonly otherCents: number;
  /** The stock there is more (or less) of by its own trade, at what it cost. */
  readonly stockCents: number;
  /** Money and goods put in by hand, less taken out: no part of the profit. */
  readonly handedCents: number;
  /** Of the work the owner's own numbers asked for, the share that was done; none was asked: absent. */
  readonly workDone?: number;
  /** Everything that made a difference, the weightiest first. */
  readonly causes: readonly FirmCause[];
};

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const sum = (values: readonly number[]): number => values.reduce((all, one) => all + one, 0);
const byWeight = (values: ReadonlyMap<string, number>): readonly string[] =>
  [...values]
    .filter(([, value]) => value > 0)
    .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))
    .map(([good]) => good);

/** The stops that keep work from being done; `enough` is work there was none of. */
const HELD_UP = ['materials', 'tool', 'room', 'power', 'shift', 'barred'] as const;

/**
 * What a piece of each good cost the firm: what it paid last, or the materials that went into it, or
 * what the outside asks.
 */
function costsOf(
  w: WorldProjection,
  firm: EnterpriseState,
  book: FirmBook,
  outside: (good: string) => number | undefined,
) {
  const paid: Record<string, number> = { ...book.costBefore };
  for (const day of book.closed) Object.assign(paid, unitCosts(day));
  const line = resolveFactoryLine({ projection: w, enterprise: firm });
  const recipe = line?.kind === 'recipe' ? line.recipe : undefined;
  // What is left over in the making cost nothing of its own: it is worth something once it is sold.
  const isLeftOver = (good: string) =>
    paid[good] === undefined && (recipe?.byproducts?.[good] ?? 0) > 0;
  const bought = (good: string) => (isLeftOver(good) ? 0 : (paid[good] ?? outside(good) ?? 0));
  const pieces = sum(Object.values(recipe?.outputs ?? {}));
  const materials = sum(
    Object.entries(recipe?.inputs ?? {}).map(([good, per]) => per * bought(good)),
  );
  return {
    recipe,
    cost: (good: string): number =>
      recipe !== undefined && recipe.outputs[good] !== undefined && pieces > 0
        ? materials / pieces
        : bought(good),
  };
}

const batchMsOf = (recipe: {
  readonly skillRequirements: readonly { readonly workMs: number }[];
}) => Math.max(1, recipe.skillRequirements[0]?.workMs ?? 1);

/** What there was of a good when a day was over, before what went bad of it was thrown out. */
const thereAt = (day: ClosedFirmDay, good: string): number =>
  (day.left[good] ?? 0) + (day.spoiled[good] ?? 0);

/** The work the owner's numbers asked for and did not get, in pieces of its goods, by what held it up. */
function workMissing(
  firm: EnterpriseState,
  recipe: NonNullable<ReturnType<typeof costsOf>['recipe']>,
  days: readonly ClosedFirmDay[],
) {
  const last = days.at(-1)!;
  const batchesOf = (goods: Readonly<Record<string, number>>) =>
    Math.max(
      0,
      ...Object.entries(recipe.outputs).map(([good, per]) =>
        per > 0 ? (goods[good] ?? 0) / per : 0,
      ),
    );
  const made = sum(days.map((day) => batchesOf(day.made)));
  const batchMs = batchMsOf(recipe);
  // Short when the last day was over; but not for want of work where people had time to spare: that
  // much went after they had made all there was to make.
  const spare = sum(days.map(({ work }) => work.stood.enough ?? 0)) / batchMs;
  const short = Math.max(
    0,
    batchesOf(
      Object.fromEntries(
        Object.keys(recipe.outputs).map((good) => [good, keptOf(firm, good) - thereAt(last, good)]),
      ),
    ) - spare,
  );
  if (made + short === 0) return undefined;
  const making = sum(days.map(({ work }) => work.making));
  const slow = sum(days.map(({ work }) => work.slow));
  const pace = making === 0 ? 1 : (making - slow) / making;
  const lost = new Map<'skill' | (typeof HELD_UP)[number], number>([
    ['skill', slow / batchMs],
    ...HELD_UP.map((stop): [(typeof HELD_UP)[number], number] => [
      stop,
      (sum(days.map(({ work }) => work.stood[stop] ?? 0)) * pace) / batchMs,
    ]),
  ]);
  // No more was lost than was wanted; what none of it accounts for, nobody was there to do.
  const named = sum([...lost.values()]);
  const scale = named > short ? short / named : 1;
  const rest = Math.max(0, short - named);
  // Hands alone could have made what there still is material for; the rest lacks material.
  const reach = (good: string, per: number) => Math.floor((last.left[good] ?? 0) / per + 1e-9);
  const needs = Object.entries(recipe.inputs).filter(([, per]) => per > 0);
  const byHand = Math.min(rest, ...needs.map(([good, per]) => reach(good, per)));
  return {
    done: made / (made + short),
    short,
    lost: new Map<FirmCauseKind, number>([
      ...[...lost].map(([kind, batches]): [FirmCauseKind, number] => [
        kind,
        batches * scale + (kind === 'materials' ? rest - byHand : 0),
      ]),
      ['hands', byHand],
    ]),
    /** What there is too little of to make what is asked for, the scarcest first. */
    lacking: needs
      .filter(([good, per]) => reach(good, per) < rest)
      .sort((a, b) => reach(...a) - reach(...b) || (a[0] < b[0] ? -1 : 1))
      .map(([good]) => good),
  };
}

export function firmResults(
  w: WorldProjection,
  firm: EnterpriseState,
  /** What the outside asks for a piece of something the firm never bought. */
  outside: (good: string) => number | undefined,
): FirmResults | undefined {
  const book = firmBookOf(w, firm.enterpriseId);
  const [first] = book?.closed ?? [];
  if (book === undefined || first === undefined) return undefined;
  const days = book.closed;
  const last = days.at(-1)!;
  const toDay = Math.floor(last.closedAt / DAY_MS);
  const fromDay = Math.floor(first.closedAt / DAY_MS) - 1;
  const { cost, recipe } = costsOf(w, firm, book, outside);
  const by = (one: keyof FirmTotals) => book.today.totals[one] - first.totals[one];
  const [soldCents, boughtCents, wagesCents, wearCents] = [
    by('sold'),
    by('bought'),
    by('wages'),
    by('wear'),
  ];
  const handedGoods = Math.round(
    sum(days.flatMap((day) => Object.entries(day.handed).map(([good, n]) => n * cost(good)))),
  );
  const stockCents =
    Math.round(
      sum(
        [...new Set([...Object.keys(first.opened), ...Object.keys(last.left)])].map(
          (good) => ((last.left[good] ?? 0) - (first.opened[good] ?? 0)) * cost(good),
        ),
      ),
    ) - handedGoods;
  const causes: FirmCause[] = [];
  const add = (
    kind: FirmCauseKind,
    cents: number,
    goods: readonly string[],
    more: Pick<FirmCause, 'hours' | 'times'> = {},
  ) => {
    if (Math.abs(cents) >= 1 || kind === 'hands')
      causes.push({ kind, cents: Math.round(cents), goods, ...more });
  };

  // Who came by, and who would have.
  const custom = customBetween(w, firm.enterpriseId, fromDay, toDay);
  const worth = (good: string, { askedCents, cents, units }: GoodCustom) =>
    Math.max(0, (units > 0 ? cents / units : askedCents) - cost(good));
  const missed = (factor: 'price' | 'spot' | 'stock', good: string) =>
    (custom[good]?.missed[factor] ?? 0) * worth(good, custom[good]!);
  const over = (factor: 'price' | 'spot' | 'stock', goods: readonly string[]) =>
    new Map(goods.map((good) => [good, missed(factor, good)]));
  const goods = Object.keys(custom);
  const work = recipe === undefined ? undefined : workMissing(firm, recipe, days);
  const makes = Object.keys(recipe?.outputs ?? {});
  const paidMs = sum(days.map(({ work: { making, stood } }) => making + sum(Object.values(stood))));
  const wageOf = (ms: number) => (paidMs === 0 ? 0 : (wagesCents * ms) / paidMs);
  const stood = (stop: WorkStop) => sum(days.map((day) => day.work.stood[stop] ?? 0));
  // What went bad and the time nobody needed are there for those who did not come: whatever kept
  // them away answers for that part of it.
  let idle = stood('enough');
  const spoiled = new Map<string, number>();
  for (const day of days)
    for (const [good, units] of Object.entries(day.spoiled))
      spoiled.set(good, (spoiled.get(good) ?? 0) + units);
  const alsoLost = (good: string, units: number): number => {
    if (units <= 0) return 0;
    const bad = Math.min(units, spoiled.get(good) ?? 0);
    if (bad > 0) spoiled.set(good, spoiled.get(good)! - bad);
    const pieces = recipe?.outputs[good] ?? 0;
    const ms = pieces > 0 ? Math.min(idle, ((units - bad) / pieces) * batchMsOf(recipe!)) : 0;
    idle -= ms;
    return bad * cost(good) + wageOf(ms);
  };
  for (const factor of ['price', 'spot'] as const) {
    const each = new Map(
      goods.map((good): [string, number] => [
        good,
        missed(factor, good) + alsoLost(good, custom[good]!.missed[factor] ?? 0),
      ]),
    );
    const top = byWeight(each)[0];
    add(factor, sum([...each.values()]), byWeight(each), {
      ...(factor === 'price' && top !== undefined ? { times: custom[top]!.price } : {}),
      ...(factor === 'spot' && goods[0] !== undefined ? { times: custom[goods[0]]!.spot } : {}),
    });
  }

  // Work not done, worth what could have been sold of it.
  const empty = over('stock', goods);
  const lostWork = work === undefined ? 0 : sum([...work.lost.values()]);
  if (work !== undefined && recipe !== undefined) {
    const forgone = sum(
      makes.map((good) => {
        const went = sum(days.map((day) => goneToSomebody(day, good)));
        const asked =
          firm.operatingPolicy?.skus[good]?.retailPriceCents ?? custom[good]?.askedCents ?? 0;
        const each = custom[good] === undefined ? asked - cost(good) : worth(good, custom[good]);
        // While more lies there than went in all those days, more of it would only lie there too.
        const wanted =
          thereAt(last, good) >= went
            ? 0
            : Math.min(work.short * (recipe.outputs[good] ?? 0), went);
        return Math.max(0, wanted * each, empty.get(good) ?? 0);
      }),
    );
    for (const [kind, batches] of work.lost) {
      const stop = HELD_UP.find((one) => one === kind);
      const ms = stop === undefined ? 0 : stood(stop);
      if (batches <= 0 && ms === 0) continue;
      add(
        kind,
        (lostWork === 0 ? 0 : (forgone * batches) / lostWork) + wageOf(ms),
        stop === 'materials'
          ? [...new Set([...work.lacking, ...days.flatMap((day) => day.work.lacked)])]
          : makes,
        ms === 0 ? {} : { hours: ms / HOUR_MS },
      );
    }
  }
  // A line by a recipe of somebody's own is made to order: what stood still there is wages.
  if (recipe === undefined)
    for (const stop of HELD_UP)
      if (stood(stop) > 0)
        add(
          stop,
          wageOf(stood(stop)),
          stop === 'materials' ? [...new Set(days.flatMap((day) => day.work.lacked))] : [],
          { hours: stood(stop) / HOUR_MS },
        );
  const bare = new Map([...empty].filter(([good]) => lostWork === 0 || !makes.includes(good)));
  add('stock', sum([...bare.values()]), byWeight(bare));
  if (idle > 0) add('idle', wageOf(idle), makes, { hours: idle / HOUR_MS });

  // What it pays for its goods, and loses of them.
  const dearer = new Map<string, number>();
  const times = new Map<string, number>();
  for (const day of days)
    for (const [good, { units, cents }] of Object.entries(day.paid)) {
      const before = book.costBefore[good] ?? firstCost(days, good);
      if (before === undefined || !(units > 0)) continue;
      dearer.set(good, (dearer.get(good) ?? 0) + cents - before * units);
      times.set(good, cents / units / before);
    }
  const dear = byWeight(dearer);
  add(
    'dearer',
    sum([...dearer.values()]),
    dear,
    dear[0] === undefined ? {} : { times: times.get(dear[0])! },
  );
  const bad = new Map([...spoiled].map(([good, units]) => [good, units * cost(good)]));
  add('spoiled', sum([...bad.values()]), byWeight(bad));
  const thrownOut = sum(
    days.flatMap((day) => Object.entries(day.spoiled).map(([good, units]) => units * cost(good))),
  );
  const under = boughtCents - stockCents - thrownOut - soldCents;
  if (soldCents > 0 && under > 0) add('under-cost', under, []);
  const otherCents = Math.round(by('profit') - soldCents + boughtCents + wagesCents + wearCents);
  if (otherCents < 0) add('bills', -otherCents, []);

  return {
    fromDay,
    days: toDay - fromDay,
    profitCents: Math.round(by('profit') + stockCents),
    soldCents,
    boughtCents,
    wagesCents,
    wearCents,
    otherCents,
    stockCents,
    handedCents: by('handed') + handedGoods,
    ...(work === undefined ? {} : { workDone: work.done }),
    causes: causes.sort((a, b) => b.cents - a.cents || (a.kind < b.kind ? -1 : 1)),
  };
}

/** What a good cost the first time it was bought in these days. */
function firstCost(days: readonly ClosedFirmDay[], good: string): number | undefined {
  for (const day of days) {
    const cost = unitCosts(day)[good];
    if (cost !== undefined) return cost;
  }
  return undefined;
}
