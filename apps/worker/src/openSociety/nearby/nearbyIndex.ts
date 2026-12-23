import { noticesReadableAt } from '../placeNotices/placeNoticesState';
import {
  goodsOnSaleHere,
  isResidentPresent,
  registerTableIndex,
  type WorldProjection,
} from '@aivilization/world';
import { residentActivityStage, STAGE_OF } from '../body/activityStage';
import type { OpenSocietyEffects, OpenSocietyState, ResidentRuntimeState } from '../types';
import {
  forgetPresenceIndex,
  isKnownPresenceIndex,
  knowPresenceIndex,
  updatedPresenceIndex,
} from './presenceIncremental';
import {
  compareNearbyPresence,
  IN_PERSON_VISIBLE_MS,
  type InPersonState,
  type InPersonStatement,
  type NearbyItem,
  type NearbyPerson,
  type NearbyPresenceIndex,
  type NearbyView,
} from './nearbyTypes';

/**
 * Stage 2 presence index (`resident-nearby-v1`). The index is a pure function of each resident's
 * committed `presence` record, and a look reads only the IDs at one place. The reducer
 * (`state.ts`) updates `presence` from committed movement facts at commit and replay time, so the
 * index never depends on a runtime hook and a rebuild reproduces it byte for byte.
 *
 * Evidence level: `脚本`.
 */

/** Rebuild the per-location index from the residents' own presence records. */
export function presenceIndexFromResidents(
  residents: Readonly<Record<string, ResidentRuntimeState>>,
): NearbyPresenceIndex {
  const grouped = new Map<string, { residentId: string; arrivedAt: number }[]>();
  for (const [residentId, resident] of Object.entries(residents)) {
    const presence = resident.presence;
    if (presence === undefined) continue;
    const list = grouped.get(presence.locationId);
    const entry = { residentId, arrivedAt: presence.arrivedAt };
    if (list === undefined) grouped.set(presence.locationId, [entry]);
    else list.push(entry);
  }
  const byLocation: Record<string, readonly string[]> = {};
  for (const [locationId, entries] of grouped)
    byLocation[locationId] = entries.sort(compareNearbyPresence).map((entry) => entry.residentId);
  return { version: 'resident-nearby-v1', byLocation };
}

/**
 * The stored index, or a fresh rebuild when an older/partial state has none. Normal commits keep
 * the stored index current; only pure-function callers build it on demand.
 */
function presenceIndexAfter(state: OpenSocietyState): NearbyPresenceIndex {
  return state.presenceIndex ?? presenceIndexFromResidents(state.residents);
}

type PresenceUpdate = {
  readonly residents: Readonly<Record<string, ResidentRuntimeState>>;
  readonly presenceIndex: NearbyPresenceIndex;
};

/**
 * Derive each affected resident's current stay from committed facts. The only inputs are the world
 * before the commit (the exact in-flight journey), the commit's own world events and their order,
 * and the resulting world; nothing reads wall time, iteration order or a runtime hook. Returns
 * `undefined` when the feature is off or nothing changed.
 */
/**
 * The arrival instant of every journey in flight before the commit that one of its own
 * `AgentLocationChanged` events can read: only those residents, so the cost follows the commit,
 * not the number of travellers in town. Read before the world events are applied, because the
 * commit's draft may then write the transit table in place.
 */
export function presenceTransitsBefore(
  before: OpenSocietyState,
  effects: OpenSocietyEffects,
): ReadonlyMap<string, number> | undefined {
  if (before.nearby === undefined) return undefined;
  const transits = before.world.transitByAgent;
  const arrives = new Map<string, number>();
  if (transits === undefined) return arrives;
  for (const event of effects.worldEvents ?? []) {
    if (event.type !== 'AgentLocationChanged') continue;
    const agentId = event.payload.agentId;
    if (arrives.has(agentId) || !Object.hasOwn(transits, agentId)) continue;
    arrives.set(agentId, transits[agentId]!.arrivesAt);
  }
  return arrives;
}

/**
 * The stays this commit's journeys and departures end, from arriving to setting off. Read, like the
 * transits, before the world events are applied.
 */
