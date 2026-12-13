/**
 * The W3 block Ⅲ worker folds (`w3StateAppliers.ts` families).
 *
 * - `subscriptions`: the fourth visibility's agreements and the items they open, folded from the
 *   committed subscription facts; the read right is decided at reading time by `information`.
 * - `cityLedger`: the monthly statistics base the live cadence publishes from. Every committed
 *   world event that carries a balanced accounting transaction becomes sector flows in the period
 *   of its instant, exactly as the W2b accumulator expects, plus each receiving account's receipts
 *   for the district turnover series. The fold reads no clock and no observation output.
 */
import {
  appendPublication,
  applyStatisticsFlow,
  emptyStatisticsAccumulator,
  emptyStatisticsReleaseBook,
  type AccountingTransaction,
  type StatisticsAccumulator,
  type StatisticsReleaseBook,
  type StatisticsSector,
} from '@aivilization/economy';
import type { SubscriptionRecord, SubscriptionTerms } from '@aivilization/information';
import type { WorldEvent } from '@aivilization/world';
import type { W3FamilyState } from '../w3StateAppliers';

const DAY_MS = 86_400_000;

/** The period label: the base period (`YYYY-MM`) advanced by `index` periods. */
export function periodLabel(index: number, basePeriod = '2024-01'): string {
  const [year, month] = basePeriod.split('-').map(Number) as [number, number];
  const total = year * 12 + (month - 1) + index;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

// --- subscriptions -------------------------------------------------------------------------------

type SubscriberPost = {
  readonly postId: string;
  readonly authorId: string;
  readonly body: string;
  readonly at: number;
};

type SubscriptionsFamily = {
  readonly subscriptions: Readonly<Record<string, SubscriptionRecord>>;
  readonly posts: Readonly<Record<string, SubscriberPost>>;
};

export function readSubscriptionsFamily(state: W3FamilyState | undefined): SubscriptionsFamily {
  return {
    subscriptions:
      (state?.['subscriptions'] as SubscriptionsFamily['subscriptions'] | undefined) ?? {},
    posts: (state?.['posts'] as SubscriptionsFamily['posts'] | undefined) ?? {},
  };
}

export function applySubscriptionsStateEvent(
  state: W3FamilyState,
  event: WorldEvent,
): W3FamilyState | undefined {
  const family = readSubscriptionsFamily(state);
  if (event.type === 'SubscriptionOpened') {
    const terms = event.payload.terms as unknown as SubscriptionTerms;
    return {
      ...family,
      subscriptions: { ...family.subscriptions, [terms.subscriptionId]: { terms } },
    };
  }
  if (event.type === 'SubscriptionEnded') {
    const record = family.subscriptions[event.payload.subscriptionId];
    if (record === undefined) return undefined;
    return {
      ...family,
      subscriptions: {
        ...family.subscriptions,
        [event.payload.subscriptionId]: { ...record, endedAt: event.payload.at },
      },
    };
  }
  if (event.type === 'SubscriberPostPublished') {
    const payload = event.payload;
    return {
      ...family,
      posts: {
        ...family.posts,
        [payload.postId]: {
          postId: payload.postId,
          authorId: payload.authorId,
          body: payload.body,
          at: payload.at,
        },
      },
    };
  }
  return undefined;
}

// --- the city ledger -----------------------------------------------------------------------------

/**
 * The ledger keeps one accumulator cell per simulated day (`day:<index>`), so a publication of any
 * period length merges exactly the days it covers; the method's period is definition data the
 * fold does not need to know.
 */
type CityLedgerFamily = {
  readonly accumulator: StatisticsAccumulator;
  readonly book: StatisticsReleaseBook;
  /** Per day key, per receiving domestic account: committed receipts (sum, count). */
  readonly receipts: Readonly<
    Record<string, Readonly<Record<string, { readonly sum: number; readonly count: number }>>>
  >;
  /** Per day key, per enterprise id: committed sales revenue (cents, excluding capital funding/loans). */
  readonly enterpriseSales?: Readonly<Record<string, Readonly<Record<string, number>>>>;
};

const dayKey = (day: number): string => `day:${day}`;

/** The accumulator of one period: the day cells in `[startDay, endDay)` merged under `label`. */
export function periodAccumulator(
  family: CityLedgerFamily,
  label: string,
  startDay: number,
  endDay: number,
): StatisticsAccumulator {
  const rows: Record<string, Record<string, { amount: number; count: number }>> = {};
  let any = false;
  for (let day = startDay; day < endDay; day += 1) {
    const cell = family.accumulator.periods[dayKey(day)];
    if (cell === undefined) continue;
    any = true;
    for (const [rowKey, cells] of Object.entries(cell.rows)) {
      const row = (rows[rowKey] ??= {});
      for (const [accountId, value] of Object.entries(cells)) {
        const prior = row[accountId] ?? { amount: 0, count: 0 };
        row[accountId] = { amount: prior.amount + value.amount, count: prior.count + value.count };
      }
    }
  }
  return {
    ...emptyStatisticsAccumulator(),
    periods: any ? { [label]: { rows } } : {},
  };
}

/** The receipts of one period, merged per receiving account. */
export function periodReceipts(
  family: CityLedgerFamily,
  startDay: number,
  endDay: number,
): Readonly<Record<string, { readonly sum: number; readonly count: number }>> {
  const out: Record<string, { sum: number; count: number }> = {};
  for (let day = startDay; day < endDay; day += 1)
    for (const [accountId, cell] of Object.entries(family.receipts[dayKey(day)] ?? {})) {
      const prior = out[accountId] ?? { sum: 0, count: 0 };
      out[accountId] = {
        sum: prior.sum + cell.sum,
        count: prior.count + cell.count,
      };
    }
  return out;
}

/** Per-enterprise sales revenue (cents) across `[startDay, endDay)` from committed trade facts. */
export function periodEnterpriseSales(
  family: CityLedgerFamily,
  startDay: number,
  endDay: number,
): Readonly<Record<string, number>> {
  const out: Record<string, number> = {};
  for (let day = startDay; day < endDay; day += 1)
    for (const [enterpriseId, sum] of Object.entries(family.enterpriseSales?.[dayKey(day)] ?? {}))
      out[enterpriseId] = (out[enterpriseId] ?? 0) + sum;
  return out;
}

export function readCityLedgerFamily(state: W3FamilyState | undefined): CityLedgerFamily {
  return {
    accumulator:
      (state?.['accumulator'] as StatisticsAccumulator | undefined) ?? emptyStatisticsAccumulator(),
    book: (state?.['book'] as StatisticsReleaseBook | undefined) ?? emptyStatisticsReleaseBook(),
    receipts: (state?.['receipts'] as CityLedgerFamily['receipts'] | undefined) ?? {},
    ...(state?.['enterpriseSales'] === undefined
      ? {}
      : {
          enterpriseSales: state['enterpriseSales'] as NonNullable<
            CityLedgerFamily['enterpriseSales']
          >,
        }),
  };
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isTransaction(value: unknown): value is AccountingTransaction {
  return (
    isRecord(value) &&
    typeof value['transactionId'] === 'string' &&
    typeof value['reason'] === 'string' &&
    Array.isArray(value['entries'])
  );
}

/**
 * Every accounting transaction an event payload carries: the value of any `transaction` /
 * `transactions` key (bounded depth, keys in sorted order so the result is deterministic). Other
 * keys are not walked, so a large fact without money costs one key scan.
 */
export function transactionsOf(payload: unknown, depth = 0): readonly AccountingTransaction[] {
  if (depth > 3) return [];
  if (isTransaction(payload)) return [payload];
  if (Array.isArray(payload)) return payload.flatMap((item) => transactionsOf(item, depth + 1));
  if (!isRecord(payload)) return [];
  return Object.keys(payload)
    .filter((key) => /transaction/iu.test(key) || key === 'settlement')
    .sort()
    .flatMap((key) => transactionsOf(payload[key], depth + 1));
}

/** The statistics sector of an accounting sector; `undefined` for market reserves (not a sector). */
function statisticsSectorOf(sector: string): StatisticsSector | undefined {
  switch (sector) {
    case 'agent':
    case 'estate':
    case 'collective':
      return 'households';
    case 'enterprise':
      return 'nonfinancial-corporations';
    case 'bank':
    case 'monetary-authority':
      return 'financial-corporations';
    case 'treasury':
    case 'public-service':
      return 'government';
    case 'external':
      return 'rest-of-world';
    default:
      return undefined;
  }
}

/** One transaction as sector flows: each debit is matched to the credits in entry order. */
function flowsOf(transaction: AccountingTransaction): readonly {
  readonly amount: number;
  readonly from: { readonly sector: StatisticsSector; readonly accountId: string };
  readonly to: { readonly sector: StatisticsSector; readonly accountId: string };
}[] {
  const debits = transaction.entries
    .filter((entry) => entry.amount < 0)
    .map((entry) => ({ entry, left: -entry.amount }));
  const credits = transaction.entries
    .filter((entry) => entry.amount > 0)
    .map((entry) => ({ entry, left: entry.amount }));
  const out = [];
  let c = 0;
  for (const debit of debits) {
    while (debit.left > 1e-9 && c < credits.length) {
      const credit = credits[c]!;
      const amount = Math.min(debit.left, credit.left);
      const fromSector = statisticsSectorOf(debit.entry.account.sector);
      const toSector = statisticsSectorOf(credit.entry.account.sector);
      if (fromSector !== undefined && toSector !== undefined && amount > 1e-9)
        out.push({
          amount: Math.round(amount),
          from: { sector: fromSector, accountId: debit.entry.account.accountId },
          to: { sector: toSector, accountId: credit.entry.account.accountId },
        });
      debit.left -= amount;
      credit.left -= amount;
      if (credit.left <= 1e-9) c += 1;
    }
  }
  return out.filter(
    (flow) =>
      flow.amount > 0 &&
      !(flow.from.sector === flow.to.sector && flow.from.accountId === flow.to.accountId),
  );
}

/** Fold one committed event into the city ledger. */
export function applyCityLedgerStateEvent(
  state: W3FamilyState,
  event: WorldEvent,
): W3FamilyState | undefined {
  const family = readCityLedgerFamily(state);
  if (event.type === 'StatisticsPublished') {
    const publication = event.payload.publication;
    if (family.book.releases[publication.releaseId] !== undefined) return undefined;
    return { ...family, book: appendPublication(family.book, publication) };
  }
  const transactions = transactionsOf(event.payload);
  if (transactions.length === 0) return undefined;
  const period = dayKey(Math.floor(event.occurredAt / DAY_MS));
  let accumulator = family.accumulator;
  const receipts: Record<string, { sum: number; count: number }> = {
    ...(family.receipts[period] ?? {}),
  };
  let enterpriseSalesDay: Record<string, number> | undefined;
  const isSaleEvent =
    event.type === 'ResidentCommerceCommitted' ||
    event.type === 'PortTradeSettledV3' ||
    event.type === 'VisitorSpent';
  let index = 0;
  for (const transaction of transactions) {
    const isSaleTx =
      isSaleEvent && !/(refund|fund|loan|subsidy|deposit|withdraw)/iu.test(transaction.reason);
    for (const flow of flowsOf(transaction)) {
      accumulator = applyStatisticsFlow(accumulator, {
        id: `${event.id}:${index++}`,
        period,
        amount: flow.amount,
        from: flow.from,
        to: flow.to,
      });
      if (flow.to.sector !== 'rest-of-world') {
        const cell = receipts[flow.to.accountId] ?? { sum: 0, count: 0 };
        receipts[flow.to.accountId] = {
          sum: cell.sum + flow.amount,
          count: cell.count + 1,
        };
      }
      if (isSaleTx && flow.to.accountId.startsWith('enterprise:')) {
        const enterpriseId = flow.to.accountId.slice('enterprise:'.length);
        enterpriseSalesDay ??= { ...(family.enterpriseSales?.[period] ?? {}) };
        enterpriseSalesDay[enterpriseId] = (enterpriseSalesDay[enterpriseId] ?? 0) + flow.amount;
      }
    }
  }
  if (index === 0) return undefined;
  return {
    ...family,
    accumulator,
    receipts: { ...family.receipts, [period]: receipts },
    ...(enterpriseSalesDay === undefined
      ? {}
      : { enterpriseSales: { ...(family.enterpriseSales ?? {}), [period]: enterpriseSalesDay } }),
  };
}
