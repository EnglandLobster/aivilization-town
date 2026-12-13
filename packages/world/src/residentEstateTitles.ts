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
import { propertyShareOf, withShareMoved, type PropertyRecord } from '@aivilization/premises';
import { propertyRegistryOf } from './handlers/property';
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
    .filter((record) => propertyShareOf(record, input.residentId) > 0)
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
  // Heirs of one rank inherit together, in equal shares (按份共有): all living partners, else all
  // living registered relatives; with neither the share passes to the public.
  const heirs = (): { toIds: readonly string[]; basis: PropertyInheritedPayload['basis'] } => {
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
  };
  return titles.map((record) => {
    const will = willed.get(record.propertyId);
    const to =
      will === undefined
        ? heirs()
        : {
            toIds: [will.beneficiaryId],
            basis: 'will' as const,
            arrangementId: will.arrangementId,
          };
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
        ...('arrangementId' in to ? { arrangementId: to.arrangementId } : {}),
        record: { ...moved, liens },
        populationEventId: input.populationEventId,
        at: w.clock.now,
      },
    };
  });
}
