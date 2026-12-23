import type { AgreementEvent } from '@aivilization/agreements';
import {
  concatenateEffectOrder,
  ORDERED_EFFECT_FAMILIES,
  validatedEffectOrder,
  type OrderedEffectFamily,
  type SocietyEffectOrder,
} from './effectOrder';
import type { HouseholdEvent } from './household/householdTypes';
import type {
  OpenSocietyEffects,
  ResidentExperience,
  ResidentReminder,
  ResidentRuntimeState,
  ResidentTurn,
} from './types';

/** Concatenate already validated batches, preserving every domain family and explicit cross-family order. */
export function mergeEffects(a: OpenSocietyEffects, b: OpenSocietyEffects): OpenSocietyEffects {
  if (a.cityChannels || b.cityChannels) throw Error('cannot-merge-domain-enablement');
  const families: OpenSocietyEffects = {};
  for (const family of ORDERED_EFFECT_FAMILIES)
    if (a[family] !== undefined || b[family] !== undefined)
      Object.assign(families, { [family]: [...(a[family] ?? []), ...(b[family] ?? [])] });
  return {
    ...families,
    ...(a.effectOrder || b.effectOrder ? { effectOrder: concatenateEffectOrder(a, b) } : {}),
    experiences: [...(a.experiences ?? []), ...(b.experiences ?? [])],
    residents: [...(a.residents ?? []), ...(b.residents ?? [])],
    ...(a.reminders || b.reminders
      ? { reminders: [...(a.reminders ?? []), ...(b.reminders ?? [])] }
      : {}),
    ...(a.turns || b.turns ? { turns: [...(a.turns ?? []), ...(b.turns ?? [])] } : {}),
    ...(a.agreementEvents || b.agreementEvents
      ? { agreementEvents: [...(a.agreementEvents ?? []), ...(b.agreementEvents ?? [])] }
      : {}),
    ...(a.householdEvents || b.householdEvents
      ? { householdEvents: [...(a.householdEvents ?? []), ...(b.householdEvents ?? [])] }
      : {}),
  };
}
/**
 * `rest.reduce(mergeEffects, first)` in one pass. A time advance merges a batch after every
 * boundary it crosses; merging pairwise copied (and re-validated the order of) everything merged
 * so far at every boundary.
 */
export function mergeEffectsInOrder(
  first: OpenSocietyEffects,
  rest: readonly OpenSocietyEffects[],
): OpenSocietyEffects {
  if (!rest.length) return first;
  const families = new Map<OrderedEffectFamily, unknown[]>();
  const experiences: ResidentExperience[] = [],
    residents: ResidentRuntimeState[] = [];
  let reminders: ResidentReminder[] | undefined,
    turns: ResidentTurn[] | undefined,
    agreementEvents: AgreementEvent[] | undefined,
    householdEvents: HouseholdEvent[] | undefined;
  const append = <T>(into: T[], items: readonly T[] | undefined) => {
    for (const item of items ?? []) into.push(item);
    return into;
  };
  const absorb = (effects: OpenSocietyEffects) => {
    for (const family of ORDERED_EFFECT_FAMILIES)
      if (effects[family] !== undefined)
        families.set(family, append(families.get(family) ?? [], effects[family]));
    append(experiences, effects.experiences);
    append(residents, effects.residents);
    if (effects.reminders) reminders = append(reminders ?? [], effects.reminders);
    if (effects.turns) turns = append(turns ?? [], effects.turns);
    if (effects.agreementEvents)
      agreementEvents = append(agreementEvents ?? [], effects.agreementEvents);
    if (effects.householdEvents)
      householdEvents = append(householdEvents ?? [], effects.householdEvents);
  };
  // Pairwise, once either side is ordered the result is ordered: the left order (by family while
  // the left has none) followed by the right order, rebased past the left's events.
  let entries: SocietyEffectOrder['entries'][number][] | undefined;
  absorb(first);
  for (const [index, batch] of rest.entries()) {
    if ((index === 0 && first.cityChannels) || batch.cityChannels)
      throw Error('cannot-merge-domain-enablement');
    if (entries !== undefined || first.effectOrder || batch.effectOrder) {
      entries ??= first.effectOrder
        ? [...validatedEffectOrder(first).entries]
        : ORDERED_EFFECT_FAMILIES.flatMap((family) =>
            (families.get(family) ?? []).map((_, at) => ({ family, index: at })),
          );
      for (const entry of validatedEffectOrder(batch).entries)
        entries.push({
          family: entry.family,
          index: entry.index + (families.get(entry.family)?.length ?? 0),
        });
    }
    absorb(batch);
  }
  return {
    ...Object.fromEntries(
      ORDERED_EFFECT_FAMILIES.flatMap((family) =>
        families.has(family) ? [[family, families.get(family)]] : [],
      ),
    ),
    ...(entries
      ? { effectOrder: { version: 'ordered-society-effects-v1' as const, entries } }
      : {}),
    experiences,
    residents,
    ...(reminders ? { reminders } : {}),
    ...(turns ? { turns } : {}),
    ...(agreementEvents ? { agreementEvents } : {}),
    ...(householdEvents ? { householdEvents } : {}),
  };
}