export function staysEnded(
  before: OpenSocietyState,
  effects: OpenSocietyEffects,
): readonly {
  readonly residentId: string;
  readonly locationId: string;
  readonly from: number;
  readonly to: number;
}[] {
  if (before.nearby === undefined) return [];
  const { transitByAgent, publicTransit } = before.world;
  const setOff = new Map<string, number>();
  const ended = new Map<string, { locationId: string; from: number; to: number }>();
  for (const event of effects.worldEvents ?? []) {
    if (event.type === 'AgentTravelStarted')
      setOff.set(event.payload.agentId, event.payload.departedAt);
    if (event.type !== 'AgentLocationChanged' && event.type !== 'ResidentOutworkDeparted') continue;
    const id = event.payload.agentId;
    const stay = before.residents[id]?.presence;
    if (stay === undefined || ended.has(id)) continue;
    const to =
      setOff.get(id) ??
      transitByAgent?.[id]?.departedAt ??
      publicTransit?.rides[id]?.departureAt ??
      event.occurredAt;
    if (to > stay.arrivedAt)
      ended.set(id, { locationId: stay.locationId, from: stay.arrivedAt, to });
  }
  return [...ended].map(([residentId, stay]) => ({ residentId, ...stay }));
}

export function derivePresenceAfter(input: {
  readonly before: OpenSocietyState;
  /** `presenceTransitsBefore(before, effects)`, read before the commit's world events applied. */
  readonly transits?: ReadonlyMap<string, number> | undefined;
  readonly world: WorldProjection;
  readonly residents: Readonly<Record<string, ResidentRuntimeState>>;
  readonly effects: OpenSocietyEffects;
  /** scale-engine-v3 E5: update the stored index from the changed residents (same bytes). */
  readonly incremental?: boolean;
  /**
   * scale-engine-v3: the table stays are written into (an overlay, or the commit's own view);
   * absent, a copy of `residents`.
   */
  readonly writable?: () => Record<string, ResidentRuntimeState>;
  /**
   * W5.F (scale-engine-v3 E5): the residents copies this commit made. A packet whose residents
   * table is one of them writes its stays in place; a copy it makes joins the set. Absent: every
   * packet copies.
   */
  readonly ownedCopies?: WeakSet<object>;
}): PresenceUpdate | undefined {
  const { before, world, residents, effects } = input;
  if (before.nearby === undefined) return undefined;
  // In-flight journeys at the start of the commit: an arrival event alone does not name its exact
  // arrival instant in a multi-step advance, but the transit record does.
  const travelArrives = new Map(input.transits ?? presenceTransitsBefore(before, effects));
  const arrivals = new Map<string, number>();
  const departed = new Set<string>();
  for (const event of effects.worldEvents ?? []) {
    switch (event.type) {
      case 'AgentTravelStarted':
        travelArrives.set(event.payload.agentId, event.payload.arrivesAt);
        break;
      case 'AgentLocationChanged': {
        const agentId = event.payload.agentId;
        arrivals.set(agentId, travelArrives.get(agentId) ?? event.occurredAt);
        travelArrives.delete(agentId);
        break;
      }
      case 'AgentDied':
      case 'AgentOwnershipDeparted':
      case 'ResidentOutworkDeparted':
      case 'ResidentOutworkHomeLeaveStarted':
      case 'ResidentOutworkReturnToWorkStarted':
        departed.add(event.payload.agentId);
        break;
      case 'AgentOwnershipArrived':
        arrivals.set(event.payload.agentId, world.clock.now);
        break;
      case 'ResidentOutworkReturned':
      case 'ResidentOutworkArrivedHome':
        arrivals.set(event.payload.agentId, event.payload.at);
        break;
      default:
        break;
    }
  }
  // Newcomers enter their first recorded location at the commit instant.
  for (const identity of effects.arrivals ?? []) arrivals.set(identity.id, world.clock.now);

  let next: Record<string, ResidentRuntimeState> | undefined;
  const current = (id: string): ResidentRuntimeState | undefined => next?.[id] ?? residents[id];
  // W5.F (scale-engine-v3 E5): the packets of one ordered commit (a time advance is one packet per
  // event) write stays into one copy of the residents table that this commit made, instead of a
  // copy per packet. The records it replaces are kept, so `before` still reads as it was.
  const owned = input.ownedCopies;
  const inPlace = owned !== undefined && input.writable === undefined && owned.has(residents);
  const replaced = new Map<string, ResidentRuntimeState | undefined>();
  const writable = (): Record<string, ResidentRuntimeState> => {
    if (next !== undefined) return next;
    if (input.writable !== undefined) return (next = input.writable());
    if (inPlace) return (next = residents as Record<string, ResidentRuntimeState>);
    next = { ...residents };
    owned?.add(next);
    return next;
  };
  const put = (id: string, value: ResidentRuntimeState): void => {
    const table = writable();
    if (inPlace && !replaced.has(id)) replaced.set(id, residents[id]);
    table[id] = value;
  };

  for (const id of departed) {
    const resident = current(id);
    if (resident?.presence === undefined) continue;
    const rest = { ...resident };
    delete rest.presence;
    put(id, rest);
  }
  for (const [id, arrivedAt] of arrivals) {
    const agent = world.agents[id];
    if (agent === undefined || agent.locationId === null) continue;
    const resident = current(id);
    if (resident === undefined) continue;
    const presence = resident.presence;
    if (presence?.locationId === agent.locationId && presence.arrivedAt === arrivedAt) continue;
    put(id, { ...resident, presence: { locationId: agent.locationId, arrivedAt } });
  }
  if (next === undefined) {
    // Nothing moved; keep the stored index unless a partial state never built one.
    if (before.presenceIndex !== undefined) {
      // E5: a stay changed by the commit's own records leaves the kept index behind its residents.
      if (
        input.incremental &&
        effects.residents?.some((r) => r.presence !== before.residents[r.actorId]?.presence)
      )
        forgetPresenceIndex(before.presenceIndex);
      return undefined;
    }
    return { residents, presenceIndex: presenceIndexFromResidents(residents) };
  }
  // Written in place: `before` reads the replaced records (only a known index, which reads no more
  // than the changed residents, may use that view; anything else rebuilds from `next`).
  const beforeResidents =
    inPlace && replaced.size > 0
      ? new Proxy(before.residents, {
          get: (table, key) =>
            typeof key === 'string' && replaced.has(key)
              ? replaced.get(key)
              : (table as Record<PropertyKey, unknown>)[key],
        })
      : before.residents;
  if (
    input.incremental &&
    before.presenceIndex !== undefined &&
    !effects.arrivals?.length &&
    (!inPlace || isKnownPresenceIndex(before.presenceIndex))
  ) {
    const changed = [
      ...(effects.residents ?? []).map((r) => r.actorId),
      ...departed,
      ...arrivals.keys(),
    ];
    const updated = updatedPresenceIndex({
      index: before.presenceIndex,
      before: beforeResidents,
      next,
      changed,
      verify: (index) =>
        JSON.stringify(index) === JSON.stringify(presenceIndexFromResidents(before.residents)),
    });
    if (updated !== undefined) {
      return { residents: next, presenceIndex: updated };
    }
  }
  const rebuilt = presenceIndexFromResidents(next);
  if (input.incremental) knowPresenceIndex(rebuilt, next);
  return { residents: next, presenceIndex: rebuilt };
}

