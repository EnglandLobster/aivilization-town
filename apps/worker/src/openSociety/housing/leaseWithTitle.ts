/**
 * Whose the house is, the lease goes with: when a title passes to somebody, by a sale, an estate, a
 * pledge or a ruling, whoever takes it is the landlord of the leases on it from then on, and nothing
 * else about them changes. Who may let a place is the holder its record names first
 * (`renting.ts`), so that one is the landlord of a house held in shares too.
 */
import {
  agreementPassed,
  applyAgreementEvents,
  depositsHeld,
  endedEarly,
  type Agreement,
  type AgreementEvent,
} from '@aivilization/agreements';
import type { PropertyRecord } from '@aivilization/premises';
import { enterprisePartyId, propertyRegistryOf, serviceStateOf } from '@aivilization/world';
import type { WorldEvent, WorldProjection } from '@aivilization/world';
import { agreementRulesOf } from '../agreements/agreementPolicy';
import { townDefinitionOf } from '../townDefinition';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { yuanText } from '../units/humanUnits';
import { homesOfYard, placeOfHome } from './homeNames';
import { landlordAccountOf } from './residencePermit';

type Fact = { readonly type: string; readonly payload: unknown };
export type LeasesPassed = {
  readonly agreementEvents: readonly AgreementEvent[];
  /** The use of a place that is the tenant's own now: the lease of it is over. */
  readonly freed: readonly Fact[];
};

/** The titles these facts give to another holder: the record before, and after the last of them. */
function titlesPassed(world: WorldProjection, facts: readonly Fact[]) {
  const { records } = propertyRegistryOf(world);
  const after = new Map<string, PropertyRecord>();
  for (const { type, payload } of facts)
    if (['PropertyTransferred', 'PropertySharesChanged', 'PropertyInherited'].includes(type)) {
      const { record } = payload as { readonly record?: PropertyRecord };
      if (record !== undefined) after.set(record.propertyId, record);
    }
  const passed = [...after.values()].flatMap((to) => {
    const from = records[to.propertyId];
    return from === undefined || from.holderId === to.holderId ? [] : [{ from, to }];
  });
  return { passed, holderNow: (one: PropertyRecord) => after.get(one.propertyId) ?? one };
}

/**
 * The leases on a house whose record this is, by its landlord. `holderNow`: whose each title is
 * after the change in hand; a yard is let by whoever still has a home in it.
 */
export function leasesOn(
  { state, manifest }: { readonly state: OpenSocietyState; readonly manifest: OpenSocietyManifest },
  { propertyId, parcelId, holderId }: PropertyRecord,
  holderNow: (one: PropertyRecord) => PropertyRecord = (one) => one,
): readonly { readonly lease: Agreement; readonly tenantId: string }[] {
  const { world, agreements } = state;
  const definition = townDefinitionOf(manifest);
  const place = placeOfHome(world, definition, parcelId);
  const lets = (lease: Agreement): boolean => {
    const opening = definition.gen2?.tenure?.tenancies.find(({ id }) => id === lease.id);
    if (opening !== undefined) return opening.parcelId === parcelId;
    const right = Object.values(serviceStateOf(world).useRights).find(
      ({ agreementId, status }) => agreementId === lease.id && status === 'active',
    );
    if (right === undefined) return false;
    if ([propertyId, parcelId].includes(right.asset.id)) return true;
    return (
      place !== undefined &&
      [right.locationId, right.asset.id].includes(place) &&
      !homesOfYard(world, definition, place).some(
        ({ record }) => record.propertyId !== propertyId && holderNow(record).holderId === holderId,
      )
    );
  };
  return Object.values(agreements?.agreements ?? {}).flatMap((lease) => {
    const sides = lease.status === 'accepted' ? landlordAccountOf(state, lease) : undefined;
    return sides?.holderId === accountOf(world, holderId) && lets(lease)
      ? [{ lease, tenantId: sides.tenantId }]
      : [];
  });
}
/** A holder as the account money goes to. */
const accountOf = (world: WorldProjection, holderId: string): string =>
  world.enterprises[holderId] === undefined ? holderId : enterprisePartyId(holderId);

/** What a buyer takes over with a house, in words; empty when nobody rents it. */
export function leasesText(
  context: { readonly state: OpenSocietyState; readonly manifest: OpenSocietyManifest },
  propertyId: string,
  /** The seller and the buyer. */
  sides: readonly unknown[],
): string {
  const record = propertyRegistryOf(context.state.world).records[propertyId];
  const leases = record === undefined ? [] : leasesOn(context, record);
  return leases
    .map(({ lease, tenantId }) => {
      const cents = depositsHeld(context.state.agreements!, lease.id).reduce(
        (sum, { content }) => sum + content.amountCents,
        0,
      );
      if (sides.includes(tenantId))
        return `；买家租着这里，租约 ${lease.id} 到此为止${cents === 0 ? '' : `，押金 ${yuanText(cents)}由卖家退`}`;
      return `；${tenantId} 租着，租约 ${lease.id} 跟着房子走：以后的租金付给买家${cents === 0 ? '' : `，押金 ${yuanText(cents)}到期由买家退`}`;
    })
    .join('');
}

export function leasesWithTitles(
  { state, manifest }: { readonly state: OpenSocietyState; readonly manifest: OpenSocietyManifest },
  facts: readonly (Fact | WorldEvent)[],
): LeasesPassed {
  const { world } = state;
  const { passed, holderNow } = titlesPassed(world, facts);
  if (passed.length === 0 || state.agreements === undefined)
    return { agreementEvents: [], freed: [] };
  const rights = Object.values(serviceStateOf(world).useRights);
  const at = world.clock.now;
  const { graceMs } = agreementRulesOf(townDefinitionOf(manifest), {});
  const agreementEvents: AgreementEvent[] = [];
  const freed: Fact[] = [];
  let agreements = state.agreements;
  const add = (events: readonly AgreementEvent[]) => {
    agreements = applyAgreementEvents(agreements, events);
    agreementEvents.push(...events);
  };
  // A yard's lease goes once, whichever of the homes there it was let with.
  const gone = new Set<string>();
  for (const { from, to } of passed)
    for (const { lease, tenantId } of leasesOn({ state, manifest }, from, holderNow)) {
      if (gone.has(lease.id)) continue;
      gone.add(lease.id);
      const toId = accountOf(world, to.holderId);
      if (toId === tenantId) {
        const right = rights.find(({ agreementId }) => agreementId === lease.id);
        if (right?.status === 'active')
          freed.push({
            type: 'ServiceUseRightExpired',
            payload: { grantId: right.grantId, at },
          });
        add(endedEarly(agreements, { agreementId: lease.id, at, by: 'one-party', graceMs }));
      } else
        add(
          agreementPassed(agreements, {
            agreementId: lease.id,
            leaving: (id) => id !== tenantId,
            toId,
            at,
          }),
        );
    }
  return { agreementEvents, freed };
}
