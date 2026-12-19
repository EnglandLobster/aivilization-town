/**
 * Memory architecture phase 1: the structured scene result handed to the new dossier renderer.
 *
 * Everything here is a `MemoryGraph.query` result (structured MemoryGraphCandidate records with
 * summary/provenance/entities/lookupBasis); the renderer never receives a WorkingMemory or any
 * raw diary collection. The builder only reads the bounded context cues and the private graph.
 */
import {
  queryMemoryGraph,
  type MemoryGraph,
  type MemoryGraphCandidate,
  type MemorySceneCues,
  type MemorySourceKey,
  type MemoryWakeSnapshot,
} from '@aivilization/memory';
import { personCardsOf } from '../residentAgentBrief';
import { associativeSliceOf } from './associativeRecall';

/** One person of this wake's scene, with what the graph holds about them. */
export type StructuredScenePerson = {
  readonly id: string;
  readonly name: string;
  /** Why they are in this wake's scene, in the town's order (woke-you, pending, unread, here). */
  readonly why: readonly string[];
  /** The resident's own card about them (sleep consolidation), when there is one. */
  readonly card?: MemoryGraphCandidate;
  /** The newest private fragments naming them (experience, note, heard, encounter). */
  readonly recent: readonly MemoryGraphCandidate[];
  /** How many authorised town records name them, for a one-line summary; never the records. */
  readonly townRecords: number;
};

export type StructuredDossierMemory = {
  readonly self?: MemoryGraphCandidate;
  readonly personCards: readonly MemoryGraphCandidate[];
  readonly intentions: readonly MemoryGraphCandidate[];
  readonly life: readonly MemoryGraphCandidate[];
  /** The people of this scene (at most three), each from one graph person query. */
  readonly people: readonly StructuredScenePerson[];
  /** Scene-lane candidates (episodes, notes, doors, worries) matched by this wake's cues. */
  readonly scene: readonly MemoryGraphCandidate[];
  /** All candidates in the structured result, for a caller that only needs one view. */
  readonly candidates: readonly MemoryGraphCandidate[];
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
const list = (value: unknown): readonly Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isObject) : [];

export function memorySourceKeyId(key: MemorySourceKey): string {
  return `${key.townId}|${key.residentId}|${key.sourceType}|${key.sourceId}|${key.fragmentPosition}`;
}

/** Bounded scene cues from the town slice, or the same structured context fields when absent. */
export function structuredSceneCues(context: Readonly<Record<string, unknown>>): MemorySceneCues {
  const slice = associativeSliceOf(context);
  if (slice !== undefined) {
    const scene = slice.scene;
    return {
      ...(scene.place === undefined ? {} : { place: scene.place }),
      ...(scene.people === undefined ? {} : { people: scene.people }),
      ...(scene.goods === undefined
        ? {}
        : {
            goods: scene.goods.map((goods) => ({
              ...(goods.category === undefined ? {} : { category: goods.category }),
              ...(goods.subcategory === undefined ? {} : { subcategory: goods.subcategory }),
              ...(goods.product === undefined ? {} : { product: goods.product }),
              ...(goods.experience === undefined ? {} : { experience: goods.experience }),
              ...(goods.place === undefined ? {} : { place: goods.place }),
            })),
          }),
      ...(scene.season === undefined ? {} : { season: scene.season }),
      ...(scene.festival === undefined ? {} : { festival: scene.festival }),
      ...(scene.weather === undefined ? {} : { weather: scene.weather }),
      ...(scene.date === undefined ? {} : { date: scene.date }),
      ...(scene.activity === undefined ? {} : { activity: scene.activity }),
      ...(scene.organization === undefined ? {} : { organization: scene.organization }),
      ...(scene.event === undefined ? {} : { event: scene.event }),
    };
  }
  const place = isObject(context.place) ? context.place : undefined;
  const people = [
    ...list(isObject(context.nearbyPeople) ? context.nearbyPeople.items : undefined),
  ].flatMap((person) => [str(person.name), str(person.id)].filter((x): x is string => !!x));
  const action = isObject(context.action) ? context.action : undefined;
  const travel = action !== undefined && isObject(action.travel) ? action.travel : undefined;
  const standing = isObject(context.standing) ? context.standing : undefined;
  const standingPlace =
    standing !== undefined && isObject(standing.place) ? standing.place : undefined;
  const placeId =
    str(place?.id) ??
    str(travel?.toLocationId) ??
    str(travel?.destinationId) ??
    str(standingPlace?.id) ??
    str(context.placeId);
  const placeName =
    str(place?.name) ??
    str(travel?.toLocationName) ??
    str(standingPlace?.name) ??
    str(context.placeName);
  const event = [str(context.wakeReason), str(context.task)]
    .filter((x): x is string => !!x)
    .join(' ');
  return {
    ...(placeId === undefined && placeName === undefined
      ? {}
      : {
          place: {
            ...(placeId === undefined ? {} : { id: placeId }),
            ...(placeName === undefined ? {} : { name: placeName }),
          },
        }),
    ...(people.length === 0 ? {} : { people: [...new Set(people)] }),
    ...(event === '' ? {} : { event }),
  };
}

