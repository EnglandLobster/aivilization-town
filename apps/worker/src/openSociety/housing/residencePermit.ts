/**
 * residence-permit-v1, the open society's side: the rights to live somewhere the world does not
 * keep itself. The world reads building titles from its own registry; tenancies (accepted rent
 * agreements whose landlord still owes the stay) and registered family (the household registry)
 * are this town's records, handed to the world's check through `ResidencePermitPort` on every
 * world command (`dispatchOpenWorldCommand`), so no path to a change of residence skips them.
 */
import {
  homeTitlesOf,
  residencePermitBasis,
  serviceStateOf,
  type ResidencePermitBasis,
  type ResidencePermitPort,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { useRightCoversInstant } from '@aivilization/services';
import type { OpenSocietyState } from '../types';

/** The tenancies in force a tenant holds: accepted rent agreements whose stay is still owed. */
export function tenanciesInForce(
  state: OpenSocietyState,
  tenantId: string,
): readonly { readonly agreementId: string; readonly landlordId: string }[] {
  const s = state.agreements;
  if (s === undefined) return [];
  const now = state.world.clock.now;
  const owed = new Set(
    s.openObligations
      .map((id) => s.obligations[id]!)
      .filter(
        (o) =>
          o.source.kind === 'agreement' &&
          o.content.kind === 'deed' &&
          o.status === 'open' &&
          o.dueAt > now,
      )
      .map((o) => `${o.source.id}|${o.debtorId}`),
  );
  return Object.values(s.agreements)
    .filter(
      (a) =>
        a.status === 'accepted' &&
        a.counterpartyId === tenantId &&
        (a.templateId === 'rent' ||
          a.legs.some(
            (leg) => leg.kind === 'pay-every' && leg.from === tenantId && leg.to === a.proposerId,
          )) &&
        owed.has(`${a.id}|${a.proposerId}`),
    )
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
    .map((a) => ({ agreementId: a.id, landlordId: a.proposerId }));
}

/** Tenancies and registered family as the world's permit port; undefined without the rule. */
export function residencePermitPort(
  state: OpenSocietyState,
  policies: Pick<WorldCommandPolicies, 'residentialAssignment'>,
): ResidencePermitPort | undefined {
  const terms = policies.residentialAssignment?.permit;
  if (terms === undefined) return undefined;
  return (agentId, locationId): ResidencePermitBasis | undefined => {
    const w = state.world;
    const now = w.clock.now;
    const dayLengthMs =
      (policies as unknown as { readonly calendar?: { readonly dayLengthMs?: number } }).calendar
        ?.dayLengthMs ?? 86_400_000;
    for (const grant of Object.values(serviceStateOf(w).useRights)
      .filter(
        (entry) =>
          entry.status === 'active' &&
          entry.customerId === agentId &&
          entry.locationId === locationId &&
          useRightCoversInstant(entry, now, dayLengthMs),
      )
      .sort((left, right) => left.grantId.localeCompare(right.grantId, 'en'))) {
      return { basis: 'tenancy', ref: grant.grantId, through: grant.providerId };
    }
    for (const tenancy of tenanciesInForce(state, agentId)) {
      const landlordHomes = homeTitlesOf(w, terms, tenancy.landlordId).map((h) => h.locationId);
      if (
        w.agents[tenancy.landlordId]?.residenceLocationId === locationId ||
        landlordHomes.includes(locationId)
      )
        return { basis: 'tenancy', ref: tenancy.agreementId, through: tenancy.landlordId };
    }
    const registry = state.households;
    for (const group of [
      ...Object.values(registry?.partnerships ?? {}),
      ...Object.values(registry?.kin ?? {}),
    ].sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
      if (group.status !== 'active' || !group.memberIds.includes(agentId)) continue;
      const living = group.memberIds.find(
        (id) => id !== agentId && w.agents[id]?.residenceLocationId === locationId,
      );
      if (living !== undefined) return { basis: 'family', ref: group.id, through: living };
    }
    return undefined;
  };
}

/** The resident's right to live at `locationId` (a title, a tenancy, family), or undefined. */
export function residenceRightAt(
  state: OpenSocietyState,
  policies: Pick<WorldCommandPolicies, 'residentialAssignment'>,
  agentId: string,
  locationId: string,
): ResidencePermitBasis | undefined {
  const terms = policies.residentialAssignment?.permit;
  if (terms === undefined) return undefined;
  const port = residencePermitPort(state, policies);
  return residencePermitBasis({
    projection: state.world,
    terms,
    agentId,
    locationId,
    ...(port === undefined ? {} : { port }),
  });
}
