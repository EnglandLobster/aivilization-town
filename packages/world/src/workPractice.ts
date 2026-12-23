/**
 * How long somebody has worked at a trade, and what that makes them at it (`work-proficiency-v1`).
 *
 * One book for the whole town, written where work itself is settled: a firm's shift, a shift on a
 * building site, a recipe made at home or in a shop. It is folded from those facts, so there is no
 * second record of the same hours that could differ from them.
 */
import { proficiencyStep, type WorkProficiencyTerms } from './gen2Terms';
import type { WorldProjection } from './projection';

const HOUR_MS = 3_600_000;

/** Milliseconds worked, by resident and trade. */
export type WorkPractice = Readonly<Record<string, Readonly<Record<string, number>>>>;

export const practiceHoursOf = (w: WorldProjection, residentId: string, trade: string): number =>
  (w.residentLabor?.practiceMs?.[residentId]?.[trade] ?? 0) / HOUR_MS;

/** Every trade somebody has worked at, the longest first. */
export const tradesOf = (
  w: WorldProjection,
  residentId: string,
): readonly { readonly trade: string; readonly hours: number }[] =>
  Object.entries(w.residentLabor?.practiceMs?.[residentId] ?? {})
    .map(([trade, ms]) => ({ trade, hours: ms / HOUR_MS }))
    .sort((a, b) => b.hours - a.hours || a.trade.localeCompare(b.trade, 'en'));

/** The step a resident is at in a trade; undefined without the terms or a trade. */
export const proficiencyOf = (
  w: WorldProjection,
  policies: { readonly proficiency?: WorkProficiencyTerms },
  residentId: string,
  trade: string | undefined,
): WorkProficiencyTerms['steps'][number] | undefined =>
  policies.proficiency === undefined || trade === undefined
    ? undefined
    : proficiencyStep(policies.proficiency, practiceHoursOf(w, residentId, trade));

export function withPractice(
  w: WorldProjection,
  residentId: string,
  trade: string | undefined,
  workedMs: number,
): WorldProjection {
  if (w.residentLabor === undefined || trade === undefined || trade === '' || !(workedMs > 0))
    return w;
  const book = w.residentLabor.practiceMs ?? {};
  const own = book[residentId] ?? {};
  return {
    ...w,
    residentLabor: {
      ...w.residentLabor,
      practiceMs: { ...book, [residentId]: { ...own, [trade]: (own[trade] ?? 0) + workedMs } },
    },
  };
}
