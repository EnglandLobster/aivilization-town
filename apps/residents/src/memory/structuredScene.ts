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
import { associativeSliceOf } from './associativeRecall';

export type StructuredDossierMemory = {
  readonly self?: MemoryGraphCandidate;
  readonly todayJots: readonly MemoryGraphCandidate[];
  readonly personCards: readonly MemoryGraphCandidate[];
  readonly doors: readonly MemoryGraphCandidate[];
  readonly worries: readonly MemoryGraphCandidate[];
  readonly intentions: readonly MemoryGraphCandidate[];
  readonly life: readonly MemoryGraphCandidate[];
  /** Scene/related candidates (episodes, jots, doors, worries, facts) matched by this wake. */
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

function contextRecallTerms(context: Readonly<Record<string, unknown>>): string[] {
  const raw: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === 'string' && value.trim() !== '') raw.push(value);
  };
  add(context.wakeReason);
  add(context.previousHandoff);
  add(context.task);
  if (isObject(context.action)) add(JSON.stringify(context.action));
  for (const line of list(isObject(context.stakes) ? context.stakes.lines : undefined))
    add(line.text);
  for (const person of list(
    isObject(context.nearbyPeople) ? context.nearbyPeople.items : undefined,
  )) {
    add(person.name);
    add(person.id);
  }
  for (const message of list(isObject(context.inbox) ? context.inbox.items : undefined))
    add(message.preview);
  if (isObject(context.associativeRecall) && isObject(context.associativeRecall.scene)) {
    const concerns = context.associativeRecall.scene.concerns;
    if (Array.isArray(concerns)) for (const value of concerns) add(value);
  }
  const terms = new Set<string>();
  for (const text of raw) {
    for (const match of text.matchAll(/[\p{Script=Han}]{2,}/gu)) {
      const run = match[0];
      if (run.length <= 6) terms.add(run);
      for (let index = 0; index + 1 < run.length && terms.size < 60; index++)
        terms.add(run.slice(index, index + 2));
    }
  }
  return [...terms].slice(0, 60);
}

const DAY_MS = 86_400_000;

function dayStartOf(context: Readonly<Record<string, unknown>>, now: number): number {
  const clock = isObject(context.clock) ? context.clock : undefined;
  const dayLength =
    typeof clock?.dayLengthMs === 'number' && clock.dayLengthMs > 0 ? clock.dayLengthMs : DAY_MS;
  return Math.floor(now / dayLength) * dayLength;
}

/**
 * Collect one wake's structured memory from the graph. Empty/no-op graph gives empty lists, so
 * no optional memory surfaces; every item remains an authorised graph candidate.
 */
export function buildStructuredDossierMemory(input: {
  readonly graph: MemoryGraph | undefined;
  readonly snapshot: MemoryWakeSnapshot | undefined;
  readonly context: Readonly<Record<string, unknown>>;
  readonly now: number;
}): StructuredDossierMemory {
  const { graph, snapshot, context, now } = input;
  if (graph === undefined || snapshot === undefined) {
    return {
      todayJots: [],
      personCards: [],
      doors: [],
      worries: [],
      intentions: [],
      life: [],
      scene: [],
      candidates: [],
    };
  }
  const sceneCues = structuredSceneCues(context);
  const sceneResult = queryMemoryGraph(graph, {
    snapshot,
    lane: 'scene',
    scene: sceneCues,
    limit: 128,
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
  const todayJots = queryMemoryGraph(graph, {
    snapshot,
    lane: 'voluntary',
    sourceTypes: ['own-note'],
    fromMs: dayStartOf(context, now),
    limit: 8,
  });
  const terms = contextRecallTerms(context);
  const related =
    terms.length > 0
      ? queryMemoryGraph(graph, {
          snapshot,
          lane: 'voluntary',
          terms,
          limit: 24,
        })
      : undefined;
  const sceneMap = new Map<string, MemoryGraphCandidate>();
  for (const item of [...sceneResult.items, ...(related?.items ?? [])]) {
    // Keep only candidates the graph matched for this wake's scene/related query.
    const key = memorySourceKeyId(item.sourceKey);
    if (!sceneMap.has(key)) sceneMap.set(key, item);
  }
  const scene = [...sceneMap.values()];
  const consItems = consolidation.items;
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
  return {
    ...(self === undefined ? {} : { self }),
    todayJots: dedupe(todayJots.items),
    personCards: dedupe(consItems.filter((item) => item.recordKind === 'person-card')),
    doors: dedupe(consItems.filter((item) => item.recordKind === 'door')),
    worries: dedupe(consItems.filter((item) => item.recordKind === 'worry')),
    intentions: dedupe(intentions.items),
    life: dedupe(life.items),
    scene,
    candidates: dedupe([
      ...scene,
      ...consItems,
      ...intentions.items,
      ...life.items,
      ...todayJots.items,
    ]),
  };
}
