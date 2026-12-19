import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  queryMemoryGraph,
  type MemoryGraph,
  type MemoryGraphCandidate,
  type MemoryLookupBasis,
  type MemoryProvenanceGrade,
  type MemorySceneCues,
  type MemorySourceNature,
  type MemoryWakeSnapshot,
} from '@aivilization/memory';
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
import { replaceFileDurably } from '../durableFile';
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
  /**
   * Present only in a split graph town (`resident-experience-graph` on): the planner keeps its
   * compact activation state with the resident's wake record and never reads the read-only
   * diagnostics trace. Omitted for the legacy switch, keeping old slice/context bytes identical.
   */
  readonly experienceGraph?: true;
  /**
   * Present only in a split graph-only town (`resident-experience-graph` on,
   * `resident-spontaneous-recall` off). Omitted for the legacy switch and graph+spontaneous so
   * old slice/context bytes stay identical; absent means spontaneous surfacing is allowed.
   */
  readonly spontaneousRecall?: false;
};

/**
 * Typed integration slot for Lane A's four-column brief renderer (`residentBrief.ts`).
 * When `residentBrief.ts` lands, it renders `【脑子里闪过】` exclusively from this slot
 * (omitting the column whenever `spontaneousRecallBriefSlotOf` returns `undefined`).
 */
export type SpontaneousRecallBriefSlot = {
  readonly depth: 'L1' | 'L2';
  readonly suppressionReason: string;
  readonly variant: 'facts' | 'thought';
  readonly text: string;
  readonly entryId?: string;
  readonly evidenceId?: string;
  readonly provenance?: MemoryProvenanceGrade;
  readonly nature?: MemorySourceNature;
  readonly lookupBasis?: MemoryLookupBasis;
};

export type AssociativeWakeRecall = {
  readonly slice: AssociativeRecallContextSlice;
  readonly plan: AssociativePlan;
  readonly shown?: string;
  readonly trace: Record<string, unknown>;
  /** Split-strategy activation state to save with the resident's existing wake record. */
  readonly state?: AssociativeRecallState;
  /** Source metadata of the selected graph candidate (split strategy only, never used for selection). */
  readonly selectedSource?: {
    readonly provenance?: MemoryProvenanceGrade;
    readonly nature?: MemorySourceNature;
    readonly lookupBasis?: MemoryLookupBasis;
  };
};

/** Build the typed four-column brief slot from one wake's recall result, or `undefined` when silent. */
export function spontaneousRecallBriefSlotOf(
  recall: AssociativeWakeRecall | undefined,
): SpontaneousRecallBriefSlot | undefined {
  if (recall === undefined || recall.shown === undefined || recall.plan.depth === 'L0')
    return undefined;
  if (recall.plan.depth !== 'L1' && recall.plan.depth !== 'L2') return undefined;
  return {
    depth: recall.plan.depth,
    suppressionReason: recall.plan.suppressionReason,
    variant: recall.plan.variant,
    text: recall.shown,
    ...(recall.plan.entryId === undefined ? {} : { entryId: recall.plan.entryId }),
    ...(recall.plan.evidenceId === undefined ? {} : { evidenceId: recall.plan.evidenceId }),
    ...(recall.selectedSource?.provenance === undefined
      ? {}
      : { provenance: recall.selectedSource.provenance }),
    ...(recall.selectedSource?.nature === undefined
      ? {}
      : { nature: recall.selectedSource.nature }),
    ...(recall.selectedSource?.lookupBasis === undefined
      ? {}
      : { lookupBasis: recall.selectedSource.lookupBasis }),
  };
}

export const ASSOCIATIVE_TRACE_FILE = 'associative-trace.jsonl';
/** Compact activation state for the bounded dossier driver, which has no conversation record. */
export const ASSOCIATIVE_RECALL_STATE_FILE = 'associative-recall-state.json';

/** Bounded activation state saved only for the split graph+spontaneous strategy. */
export const ASSOCIATIVE_RECALL_STATE_VERSION = 'resident-associative-recall-state-v1' as const;
export const ASSOCIATIVE_RECALL_STATE_RECENT_WAKES = 8;

