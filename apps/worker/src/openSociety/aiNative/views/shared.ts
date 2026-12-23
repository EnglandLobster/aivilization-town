/**
 * What every table is given, and how its filters match.
 */
import type { WorldCommandPolicies } from '@aivilization/world';
import type { OpenSocietyState } from '../../types';
import type { QueryContext } from '../queryContext';
import { DAY_MS_DEFAULT } from '../selfHeal';
import type { ToolArgs } from '../toolContract';
import { travelMinutesFrom } from '../travelFacts';

export type AiQueryArgs = ToolArgs<'query_table'> &
  Required<Pick<ToolArgs<'query_table'>, 'side' | 'scope'>>;

export type AiQueryInput = QueryContext;

export const dayMsOf = (policies: WorldCommandPolicies): number =>
  policies.calendar?.dayLengthMs ?? DAY_MS_DEFAULT;

export const walkMinOf = (c: QueryContext, placeId: string | undefined): number | undefined => {
  if (placeId === undefined || placeId === '') return undefined;
  return travelMinutesFrom(c, placeId).walkMinutes;
};

export const matchesText = (haystack: string | undefined, needle: string | undefined): boolean => {
  if (needle === undefined || needle.trim() === '') return true;
  if (haystack === undefined) return false;
  const hay = haystack.toLowerCase();
  const trimmed = needle.trim().toLowerCase();
  if (hay.includes(trimmed)) return true;
  // Support OR keyword queries (e.g. "一碗面|米饭|馒头" or "面,饭") used by residents browsing food.
  if (/[|,，、]/u.test(trimmed)) {
    const terms = trimmed
      .split(/[|,，、]+/u)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    return terms.some((t) => hay.includes(t));
  }
  return false;
};

export const matchesPlace = (
  state: OpenSocietyState,
  placeId: string | undefined,
  filter: string | undefined,
): boolean => {
  if (filter === undefined || filter.trim() === '') return true;
  const f = filter.trim().toLowerCase();
  if (placeId === undefined) return false;
  if (placeId.toLowerCase() === f || placeId.toLowerCase().includes(f)) return true;
  const name = state.world.locations[placeId]?.name ?? '';
  return name.toLowerCase().includes(f);
};
