import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  associativeHistoryOfTraces,
  associativeSceneSignature,
  associativeTraceOf,
  planAssociativeRecall,
  type AssociativeEntry,
  type AssociativeGoods,
  type AssociativePlan,
  type AssociativeScene,
  type AssociativeShownRecord,
} from '@aivilization/world';
import { ASSOCIATIVE_RECALL_VERSION } from '@aivilization/world';
import { townRoster } from './memoryLog';
import { recordVisibleAt, type Episode, type WorkingMemory } from './workingMemory';
import {
  associativeGoodsCatalogTerms,
  associativeGoodsMatches,
  associativeTextCues,
  associativeTextCueWords,
  type AssociativeGoodsCatalogEntry,
} from './associativeMetadata';

/**
 * Resident-side adapter for `resident-associative-recall-v1` (memory P1).
 *
 * The worker sends only the bounded associative slice when the feature is on: the perceived
 * scene (built from the existing perception attention/activity stage and `state.world.weather`),
 * season/festival from the existing calendar, and the folded encounter-recall fragments. This
 * module rebuilds the read-only multi-entry experience index from the resident's own memory log
 * (plus those encounters) per wake, asks the pure planner, returns the single optional line to
 * show in the wake tail, and appends one read-only trace record. It never writes back into the
 * memory log, never calls a model, and never touches the world's random streams.
 */

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

export type AssociativeRecallContextSlice = {
  readonly version: typeof ASSOCIATIVE_RECALL_VERSION;
  readonly variant: 'facts' | 'thought';
  readonly seed?: string | number;
  readonly scene: AssociativeScene;
  /** Town-definition goods taxonomy (only when the switch is on): category/subcategory names. */
  readonly goodsCatalog?: readonly AssociativeGoodsCatalogEntry[];
  readonly encounters?: readonly {
    readonly feature?: string;
    readonly values?: Readonly<Record<string, string | number>>;
  }[];
};

export type AssociativeWakeRecall = {
  readonly slice: AssociativeRecallContextSlice;
  readonly plan: AssociativePlan;
  readonly shown?: string;
  readonly trace: Record<string, unknown>;
};

export const ASSOCIATIVE_TRACE_FILE = 'associative-trace.jsonl';

const parsePlace = (
  value: unknown,
): string | { readonly id?: string; readonly name?: string } | undefined => {
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  if (!isObject(value)) return undefined;
  const id = str(value.id);
  const name = str(value.name);
  if (id === undefined && name === undefined) return undefined;
  return { ...(id === undefined ? {} : { id }), ...(name === undefined ? {} : { name }) };
};

const parseAttention = (value: unknown): AssociativeScene['attention'] => {
  if (!isObject(value)) return undefined;
  const items = Array.isArray(value.items)
    ? value.items.filter(isObject).map((item) => ({
        ...(typeof item.kind === 'string' ? { kind: item.kind } : {}),
        ...(typeof item.text === 'string' ? { text: item.text } : {}),
        ...(item.critical === true ? { critical: true as const } : {}),
      }))
    : undefined;
  const activityStage = str(value.activityStage);
  if (
    value.critical !== true &&
    value.busy !== true &&
    value.busy !== false &&
    activityStage === undefined &&
    items === undefined
  )
    return undefined;
  return {
    ...(value.critical === true ? { critical: true } : {}),
    ...(value.busy === true || value.busy === false ? { busy: value.busy } : {}),
    ...(activityStage === undefined ? {} : { activityStage }),
    ...(items === undefined ? {} : { items }),
  };
};

const parseGoods = (value: unknown): AssociativeGoods[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const out: AssociativeGoods[] = [];
  for (const raw of value) {
    if (!isObject(raw)) continue;
    const category = str(raw.category);
    const subcategory = str(raw.subcategory);
    const product = str(raw.product);
    const experience = str(raw.experience);
    const placeRaw = parsePlace(raw.place);
    const goodsPlace =
      typeof placeRaw === 'string'
        ? placeRaw
        : placeRaw === undefined
          ? undefined
          : (placeRaw.id ?? placeRaw.name);
    if (
      category === undefined &&
      subcategory === undefined &&
      product === undefined &&
      experience === undefined
    )
      continue;
    out.push({
      ...(category === undefined ? {} : { category }),
      ...(subcategory === undefined ? {} : { subcategory }),
      ...(product === undefined ? {} : { product }),
      ...(experience === undefined ? {} : { experience }),
      ...(goodsPlace === undefined ? {} : { place: goodsPlace }),
    });
  }
  return out.length === 0 ? undefined : out;
};

