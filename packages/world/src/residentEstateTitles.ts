/**
 * Titles in an estate (opening-tenure-v1 follow-up, 2026-12-13): the registered properties a dead
 * resident held pass on in the same estate settlement as their cash, in the
 * household order the town recorded: a partner, else a
 * registered relative (a house is not split: the first in ID order among those still living takes
 * it); with neither it passes to the public. A lien stays on the title, and what is left of a bank
 * loan the house is pledged for goes with it (`LoanAssumed` in the settlement). No money moves.
 *
 * Pure planning over committed state; the `PropertyInherited` facts it returns are applied by the
 * block Ⅱ property applier.
 */
import { propertyShareOf, withShareMoved, type PropertyRecord } from '@aivilization/premises';
import { propertyRegistryOf } from './handlers/property';
import { isAlive } from './civPresence';
import type { WorldProjection } from './projection';
import type { HouseholdEstateSuccession } from './residentHouseholdSuccession';

export type PropertyInheritedPayload = {
  readonly propertyId: string;
  readonly fromId: string;
  readonly toId: string;
  /** Since co-ownership: every heir of the share (co-heirs of one rank hold it in equal shares). */
  readonly toIds?: readonly string[];
  /** Since co-ownership: the record after (absent on an older fact: the whole to `toId`). */
  readonly record?: PropertyRecord;
  readonly basis: 'partner' | 'kin' | 'public';
  readonly populationEventId: string;
  readonly at: number;
};

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Heirs of one rank inherit together, in equal shares (按份共有): all living partners, else all
 * living registered relatives; with neither the titles pass to the public.
 */
export function heirsOfTitles(input: {
  readonly projection: WorldProjection;
  readonly householdSuccession?: HouseholdEstateSuccession;
}): { readonly toIds: readonly string[]; readonly basis: PropertyInheritedPayload['basis'] } {
  const household = input.householdSuccession;
  const living = (id: string) =>
    isAlive(input.projection, id) && !(household?.excludedIds ?? []).includes(id);
  for (const step of household?.order ?? []) {
    if (step === 'partner') {
      const partners = [...new Set(household!.partnerIds)].filter(living).sort(cmp);
      if (partners.length > 0) return { toIds: partners, basis: 'partner' };
    }
    if (step === 'kin-equal') {
      const kin = [...new Set(household!.kinIds)].filter(living).sort(cmp);
      if (kin.length > 0) return { toIds: kin, basis: 'kin' };
    }
  }
  return { toIds: ['public'], basis: 'public' };
}

export function estateTitleFacts(input: {
  readonly projection: WorldProjection;
  readonly residentId: string;
  readonly populationEventId: string;
  readonly householdSuccession?: HouseholdEstateSuccession;
}): readonly { readonly type: 'PropertyInherited'; readonly payload: PropertyInheritedPayload }[] {
  const w = input.projection;
  const titles = Object.values(propertyRegistryOf(w).records)
    .filter((record) => propertyShareOf(record, input.residentId) > 0)
    .sort((a, b) => cmp(a.propertyId, b.propertyId));
  if (titles.length === 0) return [];
  return titles.map((record) => {
    const to = heirsOfTitles(input);
    const moved = withShareMoved(record, input.residentId, to.toIds, w.clock.now);
    // A lien on the dead resident's own share follows it to a single heir; shared among several
    // heirs it stays on the whole of what they inherited.
    const liens = moved.liens.map((lien) => {
      if (lien.shareOf !== input.residentId) return lien;
      const { shareOf: _dead, ...rest } = lien;
      void _dead;
      return to.toIds.length === 1 && moved.shares !== undefined
        ? { ...rest, shareOf: to.toIds[0]! }
        : rest;
    });
    return {
      type: 'PropertyInherited' as const,
      payload: {
        propertyId: record.propertyId,
        fromId: input.residentId,
        toId: to.toIds[0]!,
        toIds: to.toIds,
        basis: to.basis,
        record: { ...moved, liens },
        populationEventId: input.populationEventId,
        at: w.clock.now,
      },
    };
  });
}
