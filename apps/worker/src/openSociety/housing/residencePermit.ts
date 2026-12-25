/**
 * residence-permit-v1, the open society's side: the rights to live somewhere the world does not
 * keep itself. The world reads building titles from its own registry; tenancies (accepted rent
 * agreements whose landlord still owes the stay) and registered family (the household registry)
 * are this town's records, handed to the world's check through `ResidencePermitPort` on every
 * world command (`dispatchOpenWorldCommand`), so no path to a change of residence skips them.
 */
import {
  homeTitlesOf,
  serviceStateOf,
  type ResidencePermitBasis,
  type ResidencePermitPort,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { useRightCoversInstant } from '@aivilization/services';
import type { Agreement } from '@aivilization/agreements';
import { personOfParty } from '../agreements/agreementPolicy';
import type { OpenSocietyState } from '../types';
import { familyGroups } from './homeBeds';

/**
 * The two sides of a lease: whose the place is, as the account its rent goes to, and the tenant.
 * Undefined for an agreement that is no lease between two.
 */
export function landlordAccountOf(
  { world }: OpenSocietyState,
  lease: Agreement,
): { readonly holderId: string; readonly tenantId: string } | undefined {
  const [other, ...more] = lease.counterpartyIds;
  if (other === undefined || more.length > 0) return undefined;
  const right = Object.values(serviceStateOf(world).useRights).find(
    ({ agreementId }) => agreementId === lease.id,
  );
  // The town's opening leases have the landlord promise the stay to the tenant.
  if (right === undefined && lease.templateId !== 'rent') return undefined;
  const tenantId = right?.customerId ?? other;
  const holderId = lease.legs
    .flatMap((leg) => (leg.kind === 'act' ? [] : [leg.from, leg.to]))
    .find((id) => id !== tenantId);
  return {
    tenantId,
    holderId: holderId ?? (lease.proposerId === tenantId ? other : lease.proposerId),
  };
}

/** The tenancies in force a tenant holds: the leases whose time runs, whoever offered them. */
export function tenanciesInForce(
  state: OpenSocietyState,
  tenantId: string,
): readonly {
  readonly agreementId: string;
  /** The account the rent goes to, and whoever answers for it now. */
  readonly holderId: string;
  readonly landlordId: string;
}[] {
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
  const let_ = Object.values(serviceStateOf(state.world).useRights).filter(
    (right) => right.status === 'active' && right.customerId === tenantId && right.to > now,
  );
  return Object.values(s.agreements)
    .filter(
      (a) =>
        a.status === 'accepted' &&
        (let_.some(({ agreementId }) => agreementId === a.id) || isOpeningLease(a)),
    )
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
    .flatMap((a) => {
      const holderId = landlordAccountOf(state, a)?.holderId;
      return holderId === undefined
        ? []
        : [{ agreementId: a.id, holderId, landlordId: personOfParty(state.world, holderId) }];
    });
  /** A lease from before the town's records began: the landlord promised the stay itself. */
  function isOpeningLease(a: Agreement): boolean {
    return (
      a.status === 'accepted' &&
      a.counterpartyIds.includes(tenantId) &&
      (a.templateId === 'rent' ||
        a.legs.some(
          (leg) =>
            leg.kind === 'pay' &&
            leg.repeat !== undefined &&
            leg.from === tenantId &&
            leg.to === a.proposerId,
        )) &&
      owed.has(`${a.id}|${a.proposerId}`)
    );
  }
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
    for (const grant of Object.values(serviceStateOf(w).useRights)
      .filter(
        (entry) =>
          entry.status === 'active' &&
          entry.customerId === agentId &&
          entry.locationId === locationId &&
          useRightCoversInstant(entry, now),
      )
      .sort((left, right) => left.grantId.localeCompare(right.grantId, 'en'))) {
      return { basis: 'tenancy', ref: grant.grantId, through: grant.providerId };
    }
    for (const tenancy of tenanciesInForce(state, agentId)) {
      const landlordHomes = homeTitlesOf(w, terms, tenancy.holderId).map((h) => h.locationId);
      if (
        w.agents[tenancy.landlordId]?.residenceLocationId === locationId ||
        landlordHomes.includes(locationId)
      )
        return { basis: 'tenancy', ref: tenancy.agreementId, through: tenancy.landlordId };
    }
    for (const group of familyGroups(state)) {
      if (!group.memberIds.includes(agentId)) continue;
      const living = group.memberIds.find(
        (id) => id !== agentId && w.agents[id]?.residenceLocationId === locationId,
      );
      if (living !== undefined) return { basis: 'family', ref: group.id, through: living };
    }
    return undefined;
  };
}