/** Parse the bounded context slice the worker sends only when the associative switch is on. */
export function associativeSliceOf(
  context: Readonly<Record<string, unknown>>,
): AssociativeRecallContextSlice | undefined {
  const raw = isObject(context.associativeRecall) ? context.associativeRecall : undefined;
  if (raw === undefined || raw.version !== ASSOCIATIVE_RECALL_VERSION) return undefined;
  if (!isObject(raw.scene)) return undefined;
  const sceneRaw = raw.scene;
  const at = num(sceneRaw.at);
  if (at === undefined) return undefined;
  const place = parsePlace(sceneRaw.place);
  const people = Array.isArray(sceneRaw.people)
    ? sceneRaw.people.filter((value): value is string => typeof value === 'string' && value !== '')
    : undefined;
  const attention = parseAttention(sceneRaw.attention);
  const activity = str(sceneRaw.activity);
  const weather = str(sceneRaw.weather);
  const season = str(sceneRaw.season);
  const festival = str(sceneRaw.festival);
  const date = str(sceneRaw.date);
  const organization = str(sceneRaw.organization);
  const event = str(sceneRaw.event);
  const emotion = str(sceneRaw.emotion);
  const turningPoint = sceneRaw.turningPoint === true;
  const concerns = Array.isArray(sceneRaw.concerns)
    ? sceneRaw.concerns.filter(
        (value): value is string => typeof value === 'string' && value !== '',
      )
    : undefined;
  const pendingRequests = num(sceneRaw.pendingRequests);
  const goods = parseGoods(sceneRaw.goods);
  const scene: AssociativeScene = {
    at,
    ...(place === undefined ? {} : { place }),
    ...(people === undefined ? {} : { people }),
    ...(goods === undefined ? {} : { goods }),
    ...(attention === undefined ? {} : { attention }),
    ...(activity === undefined ? {} : { activity }),
    ...(weather === undefined ? {} : { weather }),
    ...(season === undefined ? {} : { season }),
    ...(festival === undefined ? {} : { festival }),
    ...(date === undefined ? {} : { date }),
    ...(organization === undefined ? {} : { organization }),
    ...(event === undefined ? {} : { event }),
    ...(turningPoint ? { turningPoint } : {}),
    ...(emotion === undefined ? {} : { emotion }),
    ...(concerns === undefined ? {} : { concerns }),
    ...(pendingRequests === undefined ? {} : { pendingRequests }),
  };
  const variant = raw.variant === 'thought' ? 'thought' : 'facts';
  const seed = str(raw.seed) ?? num(raw.seed);
  const goodsCatalog = Array.isArray(raw.goodsCatalog)
    ? raw.goodsCatalog.filter(isObject).flatMap((item) => {
        const name = str(item.name);
        if (name === undefined) return [];
        const category = str(item.category);
        const subcategory = str(item.subcategory);
        return [
          {
            name,
            ...(category === undefined ? {} : { category }),
            ...(subcategory === undefined ? {} : { subcategory }),
          },
        ];
      })
    : undefined;
  const encounters = Array.isArray(raw.encounters)
    ? raw.encounters.filter(isObject).map((item) => ({
        ...(typeof item.feature === 'string' ? { feature: item.feature } : {}),
        ...(isObject(item.values)
          ? {
              values: Object.fromEntries(
                Object.entries(item.values).filter(
                  (entry): entry is [string, string | number] =>
                    typeof entry[1] === 'string' || typeof entry[1] === 'number',
                ),
              ),
            }
          : {}),
      }))
    : undefined;
  return {
    version: ASSOCIATIVE_RECALL_VERSION,
    variant,
    ...(seed === undefined ? {} : { seed }),
    scene,
    ...(goodsCatalog === undefined || goodsCatalog.length === 0 ? {} : { goodsCatalog }),
    ...(encounters === undefined ? {} : { encounters }),
  };
}

/**
 * Metadata terms for the gated extended `recall`: season/festival/weather/activity aliases and
 * goods category/subcategory taxonomy derived from the same slice the associative planner reads.
 * Returns an empty array when the slice is absent, so old recall paths add no bytes.
 */
