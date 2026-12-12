/**
 * `scale-engine-v3` E6 (RFC W5 §7.1): due indexes for the interrupt sources that scanned the whole
 * town on every commit. Each index answers with exactly the residents the full scan would report
 * and the delivery hook would keep, in the same order; it only skips residents whose answer cannot
 * have changed. The runtime owns one per town, feeds it every committed resident change (`touch`),
 * and hands it to detection; a detection without it scans as before.
 *
 * - The daily reflection: a per-day queue of reflection points, built once a day (O(N log N)) and
 *   consumed by a cursor. A resident past their point stays a candidate until the hook would drop
 *   their signal as already pending or delivered, and becomes one again when their record changes.
 * - Food and price watches: the residents that may hold a routine (a superset, only ever grown).
 *
 * Evidence: script (byte-for-byte A/B with the switch off, `scaleEngine.test.ts`).
 */
import type { OpenSocietyEffects, OpenSocietyState, ResidentRuntimeState } from '../types';

const byId = (a: string, b: string) => a.localeCompare(b, 'en');

type Entry = { readonly id: string; readonly point: number };
/** A binary min-heap of re-queued points (a resident whose point changed today). */
class PointHeap {
  readonly #items: Entry[] = [];
  get size() {
    return this.#items.length;
  }
  peek(): Entry | undefined {
    return this.#items[0];
  }
  push(entry: Entry): void {
    const items = this.#items;
    items.push(entry);
    let at = items.length - 1;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (items[parent]!.point <= entry.point) break;
      items[at] = items[parent]!;
      at = parent;
    }
    items[at] = entry;
  }
  pop(): Entry | undefined {
    const items = this.#items;
    const top = items[0];
    const last = items.pop();
    if (top === undefined || last === undefined || items.length === 0) return top;
    let at = 0;
    for (;;) {
      const left = 2 * at + 1;
      if (left >= items.length) break;
      const right = left + 1;
      const child = right < items.length && items[right]!.point < items[left]!.point ? right : left;
      if (items[child]!.point >= last.point) break;
      items[at] = items[child]!;
      at = child;
    }
    items[at] = last;
    return top;
  }
}

/** What the daily-reflection source asks the queue: the day, the instant and the point rule. */
export type ReflectionQuery = {
  readonly state: OpenSocietyState;
  readonly effects: OpenSocietyEffects;
  readonly at: number;
  readonly day: number;
  /** The resident's reflection point today (their own fraction, or the town's default). */
  readonly pointOf: (resident: ResidentRuntimeState | undefined) => number;
  /** The signal key the delivery hook deduplicates on. */
  readonly key: string;
};

class ReflectionQueue {
  #day: number | undefined;
  #lastAt = -Infinity;
  #order: Entry[] = [];
  #cursor = 0;
  #late = new PointHeap();
  /** The point each resident is queued under today. */
  #queued = new Map<string, number>();
  /** Past their point today. */
  #passed = new Set<string>();
  /** Past their point and not known to be quiet (reflected, gone, or already pending/delivered). */
  #active = new Set<string>();

