/**
 * How many beds of a home nobody lives in and nobody has rented: what its holder can still let, and
 * what somebody with another right to live there can still move into. A lease names its beds
 * (`capacityUnits`) or takes the whole place; a tenant's registered family lives on the tenant's
 * lease, a holder and theirs on the title. Reads committed state only.
 */
import { isLetByNumber, type ServiceUseRightGrant } from '@aivilization/services';
import {
  homeTitlesOf,
  resolveAgentResidenceLocationId,
  serviceStateOf,
  type TownDefinition,
  TOWN_PARTY,
  parseEnterprisePartyId,
} from '@aivilization/world';
import type { OpenSocietyState } from '../types';

/** Registered couples and kin, as lists of who belongs together. */
export const familyGroups = (state: OpenSocietyState) =>
  [
    ...Object.values(state.households?.partnerships ?? {}).filter(
      (couple) => couple.status === 'active',
    ),
    ...Object.values(state.households?.kin ?? {}),
  ].sort((a, b) => a.id.localeCompare(b.id, 'en'));

export type HomeBeds = {
  readonly livingAt: (placeId: string) => readonly string[];
  /** Who hold a title to a home there. */
  readonly holdersAt: (placeId: string) => readonly string[];
  /** Whether somebody lives at a place on a lease of theirs or of their family's. */
  readonly lodges: (personId: string, placeId: string) => boolean;
  /**
   * The beds free all through a time, to somebody who asks for them: where they live there already
   * without a lease, the beds they and their family sleep in are theirs to rent.
   */
  readonly free: (
    placeId: string,
    time: { readonly from: number; readonly to: number },
    askerId?: string,
  ) => number;
  /** Whether somebody who may live at a place finds a bed there that is not let to others. */
  readonly bedFor: (personId: string, placeId: string) => boolean;
};

export function homeBedsOf(
  state: OpenSocietyState,
  definition: Pick<TownDefinition, 'society'> | undefined,
): HomeBeds {
  const { world } = state;
  const now = world.clock.now;
  const living = new Map<string, string[]>();
  for (const agent of Object.values(world.agents)) {
    const home = resolveAgentResidenceLocationId(world, agent);
    if (home !== null) living.set(home, [...(living.get(home) ?? []), String(agent.agentId)]);
  }
  const leases = new Map<string, ServiceUseRightGrant[]>();
  for (const right of Object.values(serviceStateOf(world).useRights))
    if (
      right.status === 'active' &&
      right.to > now &&
      right.locationId !== undefined &&
      // A firm sleeps nowhere: the inn it rents has its beds to let.
      parseEnterprisePartyId(right.customerId) === undefined
    )
      leases.set(right.locationId, [...(leases.get(right.locationId) ?? []), right]);
  const terms = definition?.society.housing.assignment.permit;
  const holders = new Map<string, string[]>();
  if (terms !== undefined)
    for (const holderId of [TOWN_PARTY, ...Object.keys(world.agents).sort()])
      for (const placeId of new Set(
        homeTitlesOf(world, terms, holderId).map((home) => home.locationId),
      ))
        holders.set(placeId, [...(holders.get(placeId) ?? []), holderId]);
  const families = familyGroups(state);
  const together = (a: string, b: string) =>
    a === b || families.some(({ memberIds }) => memberIds.includes(a) && memberIds.includes(b));
  const livingAt = (placeId: string) => living.get(placeId) ?? [];
  const leasesAt = (placeId: string) => leases.get(placeId) ?? [];
  const holdersAt = (placeId: string) => holders.get(placeId) ?? [];
  const covers = (lease: ServiceUseRightGrant, at: number) => lease.from <= at && at < lease.to;
  const isOnTitle = (personId: string, placeId: string) =>
    holdersAt(placeId).some((holderId) => together(holderId, personId));
  const isLodgedBy = (tenantId: string, personId: string, placeId: string) =>
    tenantId === personId || (together(tenantId, personId) && !isOnTitle(personId, placeId));
  /** The lease somebody lives on at an instant: their own before their family's. */
  const leaseOf = (personId: string, placeId: string, at: number) => {
    const theirs = leasesAt(placeId).filter(
      (lease) => covers(lease, at) && isLodgedBy(lease.customerId, personId, placeId),
    );
    return theirs.find((lease) => lease.customerId === personId) ?? theirs[0];
  };

  const takenAt = (placeId: string, at: number, askerId: string | undefined): number => {
    const inForce = leasesAt(placeId).filter((lease) => covers(lease, at));
    if (inForce.some((lease) => !isLetByNumber(lease))) return Infinity;
    const onLease = new Map<string, number>();
    let others = 0;
    const asker = livingAt(placeId).find((id) => id === askerId);
    for (const personId of livingAt(placeId)) {
      const lease = leaseOf(personId, placeId, at);
      if (lease !== undefined) onLease.set(lease.grantId, (onLease.get(lease.grantId) ?? 0) + 1);
      else if (
        !(asker !== undefined && isLodgedBy(asker, personId, placeId)) &&
        // Whose lease is over by then has left the bed.
        !leasesAt(placeId).some(
          (one) => one.to <= at && isLodgedBy(one.customerId, personId, placeId),
        )
      )
        others += 1;
    }
    return inForce.reduce(
      (sum, lease) => sum + Math.max(lease.capacityUnits!, onLease.get(lease.grantId) ?? 0),
      others,
    );
  };

  const free: HomeBeds['free'] = (placeId, time, askerId) => {
    const place = world.locations[placeId];
    if (place === undefined) return 0;
    const from = Math.max(now, time.from);
    // More can only be taken when the time begins or another lease does.
    const instants = [
      from,
      ...leasesAt(placeId)
        .map((lease) => lease.from)
        .filter((at) => at > from && at < time.to),
    ];
    const taken = Math.max(...instants.map((at) => takenAt(placeId, at, askerId)));
    return Math.max(0, (place.capacity ?? Infinity) - taken);
  };

  return {
    livingAt,
    holdersAt,
    lodges: (personId, placeId) => leaseOf(personId, placeId, now) !== undefined,
    free,
    bedFor: (personId, placeId) => {
      const lease = leaseOf(personId, placeId, now);
      if (lease !== undefined) {
        const lodgers = livingAt(placeId).filter(
          (id) => leaseOf(id, placeId, now)?.grantId === lease.grantId,
        );
        if (!isLetByNumber(lease) || lodgers.length < lease.capacityUnits!) return true;
      }
      return free(placeId, { from: now, to: Infinity }, personId) >= 1;
    },
  };
}
