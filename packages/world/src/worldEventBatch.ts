import type { WorldEvent } from './events';
import type { PrincipalCollectivePort } from './principalCollectivePort';
import { applyWorldEventWithPrincipalAuthority, type WorldProjection } from './projection';
import {
  cowRecord,
  tableWrittenInPlace,
  createProjectionDraft,
  hasProjectionDraft,
  overlayDraftsOn,
  overlayTable,
  withoutProjectionDraft,
  withProjectionDraft,
  type ProjectionDraft,
} from './projectionDraft';
import { isPassiveResidentTimeEvent } from './residentTimeSettlement';

/**
 * The per-resident tables a passive time event's reducer copies to change, each keyed by the
 * event's resident or by that resident's sessions of the event's process. The reducer reads and
 * writes them by those keys only. It sees every other table whole and changes it as usual.
 */
type Keyed = 'resident' | 'sessions';
type Tables = readonly (readonly [string, Keyed | Tables])[];
type Keys = Readonly<Record<Keyed, readonly string[]>>;
const session = (process: Tables = []): Tables => [
  [
    'process',
    [
      ['sessions', 'sessions'],
      ['activeByActor', 'resident'],
    ],
  ],
  ...process,
];
const BODY: Tables = [['agents', 'resident']];
// Time never interrupts a sleep, so its rest events leave activity reservations alone.
const REST: Tables = [
  [
    'residentRest',
    [
      ['sessions', 'sessions'],
      ['activeByActor', 'resident'],
    ],
  ],
];
const ACTIVITY: Tables = [
  ['agents', 'resident'],
  ['activityTimeByAgent', 'resident'],
];
const STUDY: Tables = [...ACTIVITY, ['residentStudy', session()]];
const LABOR: Tables = [
  ...ACTIVITY,
  [
    'residentLabor',
    session([
      ['termsBySession', 'sessions'],
      ['withheldMicrosBySession', 'sessions'],
    ]),
  ],
];
const PUBLIC_LABOR: Tables = [...ACTIVITY, ['publicLabor', session()]];
// scale-engine-v3 E4: a body starting or ending a journey reads and writes its own body and its own
// journey only (the whole journey table was copied, or filtered, once per move: O(travellers)).
const MOVE: Tables = [
  ['agents', 'resident'],
  ['transitByAgent', 'resident'],
];

type Plain = Record<string, unknown>;
const plain = (v: unknown): v is Plain => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The tables a passive time event changes and their keys: its resident, and the sessions it names
 * or the resident's active one.
 */
function passiveTables(
  w: WorldProjection,
  e: WorldEvent,
): { readonly tables: Tables; readonly keys: Keys } | undefined {
  const of = (
    tables: Tables,
    actor: string | undefined,
    named: readonly string[] = [],
    active?: string,
  ) =>
    actor === undefined
      ? undefined
      : {
          tables,
          keys: {
            resident: [actor],
            sessions: active === undefined || named.includes(active) ? named : [active, ...named],
          },
        };
  switch (e.type) {
    case 'PhysiologyChanged':
    case 'ResidentialUpkeepCharged':
    case 'ResidentialUpkeepArrearsUpdated':
      return of(BODY, e.payload.agentId);
    case 'ResidentRestSessionChanged': {
      const actor = e.payload.session.actorId;
      return of(REST, actor, [e.payload.session.id], w.residentRest?.activeByActor[actor]);
    }
    case 'ResidentStudyCommitted': {
      const actor = e.payload.event.session.actorId;
      const active = w.residentStudy?.process.activeByActor[actor];
      return of(STUDY, actor, [e.payload.event.session.id], active);
    }
    case 'ResidentLaborCommitted': {
      const actor =
        e.payload.labor?.session.actorId ??
        w.residentLabor?.process.sessions[e.payload.sessionId]?.actorId;
      const active = actor && w.residentLabor?.process.activeByActor[actor];
      return of(LABOR, actor, [e.payload.sessionId], active);
    }
    case 'PublicLaborCommitted': {
      const actor = e.payload.events[0]?.session.actorId;
      const active = actor && w.publicLabor?.process.activeByActor[actor];
      const named = [...new Set(e.payload.events.map((changed) => changed.session.id))];
      return of(PUBLIC_LABOR, actor, named, active);
    }
    default:
      return precise.at(-1) === true ? residentKeyedTables(w, e) : undefined;
  }
}

