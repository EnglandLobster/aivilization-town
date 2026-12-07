/**
 * Stage 2 city apps (`city-apps-v2`). Six ledgers, each with query, act and review behind one
 * facade over commands that already exist: market, reviews, work, life, bank, and
 * government/public registries. The facade adds no domain rule of its own; act routes to the same
 * implementation and produces the same events as the old path (alias equivalence, RFC D4).
 *
 * Wave 0 fixes the catalogue kinds, the route shape, the paging contract and the signpost line
 * contract; Track T4 fills queries and aliases, and Track T2 only adds paging to the read side.
 * Evidence level: `脚本`.
 */

import type { OpenSocietyState } from '../types';

export const CITY_APP_IDS = ['market', 'reviews', 'work', 'life', 'bank', 'government'] as const;
export type CityAppId = (typeof CITY_APP_IDS)[number];

/** What a facade entry may do: read, route to an existing command, or write a unified review. */
export type CityAppAction = 'query' | 'act' | 'review';

/**
 * One facade entry. `route` is the existing capability name an act routes to, so the same business
 * operation keeps one implementation; a query route names a read capability.
 */
export type CityAppEntry = {
  readonly app: CityAppId;
  readonly action: CityAppAction;
  readonly route: string;
  /** The old direct path this aliases, when there is one; both must produce the same event bytes. */
  readonly aliasOf?: string;
};

/**
 * Unified paging contract (RFC D4): time newest first, ties by record number ascending; the answer
 * always carries the total and the page's first and last positions, counted on the revision that
 * was committed when the query ran.
 */
export type CityAppPageRequest = {
  readonly offset?: number;
  readonly limit?: number;
  readonly after?: number;
  readonly before?: number;
};

export type CityAppPage<T> = {
  readonly items: readonly T[];
  readonly total: number;
  /** Position of the first item in this page and just after the last, within the listed order. */
  readonly from: number;
  readonly to: number;
  /** Revision the counts were read on. */
  readonly revision: number;
};

/**
 * One signpost line: a count of what is new for this resident, its app, and the route to read it.
 * A signpost never wakes anyone and never ranks or recommends (D8, §4.5). It is the only line that
 * may differ per resident.
 */
export type SignpostLine = {
  readonly app: CityAppId;
  readonly label: string;
  readonly count: number;
  readonly route?: string;
};

export type SignpostQuery = {
  readonly actorId: string;
  /** The committed state the line is computed against; providers read, never write. */
  readonly state: OpenSocietyState;
};

export type SignpostProvider = (query: SignpostQuery) => readonly SignpostLine[];
