/**
 * Titles in an estate (opening-tenure-v1 follow-up, 2026-12-13): the registered properties a dead
 * resident held pass on in the same estate settlement as their cash. A will
 * (`resident-succession-arrangements-v1`) that names a property gives it to its beneficiary; a
 * property no will names follows the household order the town recorded: a partner, else a
 * registered relative (a house is not split: the first in ID order among those still living takes
 * it); with neither it passes to the public. A lien stays on the title: an heir inherits the
 * mortgage with the house. No money moves.
 *
 * Pure planning over committed state; the `PropertyInherited` facts it returns are applied by the
 * block Ⅱ property applier.
 */
import { propertyRegistryOf } from './handlers/property';
import type { WorldProjection } from './projection';
import type { HouseholdEstateSuccession } from './residentHouseholdSuccession';

export type PropertyInheritedPayload = {
  readonly propertyId: string;
  readonly fromId: string;
  readonly toId: string;
  readonly basis: 'will' | 'partner' | 'kin' | 'public';
  readonly populationEventId: string;
  readonly arrangementId?: string;
  readonly at: number;
};

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function estateTitleFacts(input: {
  readonly projection: WorldProjection;
  readonly residentId: string;
  readonly populationEventId: string;
  readonly householdSuccession?: HouseholdEstateSuccession;
}): readonly { readonly type: 'PropertyInherited'; readonly payload: PropertyInheritedPayload }[] {
  const w = input.projection;
  const titles = Object.values(propertyRegistryOf(w).records)
    .filter((record) => record.holderId === input.residentId)
    .sort((a, b) => cmp(a.propertyId, b.propertyId));
  if (titles.length === 0) return [];
  const household = input.householdSuccession;
  const living = (id: string) =>
    Object.hasOwn(w.agents, id) && !(household?.excludedIds ?? []).includes(id);
  // The dead resident's own instructions that triggered with this death, by property.
  const willed = new Map<string, { beneficiaryId: string; arrangementId: string }>();
  for (const a of Object.values(w.residentExits?.arrangements.arrangements ?? {})
    .filter(
      (x) =>
        x.ownerId === input.residentId &&
        x.status === 'triggered' &&
        x.trigger?.fact.eventId === input.populationEventId,
    )
    .sort((x, y) => cmp(x.id, y.id)))
    a.bindings.forEach((binding, index) => {
      if (binding.kind !== 'property' || willed.has(binding.id)) return;
      if (a.trigger?.resources[index]?.eligible === false) return;
      if (living(a.beneficiaryId))
        willed.set(binding.id, { beneficiaryId: a.beneficiaryId, arrangementId: a.id });
    });
  const heir = (): { toId: string; basis: PropertyInheritedPayload['basis'] } => {
    for (const step of household?.order ?? []) {
      if (step === 'partner') {
        const partner = [...household!.partnerIds].sort(cmp).find(living);
        if (partner !== undefined) return { toId: partner, basis: 'partner' };
      }
      if (step === 'kin-equal') {
        const kin = [...household!.kinIds].sort(cmp).find(living);
        if (kin !== undefined) return { toId: kin, basis: 'kin' };
      }
    }
    return { toId: 'public', basis: 'public' };
  };
  return titles.map((record) => {
    const will = willed.get(record.propertyId);
    const to =
      will === undefined
        ? heir()
        : { toId: will.beneficiaryId, basis: 'will' as const, arrangementId: will.arrangementId };
    return {
      type: 'PropertyInherited' as const,
      payload: {
        propertyId: record.propertyId,
        fromId: input.residentId,
        ...to,
        populationEventId: input.populationEventId,
        at: w.clock.now,
      },
    };
  });
}