export type AssociativeRecallState = {
  readonly version: typeof ASSOCIATIVE_RECALL_STATE_VERSION;
  readonly lastSceneSignature: string;
  readonly lastDepth: 'L0' | 'L1' | 'L2' | 'L3';
  /** Last few wakes' activation records (bounded to the cross-wake window). */
  readonly recent: readonly AssociativeShownRecord[];
  /** Places whose familiarity line was already shown, so the first recognition stays unique. */
  readonly familiarPlaces: readonly string[];
};

export function parseAssociativeRecallState(value: unknown): AssociativeRecallState | undefined {
  if (!isObject(value) || value.version !== ASSOCIATIVE_RECALL_STATE_VERSION) return undefined;
  const lastSceneSignature = str(value.lastSceneSignature);
  const lastDepth = value.lastDepth;
  if (
    lastSceneSignature === undefined ||
    (lastDepth !== 'L0' && lastDepth !== 'L1' && lastDepth !== 'L2' && lastDepth !== 'L3')
  )
    return undefined;
  const recent: AssociativeShownRecord[] = [];
  if (Array.isArray(value.recent)) {
    for (const item of value.recent.filter(isObject)) {
      const depth = item.depth;
      if (depth !== 'L0' && depth !== 'L1' && depth !== 'L2' && depth !== 'L3') continue;
      const turnId = str(item.turnId);
      const at = num(item.at);
      const entryId = str(item.entryId);
      const evidenceId = str(item.evidenceId);
      const cueSignature = str(item.cueSignature);
      const family = str(item.family);
      const place = str(item.place);
      recent.push({
        ...(turnId === undefined ? {} : { turnId }),
        ...(at === undefined ? {} : { at }),
        depth,
        ...(entryId === undefined ? {} : { entryId }),
        ...(evidenceId === undefined ? {} : { evidenceId }),
        ...(cueSignature === undefined ? {} : { cueSignature }),
        ...(family === undefined ? {} : { family }),
        ...(place === undefined ? {} : { place }),
      });
    }
  }
  const familiarPlaces = Array.isArray(value.familiarPlaces)
    ? value.familiarPlaces.filter(
        (item): item is string => typeof item === 'string' && item.trim() !== '',
      )
    : [];
  return {
    version: ASSOCIATIVE_RECALL_STATE_VERSION,
    lastSceneSignature,
    lastDepth,
    recent: recent.slice(-ASSOCIATIVE_RECALL_STATE_RECENT_WAKES),
    familiarPlaces,
  };
}

export function readAssociativeRecallState(directory: string): AssociativeRecallState | undefined {
  const path = join(directory, ASSOCIATIVE_RECALL_STATE_FILE);
  if (!existsSync(path)) return undefined;
  try {
    return parseAssociativeRecallState(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return undefined;
  }
}

export function saveAssociativeRecallState(directory: string, state: AssociativeRecallState): void {
  mkdirSync(directory, { recursive: true });
  replaceFileDurably(join(directory, ASSOCIATIVE_RECALL_STATE_FILE), JSON.stringify(state));
}

export function clearAssociativeRecallState(directory: string): void {
  rmSync(join(directory, ASSOCIATIVE_RECALL_STATE_FILE), { force: true });
}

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
    ...(raw.experienceGraph === true ? { experienceGraph: true as const } : {}),
    ...(raw.spontaneousRecall === false ? { spontaneousRecall: false as const } : {}),
  };
}

/**
 * The two split switches as seen by the resident driver from the wake context: the graph switch
 * enables the extended active `recall` fields (L3) and prompt/tool extension; the spontaneous
 * switch only allows L1/L2 natural-wake surfacing. The legacy switch sends a slice without the
 * `experienceGraph`/`spontaneousRecall` fields, so it keeps both on and its old trace-backed
 * activation behavior; split slices carry `experienceGraph: true`.
 */