export function associativeRecallMetadataTerms(
  text: string,
  context: Readonly<Record<string, unknown>>,
): readonly string[] {
  const slice = associativeSliceOf(context);
  if (slice === undefined) return [];
  const cues = associativeTextCues(text);
  const catalog: AssociativeGoodsCatalogEntry[] = [
    ...(slice.goodsCatalog ?? []),
    ...(slice.scene.goods ?? []).flatMap((goods) => {
      const name = goods.product ?? goods.experience;
      if (name === undefined) return [];
      return [
        {
          name,
          ...(goods.category === undefined ? {} : { category: goods.category }),
          ...(goods.subcategory === undefined ? {} : { subcategory: goods.subcategory }),
        },
      ];
    }),
  ];
  const matches = associativeGoodsMatches(text, catalog);
  const sceneGoodsTerms = (slice.scene.goods ?? []).flatMap((goods) => {
    const values = [goods.product, goods.category, goods.subcategory, goods.experience].filter(
      (value): value is string => value !== undefined && value !== '' && text.includes(value),
    );
    return values;
  });
  return [
    ...new Set([
      ...associativeTextCueWords(cues),
      ...associativeGoodsCatalogTerms(matches),
      ...sceneGoodsTerms,
    ]),
  ];
}

const episodeText = (episode: Episode): string => {
  const text = episode.text.trim();
  if (text !== '') return text;
  const acts = episode.acts.join('；').trim();
  return acts === '' ? '' : acts;
};

const cuesOfText = associativeTextCues;

