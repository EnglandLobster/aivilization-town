/**
 * `scale-engine-v3` E5 (RFC W5 §7.1): the nearby presence index updated from the residents a
 * commit changed, instead of rebuilt from every resident whenever anyone moves.
 *
 * `presenceIndexFromResidents` groups the residents by place in table order, sorts each group by
 * arrival then ID, and keys the places in the order their first resident appears in the table. The
 * update reproduces exactly that: each changed resident leaves their old list and is inserted into
 * their new one at the comparator's position, and the places are ordered by the table position of
 * their first resident. Table positions are kept per index lineage (residents are only ever
 * appended); a place's first position is cached per list.
 *
 * Only an index known to equal the rebuild of its own residents table is updated: the first one
 * a lineage meets is checked against a rebuild, and an index carried past a commit whose resident
 * records changed a stay without any movement (the rebuild would not have run either) is dropped
 * from the known set, so the next update rebuilds. A commit with newcomers rebuilds as well.
 */
import type { ResidentRuntimeState } from '../types';
import {
  compareNearbyPresence,
  type NearbyPresence,
  type NearbyPresenceIndex,
} from './nearbyTypes';

type Residents = Readonly<Record<string, ResidentRuntimeState>>;
type Lineage = { readonly ordinal: Map<string, number> };

/** Indexes known to equal the rebuild of their residents table, with their lineage. */
const known = new WeakMap<NearbyPresenceIndex, Lineage>();
/** The table position of a list's first resident (lists are never changed once made). */
const firstOf = new WeakMap<readonly string[], number>();

const samePresence = (a: NearbyPresence | undefined, b: NearbyPresence | undefined) =>
  a === b || (a?.locationId === b?.locationId && a?.arrivedAt === b?.arrivedAt);

/** Marks an index whose residents changed a stay without a rebuild (it may no longer match). */
export function forgetPresenceIndex(index: NearbyPresenceIndex | undefined): void {
  if (index !== undefined) known.delete(index);
}

/** Whether `index` has a known lineage (it can be updated without reading the whole table). */
export function isKnownPresenceIndex(index: NearbyPresenceIndex | undefined): boolean {
  return index !== undefined && known.has(index);
}

/** Records a rebuilt index as matching `residents` (its lineage starts here). */
export function knowPresenceIndex(index: NearbyPresenceIndex, residents: Residents): void {
  const ordinal = new Map<string, number>();
  for (const id of Object.keys(residents)) ordinal.set(id, ordinal.size);
  known.set(index, { ordinal });
}

/**
 * The index of `next` from `before`'s, or `undefined` when it must be rebuilt (unknown lineage,
 * newcomers, or a resident the lineage has no position for).
 */
export function updatedPresenceIndex(input: {
  readonly index: NearbyPresenceIndex;
  readonly before: Residents;
  readonly next: Residents;
  /** Every resident whose record may differ between `before` and `next`. */
  readonly changed: Iterable<string>;
  readonly verify: (index: NearbyPresenceIndex) => boolean;
}): NearbyPresenceIndex | undefined {
  let lineage = known.get(input.index);
  if (lineage === undefined) {
    if (!input.verify(input.index)) return undefined;
    knowPresenceIndex(input.index, input.before);
    lineage = known.get(input.index)!;
  }
  const { ordinal } = lineage;
  const lists = new Map<string, string[]>();
  const listOf = (locationId: string) => {
    let list = lists.get(locationId);
    if (list === undefined) {
      list = [...(input.index.byLocation[locationId] ?? [])];
      lists.set(locationId, list);
    }
    return list;
  };
  const arrivedAt = (id: string) => input.next[id]!.presence!.arrivedAt;
  for (const id of new Set(input.changed)) {
    if (!ordinal.has(id)) return undefined;
    const old = input.before[id]?.presence;
    const now = input.next[id]?.presence;
    if (samePresence(old, now)) continue;
    if (old !== undefined) {
      const list = listOf(old.locationId);
      const at = list.indexOf(id);
      if (at >= 0) list.splice(at, 1);
    }
    if (now !== undefined) {
      const list = listOf(now.locationId);
      const entry = { residentId: id, arrivedAt: now.arrivedAt };
      let low = 0;
      let high = list.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        const other = list[mid]!;
        if (compareNearbyPresence({ residentId: other, arrivedAt: arrivedAt(other) }, entry) < 0)
          low = mid + 1;
        else high = mid;
      }
      list.splice(low, 0, id);
    }
  }
  const first = (list: readonly string[]) => {
    let value = firstOf.get(list);
    if (value === undefined) {
      value = Infinity;
      for (const id of list) value = Math.min(value, ordinal.get(id) ?? Infinity);
      firstOf.set(list, value);
    }
    return value;
  };
  // The places keep their order unless a changed list appeared, emptied or changed its first
  // resident; only then are they sorted again by their first resident's table position.
  const previous = input.index.byLocation;
  const reordered = [...lists].some(
    ([locationId, list]) =>
      !Object.hasOwn(previous, locationId) ||
      list.length === 0 ||
      first(list) !== first(previous[locationId]!),
  );
  const byLocation: Record<string, readonly string[]> = {};
  if (!reordered)
    for (const [locationId, list] of Object.entries(previous))
      byLocation[locationId] = lists.get(locationId) ?? list;
  else {
    const entries: [string, readonly string[]][] = Object.entries(previous);
    for (const [locationId, list] of lists)
      if (!Object.hasOwn(previous, locationId)) entries.push([locationId, list]);
    const placed = entries
      .map(([locationId, list]): [string, readonly string[]] => [
        locationId,
        lists.get(locationId) ?? list,
      ])
      .filter(([, list]) => list.length > 0)
      .sort(([, a], [, b]) => first(a) - first(b));
    for (const [locationId, list] of placed) byLocation[locationId] = list;
  }
  const index: NearbyPresenceIndex = { version: 'resident-nearby-v1', byLocation };
  known.set(index, lineage);
  return index;
}