export function associativeRecallModeOf(context: Readonly<Record<string, unknown>>): {
  readonly graph: boolean;
  readonly spontaneous: boolean;
  readonly strategy: 'legacy' | 'split' | 'off';
} {
  const slice = associativeSliceOf(context);
  return {
    graph: slice !== undefined,
    spontaneous: slice !== undefined && slice.spontaneousRecall !== false,
    strategy: slice === undefined ? 'off' : slice.experienceGraph === true ? 'split' : 'legacy',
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

function memorySceneCues(scene: AssociativeScene): MemorySceneCues {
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
    ...(scene.attention === undefined
      ? {}
      : {
          attention: {
            ...(scene.attention.critical === true ? { critical: true } : {}),
            ...(scene.attention.busy === undefined ? {} : { busy: scene.attention.busy }),
          },
        }),
  };
}

function scenePlaceFor(
  entryPlace: MemoryGraphCandidate['entities'],
  scene: AssociativeScene,
): string | { readonly id?: string; readonly name?: string } | undefined {
  const placeEntity = entryPlace?.find((entity) => entity.kind === 'place');
  if (placeEntity === undefined) return undefined;
  const rawId = placeEntity.id?.replace(/^place:/u, '');
  const rawName = placeEntity.name;
  const scenePlace = parsePlace(scene.place);
  const sceneId = typeof scenePlace === 'object' ? scenePlace.id : undefined;
  const sceneName = typeof scenePlace === 'object' ? scenePlace.name : scenePlace;
  if (
    scenePlace !== undefined &&
    ((rawId !== undefined &&
      rawId !== '' &&
      (rawId === sceneId || rawId === sceneName || rawId === scenePlace)) ||
      (rawName !== undefined &&
        rawName !== '' &&
        (rawName === sceneId || rawName === sceneName || rawName === scenePlace)))
  )
    return scenePlace;
  if (rawId !== undefined && rawId !== '')
    return rawName !== undefined && rawName !== '' ? { id: rawId, name: rawName } : rawId;
  return rawName !== undefined && rawName !== '' ? rawName : undefined;
}

const SPONTANEOUS_RECORD_KINDS = new Set(['episode', 'jot', 'life-node']);

function isSpontaneousGraphCandidate(candidate: MemoryGraphCandidate): boolean {
  const kind = candidate.recordKind ?? candidate.sourceKey.sourceType;
  if (
    SPONTANEOUS_RECORD_KINDS.has(kind) ||
    SPONTANEOUS_RECORD_KINDS.has(candidate.sourceKey.sourceType)
  )
    return true;
  if (kind === 'authorized-fact' || candidate.sourceKey.sourceType === 'authorized-world-fact') {
    return (
      candidate.lookupBasis.kind === 'authorized-fact-detail' &&
      candidate.lookupBasis.recordKind === 'encounter'
    );
  }
  return false;
}

type GraphEntriesBundle = {
  readonly entries: AssociativeEntry[];
  readonly metadataByEntryId: Map<
    string,
    {
      readonly provenance?: MemoryProvenanceGrade;
      readonly nature?: MemorySourceNature;
      readonly lookupBasis?: MemoryLookupBasis;
    }
  >;
};

/** Split strategy: graph candidates only. Never scans WorkingMemory or the raw diary. */
function entriesFromGraph(
  graph: MemoryGraph | undefined,
  snapshot: MemoryWakeSnapshot | undefined,
  scene: AssociativeScene,
  goodsCatalog: AssociativeRecallContextSlice['goodsCatalog'],
): GraphEntriesBundle {
  const metadataByEntryId = new Map<
    string,
    {
      readonly provenance?: MemoryProvenanceGrade;
      readonly nature?: MemorySourceNature;
      readonly lookupBasis?: MemoryLookupBasis;
    }
  >();
  if (graph === undefined || snapshot === undefined) return { entries: [], metadataByEntryId };
  // Query episodic records separately so ledger/credit facts and cognition blocks can never
  // crowd episodic memories out of the bounded candidate pool.
  const episodicResult = queryMemoryGraph(graph, {
    snapshot,
    lane: 'spontaneous',
    sourceTypes: ['experience', 'own-note', 'life-node'],
    scene: memorySceneCues(scene),
    limit: 128,
  });
  const encounterResult = queryMemoryGraph(graph, {
    snapshot,
    lane: 'spontaneous',
    sourceTypes: ['authorized-world-fact'],
    scene: memorySceneCues(scene),
    limit: 64,
  });
  const resultItems = [...episodicResult.items, ...encounterResult.items];
  const catalog = goodsCatalog ?? [];
  const sceneGoods = scene.goods ?? [];
  const scenePeopleSet = new Set((scene.people ?? []).map((p) => p.trim().toLowerCase()));
  const entries: AssociativeEntry[] = [];
  for (const candidate of resultItems) {
    if (!isSpontaneousGraphCandidate(candidate)) continue;
    const text = candidate.summary.trim();
    if (text === '') continue;
    const entities = candidate.entities ?? [];
    const people = [
      ...new Set(
        entities
          .filter((entity) => entity.kind === 'person')
          .map((entity) => {
            const strippedId = entity.id?.replace(/^person:/u, '');
            const name = entity.name;
            // Prefer the normalized entity id so `person:r2` matches `scene.people: ['r2']`.
            // If the scene explicitly carries the display name instead of the id, align to it.
            if (name !== undefined && name !== '' && scenePeopleSet.has(name.trim().toLowerCase()))
              return name;
            if (strippedId !== undefined && strippedId !== '') return strippedId;
            return name ?? '';
          })
          .filter((value) => value !== ''),
      ),
    ];
    const place = scenePlaceFor(entities, scene);
    const placeKey = typeof place === 'string' ? place : (place?.id ?? place?.name);
    const cues = associativeTextCues(text);
    const goodsByKey = new Map<string, AssociativeGoods>();
    const addGoods = (g: AssociativeGoods) => {
      const key = [g.category ?? '', g.subcategory ?? '', g.product ?? '', g.experience ?? ''].join(
        '|',
      );
      if (!goodsByKey.has(key)) {
        goodsByKey.set(key, {
          ...g,
          ...(placeKey === undefined ? {} : { place: placeKey }),
        });
      }
    };
    for (const entity of entities) {
      if (entity.kind !== 'goods' || entity.goods === undefined) continue;
      const g = entity.goods;
      if (
        g.category === undefined &&
        g.subcategory === undefined &&
        g.product === undefined &&
        g.experience === undefined
      )
        continue;
      addGoods({
        ...(g.category === undefined ? {} : { category: g.category }),
        ...(g.subcategory === undefined ? {} : { subcategory: g.subcategory }),
        ...(g.product === undefined ? {} : { product: g.product }),
        ...(g.experience === undefined ? {} : { experience: g.experience }),
      });
    }
    if (catalog.length > 0) {
      for (const match of associativeGoodsMatches(text, catalog)) {
        if (match.product === undefined) continue;
        addGoods({
          ...(match.category === undefined ? {} : { category: match.category }),
          ...(match.subcategory === undefined ? {} : { subcategory: match.subcategory }),
          product: match.product,
        });
      }
    }
    for (const sg of sceneGoods) {
      for (const key of ['product', 'experience'] as const) {
        const value = sg[key];
        if (value !== undefined && value.length >= 2 && text.includes(value)) {
          addGoods({
            ...(sg.category === undefined ? {} : { category: sg.category }),
            ...(sg.subcategory === undefined ? {} : { subcategory: sg.subcategory }),
            ...(sg.product === undefined ? {} : { product: sg.product }),
            ...(sg.experience === undefined ? {} : { experience: sg.experience }),
          });
          break;
        }
      }
    }
    const goods = [...goodsByKey.values()];
    const sourceId = candidate.sourceKey.sourceId;
    const evidenceId = candidate.lifeNode?.eventId ?? sourceId;
    const source =
      candidate.recordKind === 'life-node'
        ? 'lifeSpine'
        : candidate.lookupBasis.kind === 'authorized-fact-detail' &&
            candidate.lookupBasis.recordKind === 'encounter'
          ? 'encounter-recall-v1'
          : (candidate.recordKind ?? candidate.sourceKey.sourceType);
    metadataByEntryId.set(sourceId, {
      ...(candidate.provenance === undefined ? {} : { provenance: candidate.provenance }),
      nature: candidate.nature,
      lookupBasis: candidate.lookupBasis,
    });
    entries.push({
      id: sourceId,
      at: candidate.occurredAt,
      ...(candidate.learnedAt === undefined ? {} : { learnedAt: candidate.learnedAt }),
      ...(candidate.validUntil === undefined ? {} : { correctedAt: candidate.validUntil }),
      text,
      ...(people.length === 0 ? {} : { people }),
      ...(place === undefined ? {} : { place }),
      ...(cues.season === undefined ? {} : { season: cues.season }),
      ...(cues.festival === undefined ? {} : { festival: cues.festival }),
      ...(cues.weather === undefined ? {} : { weather: cues.weather }),
      ...(cues.activity === undefined ? {} : { activity: cues.activity }),
      ...(goods.length === 0 ? {} : { goods }),
      ...(candidate.turningPoint === true ? { turningPoint: true } : {}),
      source,
      evidenceId,
    });
  }
  return { entries, metadataByEntryId };
}

function graphConcerns(
  graph: MemoryGraph | undefined,
  snapshot: MemoryWakeSnapshot | undefined,
): string[] {
  if (graph === undefined || snapshot === undefined) return [];
  const result = queryMemoryGraph(graph, {
    snapshot,
    lane: 'voluntary',
    sourceTypes: ['intention'],
    limit: 128,
  });
  const out: string[] = [];
  for (const candidate of result.items) {
    const status = candidate.intentStatus ?? candidate.intention?.status;
    const text = candidate.intention?.text ?? candidate.summary.trim();
    if (status === 'active' && text !== '') out.push(text);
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
  /** Read-only prior traces from an in-memory replay (legacy offline recomputation, no writes). */
  readonly priorTraces?: readonly Readonly<Record<string, unknown>>[];
  /**
   * Split strategy only: the compact activation state carried by the resident's saved wake
   * record (`conversation.json`). The split strategy never reads the diagnostics trace file.
   */
  readonly priorState?: AssociativeRecallState;
  /** Split strategy only: the wake's private graph and frozen snapshot (the read path). */
  readonly memoryGraph?: MemoryGraph;
  readonly wakeSnapshot?: MemoryWakeSnapshot;
  /** Split strategy only: current-permission detail lookup for an authorised lookup basis. */
  readonly recallDetailLookup?: (input: {
    readonly candidate: MemoryGraphCandidate;
    readonly lookupBasis: MemoryLookupBasis;
    readonly snapshot: MemoryWakeSnapshot;
  }) =>
    | { readonly access: 'full'; readonly originalText: string }
    | { readonly access: 'learned-only' | 'summary-only'; readonly reason?: string }
    | undefined;
};

/** Plan one natural wake's associative recall, returning the optional line and writing one trace. */
export function planAssociativeRecallForWake(
  input: PlanWakeInput,
): AssociativeWakeRecall | undefined {
  const slice = associativeSliceOf(input.context);
  // Split graph-only towns can actively query the graph but do not surface flashes; no trace
  // is written for a disabled spontaneous path.
  if (slice === undefined || slice.spontaneousRecall === false) return undefined;
  const split = slice.experienceGraph === true;
  let traces: readonly Readonly<Record<string, unknown>>[] = [];
  let history: AssociativeShownRecord[];
  let lastSignature: string | undefined;
  let lastWasBlank: boolean;
  if (split) {
    // New strategy: diagnostics file is write-only/read-only observation, never state. The
    // compact state comes from the resident's existing wake record, with familiar places
    // synthesized as prior L1 records so the first-recognition signal stays quiet.
    const prior = input.priorState;
    const recent = prior?.recent ?? [];
    const seenPlaces = new Set(
      recent
        .filter((record) => record.depth === 'L1' && record.family === 'place')
        .map((record) => record.entryId),
    );
    const familiar: AssociativeShownRecord[] = (prior?.familiarPlaces ?? [])
      .filter((place) => !seenPlaces.has(place))
      .map((place) => ({
        depth: 'L1' as const,
        family: 'place',
        entryId: place,
        place,
      }));
    history = [...familiar, ...recent];
    lastSignature = prior?.lastSceneSignature;
    lastWasBlank = prior === undefined || prior.lastDepth === 'L0';
  } else {
    traces =
      input.priorTraces !== undefined
        ? input.priorTraces
        : input.directory === undefined
          ? []
          : readAssociativeTraces(input.directory);
    history = associativeHistoryOfTraces(traces);
    const lastTrace = traces[traces.length - 1];
    lastSignature =
      typeof lastTrace?.sceneSignature === 'string' ? lastTrace.sceneSignature : undefined;
    lastWasBlank = lastTrace === undefined || lastTrace.depth === 'L0';
  }
  const roster = townRoster(input.context);
  const graphBundle = split
    ? entriesFromGraph(input.memoryGraph, input.wakeSnapshot, slice.scene, slice.goodsCatalog)
    : undefined;
  const entries = split
    ? graphBundle!.entries
    : entriesFromMemory(
        input.memory,
        input.context,
        slice.scene,
        slice.scene.at,
        roster,
        slice.encounters,
        slice.goodsCatalog,
      );
  const concerns = split
    ? [...(slice.scene.concerns ?? []), ...graphConcerns(input.memoryGraph, input.wakeSnapshot)]
    : [...(slice.scene.concerns ?? []), ...concernsOf(input.context, input.memory)];
  const effectiveSeed = input.seed ?? slice.seed ?? 'associative-recall-v1';
  const sceneSignature = associativeSceneSignature(slice.scene);
  const sceneChanged = lastSignature === undefined || lastSignature !== sceneSignature;
  const stage = slice.scene.attention?.activityStage ?? slice.scene.activity;
  // Existing idle / rest / pre-sleep windows only; walking/riding are looser attention but not a
  // trigger by themselves. Do not repeat a free-window recall on two consecutive unchanged wakes.
  const freeStage = stage === 'idle' || stage === 'sleeping';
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
  let state: AssociativeRecallState | undefined;
  if (split) {
    const prior = input.priorState;
    const record: AssociativeShownRecord = {
      turnId: input.turnId,
      at: slice.scene.at,
      depth: plan.depth,
      ...(plan.entryId === undefined ? {} : { entryId: plan.entryId }),
      ...(plan.evidenceId === undefined ? {} : { evidenceId: plan.evidenceId }),
      ...(plan.cueSignature === undefined ? {} : { cueSignature: plan.cueSignature }),
      ...(plan.depth === 'L1' && plan.familiarity !== undefined ? { family: 'place' } : {}),
    };
    const familiarPlaces = [...(prior?.familiarPlaces ?? [])];
    if (
      plan.depth === 'L1' &&
      plan.familiarity !== undefined &&
      plan.entryId !== undefined &&
      !familiarPlaces.includes(plan.entryId)
    )
      familiarPlaces.push(plan.entryId);
    const recent = [...(prior?.recent ?? []), record].slice(-ASSOCIATIVE_RECALL_STATE_RECENT_WAKES);
    state = {
      version: ASSOCIATIVE_RECALL_STATE_VERSION,
      lastSceneSignature: sceneSignature,
      lastDepth: plan.depth,
      recent,
      familiarPlaces,
    };
  }
  const selectedSource =
    split && plan.entryId !== undefined
      ? graphBundle?.metadataByEntryId.get(plan.entryId)
      : undefined;
  return {
    slice,
    plan,
    ...(shown === undefined ? {} : { shown }),
    trace,
    ...(state === undefined ? {} : { state }),
    ...(selectedSource === undefined ? {} : { selectedSource }),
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