function entriesFromMemory(
  memory: WorkingMemory,
  context: Readonly<Record<string, unknown>>,
  scene: AssociativeScene,
  now: number,
  roster: ReadonlyMap<string, string>,
  encounters: AssociativeRecallContextSlice['encounters'],
  goodsCatalog: AssociativeRecallContextSlice['goodsCatalog'],
): AssociativeEntry[] {
  const entries: AssociativeEntry[] = [];
  const scenePlace = parsePlace(scene.place);
  const scenePlaceId = typeof scenePlace === 'object' ? scenePlace.id : undefined;
  const scenePlaceName =
    typeof scenePlace === 'object'
      ? scenePlace.name
      : typeof scenePlace === 'string'
        ? scenePlace
        : undefined;
  const placeFor = (raw: string | undefined) => {
    if (raw === undefined) return undefined;
    if (
      scenePlace !== undefined &&
      (raw === scenePlaceId || raw === scenePlaceName || raw === scenePlace)
    )
      return scenePlace;
    return raw;
  };
  const placesFor = (
    places: readonly string[] | undefined,
    fallback?: string,
  ): { place?: string | { id?: string; name?: string }; places?: string[] } => {
    const all = [...new Set([...(places ?? []), ...(fallback === undefined ? [] : [fallback])])];
    if (all.length === 0) return {};
    const primary = placeFor(all[0]);
    return {
      ...(primary === undefined ? {} : { place: primary }),
      ...(all.length > 1 ? { places: all.slice(1) } : {}),
    };
  };
  const sceneGoods = scene.goods ?? [];
  const catalog = goodsCatalog ?? [];
  const goodsFor = (
    text: string,
    entryPlace: string | { readonly id?: string; readonly name?: string } | undefined,
  ): { readonly goods?: readonly AssociativeGoods[] } => {
    if (sceneGoods.length === 0 && catalog.length === 0) return {};
    const entryPlaceKey =
      typeof entryPlace === 'string' ? entryPlace : (entryPlace?.id ?? entryPlace?.name);
    const byKey = new Map<string, AssociativeGoods>();
    const add = (goods: AssociativeGoods) => {
      const key = [
        goods.category ?? '',
        goods.subcategory ?? '',
        goods.product ?? '',
        goods.experience ?? '',
      ].join('|');
      const existing = byKey.get(key);
      if (existing === undefined) {
        byKey.set(key, {
          ...goods,
          ...(entryPlaceKey === undefined ? {} : { place: entryPlaceKey }),
        });
      } else if (existing.category === undefined && goods.category !== undefined) {
        byKey.set(key, {
          ...existing,
          category: goods.category,
          ...(existing.subcategory === undefined && goods.subcategory !== undefined
            ? { subcategory: goods.subcategory }
            : {}),
        });
      }
    };
    // Goods named in the resident's own text get taxonomy from the town's goods catalog even
    // when this wake is elsewhere; the entry keeps the place where that experience happened.
    for (const match of associativeGoodsMatches(text, catalog)) {
      if (match.product === undefined) continue;
      add({
        ...(match.category === undefined ? {} : { category: match.category }),
        ...(match.subcategory === undefined ? {} : { subcategory: match.subcategory }),
        product: match.product,
      });
    }
    // The scene's own offering supplies one particular experience (or a product outside the
    // catalog) when the old text names it.
    for (const goods of sceneGoods) {
      for (const key of ['product', 'category', 'subcategory', 'experience'] as const) {
        const value = goods[key];
        if (value !== undefined && value !== '' && text.includes(value)) {
          add({
            ...(goods.category === undefined ? {} : { category: goods.category }),
            ...(goods.subcategory === undefined ? {} : { subcategory: goods.subcategory }),
            ...(goods.product === undefined ? {} : { product: goods.product }),
            ...(goods.experience === undefined ? {} : { experience: goods.experience }),
          });
          break;
        }
      }
    }
    return byKey.size === 0 ? {} : { goods: [...byKey.values()] };
  };
  for (const episode of memory.episodes) {
    if (!recordVisibleAt(episode, now)) continue;
    if (episode.supersededBy !== undefined) continue;
    const text = episodeText(episode);
    if (text === '') continue;
    const people = episode.people.filter((id) => id !== '');
    const place = placesFor(episode.places);
    const acts = episode.acts.join(' ');
    const cueText = `${text} ${acts}`;
    const cues = cuesOfText(cueText);
    const goods = goodsFor(cueText, place.place);
    entries.push({
      id: `E${episode.seq}`,
      at: episode.at,
      ...(episode.atLabel === undefined ? {} : { atLabel: episode.atLabel }),
      learnedAt: episode.learnedAt ?? episode.at,
      ...(episode.revisedAt === undefined ? {} : { correctedAt: episode.revisedAt }),
      text,
      ...(people.length === 0 ? {} : { people }),
      ...place,
      ...(cues.season === undefined ? {} : { season: cues.season }),
      ...(cues.festival === undefined ? {} : { festival: cues.festival }),
      ...(cues.weather === undefined ? {} : { weather: cues.weather }),
      ...(cues.activity === undefined ? {} : { activity: cues.activity }),
      ...goods,
      ...(episode.turningPoint === true ? { turningPoint: true } : {}),
      source: 'episode',
      evidenceId: `E${episode.seq}`,
    });
  }
  for (const jot of memory.jots) {
    if (!recordVisibleAt(jot, now)) continue;
    if (jot.supersededBy !== undefined) continue;
    const text = jot.text.trim();
    if (text === '') continue;
    const people = [...(jot.people ?? [])];
    if (jot.about?.kind === 'person') {
      if (jot.about.id !== undefined) people.push(jot.about.id);
      else if (jot.about.name !== undefined && jot.about.name !== '') people.push(jot.about.name);
    }
    const allPlaces = [...(jot.places ?? [])];
    if (jot.about?.kind === 'place') {
      if (jot.about.id !== undefined) allPlaces.push(jot.about.id);
      else if (jot.about.name !== undefined && jot.about.name !== '')
        allPlaces.push(jot.about.name);
    }
    const place = placesFor(allPlaces, jot.about?.kind === 'place' ? jot.about.id : undefined);
    const cueText = `${text} ${jot.when ?? ''} ${jot.nature ?? ''}`;
    const cues = cuesOfText(cueText);
    const goods = goodsFor(cueText, place.place);
    entries.push({
      id: `J${jot.seq}`,
      at: jot.at,
      ...(jot.atLabel === undefined ? {} : { atLabel: jot.atLabel }),
      learnedAt: jot.learnedAt ?? jot.at,
      ...(jot.revisedAt === undefined ? {} : { correctedAt: jot.revisedAt }),
      text,
      ...(people.length === 0 ? {} : { people: [...new Set(people)] }),
      ...place,
      ...(cues.season === undefined ? {} : { season: cues.season }),
      ...(cues.festival === undefined ? {} : { festival: cues.festival }),
      ...(cues.weather === undefined ? {} : { weather: cues.weather }),
      ...(cues.activity === undefined ? {} : { activity: cues.activity }),
      ...goods,
      ...(jot.turningPoint === true ? { turningPoint: true } : {}),
      source: 'jot',
      evidenceId: `J${jot.seq}`,
    });
  }
  // encounter-recall-v1 folded as a "person" entry: same index, same habituation and cross-wake
  // suppression as every other family. It is a town-recorded meeting count, not a new memory.
  for (const fragment of encounters ?? []) {
    const otherId = str(fragment.values?.otherId);
    if (otherId === undefined) continue;
    const metCount = num(fragment.values?.metCount);
    const lastSeenAt = num(fragment.values?.lastSeenAt);
    if (lastSeenAt === undefined) continue;
    const lastPlaceId = str(fragment.values?.lastPlaceId);
    const name = roster.get(otherId) ?? otherId;
    const text = `近来碰见过 ${name} ${metCount ?? 0} 次${lastPlaceId === undefined ? '' : `，最近在 ${lastPlaceId}`}`;
    entries.push({
      id: `encounter:${otherId}`,
      at: lastSeenAt,
      ...(lastSeenAt <= now ? { learnedAt: lastSeenAt } : {}),
      text,
      people: [otherId],
      ...(lastPlaceId === undefined ? {} : { place: placeFor(lastPlaceId) ?? lastPlaceId }),
      source: 'encounter-recall-v1',
      evidenceId: `encounter:${otherId}`,
    });
  }
  // Committed events this resident may see (the existing life-spine projection): pointers only,
  // each one remains its own experience; nothing is merged into a fabricated narrative.
  const spine = Array.isArray(context.lifeSpine) ? context.lifeSpine.filter(isObject) : [];
  for (const milestone of spine) {
    const seq = num(milestone.seq);
    const occurredAt = num(milestone.occurredAt);
    const text = str(milestone.text);
    const eventId = str(milestone.eventId);
    if (seq === undefined || occurredAt === undefined || text === undefined) continue;
    const invalidatedAt = num(milestone.invalidatedAt);
    const learnedAt = num(milestone.learnedAt);
    const peers = Array.isArray(milestone.peerIds)
      ? milestone.peerIds.filter(
          (value): value is string => typeof value === 'string' && value !== '',
        )
      : [];
    const cues = cuesOfText(text);
    const goods = goodsFor(text, undefined);
    entries.push({
      id: `L${seq}`,
      at: occurredAt,
      ...(learnedAt === undefined ? {} : { learnedAt }),
      ...(invalidatedAt === undefined ? {} : { correctedAt: invalidatedAt }),
      text,
      ...(peers.length === 0 ? {} : { people: peers }),
      ...(cues.season === undefined ? {} : { season: cues.season }),
      ...(cues.festival === undefined ? {} : { festival: cues.festival }),
      ...(cues.weather === undefined ? {} : { weather: cues.weather }),
      ...(cues.activity === undefined ? {} : { activity: cues.activity }),
      ...goods,
      source: 'lifeSpine',
      evidenceId: eventId ?? `L${seq}`,
    });
  }
  return entries;
}

