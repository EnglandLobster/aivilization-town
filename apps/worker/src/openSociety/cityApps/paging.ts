import type { CityAppPage, CityAppPageRequest } from './cityAppTypes';

/**
 * The one deterministic paging rule for every city-app list (RFC D4, §4.4): time newest first, and
 * at the same instant the record ID ascending. No score, star, reputation or follower count ever
 * orders a list. The page reports the total and the half-open position range `[start, end)` counted
 * on the revision committed when the query ran.
 *
 * Evidence level: `脚本`.
 */
export type CityAppRecord = { readonly id: string; readonly at: number };

/** Newest first, ties by ID ascending, the only ordering an app list may use. */
export function compareCityAppRecords(a: CityAppRecord, b: CityAppRecord): number {
  if (a.at !== b.at) return a.at > b.at ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** A non-negative safe integer argument, or the default when it is absent or unusable. */
export function cityAppNumber(
  value: unknown,
  fallback: number,
  maximum = Number.MAX_SAFE_INTEGER,
): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return fallback;
  return Math.min(value, maximum);
}

/** The standard page size bounds of the town's read tools. */
export const CITY_APP_MAX_PAGE = 30;
export const CITY_APP_DEFAULT_PAGE = 10;

/**
 * Page a list under the deterministic order. `start` is the offset of the first returned item and
 * `end` is just after the last, so an empty page has `start === end` and `end - start === items.length`.
 */
export function cityAppPage<T extends CityAppRecord>(
  records: Iterable<T>,
  request: CityAppPageRequest,
  revision: number,
): CityAppPage<T> {
  const ordered = [...records].sort(compareCityAppRecords);
  const offset = cityAppNumber(request.offset, 0);
  const limit = Math.max(1, cityAppNumber(request.limit, CITY_APP_DEFAULT_PAGE, CITY_APP_MAX_PAGE));
  const items = ordered.slice(offset, offset + limit);
  return {
    items,
    total: ordered.length,
    start: Math.min(offset, ordered.length),
    end: Math.min(offset + items.length, ordered.length),
    revision,
  };
}

/** Page a list of already unique records by ID; a duplicate ID keeps its first occurrence. */
export function cityAppPageUnique<T extends CityAppRecord>(
  records: Iterable<T>,
  request: CityAppPageRequest,
  revision: number,
): CityAppPage<T> {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const record of records) {
    if (seen.has(record.id)) continue;
    seen.add(record.id);
    unique.push(record);
  }
  return cityAppPage(unique, request, revision);
}

/** Read `offset`/`limit` from a free-form query argument object, falling back to the tool level. */
export function pageRequestOf(
  outer: Readonly<Record<string, unknown>>,
  inner: Readonly<Record<string, unknown>> = {},
): CityAppPageRequest {
  const offset = typeof inner.offset === 'number' ? inner.offset : outer.offset;
  const limit = typeof inner.limit === 'number' ? inner.limit : outer.limit;
  return {
    ...(typeof offset === 'number' ? { offset } : {}),
    ...(typeof limit === 'number' ? { limit } : {}),
  };
}