  /**
   * The residents due for today's reflection whose signal the hook would keep, sorted; `undefined`
   * when the query cannot use the queue (time went backwards), so the caller scans.
   */
  due(query: ReflectionQuery, touched: ReadonlySet<string>): readonly string[] | undefined {
    const { state, at, day } = query;
    if (at < this.#lastAt) {
      // The caller scans; the queue starts over at the next query (the changes it was told about
      // are part of the state it rebuilds from).
      this.#day = undefined;
      return undefined;
    }
    this.#lastAt = at;
    const residents = state.residents;
    if (this.#day !== day) this.#rebuild(query);
    else
      for (const id of touched) {
        const resident = residents[id];
        if (resident === undefined) {
          this.#active.delete(id);
          continue;
        }
        const point = query.pointOf(resident);
        if (point !== this.#queued.get(id)) {
          this.#queued.set(id, point);
          if (this.#passed.has(id) && point > at) {
            this.#passed.delete(id);
            this.#active.delete(id);
          }
          if (!this.#passed.has(id)) this.#late.push({ id, point });
        }
        if (this.#passed.has(id)) this.#active.add(id);
      }
    this.#advance(at);
    const own = new Map((query.effects.residents ?? []).map((r) => [r.actorId, r]));
    const candidates = new Set(this.#active);
    for (const id of own.keys()) if (this.#passed.has(id)) candidates.add(id);
    const out: string[] = [];
    for (const id of candidates) {
      const resident = residents[id];
      // Reflected today, or gone: never due again today unless the record changes (`touch`).
      if (resident === undefined || (resident.attention?.reflection.lastDay ?? -1) >= day) {
        this.#active.delete(id);
        continue;
      }
      if (state.world.agents[id] === undefined) {
        this.#active.delete(id);
        continue;
      }
      const deciding = own.get(id) ?? resident;
      const attention = deciding.attention;
      if (
        attention !== undefined &&
        (attention.delivered.includes(query.key) ||
          attention.pending.some((p) => `${p.type}:${p.key}` === query.key))
      ) {
        // The hook drops it; it stays dropped while the committed record stays the same.
        if (!own.has(id)) this.#active.delete(id);
        continue;
      }
      out.push(id);
    }
    return out.sort(byId);
  }

  #rebuild(query: ReflectionQuery): void {
    this.#day = query.day;
    this.#queued = new Map();
    this.#passed = new Set();
    this.#active = new Set();
    this.#late = new PointHeap();
    const order: Entry[] = [];
    for (const [id, resident] of Object.entries(query.state.residents)) {
      const point = query.pointOf(resident);
      this.#queued.set(id, point);
      order.push({ id, point });
    }
    this.#order = order.sort((a, b) => a.point - b.point);
    this.#cursor = 0;
  }

  #advance(at: number): void {
    const take = (entry: Entry) => {
      // A stale entry (the point moved since) is skipped; its new point is in the heap.
      if (this.#queued.get(entry.id) !== entry.point || this.#passed.has(entry.id)) return;
      this.#passed.add(entry.id);
      this.#active.add(entry.id);
    };
    while (this.#cursor < this.#order.length && this.#order[this.#cursor]!.point <= at)
      take(this.#order[this.#cursor++]!);
    while (this.#late.size && this.#late.peek()!.point <= at) take(this.#late.pop()!);
  }
}

export class InterruptDueIndexes {
  readonly #reflection = new ReflectionQueue();
  /** Residents whose committed record changed since the last reflection query. */
  #touched = new Set<string>();
  #routineHolders: Set<string> | undefined;

  /** A commit's resident changes, after the journal accepted it. */
  touch(effects: OpenSocietyEffects): void {
    for (const resident of effects.residents ?? []) {
      this.#touched.add(resident.actorId);
      if (resident.routines?.length) this.#routineHolders?.add(resident.actorId);
    }
    for (const identity of effects.arrivals ?? []) this.#touched.add(identity.id);
  }

  reflectionDue(query: ReflectionQuery): readonly string[] | undefined {
    const touched = this.#touched;
    this.#touched = new Set();
    return this.#reflection.due(query, touched);
  }

  /**
   * The residents of `state` that may hold a routine, sorted as `sortedResidentIds`: every
   * resident with a routine in the committed state or in this commit's own changes.
   */
  routineHolders(state: OpenSocietyState, effects: OpenSocietyEffects): readonly string[] {
    if (this.#routineHolders === undefined) {
      this.#routineHolders = new Set();
      for (const [id, resident] of Object.entries(state.residents))
        if (resident.routines?.length) this.#routineHolders.add(id);
    }
    const ids = new Set(this.#routineHolders);
    for (const resident of effects.residents ?? [])
      if (resident.routines?.length) ids.add(resident.actorId);
    return [...ids].filter((id) => Object.hasOwn(state.residents, id)).sort(byId);
  }
}