function concernsOf(context: Readonly<Record<string, unknown>>, memory: WorkingMemory): string[] {
  const out: string[] = [];
  for (const intention of memory.intentions ?? [])
    if (intention.status === 'active' && intention.text.trim() !== '') out.push(intention.text);
  const notebook = isObject(context.notebook) ? context.notebook : undefined;
  const goals =
    notebook !== undefined && isObject(notebook.goals) ? notebook.goals.items : undefined;
  if (Array.isArray(goals))
    for (const goal of goals.filter(isObject)) {
      const statement = str(goal.statement);
      if (statement !== undefined) out.push(statement);
    }
  return [...new Set(out)];
}

function tracePath(directory: string): string {
  return join(directory, ASSOCIATIVE_TRACE_FILE);
}

export function readAssociativeTraces(directory: string): readonly Record<string, unknown>[] {
  const path = tracePath(directory);
  if (!existsSync(path)) return [];
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return [];
  }
  const out: Record<string, unknown>[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const value: unknown = JSON.parse(line);
      if (isObject(value)) out.push(value);
    } catch {
      // A torn last line from a crash is skipped, like the memory log.
    }
  }
  return out;
}

export function appendAssociativeTrace(
  directory: string,
  trace: Readonly<Record<string, unknown>>,
): void {
  mkdirSync(directory, { recursive: true });
  appendFileSync(tracePath(directory), `${JSON.stringify(trace)}\n`, { mode: 0o600 });
}