/**
 * `scale-engine-v3` E4 (RFC W5 §7.1): the resident-keyed event types beyond the passive time
 * events, each with the tables its reducer reads and writes and the keys it reads them by. An event
 * of one of these types touches nothing else of those tables, so it is applied to a view holding
 * only its keys and its changed entries are written back (the admission list comes from the
 * batch-fallback report: the types that copied whole tables most often). Applied only while
 * `withPreciseBatchNarrowing(true, …)` is in force; the shadow mode checks each against the full
 * application.
 */
export const RESIDENT_KEYED_EVENTS: Readonly<
  Record<string, (w: WorldProjection, e: WorldEvent) => Declared | undefined>
> = {
  AgentTravelStarted: (_w, e) =>
    keyed(MOVE, (e as Extract<WorldEvent, { type: 'AgentTravelStarted' }>).payload.agentId),
  AgentLocationChanged: (_w, e) =>
    keyed(MOVE, (e as Extract<WorldEvent, { type: 'AgentLocationChanged' }>).payload.agentId),
  // Study and rest changes are not declared: outside a time step their reducers also read other
  // residents' entries (a provider paid, a reservation), which the shadow mode showed diverging.
};
type Declared = { readonly tables: Tables; readonly keys: Keys };
function keyed(
  tables: Tables,
  actor: string | undefined,
  named: readonly string[] = [],
  active?: string,
): Declared | undefined {
  return actor === undefined
    ? undefined
    : {
        tables,
        keys: {
          resident: [actor],
          sessions: active === undefined || named.includes(active) ? named : [active, ...named],
        },
      };
}
function residentKeyedTables(w: WorldProjection, e: WorldEvent): Declared | undefined {
  return RESIDENT_KEYED_EVENTS[e.type]?.(w, e);
}
const narrowable = (e: WorldEvent) =>
  isPassiveResidentTimeEvent(e) ||
  (precise.at(-1) === true && Object.hasOwn(RESIDENT_KEYED_EVENTS, e.type));

const precise: boolean[] = [];
/**
 * `scale-engine-v3` E4: runs `run` with the declared resident-keyed event types narrowed in every
 * `WorldEventBatch` (and `applyWorldEventsNarrowed`) inside it (`on`), or not (`!on`).
 */
export function withPreciseBatchNarrowing<T>(on: boolean, run: () => T): T {
  precise.push(on);
  try {
    return run();
  } finally {
    precise.pop();
  }
}

/** `value` with each table below reduced to the event's keys; every other field shared. */
function narrow(tables: Tables, value: Plain, keys: Keys): Plain {
  const out: Plain = { ...value };
  for (const [key, inner] of tables) {
    const child = value[key];
    if (!plain(child)) continue;
    if (typeof inner === 'string') {
      const picked: Plain = {};
      for (const id of keys[inner]) if (Object.hasOwn(child, id)) picked[id] = child[id];
      out[key] = picked;
    } else out[key] = narrow(inner, child, keys);
  }
  return out;
}
/** The same projection with fewer entries in the given per-resident tables. */
function narrowProjection(w: WorldProjection, tables: Tables, keys: Keys): WorldProjection {
  return narrow(tables, w, keys) as WorldProjection;
}
/** Whether every narrowed object is still an object in `next` (no narrowed part was replaced). */
function mergeable(tables: Tables, view: Plain, next: unknown): boolean {
  if (next === view) return true;
  if (!plain(next)) return false;
  return tables.every(
    ([key, inner]) =>
      !plain(view[key]) ||
      next[key] === view[key] ||
      (typeof inner === 'string' ? plain(next[key]) : mergeable(inner, view[key], next[key])),
  );
}

