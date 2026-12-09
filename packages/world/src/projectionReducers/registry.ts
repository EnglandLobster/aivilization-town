/**
 * The sub-projection reducer registry (W1.2): a track registers a reducer for one entity slice and
 * updates only the entities a commit touched, by id. This is the seam Track S extends to every
 * slice, so a new feature never edits the central projection switch.
 *
 * A reducer receives the current state and one event and returns the next state plus the entities
 * it touched. A registry applies a batch of events in order and copies only the touched slices
 * (copy-on-write within the commit). No I/O, no clock, no randomness.
 */

import { cowRecord } from '../projectionDraft';

/** A slice of state keyed by entity id. */
export type EntitySlice<State> = Readonly<Record<string, State>>;

/** What one reducer does with one event. */
export type EntityReducer<Slice, Event> = {
  /** Names the reducer for diagnostics; unique within a registry. */
  readonly key: string;
  /** The entity ids the event touches; only these slices are copied. */
  readonly entitiesOf: (event: Event) => readonly string[];
  /** Applies the event to one touched entity's current value (undefined when new). */
  readonly apply: (current: Slice | undefined, event: Event) => Slice | undefined;
};

export type RegisteredReducer<Slice, Event> = EntityReducer<Slice, Event> & {
  readonly read: (slice: EntitySlice<Slice>) => EntitySlice<Slice>;
};

/**
 * Builds a registry over one state map. `stateOf` and `replaceState` keep the owner in control of
 * where the slice lives, so the registry never owns the whole projection.
 */
export function createReducerRegistry<Slice, Event>(options: {
  readonly stateOf: (state: unknown) => EntitySlice<Slice>;
  readonly replaceState: (state: unknown, slice: EntitySlice<Slice>) => unknown;
}): {
  register(reducer: EntityReducer<Slice, Event>): void;
  apply(state: unknown, event: Event): unknown;
} {
  const reducers = new Map<string, EntityReducer<Slice, Event>>();
  return {
    register: (reducer) => {
      if (reducers.has(reducer.key)) throw new Error(`duplicate-reducer:${reducer.key}`);
      reducers.set(reducer.key, reducer);
    },
    apply: (state, event) => {
      let current = state;
      for (const reducer of reducers.values()) {
        const touched = reducer.entitiesOf(event);
        if (touched.length === 0) continue;
        const slice = options.stateOf(current);
        let next: Record<string, Slice> | undefined;
        for (const id of touched) {
          const value = reducer.apply(slice[id], event);
          if (value === undefined) continue;
          next ??= cowRecord(`registry:${reducer.key}`, slice);
          next[id] = value;
        }
        if (next !== undefined) current = options.replaceState(current, next);
      }
      return current;
    },
  };
}

/** The ids an event names, de-duplicated in first-seen order. */
export function uniqueIds(ids: readonly (string | undefined)[]): string[] {
  return [...new Set(ids.filter((id): id is string => id !== undefined && id.length > 0))];
}