export function associativeHistory(directory: string): AssociativeShownRecord[] {
  return associativeHistoryOfTraces(readAssociativeTraces(directory));
}

export type PlanWakeInput = {
  readonly context: Readonly<Record<string, unknown>>;
  readonly memory: WorkingMemory;
  readonly actorId: string;
  readonly turnId: string;
  /** Resident directory for the read-only trace (or absent for a dry run). */
  readonly directory?: string;
  readonly writeTrace?: boolean;
  /** Override the seed (tests/future on-off same-seed comparison). */
  readonly seed?: string | number;
  /** Read-only prior traces from an in-memory replay (offline recomputation, no directory writes). */
  readonly priorTraces?: readonly Readonly<Record<string, unknown>>[];
};

/** Plan one natural wake's associative recall, returning the optional line and writing one trace. */
export function planAssociativeRecallForWake(
  input: PlanWakeInput,
): AssociativeWakeRecall | undefined {
  const slice = associativeSliceOf(input.context);
  if (slice === undefined) return undefined;
  const traces =
    input.priorTraces !== undefined
      ? input.priorTraces
      : input.directory === undefined
        ? []
        : readAssociativeTraces(input.directory);
  const history = associativeHistoryOfTraces(traces);
  const lastTrace = traces[traces.length - 1];
  const roster = townRoster(input.context);
  const entries = entriesFromMemory(
    input.memory,
    input.context,
    slice.scene,
    slice.scene.at,
    roster,
    slice.encounters,
    slice.goodsCatalog,
  );
  const concerns = [...(slice.scene.concerns ?? []), ...concernsOf(input.context, input.memory)];
  const effectiveSeed = input.seed ?? slice.seed ?? 'associative-recall-v1';
  const sceneSignature = associativeSceneSignature(slice.scene);
  const lastSignature =
    typeof lastTrace?.sceneSignature === 'string' ? lastTrace.sceneSignature : undefined;
  const sceneChanged = lastSignature === undefined || lastSignature !== sceneSignature;
  const stage = slice.scene.attention?.activityStage ?? slice.scene.activity;
  // Existing idle / rest / pre-sleep windows only; walking/riding are looser attention but not a
  // trigger by themselves. Do not repeat a free-window recall on two consecutive unchanged wakes.
  const freeStage = stage === 'idle' || stage === 'sleeping';
  const lastWasBlank = lastTrace === undefined || lastTrace.depth === 'L0';
  const freeWindow = freeStage && lastWasBlank;
  const plan = planAssociativeRecall({
    scene: slice.scene,
    entries,
    shownHistory: history,
    concerns: [...new Set(concerns)],
    policy: { crossWakeWindow: 8, maxCandidates: 64, maxHops: 2 },
    seed: effectiveSeed,
    actorId: input.actorId,
    turnId: input.turnId,
    variant: slice.variant,
    sceneChanged,
    freeWindow,
  });
  const shown =
    plan.depth === 'L2' ? plan.shownText : plan.depth === 'L1' ? plan.familiarity?.text : undefined;
  const trace = {
    turnId: input.turnId,
    at: slice.scene.at,
    sceneSignature,
    sceneChanged,
    freeWindow,
    ...associativeTraceOf(plan),
    ...(shown === undefined ? {} : { shown }),
  };
  if (input.writeTrace !== false && input.directory !== undefined)
    appendAssociativeTrace(input.directory, trace);
  return {
    slice,
    plan,
    ...(shown === undefined ? {} : { shown }),
    trace,
  };
}

/** Add only the shown line to a context copy for rendering (never mutates the original). */
export function withAssociativeShown(
  context: Readonly<Record<string, unknown>>,
  recall: AssociativeWakeRecall | undefined,
): Readonly<Record<string, unknown>> {
  if (recall?.shown === undefined) return context;
  const raw = isObject(context.associativeRecall) ? context.associativeRecall : undefined;
  if (raw === undefined) return context;
  return { ...context, associativeRecall: { ...raw, shown: recall.shown } };
}
