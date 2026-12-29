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
  associativeSceneSignature,
  planAssociativeRecall,
  type AssociativeEntry,
  type AssociativeGoods,
  type AssociativePlan,
  type AssociativeScene,
  type AssociativeShownRecord,
} from '@aivilization/world';
import { ASSOCIATIVE_RECALL_VERSION } from '@aivilization/world';
import {
  associativeGoodsMatches,
  associativeTextCues,
  type AssociativeGoodsCatalogEntry,
} from './associativeMetadata';

/**
 * Resident-side adapter of spontaneous recall over the memory graph.
 *
 * The town sends the bounded scene of a wake: the perceived scene, season and festival from the
 * calendar, and the goods taxonomy. This module asks the resident's private graph for candidates and
 * the pure planner whether one of them surfaces, and returns at most one line for the brief. What it
 * needs of earlier wakes is in the saved conversation. It never writes into the memory log, never
 * calls a model, and never touches the world's random streams.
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
  /** `false` where the town does not have `resident-spontaneous-recall`: nothing surfaces. */
  readonly spontaneousRecall?: false;
};

/** What the brief's 【脑子里闪过】 is written from; without one the column is left out. */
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
  readonly plan: AssociativePlan;
  readonly shown?: string;
  /** Activation state to save with the resident's existing wake record. */
  readonly state: AssociativeRecallState;
  /** Source metadata of the selected graph candidate (never used for selection). */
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

/** Bounded activation state, saved only where spontaneous recall is on. */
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

/** Parse the bounded scene slice the town sends. */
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
  return {
    version: ASSOCIATIVE_RECALL_VERSION,
    variant,
    ...(seed === undefined ? {} : { seed }),
    scene,
    ...(goodsCatalog === undefined || goodsCatalog.length === 0 ? {} : { goodsCatalog }),
    ...(raw.spontaneousRecall === false ? { spontaneousRecall: false as const } : {}),
  };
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

/** Graph candidates only. Never scans WorkingMemory or the raw diary. */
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

export type PlanWakeInput = {
  readonly context: Readonly<Record<string, unknown>>;
  readonly actorId: string;
  readonly turnId: string;
  /** The compact activation state carried by the resident's saved conversation. */
  readonly priorState?: AssociativeRecallState;
  /** The wake's private graph and frozen snapshot (the read path). */
  readonly memoryGraph?: MemoryGraph;
  readonly wakeSnapshot?: MemoryWakeSnapshot;
};

/** Whether anything comes to mind by itself in this wake, and what; nothing where it is off. */
export function planAssociativeRecallForWake(
  input: PlanWakeInput,
): AssociativeWakeRecall | undefined {
  const slice = associativeSliceOf(input.context);
  if (slice === undefined || slice.spontaneousRecall === false) return undefined;
  // Familiar places stand as prior L1 records, so the first-recognition signal stays quiet.
  const prior = input.priorState;
  const recent = prior?.recent ?? [];
  const seenPlaces = new Set(
    recent
      .filter((record) => record.depth === 'L1' && record.family === 'place')
      .map((record) => record.entryId),
  );
  const familiar: AssociativeShownRecord[] = (prior?.familiarPlaces ?? [])
    .filter((place) => !seenPlaces.has(place))
    .map((place) => ({ depth: 'L1' as const, family: 'place', entryId: place, place }));
  const lastWasBlank = prior === undefined || prior.lastDepth === 'L0';
  const { entries, metadataByEntryId } = entriesFromGraph(
    input.memoryGraph,
    input.wakeSnapshot,
    slice.scene,
    slice.goodsCatalog,
  );
  const concerns = [
    ...(slice.scene.concerns ?? []),
    ...graphConcerns(input.memoryGraph, input.wakeSnapshot),
  ];
  const sceneSignature = associativeSceneSignature(slice.scene);
  const stage = slice.scene.attention?.activityStage ?? slice.scene.activity;
  // Existing idle / rest / pre-sleep windows only; walking/riding are looser attention but not a
  // trigger by themselves. Do not repeat a free-window recall on two consecutive unchanged wakes.
  const freeStage = stage === 'idle' || stage === 'sleeping';
  const plan = planAssociativeRecall({
    scene: slice.scene,
    entries,
    shownHistory: [...familiar, ...recent],
    concerns: [...new Set(concerns)],
    policy: { crossWakeWindow: 8, maxCandidates: 64, maxHops: 2 },
    seed: slice.seed ?? 'associative-recall-v1',
    actorId: input.actorId,
    turnId: input.turnId,
    variant: slice.variant,
    sceneChanged: prior?.lastSceneSignature !== sceneSignature,
    freeWindow: freeStage && lastWasBlank,
  });
  const shown =
    plan.depth === 'L2' ? plan.shownText : plan.depth === 'L1' ? plan.familiarity?.text : undefined;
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
  const selectedSource =
    plan.entryId === undefined ? undefined : metadataByEntryId.get(plan.entryId);
  return {
    plan,
    ...(shown === undefined ? {} : { shown }),
    state: {
      version: ASSOCIATIVE_RECALL_STATE_VERSION,
      lastSceneSignature: sceneSignature,
      lastDepth: plan.depth,
      recent: [...recent, record].slice(-ASSOCIATIVE_RECALL_STATE_RECENT_WAKES),
      familiarPlaces,
    },
    ...(selectedSource === undefined ? {} : { selectedSource }),
  };
}