/** Where somebody on the way is going, and when they get there; undefined when they are not. */
export function onTheWay(
  state: Pick<OpenSocietyState, 'world'>,
  residentId: string,
): { readonly to: string; readonly arrivesAt: number } | undefined {
  // A journey keeps the origin in `locationId` until the arrival event; its owner is not there.
  const { transitByAgent, publicTransit, clock } = state.world;
  const trip = transitByAgent?.[residentId];
  if (trip !== undefined) return { to: trip.toLocationId, arrivesAt: trip.arrivesAt };
  const ride = publicTransit?.rides[residentId];
  return ride !== undefined && ride.departureAt <= clock.now
    ? { to: ride.toStopId, arrivesAt: ride.arrivesAt }
    : undefined;
}

/** Whether the resident is physically standing at the place now (not walking, riding or gone). */
export function presentAtPlace(
  state: Pick<OpenSocietyState, 'world'>,
  residentId: string,
  locationId: string,
): boolean {
  return (
    state.world.agents[residentId]?.locationId === locationId &&
    onTheWay(state, residentId) === undefined
  );
}

/** A public document at the place: author-written text in a public space, never a private one. */
type DocumentTable = OpenSocietyState['information']['documents'];
type OfferTable = NonNullable<OpenSocietyState['world']['residentCommerce']>['offers'];
type StatementTable = InPersonState['statements'];
const documentsByPlace = registerTableIndex(
  new WeakMap<DocumentTable, ReadonlyMap<string, readonly DocumentTable[string][]>>(),
);
const offersByPlace = registerTableIndex(
  new WeakMap<OfferTable, ReadonlyMap<string, readonly OfferTable[string][]>>(),
);
const statementsByPlace = registerTableIndex(
  new WeakMap<StatementTable, ReadonlyMap<string, readonly StatementTable[string][]>>(),
);

