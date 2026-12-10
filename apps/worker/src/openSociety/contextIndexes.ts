import type { GroupInvitation } from '@aivilization/information';
import { registerTableIndex, type WorldProjection } from '@aivilization/world';
import type { OpenSocietyState } from './types';

/**
 * Derived lookups for building a resident's context without scanning every record of the town for
 * each resident. Each is built once per table, memoized on the table object itself: a committed
 * table is never changed (every applier copies on write), and a commit draft that writes a table
 * in place evicts it from these indexes (`registerTableIndex`), so a table seen again has the same
 * contents and a changed one is rebuilt. Each list keeps the table's own order, so a context
 * built from them is the one the full scan built, byte for byte.
 */
function perTable<T extends object, V>(build: (table: T) => V): (table: T) => V {
  const built = registerTableIndex(new WeakMap<T, V>());
  return (table) => {
    let value = built.get(table);
    if (value === undefined) built.set(table, (value = build(table)));
    return value;
  };
}
/** Each entry under every key it names (once per key), in table order. */
function groupBy<V>(
  entries: Iterable<V>,
  keys: (entry: V) => readonly string[],
): ReadonlyMap<string, readonly V[]> {
  const groups = new Map<string, V[]>();
  for (const entry of entries)
    for (const key of new Set(keys(entry))) {
      const group = groups.get(key);
      if (group === undefined) groups.set(key, [entry]);
      else group.push(entry);
    }
  return groups;
}
const NONE: readonly never[] = [];

type Agents = WorldProjection['agents'];
type Agent = Agents[string];
type Orders = NonNullable<WorldProjection['residentCommerce']>['orders'];
type Order = Orders[string];
type Requests = NonNullable<WorldProjection['residentCommerce']>['requests'];
type Request = Requests[string];
type Proposals = NonNullable<OpenSocietyState['collaboration']>['proposals'];
type Proposal = Proposals[string];
type Reminders = OpenSocietyState['reminders'];
type Reminder = Reminders[string];

const CLOSED_ORDER = new Set(['completed', 'cancelled', 'refunded', 'settled']);

const pendingInvitationList = perTable((invitations: Readonly<Record<string, GroupInvitation>>) =>
  Object.values(invitations).filter((i) => i.status === 'pending'),
);
const openProposalsByParticipant = perTable((proposals: Proposals) =>
  groupBy(
    Object.values(proposals).filter((p) => p.status === 'open'),
    (p) => p.participants,
  ),
);
const liveOrdersByParty = perTable((orders: Orders) =>
  groupBy(
    Object.values(orders).filter((o) => !CLOSED_ORDER.has(o.status)),
    (o) => [o.buyerId, o.sellerId],
  ),
);
const openRequestsByPayer = perTable((requests: Requests) =>
  groupBy(
    Object.values(requests).filter((r) => !r.closed),
    (r) => r.payers,
  ),
);
const pendingRemindersByOwner = perTable((reminders: Reminders) =>
  groupBy(
    Object.values(reminders).filter((r) => !r.done),
    (r) => [r.ownerId],
  ),
);
/** Agents by their location's raw value (null and undefined included), in table order. */
const agentsByLocation = perTable((agents: Agents) => {
  const groups = new Map<unknown, Agent[]>();
  for (const agent of Object.values(agents)) {
    const group = groups.get(agent.locationId);
    if (group === undefined) groups.set(agent.locationId, [agent]);
    else group.push(agent);
  }
  return groups;
});

/** Pending group invitations, in table order. */
export function pendingInvitations(state: OpenSocietyState): readonly GroupInvitation[] {
  const invitations = state.communication?.invitations;
  return invitations ? pendingInvitationList(invitations) : NONE;
}
/** Open proposals that list the resident as a participant, in table order. */
export function openProposalsOf(state: OpenSocietyState, actorId: string): readonly Proposal[] {
  const proposals = state.collaboration?.proposals;
  return proposals ? (openProposalsByParticipant(proposals).get(actorId) ?? NONE) : NONE;
}
/** Orders not yet completed, cancelled, refunded or settled the resident buys or sells in. */
export function liveOrdersOf(world: WorldProjection, actorId: string): readonly Order[] {
  const orders = world.residentCommerce?.orders;
  return orders ? (liveOrdersByParty(orders).get(actorId) ?? NONE) : NONE;
}
/** Payment requests not closed that name the resident as a payer, in table order. */
export function openRequestsOf(world: WorldProjection, actorId: string): readonly Request[] {
  const requests = world.residentCommerce?.requests;
  return requests ? (openRequestsByPayer(requests).get(actorId) ?? NONE) : NONE;
}
/** The resident's reminders that are not done, in table order. */
export function pendingRemindersOf(state: OpenSocietyState, actorId: string): readonly Reminder[] {
  return pendingRemindersByOwner(state.reminders).get(actorId) ?? NONE;
}
/** Agents whose `locationId` is exactly this value, in table order. */
export function agentsAt(world: WorldProjection, locationId: unknown): readonly Agent[] {
  return agentsByLocation(world.agents).get(locationId) ?? NONE;
}
