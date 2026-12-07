/**
 * Stage 2 city apps (`city-apps-v2`). Six ledgers, each with query, act and review behind one
 * facade over commands that already exist: market, reviews, work, life, bank, and
 * government/public registries. The facade adds no domain rule of its own; act routes to the same
 * implementation and produces the same events as the old path (alias equivalence, RFC D4).
 *
 * Wave 0 fixed the catalogue kinds, the route shape, the paging contract and the signpost line
 * contract; Track T4 fills queries and aliases. Evidence level: `脚本`.
 */

import type { OpenSocietyState } from '../types';

export const CITY_APP_IDS = ['market', 'reviews', 'work', 'life', 'bank', 'government'] as const;
export type CityAppId = (typeof CITY_APP_IDS)[number];

/** What a facade entry may do: read, route to an existing command, or write a unified review. */
export type CityAppAction = 'query' | 'act' | 'review';

/**
 * One facade entry. `route` is the stable facade operation inside the app (for example
 * `publish-offer`); `aliasOf` is the existing capability an act routes to (for example
 * `offers.publish`). A query entry names a read view instead. Two residents calling the same
 * business operation through the app and through the old capability must produce byte-identical
 * world events.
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
 * always carries the total, the page's first position and the position just after its last item,
 * counted on the revision that was committed when the query ran.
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
  /** Position of the first item in this page within the listed order (0-based). */
  readonly start: number;
  /** Position just after the last item in this page. `end - start === items.length`. */
  readonly end: number;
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

/** The infrastructure entry points §4.4 maps into the six apps. */
export const CITY_INFRASTRUCTURES = [
  'transit',
  'logistics',
  'banking',
  'communication',
  'registries',
  'market',
  'school',
  'hospital',
  'courts',
] as const;
export type CityInfrastructure = (typeof CITY_INFRASTRUCTURES)[number];

/** Where one infrastructure row is read, operated and reviewed (§4.4 table). */
export type CityInfrastructureRoute = {
  readonly infrastructure: CityInfrastructure;
  readonly label: string;
  readonly query?: { readonly app: CityAppId; readonly route: string };
  /** A body intent uses the world capability behind it; the government business is otherwise. */
  readonly act?: { readonly app: CityAppId; readonly route: string; readonly intent?: 'body' };
  readonly review?: { readonly app: CityAppId; readonly route: string };
};