function groupByPlace<T extends { readonly id: string }>(
  table: Readonly<Record<string, T>>,
  places: (entry: T) => readonly (string | undefined)[],
): ReadonlyMap<string, readonly T[]> {
  const grouped = new Map<string, T[]>();
  for (const entry of Object.values(table))
    for (const place of new Set(places(entry)))
      if (place !== undefined) {
        const list = grouped.get(place);
        if (list === undefined) grouped.set(place, [entry]);
        else list.push(entry);
      }
  return grouped;
}

function postsIn(table: DocumentTable): ReadonlyMap<string, readonly DocumentTable[string][]> {
  const cached = documentsByPlace.get(table);
  if (cached !== undefined) return cached;
  const grouped = groupByPlace(table, (document) => [document.relatedTo]);
  documentsByPlace.set(table, grouped);
  return grouped;
}

export function countersIn(table: OfferTable): ReadonlyMap<string, readonly OfferTable[string][]> {
  const cached = offersByPlace.get(table);
  if (cached !== undefined) return cached;
  const grouped = groupByPlace(table, (offer) => [offer.placeId]);
  offersByPlace.set(table, grouped);
  return grouped;
}

function statementsIn(
  table: StatementTable,
): ReadonlyMap<string, readonly StatementTable[string][]> {
  const cached = statementsByPlace.get(table);
  if (cached !== undefined) return cached;
  const grouped = groupByPlace(table, (statement) => [statement.locationId]);
  statementsByPlace.set(table, grouped);
  return grouped;
}

/** The notices hung at a place and the public posts attached to it, newest first. */
export function publicPostsAt(state: OpenSocietyState, locationId: string): NearbyItem[] {
  const posts: NearbyItem[] = noticesReadableAt(state.w2b?.families['placeNotices'] ?? {}, {
    placeId: locationId,
    readerPlaceId: locationId,
    at: state.world.clock.now,
  }).map((notice) => ({
    id: notice.noticeId,
    at: notice.postedAt,
    summary: `${notice.authorId} 的告示${notice.contactId === undefined ? '' : `（能照上面的联系方式找到人：talk(to_person="${notice.contactId}", text="<要说的话>")）`}：「${notice.body}」`,
  }));
  for (const document of postsIn(state.information.documents).get(locationId) ?? []) {
    if (document.deleted) continue;
    const space = state.information.spaces[document.spaceId];
    if (space === undefined || space.visibility !== 'public') continue;
    posts.push({
      id: document.id,
      at: document.createdAt,
      summary: document.title ?? document.content.slice(0, 240),
    });
  }
  return posts.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id, 'en'));
}

/** Counters and stalls at a place, newest first; public goods, price and seller only. */
export function countersAt(state: OpenSocietyState, locationId: string): NearbyItem[] {
  const counters: NearbyItem[] = [];
  const offers = state.world.residentCommerce?.offers;
  if (offers === undefined) return counters;
  for (const offer of countersIn(offers).get(locationId) ?? []) {
    if (!offer.active) continue;
    if (offer.counter !== true && goodsOnSaleHere(state.world, offer) < 1) continue;
    counters.push({
      id: offer.id,
      at: offer.at,
      summary: `${offer.sellerId} sells ${offer.commodity} at ${offer.unitPrice}`,
    });
  }
  return counters.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id, 'en'));
}