/**
 * Applies world events exactly as `applyWorldEvent` one after another, for time advances that
 * apply thousands of per-resident events to a projection of thousands of residents.
 *
 * One at a time, every per-resident event copies whole per-resident tables (all residents, all
 * sessions), so a cadence step costs residents × table size. Here a passive time event (see
 * `isPassiveResidentTimeEvent`) is applied by the same reducer to a projection whose per-resident
 * tables hold only that resident's entries; everything else the reducer returns is taken as is, and
 * the entries it changed are written into copies of the full tables that belong to this batch: one
 * table copy per batch instead of one per event. If the reduced projection is not enough for the
 * reducer (it throws), the event is applied to the whole projection instead. Other events are
 * always applied to the whole projection.
 *
 * Events applied to the whole projection share one copy-on-write draft per `apply` call when no
 * commit draft is open (RFC W2a D15(f)): a call folding many events copies each table it writes
 * once, not once per event. The draft ends with the call, so a projection returned by an earlier
 * call is changed later only where it already was (the narrowed tables below). A batch made with
 * `draftUntilDone` keeps that draft until `done`, for callers that read nothing between calls.
 *
 * `projection` is valid until the next `apply`, which may update the tables it holds in place.
 * Nothing passed in is modified, and nothing reachable from the result of `done` is modified later.
 */