/** Private fragment types a scene line may quote; town records stay in the facts column. */
const PERSONAL_SOURCE_TYPES = ['experience', 'own-note', 'heard', 'encounter', 'message'] as const;
/** Scene lane includes private fragments plus consolidated notes (`door`/`worry`), never raw town records. */
const SCENE_SOURCE_TYPES = [...PERSONAL_SOURCE_TYPES, 'consolidation'] as const;
const TOWN_RECORD_SOURCE_TYPES = ['authorized-world-fact', 'peer-fact'] as const;
const SCENE_PEOPLE = 3;
const WHY_ORDER = ['woke-you', 'pending-decision', 'unread-message', 'here'];

/** The people of this wake's scene by the town's person cards and who is here, in that order. */
function scenePeopleOf(
  context: Readonly<Record<string, unknown>>,
): { readonly id: string; readonly name: string; readonly why: readonly string[] }[] {
  const people = new Map<string, { id: string; name: string; why: string[] }>();
  const add = (id: unknown, name: unknown, why: string) => {
    if (typeof id !== 'string' || id === '') return;
    const entry = people.get(id) ?? {
      id,
      name: typeof name === 'string' && name !== '' ? name : id,
      why: [] as string[],
    };
    if (!entry.why.includes(why)) entry.why.push(why);
    people.set(id, entry);
  };
  for (const card of personCardsOf(context))
    for (const why of card.why) add(card.id, card.name, why);
  for (const person of list(isObject(context.nearbyPeople) ? context.nearbyPeople.items : []))
    add(person.id, person.name, 'here');
  const rank = (why: readonly string[]) =>
    Math.min(...why.map((entry) => (WHY_ORDER.includes(entry) ? WHY_ORDER.indexOf(entry) : 9)));
  return [...people.values()]
    .map((person, index) => ({ person, index }))
    .sort((a, b) => rank(a.person.why) - rank(b.person.why) || a.index - b.index)
    .map((entry) => entry.person);
}

const EMPTY_STRUCTURED: StructuredDossierMemory = {
  personCards: [],
  intentions: [],
  life: [],
  people: [],
  scene: [],
  candidates: [],
};

/**
 * Collect one wake's structured memory from the graph: the scene lane by this wake's cues, one
 * person query per scene person, the resident's own consolidated blocks, active intentions and
 * life nodes. No free-text keyword scan: what is not linked to this scene stays for `recall`. An
 * empty or absent graph gives empty lists, so no optional memory surfaces.
 */
export function buildStructuredDossierMemory(input: {
  readonly graph: MemoryGraph | undefined;
  readonly snapshot: MemoryWakeSnapshot | undefined;
  readonly context: Readonly<Record<string, unknown>>;
  readonly now: number;
}): StructuredDossierMemory {
  const { graph, snapshot, context } = input;
  if (graph === undefined || snapshot === undefined) return EMPTY_STRUCTURED;
  const sceneResult = queryMemoryGraph(graph, {
    snapshot,
    lane: 'scene',
    sourceTypes: SCENE_SOURCE_TYPES,
    scene: structuredSceneCues(context),
    limit: 32,
  });
  const consolidation = queryMemoryGraph(graph, {
    snapshot,
    lane: 'voluntary',
    sourceTypes: ['consolidation'],
    limit: 256,
  });
  const intentions = queryMemoryGraph(graph, {
    snapshot,
    lane: 'voluntary',
    sourceTypes: ['intention'],
    limit: 128,
  });
  const life = queryMemoryGraph(graph, {
    snapshot,
    lane: 'voluntary',
    sourceTypes: ['life-node'],
    limit: 16,
  });
  const consItems = consolidation.items;
  const personCards = consItems.filter((item) => item.recordKind === 'person-card');
  const people: StructuredScenePerson[] = scenePeopleOf(context)
    .slice(0, SCENE_PEOPLE)
    .map((person) => {
      const card = personCards.find(
        (item) =>
          (item.personCard?.id !== undefined && item.personCard.id === person.id) ||
          (item.personCard?.id === undefined && item.personCard?.name === person.name),
      );
      const recent = queryMemoryGraph(graph, {
        snapshot,
        lane: 'voluntary',
        person: person.id,
        sourceTypes: PERSONAL_SOURCE_TYPES,
        limit: 2,
      }).items;
      const records = queryMemoryGraph(graph, {
        snapshot,
        lane: 'voluntary',
        person: person.id,
        sourceTypes: TOWN_RECORD_SOURCE_TYPES,
        limit: 1,
      });
      return {
        ...person,
        ...(card === undefined ? {} : { card }),
        recent,
        townRecords: records.items.length + records.remaining,
      };
    });
  const dedupe = (items: readonly MemoryGraphCandidate[]) => {
    const seen = new Set<string>();
    return items.filter((item) => {
      const key = memorySourceKeyId(item.sourceKey);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  const self = consItems.find((item) => item.recordKind === 'self');
  const scene = dedupe(sceneResult.items);
  return {
    ...(self === undefined ? {} : { self }),
    personCards: dedupe(personCards),
    intentions: dedupe(intentions.items),
    life: dedupe(life.items),
    people,
    scene,
    candidates: dedupe([
      ...scene,
      ...people.flatMap((person) => [
        ...(person.card === undefined ? [] : [person.card]),
        ...person.recent,
      ]),
      ...consItems,
      ...intentions.items,
      ...life.items,
    ]),
  };
}