/** The latest still-visible statement each participant is part of at this place. */
function latestStatementsAt(
  state: OpenSocietyState,
  locationId: string,
  now: number,
): ReadonlyMap<string, InPersonStatement> {
  const latest = new Map<string, InPersonStatement>();
  const table = state.inPerson?.statements;
  if (table === undefined) return latest;
  for (const statement of statementsIn(table).get(locationId) ?? []) {
    if (statement.at > now || now - statement.at > IN_PERSON_VISIBLE_MS) continue;
    for (const participant of [statement.speakerId, ...statement.recipientIds]) {
      const previous = latest.get(participant);
      if (
        previous === undefined ||
        statement.at > previous.at ||
        (statement.at === previous.at && statement.id < previous.id)
      )
        latest.set(participant, statement);
    }
  }
  return latest;
}

/**
 * Residents physically at one place now, in the town's one arrival order (ties by ID). The
 * viewer is left out when `excludeResidentId` is given. A look caps this at `maxPeople`; the
 * speaker selection needs the complete list to decide whether everyone there fits.
 */
export function presentResidentIdsAt(
  state: OpenSocietyState,
  locationId: string,
  excludeResidentId?: string,
): readonly string[] {
  const index = presenceIndexAfter(state);
  return (index.byLocation[locationId] ?? [])
    .filter(
      (residentId) =>
        residentId !== excludeResidentId &&
        // W5 S5: someone away from or departed from this town is not here.
        isResidentPresent(state.world, residentId) &&
        presentAtPlace(state, residentId, locationId),
    )
    .flatMap((residentId) => {
      const presence = state.residents[residentId]?.presence;
      return presence === undefined || presence.locationId !== locationId
        ? []
        : [{ residentId, arrivedAt: presence.arrivedAt }];
    })
    .sort(compareNearbyPresence)
    .map((entry) => entry.residentId);
}

/**
 * People at one place, capped and in arrival order. `excludeResidentId` is used by a look so the
 * viewer is not listed among the people around them; the totals then count the same filtered set.
 * A place that does not exist is `undefined`; a known empty place is an empty view.
 */
export function nearbyAt(
  state: OpenSocietyState,
  locationId: string,
  excludeResidentId?: string,
): NearbyView | undefined {
  const policy = state.nearby;
  if (policy === undefined) return undefined;
  const now = state.world.clock.now;
  const candidates = presentResidentIdsAt(state, locationId, excludeResidentId).map(
    (residentId) => ({
      residentId,
      arrivedAt: state.residents[residentId]!.presence!.arrivedAt,
    }),
  );
  const presentIds = new Set(candidates.map((candidate) => candidate.residentId));

  const speaking = latestStatementsAt(state, locationId, now);
  const people: NearbyPerson[] = candidates.slice(0, policy.maxPeople).map((person) => {
    const statement = speaking.get(person.residentId);
    const others =
      statement === undefined
        ? []
        : (statement.speakerId === person.residentId
            ? statement.recipientIds
            : [statement.speakerId]
          ).filter(
            (other) =>
              other !== person.residentId && other !== excludeResidentId && presentIds.has(other),
          );
    return {
      residentId: person.residentId,
      arrivedAt: person.arrivedAt,
      activityStage: STAGE_OF(residentActivityStage(state, person.residentId).stage),
      ...(others.length === 0 ? {} : { speakingWith: others }),
    };
  });
  const posts = publicPostsAt(state, locationId);
  const counters = countersAt(state, locationId);
  return {
    locationId,
    people,
    totalPeople: candidates.length,
    counters: counters.slice(0, policy.maxCounters),
    totalCounters: counters.length,
    publicPosts: posts.slice(0, policy.maxPublicPosts),
    totalPublicPosts: posts.length,
  };
}

/**
 * The Wave 2 context entry point: the bounded public view of the place the resident is at now.
 * `undefined` when the feature is off, the resident has no recorded stay, or they are travelling.
 */
export function nearbyContext(state: OpenSocietyState, actorId: string): NearbyView | undefined {
  if (state.nearby === undefined) return undefined;
  if (state.world.transitByAgent?.[actorId] !== undefined) return undefined;
  const ride = state.world.publicTransit?.rides[actorId];
  if (ride !== undefined && ride.departureAt <= state.world.clock.now) return undefined;
  const presence = state.residents[actorId]?.presence;
  if (presence === undefined) return undefined;
  return nearbyAt(state, presence.locationId, actorId);
}