export class WorldEventBatch {
  #current: WorldProjection;
  #owned: WeakSet<object>;
  readonly #sharedOwned: boolean;
  readonly #collective: PrincipalCollectivePort | undefined;
  readonly #draftUntilDone: boolean;
  /** This batch's own draft while one is in use (no commit draft was open when `apply` began). */
  #draft: ProjectionDraft | undefined;
  /**
   * `owned` lets one time advance share the full-table copies across its steps: every batch keeps
   * its own projection and authority, while a table copied once stays writable in place for the
   * later steps that start from the previous step's result. Absent, the batch owns its copies and
   * drops them in `done`.
   */
  constructor(
    projection: WorldProjection,
    collective?: PrincipalCollectivePort,
    owned?: WeakSet<object>,
    options: { readonly draftUntilDone?: boolean; readonly declaredOnly?: boolean } = {},
  ) {
    this.#current = projection;
    this.#collective = collective;
    this.#owned = owned ?? new WeakSet<object>();
    this.#sharedOwned = owned !== undefined;
    this.#draftUntilDone = options.draftUntilDone === true;
    this.#declaredOnly = options.declaredOnly === true;
  }
  /** Narrow only the declared resident-keyed types (one event applied outside a time step). */
  readonly #declaredOnly: boolean;
  get projection(): WorldProjection {
    return this.#current;
  }
  apply(events: readonly WorldEvent[]): this {
    const run = () => {
      for (const event of events)
        if (!(narrowable(event) && this.#applyNarrowed(event)))
          this.#current = applyWorldEventWithPrincipalAuthority(
            this.#current,
            event,
            this.#collective,
          );
    };
    // An open commit draft already serves every event (and the narrowed writes below).
    if (this.#draft === undefined && hasProjectionDraft()) {
      run();
      return this;
    }
    const draft = (this.#draft ??= createProjectionDraft());
    try {
      withProjectionDraft(draft, run);
    } finally {
      if (!this.#draftUntilDone) this.#draft = undefined;
    }
    return this;
  }
  /** The resulting projection; this batch never changes anything reachable from it. */
  done(): WorldProjection {
    if (!this.#sharedOwned) this.#owned = new WeakSet();
    this.#draft = undefined;
    return this.#current;
  }
  #applyNarrowed(event: WorldEvent): boolean {
    const passive = this.#declaredOnly
      ? residentKeyedTables(this.#current, event)
      : passiveTables(this.#current, event);
    if (passive === undefined) return false;
    const view = narrowProjection(this.#current, passive.tables, passive.keys);
    let next: WorldProjection;
    try {
      // The view holds one resident's entries. A commit's full-table draft must not answer for
      // them, or the reducer would update the wrong object.
      next = withoutProjectionDraft(() =>
        applyWorldEventWithPrincipalAuthority(view, event, this.#collective),
      );
    } catch {
      return false;
    }
    if (!mergeable(passive.tables, view, next)) return false;
    // The full application, computed before the write-back may write owned tables in place.
    const expected = shadow ? fullJson(this.#current, event, this.#collective) : undefined;
    this.#current = this.#restore(passive.tables, this.#current, view, next) as WorldProjection;
    if (expected !== undefined && expected !== JSON.stringify(this.#current))
      throw new Error(`engine-shadow-diverged:${event.type}`);
    return true;
  }
  /**
   * `next` with the full tables put back: unchanged parts are the current ones, changed parts are
   * the reducer's fresh objects holding the current tables with the changed entries written in.
   */
  #restore(tables: Tables, current: Plain, view: Plain, next: Plain, prefix = ''): Plain {
    if (next === view) return current;
    for (const [key, inner] of tables) {
      const narrowed = view[key];
      if (!plain(narrowed)) continue;
      const full = current[key] as Plain,
        changed = next[key] as Plain;
      next[key] =
        changed === narrowed
          ? full
          : typeof inner === 'string'
            ? this.#write(full, narrowed, changed, `${prefix}${key}`)
            : this.#restore(inner, full, narrowed, changed, `${prefix}${key}.`);
    }
    return next;
  }
  /** The full table with the entries that changed from `narrowed` to `changed`. */
  #write(full: Plain, narrowed: Plain, changed: Plain, key: string): Plain {
    let table = full;
    // The batch's own draft serves whole-projection events only; narrowed writes keep the batch's
    // owned tables, which last across `apply` calls. A caller's commit draft serves both.
    if (hasProjectionDraft() && this.#draft === undefined) table = cowRecord(key, full);
    else if (!this.#owned.has(table)) {
      // scale-engine-v3 E3: inside a preview the batch's own table is an overlay, not a copy.
      table = overlayDraftsOn() ? overlayTable(full) : { ...full };
      this.#owned.add(table);
    } else tableWrittenInPlace(table);
    for (const id of Object.keys(changed))
      if (!Object.hasOwn(narrowed, id) || narrowed[id] !== changed[id]) table[id] = changed[id];
    for (const id of Object.keys(narrowed)) if (!Object.hasOwn(changed, id)) delete table[id];
    return table;
  }
}

/**
 * Shadow mode (RFC W5 §7.1; the worker turns it on for `AIVILIZATION_ENGINE_SHADOW=1`): every
 * narrowed application is checked against the full one; a difference throws
 * `engine-shadow-diverged:<type>`. For tests and verification runs only: each narrowed event is
 * applied twice.
 */
let shadow = false;
export function setEngineShadow(on: boolean): void {
  shadow = on;
}
const fullJson = (
  before: WorldProjection,
  event: WorldEvent,
  collective: PrincipalCollectivePort | undefined,
) =>
  JSON.stringify(
    withoutProjectionDraft(() => applyWorldEventWithPrincipalAuthority(before, event, collective)),
  );

/**
 * One event applied as `applyWorldEventWithPrincipalAuthority`, narrowed when E4 is in force and
 * the type is declared (inside an open commit draft, whose tables take the write-back).
 */
export function applyWorldEventPrecisely(
  projection: WorldProjection,
  event: WorldEvent,
  collective?: PrincipalCollectivePort,
): WorldProjection {
  // Only the declared types: a passive time event is narrowable inside a time step only (a sleep
  // a command starts also writes the activity reservations the time-step view leaves out).
  return precise.at(-1) === true && Object.hasOwn(RESIDENT_KEYED_EVENTS, event.type)
    ? new WorldEventBatch(projection, collective, undefined, { declaredOnly: true }).apply([event])
        .projection
    : applyWorldEventWithPrincipalAuthority(projection, event, collective);
}

/** `events.reduce(applyWorldEvent, projection)`, applied as one `WorldEventBatch`. */
export function applyWorldEvents(
  projection: WorldProjection,
  events: readonly WorldEvent[],
  collective?: PrincipalCollectivePort,
): WorldProjection {
  return new WorldEventBatch(projection, collective).apply(events).done();
}

/**
 * The projection as the decision about one resident's study in progress sees it: the tables study
 * events change hold only that resident's entries, so the decision's own trial applications copy
 * nothing of other residents. That decision reads nothing else of those tables, and nothing at all
 * for a resident who is not studying; the view is never applied to or kept.
 */
export function residentStudyView(projection: WorldProjection, actorId: string): WorldProjection {
  const active = projection.residentStudy?.process.activeByActor[actorId];
  return active === undefined
    ? projection
    : narrowProjection(projection, STUDY, { resident: [actorId], sessions: [active] });
}
