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
type Reminders = OpenSocietyState['reminders'];
type Reminder = Reminders[string];

const CLOSED_ORDER = new Set(['completed', 'cancelled', 'refunded', 'settled']);

const liveOrdersByParty = perTable((orders: Orders) =>
  groupBy(
    Object.values(orders).filter((o) => !CLOSED_ORDER.has(o.status)),
    (o) => [o.buyerId, o.sellerId],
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

/** Orders not yet completed, cancelled, refunded or settled the resident buys or sells in. */
export function liveOrdersOf(world: WorldProjection, actorId: string): readonly Order[] {
  const orders = world.residentCommerce?.orders;
  return orders ? (liveOrdersByParty(orders).get(actorId) ?? NONE) : NONE;
}
/** The resident's reminders that are not done, in table order. */
export function pendingRemindersOf(state: OpenSocietyState, actorId: string): readonly Reminder[] {
  return pendingRemindersByOwner(state.reminders).get(actorId) ?? NONE;
}
/** Agents whose `locationId` is exactly this value, in table order. */
export function agentsAt(world: WorldProjection, locationId: unknown): readonly Agent[] {
  return agentsByLocation(world.agents).get(locationId) ?? NONE;
}
