/**
 * `resident-associative-recall-v1` (memory P1): a rebuildable, read-only, multi-entry experience
 * index and the pure decision for low-frequency voluntary associative recall.
 *
 * This module is deliberately pure: no I/O, no wall clock, no randomness beyond a deterministic
 * hash of the town seed and turn identity. It holds pointers (evidence ids) and cue tags, never
 * copied full records, and it never decides what a resident should feel or do. Whether anything
 * surfaces is decided by six observable factors:
 *
 * 1. cue distinctiveness (rarer cues distinguish more);
 * 2. independent cue co-occurrence (category/subcategory share one goods family, no double count);
 * 3. habituation (the same entry met through the same cue warns less each time);
 * 4. cross-wake recent suppression (an entry shown in a recent wake is not replayed elsewhere);
 * 5. attention competition (the perception layer's attention and activity stage; busy = quiet);
 * 6. current concerns (the resident's own goals/intentions words).
 *
 * A natural wake yields at most one non-necessary snippet (L2) or one familiarity line (L1), and
 * usually L0 nothing. L3 is the resident's own active `recall` tool and is not part of this path.
 * No code here scores pain, importance or affect; a resident-marked turning point or emotion is
 * only an optional cue tag.
 */
export const ASSOCIATIVE_RECALL_VERSION = 'resident-associative-recall-v1' as const;

export type AssociativeCueFamily =
  | 'person'
  | 'place'
  | 'goods'
  | 'time'
  | 'activity'
  | 'organization'
  | 'self';

export type AssociativeCueKind =
  | 'person'
  | 'place'
  | 'goods-category'
  | 'goods-subcategory'
  | 'goods-product'
  | 'goods-offering'
  | 'goods-experience'
  | 'season'
  | 'festival'
  | 'weather'
  | 'date'
  | 'activity'
  | 'organization'
  | 'turning-point'
  | 'emotion'
  | 'event';

export type AssociativeCue = {
  readonly family: AssociativeCueFamily;
  readonly kind: AssociativeCueKind;
  /** Normalized value used for matching (trimmed, lowercased for latin). */
  readonly key: string;
  readonly label?: string;
};

export type AssociativeGoods = {
  readonly category?: string;
  readonly subcategory?: string;
  /** The product as offered by a place (or the product name when no place is tied to it). */
  readonly product?: string;
  /** One particular experience (kept distinct from the category and the shop's offering). */
  readonly experience?: string;
  /** The place that offered it, when known: the same product elsewhere is not the same cue. */
  readonly place?: string;
};

/** One experience entry: a pointer plus cue tags, rebuildable from logs/committed facts. */
export type AssociativeEntry = {
  readonly id: string;
  readonly at: number;
  readonly atLabel?: string;
  readonly learnedAt?: number;
  readonly correctedAt?: number;
  readonly text: string;
  readonly people?: readonly string[];
  readonly place?: string | { readonly id?: string; readonly name?: string };
  readonly places?: readonly string[];
  readonly goods?: readonly AssociativeGoods[];
  readonly season?: string;
  readonly festival?: string;
  readonly weather?: string;
  readonly date?: string;
  readonly activity?: string;
  readonly organization?: string;
  readonly turningPoint?: boolean;
  readonly emotion?: string;
  readonly cues?: readonly AssociativeCue[];
  readonly source?: string;
  readonly evidenceId?: string;
};

export type AssociativeSceneCue = {
  readonly place?: string | { readonly id?: string; readonly name?: string };
  readonly people?: readonly string[];
  readonly goods?: readonly AssociativeGoods[];
  readonly season?: string;
  readonly festival?: string;
  /** Weather kind or label actually perceived by the resident now. */
  readonly weather?: string;
  readonly date?: string;
  readonly activity?: string;
  readonly organization?: string;
  readonly event?: string;
  readonly turningPoint?: boolean;
  readonly emotion?: string;
};

export type AssociativeAttentionItem = {
  readonly kind?: string;
  readonly text?: string;
  readonly critical?: boolean;
};

/**
 * The scene this wake actually perceives. `attention` and `activity` are filled from the existing
 * perception layer (`residentPerception.ts` attention ranking and `residentActivityStage`), and
 * `weather` from `state.world.weather` via that perception; this module never re-derives them.
 */
export type AssociativeScene = AssociativeSceneCue & {
  readonly at: number;
  readonly atLabel?: string;
  readonly attention?: {
    readonly critical?: boolean;
    readonly busy?: boolean;
    readonly activityStage?: string;
    readonly items?: readonly AssociativeAttentionItem[];
  };
  /** Words from the resident's own goals/intentions (never an engine-assigned goal). */
  readonly concerns?: readonly string[];
  readonly pendingRequests?: number;
};

export type AssociativeShownRecord = {
  readonly turnId?: string;
  readonly at?: number;
  readonly depth?: 'L0' | 'L1' | 'L2' | 'L3';
  readonly entryId?: string;
  readonly evidenceId?: string;
  readonly cueSignature?: string;
  readonly family?: string;
  readonly place?: string;
};

export type AssociativePolicy = {
  /** How many recent wakes suppress the same entry regardless of cue (`0` disables). */
  readonly crossWakeWindow: number;
  /** Maximum number of entries in the recallable index considered for one wake. */
  readonly maxCandidates: number;
  /** L2 threshold after all factors; raised under attention competition. */
  readonly l2Threshold: number;
  /** L2 needs either a specific cue or this many independent matched cue families. */
  readonly minIndependentFamilies: number;
  /** Familiarity needs this many prior matching experiences at the place. */
  readonly familiarityVisits: number;
  /** Above this many prior visits the place is routine and no longer yields familiarity. */
  readonly familiarityMaxVisits: number;
  /** At most one snippet per wake; this is a ceiling, never a quota. */
  readonly maxSnippets: number;
  /** Bounded graph traversal: maximum shared-entity hops from a direct scene match (1-2). */
  readonly maxHops: number;
  /** High-frequency nodes (fans above this) do not spread candidates further. */
  readonly maxCueFanout: number;
  /** Bound on total hop-expanded candidates appended after direct matches. */
  readonly maxHopCandidates: number;
  /** Score decay per hop; a synthetically combined narrative is never produced. */
  readonly hopDecay: number;
};

export const DEFAULT_ASSOCIATIVE_POLICY: AssociativePolicy = {
  crossWakeWindow: 8,
  maxCandidates: 64,
  l2Threshold: 0.5,
  minIndependentFamilies: 3,
  familiarityVisits: 2,
  familiarityMaxVisits: 4,
  maxSnippets: 1,
  maxHops: 2,
  maxCueFanout: 4,
  maxHopCandidates: 12,
  hopDecay: 0.55,
};

const norm = (value: string): string => value.trim().toLowerCase();

const placeKeyOf = (
  place: string | { readonly id?: string; readonly name?: string } | undefined,
): string | undefined => {
  if (place === undefined) return undefined;
  if (typeof place === 'string') {
    const key = norm(place);
    return key === '' ? undefined : key;
  }
  const key = norm(place.id ?? place.name ?? '');
  return key === '' ? undefined : key;
};

const placeLabelOf = (
  place: string | { readonly id?: string; readonly name?: string } | undefined,
): string | undefined => {
  if (place === undefined) return undefined;
  if (typeof place === 'string') return place.trim() || undefined;
  return (place.name ?? place.id)?.trim() || undefined;
};

const cue = (
  family: AssociativeCueFamily,
  kind: AssociativeCueKind,
  value: string,
  label?: string,
): AssociativeCue | undefined => {
  const key = norm(value);
  if (key === '') return undefined;
  return { family, kind, key, ...(label === undefined ? {} : { label }) };
};

const goodsCues = (
  goods: AssociativeGoods,
  place: string | undefined,
): readonly AssociativeCue[] => {
  const out: AssociativeCue[] = [];
  const placeKey = place === undefined ? undefined : norm(place);
  const push = (kind: AssociativeCueKind, value: string | undefined, key?: string) => {
    if (value === undefined) return;
    const c = cue('goods', kind, key ?? value);
    if (c !== undefined) out.push(c);
  };
  push('goods-category', goods.category);
  push('goods-subcategory', goods.subcategory);
  if (goods.experience !== undefined) {
    // One particular experience is its own key, never merged into every item of the category.
    const gp = norm(goods.place ?? placeKey ?? '');
    push(
      'goods-experience',
      goods.experience,
      gp === ''
        ? `experience:${norm(goods.experience)}`
        : `experience:${gp}|${norm(goods.experience)}`,
    );
  }
  if (goods.product !== undefined) {
    // The product type itself ("同款"): the exact product name can connect an experience to the
    // same product seen elsewhere, while a shop's offering below stays place-qualified.
    push('goods-product', goods.product, `product:${norm(goods.product)}`);
    const gp = norm(goods.place ?? placeKey ?? '');
    if (gp !== '') push('goods-offering', goods.product, `offering:${gp}|${norm(goods.product)}`);
  }
  return out;
};

const dedupeCues = (cues: readonly (AssociativeCue | undefined)[]): AssociativeCue[] => {
  const seen = new Set<string>();
  const out: AssociativeCue[] = [];
  for (const item of cues) {
    if (item === undefined) continue;
    const key = `${item.family}:${item.kind}:${item.key}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out.sort(
    (a, b) =>
      a.family.localeCompare(b.family, 'en') ||
      a.kind.localeCompare(b.kind, 'en') ||
      a.key.localeCompare(b.key, 'en'),
  );
};

/** All cue tags of an experience entry, normalized and deterministic. */
export function associativeCuesOfEntry(entry: AssociativeEntry): readonly AssociativeCue[] {
  const place = placeKeyOf(entry.place) ?? placeKeyOf(entry.places?.[0]);
  const placeLabel = placeLabelOf(entry.place) ?? entry.places?.[0];
  const cues: (AssociativeCue | undefined)[] = [
    ...(entry.cues ?? []).map((item) => cue(item.family, item.kind, item.key, item.label)),
    ...(entry.people ?? []).map((person) => cue('person', 'person', person, person)),
    ...(place === undefined ? [] : [cue('place', 'place', place, placeLabel)]),
    ...(entry.places ?? []).map((p) => cue('place', 'place', p, p)),
    ...(entry.goods ?? []).flatMap((goods) => goodsCues(goods, place)),
    ...(entry.season === undefined ? [] : [cue('time', 'season', entry.season, entry.season)]),
    ...(entry.festival === undefined
      ? []
      : [cue('time', 'festival', entry.festival, entry.festival)]),
    ...(entry.weather === undefined ? [] : [cue('time', 'weather', entry.weather, entry.weather)]),
    ...(entry.date === undefined ? [] : [cue('time', 'date', entry.date, entry.date)]),
    ...(entry.activity === undefined
      ? []
      : [cue('activity', 'activity', entry.activity, entry.activity)]),
    ...(entry.organization === undefined
      ? []
      : [cue('organization', 'organization', entry.organization, entry.organization)]),
    ...(entry.turningPoint === true ? [cue('self', 'turning-point', 'turning-point', '转折')] : []),
    ...(entry.emotion === undefined ? [] : [cue('self', 'emotion', entry.emotion, entry.emotion)]),
  ];
  return dedupeCues(cues);
}

/** All cue tags present in the wake's perceived scene. */
export function associativeCuesOfScene(scene: AssociativeScene): readonly AssociativeCue[] {
  const place = placeKeyOf(scene.place);
  const placeLabel = placeLabelOf(scene.place);
  const cues: (AssociativeCue | undefined)[] = [
    ...(place === undefined ? [] : [cue('place', 'place', place, placeLabel)]),
    ...(scene.people ?? []).map((person) => cue('person', 'person', person, person)),
    ...(scene.goods ?? []).flatMap((goods) => goodsCues(goods, place)),
    ...(scene.season === undefined ? [] : [cue('time', 'season', scene.season, scene.season)]),
    ...(scene.festival === undefined
      ? []
      : [cue('time', 'festival', scene.festival, scene.festival)]),
    ...(scene.weather === undefined ? [] : [cue('time', 'weather', scene.weather, scene.weather)]),
    ...(scene.date === undefined ? [] : [cue('time', 'date', scene.date, scene.date)]),
    ...(scene.activity === undefined
      ? []
      : [cue('activity', 'activity', scene.activity, scene.activity)]),
    ...(scene.organization === undefined
      ? []
      : [cue('organization', 'organization', scene.organization, scene.organization)]),
    ...(scene.event === undefined ? [] : [cue('time', 'event', scene.event, scene.event)]),
    ...(scene.turningPoint === true ? [cue('self', 'turning-point', 'turning-point', '转折')] : []),
    ...(scene.emotion === undefined ? [] : [cue('self', 'emotion', scene.emotion, scene.emotion)]),
  ];
  return dedupeCues(cues);
}

/** A deterministic fingerprint of the effective perceived scene (not wall clock or turn id). */
export function associativeSceneSignature(scene: AssociativeScene): string {
  // The exact calendar date changes every day; it is still a matchable time cue, but by itself
  // it is not an effective scene change (otherwise every morning would look like a new scene).
  const cues = associativeCuesOfScene(scene)
    .filter((item) => !(item.family === 'time' && item.kind === 'date'))
    .map((item) => `${item.family}:${item.kind}:${item.key}`)
    .join('|');
  const attention = scene.attention;
  const attentionKey = [
    attention?.critical === true ? 'critical' : '',
    attention?.busy === true ? 'busy' : attention?.busy === false ? 'loose' : '',
    attention?.activityStage ?? scene.activity ?? '',
    ...(attention?.items ?? [])
      .map((item) => `${item.kind ?? ''}:${item.critical === true ? '!' : ''}`)
      .sort(),
  ].join(',');
  return `${cues}#${attentionKey}#${scene.pendingRequests ?? 0}`;
}

/** Bounded 1-2 hop traversal through shared entity pointers (never concatenates experiences). */
/** The read-only multi-entry index: a logical graph, never a graph database or data copy. */
export type AssociativeIndex = {
  readonly entries: ReadonlyMap<string, AssociativeEntry>;
  readonly cues: ReadonlyMap<string, ReadonlySet<string>>;
  readonly entryCues: ReadonlyMap<string, readonly AssociativeCue[]>;
};

const cueIndexKey = (item: AssociativeCue): string => `${item.family}:${item.kind}:${item.key}`;

/** Rebuild the index from entries (pure; the same entries always give the same index). */
export function buildAssociativeIndex(entries: readonly AssociativeEntry[]): AssociativeIndex {
  const entryMap = new Map<string, AssociativeEntry>();
  const cues = new Map<string, Set<string>>();
  const entryCues = new Map<string, readonly AssociativeCue[]>();
  for (const entry of entries) {
    if (entry.id === '' || entryMap.has(entry.id)) continue;
    entryMap.set(entry.id, entry);
    const list = associativeCuesOfEntry(entry);
    entryCues.set(entry.id, list);
    for (const item of list) {
      const key = cueIndexKey(item);
      const set = cues.get(key);
      if (set === undefined) cues.set(key, new Set([entry.id]));
      else set.add(entry.id);
    }
  }
  return { entries: entryMap, cues, entryCues };
}

export type AssociativeNeighbor = {
  readonly entryId: string;
  readonly hops: number;
  readonly viaCue: string;
  readonly viaFamily: AssociativeCueFamily;
};

/**
 * Bounded multi-hop lookup over the read-only index. Starting at direct matches, each hop follows
 * shared cues, skipping high-frequency nodes (fanout > maxCueFanout) so home / daily crossroads
 * do not spread. Each neighbor carries only its own id and pointer; no two entries are merged
 * into a fabricated story. Deterministic order; bounded by `maxHopCandidates`.
 */
export function associativeNeighbors(
  index: AssociativeIndex,
  startIds: readonly string[],
  options: {
    readonly maxHops?: number;
    readonly maxCueFanout?: number;
    readonly maxCandidates?: number;
  } = {},
): readonly AssociativeNeighbor[] {
  const maxHops = Math.min(2, Math.max(1, options.maxHops ?? DEFAULT_ASSOCIATIVE_POLICY.maxHops));
  const maxFanout = Math.max(1, options.maxCueFanout ?? DEFAULT_ASSOCIATIVE_POLICY.maxCueFanout);
  const limit = Math.max(0, options.maxCandidates ?? DEFAULT_ASSOCIATIVE_POLICY.maxHopCandidates);
  const seen = new Set(startIds);
  let frontier = [...new Set(startIds)];
  const out: AssociativeNeighbor[] = [];
  for (let hop = 1; hop <= maxHops && out.length < limit; hop++) {
    const next: string[] = [];
    for (const id of frontier) {
      if (out.length >= limit) break;
      const cues = index.entryCues.get(id) ?? [];
      for (const item of cues) {
        if (out.length >= limit) break;
        const fanout = index.cues.get(cueIndexKey(item)) ?? new Set<string>();
        if (fanout.size > maxFanout) continue;
        for (const neighbor of [...fanout].sort((a, b) => a.localeCompare(b, 'en'))) {
          if (seen.has(neighbor)) continue;
          if (out.length >= limit) break;
          seen.add(neighbor);
          next.push(neighbor);
          out.push({
            entryId: neighbor,
            hops: hop,
            viaCue: `${item.family}:${item.kind}:${item.key}`,
            viaFamily: item.family,
          });
        }
      }
    }
    frontier = next;
  }
  return out;
}

/**
 * True when the perceived scene is an emergency (critical attention flag or critical item, e.g.
 * rushing to the hospital / life-threatening danger). Spontaneous recall MUST stay silent (0)
 * regardless of concerns, scene changes or free windows.
 */
export function isEmergencyScene(scene: AssociativeScene): boolean {
  const attention = scene.attention;
  if (attention?.critical === true) return true;
  return (attention?.items ?? []).some((item) => item.critical === true);
}

/**
 * Attention competition derived from the existing perception layer's ordered attention items and
 * activity stage. Returns 0..1 where higher means busier (more competition, quieter recall):
 * a critical attention item or a negotiation/urgent pending request is nearly silent; work,
 * study or trade is busy; idle, walking, riding and pre-sleep rest are loose.
 */
export function attentionCompetitionOf(scene: AssociativeScene): number {
  const attention = scene.attention;
  const items = attention?.items ?? [];
  // Existing perception attention priority: critical > here/family/business > message >
  // appointment/other > body > weather. Critical and pending negotiations are nearly silent.
  if (isEmergencyScene(scene)) return 0.95;
  if (attention?.busy === true) return 0.95;
  const stage = attention?.activityStage ?? scene.activity;
  // The existing `residentActivityStage` union: work/study/produce/fetch/trade/deliver/eat are
  // busy; idle/arrived/leaving/walking/riding/sleeping are loose windows (walking, riding and
  // pre-sleep are looser than work); waiting for transit is moderately loose.
  const busyStages = new Set([
    'working',
    'studying',
    'producing',
    'fetching',
    'trading',
    'delivering',
    'eating',
  ]);
  const looseStages = new Set(['idle', 'sleeping', 'riding', 'walking', 'arrived', 'leaving']);
  let competition =
    attention?.busy === false
      ? 0.15
      : stage !== undefined && busyStages.has(stage)
        ? 0.7
        : stage !== undefined && looseStages.has(stage)
          ? stage === 'sleeping'
            ? 0.1
            : stage === 'riding'
              ? 0.15
              : 0.2
          : stage === 'waiting-transit'
            ? 0.35
            : 0.45;
  // Pending requests waiting for an answer (a negotiation, an offer, a reply to an appointment)
  // nearly silence spontaneous recall; necessary-information paths are unaffected.
  if ((scene.pendingRequests ?? 0) > 0) competition = Math.max(competition, 0.9);
  const kinds = new Set(
    items.map((item) => item.kind).filter((kind): kind is string => kind !== undefined),
  );
  // Follow the perception layer's attention rank: here/family/business outrank messages, which
  // outrank appointments/other; body and weather are ordinary baseline and do not add pressure.
  if (kinds.has('message')) competition = Math.max(competition, 0.42);
  if (kinds.has('appointment') || kinds.has('other')) competition = Math.max(competition, 0.4);
  // The perception layer always emits one baseline `here` line naming the current place ("所在：…");
  // that ordinary presence must not make walking, riding or pre-sleep idle look busy. Extra `here`
  // items are real nearby changes (counters, notices) and do rank above messages. Likewise the
  // household membership line ("家里：…") and the rolling earnings line ("收入：…") are background
  // facts present on almost every wake, not active family/business demands. A pending proposal or
  // another stakes line (debt, agreement, dispute, child, income shock) still raises competition.
  const textOf = (item: (typeof items)[number]) => (item.text ?? '').trim();
  const nearbyChange = items.some(
    (item) => item.kind === 'here' && !textOf(item).startsWith('所在：'),
  );
  const activeFamily = items.some(
    (item) =>
      item.kind === 'family' &&
      (item.critical === true ||
        !textOf(item).startsWith('家里：') ||
        textOf(item).includes('待你回应')),
  );
  const activeBusiness = items.some(
    (item) => item.kind === 'business' && !textOf(item).startsWith('收入：'),
  );
  if (activeFamily || activeBusiness || nearbyChange) competition = Math.max(competition, 0.45);
  return Math.min(0.95, Math.max(0.05, competition));
}

/** Attention allowance = 1 - competition, for callers that prefer a budget multiplier. */
export const attentionAllowanceOf = (scene: AssociativeScene): number =>
  1 - attentionCompetitionOf(scene);

const fnv1a = (text: string): number => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
};

/** Deterministic independent seed stream for this wake (never touches world RNG streams). */
export function associativeSeedOf(seed: string | number, actorId: string, turnId: string): number {
  return fnv1a(`${String(seed)}\n${actorId}\n${turnId}`);
}

/** Deterministic jitter in [0.97, 1.03] used only to break exact score ties reproducibly. */
const seededJitter = (seed: number, entryId: string): number => {
  const unit = (fnv1a(`${seed}\n${entryId}`) % 10_001) / 10_000;
  return 0.97 + unit * 0.06;
};

const termsOf = (text: string): readonly string[] => {
  const out = new Set<string>();
  for (const raw of text.split(/[\s,，、;；/／|｜。.!！?？:：()（）\n]+/u)) {
    const word = raw.trim().toLowerCase();
    if (word.length >= 2) out.add(word);
  }
  const cjk = [...text].filter((ch) => /[\u4e00-\u9fff]/u.test(ch));
  for (let i = 0; i + 1 < cjk.length; i++) out.add(`${cjk[i]}${cjk[i + 1]}`);
  return [...out];
};

const concernScore = (entry: AssociativeEntry, concerns: readonly string[]): number => {
  if (concerns.length === 0) return 0;
  const metadata = associativeCuesOfEntry(entry)
    .map((item) => item.key)
    .join(' ');
  const entryTerms = new Set(
    termsOf(
      `${entry.text} ${entry.festival ?? ''} ${entry.season ?? ''} ${entry.activity ?? ''} ${entry.organization ?? ''} ${metadata}`,
    ),
  );
  let matches = 0;
  for (const concern of concerns) {
    const terms = termsOf(concern);
    if (terms.length === 0) continue;
    const hit = terms.filter((term) => entryTerms.has(term)).length;
    if (hit > 0) matches += hit / terms.length;
  }
  return Math.min(1, matches);
};

export type AssociativeCandidate = {
  readonly entryId: string;
  readonly entry: AssociativeEntry;
  readonly matchedCues: readonly AssociativeCue[];
  readonly matchedFamilies: readonly AssociativeCueFamily[];
  readonly distinctiveness: number;
  readonly cooccurrence: number;
  readonly habituation: number;
  readonly concern: number;
  readonly score: number;
  /** 0 = direct scene cue match; 1-2 = bounded shared-entity hop. */
  readonly hops: number;
  readonly suppressedBy?:
    | 'recently-shown'
    | 'habituated'
    | 'attention'
    | 'below-threshold'
    | 'insufficient-evidence';
};

export type EvaluateInput = {
  readonly scene: AssociativeScene;
  readonly entries: readonly AssociativeEntry[];
  readonly shownHistory?: readonly AssociativeShownRecord[];
  readonly concerns?: readonly string[];
  readonly policy?: Partial<AssociativePolicy>;
  readonly seed?: number;
};

/**
 * Evaluate every candidate entry against the six factors. Exported so deterministic tests can
 * check each factor separately without going through a prompt or a driver.
 */
export function evaluateAssociativeCandidates(input: EvaluateInput): {
  readonly candidates: readonly AssociativeCandidate[];
  readonly competition: number;
  readonly sceneCues: readonly AssociativeCue[];
  readonly policy: AssociativePolicy;
} {
  const overrides = input.policy;
  const policy: AssociativePolicy = {
    crossWakeWindow: overrides?.crossWakeWindow ?? DEFAULT_ASSOCIATIVE_POLICY.crossWakeWindow,
    maxCandidates: overrides?.maxCandidates ?? DEFAULT_ASSOCIATIVE_POLICY.maxCandidates,
    l2Threshold: overrides?.l2Threshold ?? DEFAULT_ASSOCIATIVE_POLICY.l2Threshold,
    minIndependentFamilies:
      overrides?.minIndependentFamilies ?? DEFAULT_ASSOCIATIVE_POLICY.minIndependentFamilies,
    familiarityVisits: overrides?.familiarityVisits ?? DEFAULT_ASSOCIATIVE_POLICY.familiarityVisits,
    familiarityMaxVisits:
      overrides?.familiarityMaxVisits ?? DEFAULT_ASSOCIATIVE_POLICY.familiarityMaxVisits,
    maxSnippets: overrides?.maxSnippets ?? DEFAULT_ASSOCIATIVE_POLICY.maxSnippets,
    maxHops: overrides?.maxHops ?? DEFAULT_ASSOCIATIVE_POLICY.maxHops,
    maxCueFanout: overrides?.maxCueFanout ?? DEFAULT_ASSOCIATIVE_POLICY.maxCueFanout,
    maxHopCandidates: overrides?.maxHopCandidates ?? DEFAULT_ASSOCIATIVE_POLICY.maxHopCandidates,
    hopDecay: overrides?.hopDecay ?? DEFAULT_ASSOCIATIVE_POLICY.hopDecay,
  };
  const index = buildAssociativeIndex(input.entries);
  const sceneCues = associativeCuesOfScene(input.scene);
  const concerns = input.concerns ?? input.scene.concerns ?? [];
  const competition = attentionCompetitionOf(input.scene);
  const emergency = isEmergencyScene(input.scene);
  const recentWindow = policy.crossWakeWindow;
  const history = input.shownHistory ?? [];
  const recentEntries = new Set<string>();
  const recentEvidence = new Set<string>();
  if (recentWindow > 0) {
    const recent = history.slice(-recentWindow);
    for (const record of recent) {
      if (record.depth !== 'L2' && record.depth !== 'L1') continue;
      if (record.entryId !== undefined) recentEntries.add(record.entryId);
      if (record.evidenceId !== undefined) recentEvidence.add(record.evidenceId);
    }
  }
  const matchCount = new Map<string, number>();
  for (const entry of input.entries) {
    for (const c of associativeCuesOfEntry(entry)) {
      const key = `${c.family}:${c.kind}:${c.key}`;
      matchCount.set(key, (matchCount.get(key) ?? 0) + 1);
    }
  }
  const candidates: AssociativeCandidate[] = [];
  const pushCandidate = (
    entry: AssociativeEntry,
    matchedCues: readonly AssociativeCue[],
    hops: number,
    /** For a hop candidate, the bridge cue's distinctiveness factor is already folded here. */
    hopFactor = 1,
    /** Cues reached because a just-heard event named the entity (more salient than presence). */
    eventBoosted?: ReadonlySet<string>,
  ) => {
    if (candidates.length >= policy.maxCandidates) return;
    if (entry.id === '' || candidates.some((c) => c.entryId === entry.id)) return;
    const matchedFamilies = [...new Set(matchedCues.map((c) => c.family))].sort();
    // Distinctiveness: each matched cue contributes its specificity / how many entries share it;
    // spread is capped at four cues so a pile of common tags cannot flood a rare one. A generic
    // goods category/subcategory alone is broad ("liking one cup is not loving every coffee"), so
    // it carries less weight than an exact product, shop offering or one experience.
    const specificityOf = (c: AssociativeCue): number => {
      const base =
        c.kind === 'goods-category'
          ? 0.35
          : c.kind === 'goods-subcategory'
            ? 0.5
            : c.kind === 'goods-product'
              ? 1.8
              : c.kind === 'goods-offering'
                ? 1.4
                : c.kind === 'goods-experience'
                  ? 1.8
                  : 1;
      return base * (eventBoosted?.has(cueIndexKey(c)) === true ? 1.5 : 1);
    };
    const distinctiveness =
      matchedCues
        .slice(0, 4)
        .reduce(
          (sum, c) => sum + specificityOf(c) / Math.max(1, matchCount.get(cueIndexKey(c)) ?? 1),
          0,
        ) / Math.min(4, Math.max(1, matchedCues.length));
    // Independent families only: goods category/subcategory/product share one `goods` family,
    // so category + subcategory never count as two independent co-occurring clues.
    const cooccurrence = 1 + 0.35 * Math.max(0, matchedFamilies.length - 1);
    const signature = matchedCues.map(cueIndexKey).sort().join('|');
    const sameSignature = history.filter(
      (record) =>
        record.entryId === entry.id && record.cueSignature === signature && record.depth !== 'L0',
    ).length;
    const habituation = 1 / (1 + 2 * sameSignature);
    const concern = concernScore(entry, concerns);
    const raw =
      (distinctiveness * 0.55 +
        cooccurrence * 0.25 * distinctiveness +
        concern * 0.2 +
        (concern > 0 ? 0.15 : 0)) *
      hopFactor *
      habituation *
      (1 - 0.55 * competition) *
      (input.seed === undefined ? 1 : seededJitter(input.seed, entry.id));
    let suppressedBy: AssociativeCandidate['suppressedBy'];
    const isRecentlyShown =
      recentEntries.has(entry.id) ||
      (entry.evidenceId !== undefined &&
        (recentEvidence.has(entry.evidenceId) || recentEntries.has(entry.evidenceId)));
    if (emergency) suppressedBy = 'attention';
    else if (isRecentlyShown) suppressedBy = 'recently-shown';
    else if (habituation < 0.34) suppressedBy = 'habituated';
    else if (competition >= 0.9 && concern < 0.5) suppressedBy = 'attention';
    const threshold = policy.l2Threshold * (1 + 0.5 * competition);
    // Everyday presence of one person/place or a generic goods category is not enough evidence
    // for a full snippet; a specific episodic cue (exact product, turning point, festival or a
    // just-heard event naming the entity) or corroboration across independent families is.
    const specificCue =
      eventBoosted !== undefined && eventBoosted.size > 0
        ? true
        : matchedCues.some(
            (c) =>
              c.kind === 'goods-product' ||
              c.kind === 'goods-offering' ||
              c.kind === 'goods-experience' ||
              c.kind === 'turning-point' ||
              c.kind === 'emotion' ||
              c.kind === 'festival',
          );
    // A place named in exactly one experience is itself a rare location pointer; adding a
    // corroborating time/self/organization cue (e.g. snowy revisit) keeps it valid, whereas
    // ambient person+place(+activity) co-presence still requires corroboration.
    const hasCorroboratingFamily = matchedFamilies.some(
      (family) => family === 'time' || family === 'self' || family === 'organization',
    );
    const uniquePlace =
      !specificCue &&
      matchedCues.some((c) => c.kind === 'place' && (matchCount.get(cueIndexKey(c)) ?? 1) === 1) &&
      ((matchedFamilies.length === 1 && matchedCues.length === 1) || hasCorroboratingFamily);
    // Person, place and an ordinary activity stage (e.g. sleeping at home) are ambient scene
    // context; three ambient families alone are still routine. Independent corroboration needs
    // at least minIndependentFamilies including a time/self/organization family, unless a
    // specific episodic cue or a unique place pointer already carries the evidence.
    const sufficientEvidence =
      specificCue ||
      uniquePlace ||
      (matchedFamilies.length >= policy.minIndependentFamilies && hasCorroboratingFamily);
    if (suppressedBy === undefined && raw < threshold) suppressedBy = 'below-threshold';
    else if (suppressedBy === undefined && !sufficientEvidence)
      suppressedBy = 'insufficient-evidence';
    candidates.push({
      entryId: entry.id,
      entry,
      matchedCues,
      matchedFamilies,
      distinctiveness,
      cooccurrence,
      habituation,
      concern,
      score: raw,
      hops,
      ...(suppressedBy === undefined ? {} : { suppressedBy }),
    });
  };
  const directIds: string[] = [];
  for (const entry of input.entries) {
    if (entry.id === '' || directIds.includes(entry.id)) continue;
    const entryCues = index.entryCues.get(entry.id) ?? [];
    const eventBoosted = new Set<string>();
    const matchedCues = entryCues.filter((c) =>
      sceneCues.some((s) => {
        if (s.family === c.family && s.kind === c.kind && s.key === c.key) return true;
        // A perceived event mentions a place/person/goods by its visible name or id: that shared
        // entity points at the experience; the event itself is not merged into a new story.
        if (s.family !== 'time' || s.kind !== 'event') return false;
        if (c.family === 'time' || c.family === 'self') return false;
        // Generic goods categories travel inside ordinary place names ("咖啡馆" contains "咖啡");
        // an event mentioning a shop is a place pointer, not a statement about a product category.
        if (c.kind === 'goods-category' || c.kind === 'goods-subcategory') return false;
        const label = c.label === undefined ? '' : norm(c.label);
        const hit =
          (c.key.length >= 2 && s.key.includes(c.key)) ||
          (label.length >= 2 && s.key.includes(label));
        if (hit) eventBoosted.add(cueIndexKey(c));
        return hit;
      }),
    );
    if (matchedCues.length === 0) continue;
    directIds.push(entry.id);
    pushCandidate(entry, matchedCues, 0, 1, eventBoosted);
  }
  // Bounded 1-2 hop sharing: follow a low-frequency shared pointer to its entry, discounted by
  // hopDecay, and never synthesize a joined experience out of two entries. Direct matches win
  // ties; candidates are capped.
  if (policy.maxHops > 0 && directIds.length > 0 && directIds.length < policy.maxCandidates) {
    const neighbors = associativeNeighbors(index, directIds, {
      maxHops: policy.maxHops,
      maxCueFanout: policy.maxCueFanout,
      maxCandidates: Math.min(policy.maxHopCandidates, policy.maxCandidates - directIds.length),
    });
    for (const neighbor of neighbors) {
      const entry = index.entries.get(neighbor.entryId);
      if (entry === undefined) continue;
      const bridge = associativeCuesOfEntry(entry).find(
        (c) => `${c.family}:${c.kind}:${c.key}` === neighbor.viaCue,
      );
      if (bridge === undefined) continue;
      pushCandidate(entry, [bridge], neighbor.hops, Math.pow(policy.hopDecay, neighbor.hops));
    }
  }
  candidates.sort(
    (a, b) =>
      b.score - a.score || b.entry.at - a.entry.at || a.entryId.localeCompare(b.entryId, 'en'),
  );
  return { candidates, competition, sceneCues, policy };
}

export type AssociativeDepth = 'L0' | 'L1' | 'L2' | 'L3';

export type AssociativeFamiliarity = {
  readonly place?: string;
  readonly visits: number;
  readonly text: string;
};

export type AssociativePlan = {
  readonly version: typeof ASSOCIATIVE_RECALL_VERSION;
  readonly variant: 'facts' | 'thought';
  readonly depth: AssociativeDepth;
  readonly suppressionReason: string;
  readonly trigger?: 'scene-change' | 'free-window';
  readonly cueSources: readonly string[];
  readonly matchedCueFamilies: readonly string[];
  /** Cue kinds that actually matched the selected candidate (or the familiarity place cue). */
  readonly matchedCueKinds: readonly string[];
  /** Exact cue keys (`family:kind:key`) of the selected L2 candidate, for diagnostics. */
  readonly matchedCueKeys?: readonly string[];
  /** Pointer/origin of the selected entry (`episode`/`jot`/`lifeSpine`/`encounter`/`familiarity`). */
  readonly entrySource?: string;
  readonly score: number;
  readonly seed: number;
  readonly competition: number;
  readonly candidatesConsidered: number;
  readonly entryId?: string;
  readonly cueSignature?: string;
  readonly evidenceId?: string;
  readonly shownText?: string;
  readonly familiarity?: AssociativeFamiliarity;
};

export type PlanAssociativeRecallInput = Omit<EvaluateInput, 'seed'> & {
  readonly actorId: string;
  readonly turnId: string;
  readonly seed: string | number;
  readonly variant?: 'facts' | 'thought';
  /** Adapter gate: the scene had an effective change since the last wake. */
  readonly sceneChanged?: boolean;
  /** Adapter gate: this wake is an existing idle/rest/pre-sleep window. */
  readonly freeWindow?: boolean;
};

const quoteProvenance = (entry: AssociativeEntry): string => {
  const parts = [
    entry.atLabel ?? `t=${entry.at}`,
    entry.learnedAt !== undefined && entry.learnedAt !== entry.at
      ? `得知于 t=${entry.learnedAt}`
      : '',
    entry.correctedAt !== undefined ? `更正于 t=${entry.correctedAt}` : '',
    entry.evidenceId ?? entry.id,
  ].filter((part) => part !== '');
  return parts.join('，');
};

/** The one-line snippet: fact + provenance only, never a hint, request or recommendation. */
export function associativeSnippetText(
  entry: AssociativeEntry,
  variant: 'facts' | 'thought' = 'facts',
): string {
  const fact = `${entry.text.trim()}（${quoteProvenance(entry)}）`;
  if (variant === 'thought') return `脑子里闪过的念头：${fact}`;
  return fact;
}

/**
 * Decide this natural wake's associative depth (L0/L1/L2). At most one snippet; L0 is the normal
 * result. The trace-ready plan records cues, suppression reason and what (if anything) was shown.
 */
export function planAssociativeRecall(input: PlanAssociativeRecallInput): AssociativePlan {
  const variant = input.variant ?? 'facts';
  const seed = associativeSeedOf(input.seed, input.actorId, input.turnId);
  const { candidates, competition, sceneCues, policy } = evaluateAssociativeCandidates({
    ...input,
    seed,
  });
  const cueSources = dedupeCues(sceneCues).map((c) => `${c.family}:${c.kind}`);
  const trigger: 'scene-change' | 'free-window' | undefined =
    input.sceneChanged === true
      ? 'scene-change'
      : input.freeWindow === true
        ? 'free-window'
        : undefined;
  const base = {
    version: ASSOCIATIVE_RECALL_VERSION,
    variant,
    seed,
    competition,
    cueSources,
    candidatesConsidered: candidates.length,
    ...(trigger === undefined ? {} : { trigger }),
  } as const;
  if (isEmergencyScene(input.scene)) {
    return {
      ...base,
      depth: 'L0',
      suppressionReason: 'attention',
      matchedCueFamilies: [],
      matchedCueKinds: [],
      score: 0,
    };
  }
  // Two timings only: an effective scene change, or an existing idle/rest/pre-sleep window.
  if (input.sceneChanged !== true && input.freeWindow !== true) {
    return {
      ...base,
      depth: 'L0',
      suppressionReason: 'no-scene-change',
      matchedCueFamilies: [],
      matchedCueKinds: [],
      score: 0,
    };
  }
  if (input.entries.length === 0 || sceneCues.length === 0) {
    return {
      ...base,
      depth: 'L0',
      suppressionReason: input.entries.length === 0 ? 'no-experiences' : 'no-cues',
      matchedCueFamilies: [],
      matchedCueKinds: [],
      score: 0,
    };
  }
  const best = candidates[0];
  if (best !== undefined && best.suppressedBy === undefined) {
    const signature = best.matchedCues.map(cueIndexKey).sort().join('|');
    const shownText = associativeSnippetText(best.entry, variant);
    return {
      ...base,
      depth: 'L2',
      suppressionReason: 'shown',
      matchedCueFamilies: best.matchedFamilies,
      matchedCueKinds: [
        ...new Set(best.matchedCues.map((item) => `${item.family}:${item.kind}`)),
      ].sort(),
      matchedCueKeys: best.matchedCues.map(cueIndexKey).sort(),
      ...(best.entry.source === undefined ? {} : { entrySource: best.entry.source }),
      score: best.score,
      entryId: best.entryId,
      evidenceId: best.entry.evidenceId ?? best.entry.id,
      cueSignature: signature,
      shownText,
    };
  }
  // L1 is only familiarity grounded in real prior experiences at this place, never a fabricated
  // scene, and still yields to attention competition and recent habituation.
  const placeCue = sceneCues.find((c) => c.family === 'place' && c.kind === 'place');
  if (placeCue !== undefined && competition < 0.9 && policy.familiarityVisits > 0) {
    const visits = input.entries.filter((entry) =>
      associativeCuesOfEntry(entry).some(
        (c) => c.family === 'place' && c.kind === 'place' && c.key === placeCue.key,
      ),
    ).length;
    if (visits >= policy.familiarityVisits) {
      const history = input.shownHistory ?? [];
      // Familiarity is a first-recognition signal: once said for a place, or once the place has
      // become routine (more than familiarityMaxVisits experiences), it stays quiet instead of
      // recurring every cross-wake window.
      const shownBefore = history.some(
        (record) =>
          record.depth === 'L1' && record.family === 'place' && record.entryId === placeCue.key,
      );
      const tooFrequent = policy.familiarityMaxVisits > 0 && visits > policy.familiarityMaxVisits;
      if (!shownBefore && !tooFrequent) {
        const label = placeLabelOf(input.scene.place) ?? placeCue.label ?? placeCue.key;
        return {
          ...base,
          depth: 'L1',
          suppressionReason: 'familiarity',
          matchedCueFamilies: best?.matchedFamilies ?? ['place'],
          matchedCueKinds: ['place:place'],
          entrySource: 'familiarity',
          score: best?.score ?? 0,
          entryId: placeCue.key,
          cueSignature: `place:place:${placeCue.key}`,
          familiarity: {
            ...(label === undefined ? {} : { place: label }),
            visits,
            text: `${variant === 'thought' ? '脑子里闪过的念头：' : ''}以前来过${label ?? '这里'}几次（共 ${visits} 次经历）。`,
          },
        };
      }
      return {
        ...base,
        depth: 'L0',
        suppressionReason: 'habituated',
        matchedCueFamilies: best?.matchedFamilies ?? ['place'],
        matchedCueKinds: best
          ? [...new Set(best.matchedCues.map((item) => `${item.family}:${item.kind}`))].sort()
          : ['place:place'],
        ...(best === undefined ? {} : { entrySource: best.entry.source }),
        score: best?.score ?? 0,
        ...(best === undefined ? {} : { entryId: best.entryId }),
      };
    }
  }
  return {
    ...base,
    depth: 'L0',
    suppressionReason:
      best === undefined
        ? candidates.length === 0
          ? 'no-match'
          : 'below-threshold'
        : (best.suppressedBy ?? 'below-threshold'),
    matchedCueFamilies: best?.matchedFamilies ?? [],
    matchedCueKinds:
      best === undefined
        ? []
        : [...new Set(best.matchedCues.map((item) => `${item.family}:${item.kind}`))].sort(),
    ...(best === undefined ? {} : { entrySource: best.entry.source }),
    score: best?.score ?? 0,
    ...(best === undefined ? {} : { entryId: best.entryId }),
  };
}

/** Convert a plan into the bounded read-only trace record kept with a wake. */
export function associativeTraceOf(plan: AssociativePlan): Record<string, unknown> {
  return {
    version: plan.version,
    variant: plan.variant,
    depth: plan.depth,
    suppressionReason: plan.suppressionReason,
    ...(plan.trigger === undefined ? {} : { trigger: plan.trigger }),
    cueSources: [...plan.cueSources],
    matchedCueFamilies: [...plan.matchedCueFamilies],
    matchedCueKinds: [...plan.matchedCueKinds],
    ...(plan.matchedCueKeys === undefined ? {} : { matchedCueKeys: [...plan.matchedCueKeys] }),
    ...(plan.entrySource === undefined ? {} : { entrySource: plan.entrySource }),
    score: Number(plan.score.toFixed(4)),
    seed: plan.seed,
    competition: Number(plan.competition.toFixed(4)),
    candidatesConsidered: plan.candidatesConsidered,
    ...(plan.entryId === undefined ? {} : { entryId: plan.entryId }),
    ...(plan.cueSignature === undefined ? {} : { cueSignature: plan.cueSignature }),
    ...(plan.evidenceId === undefined ? {} : { evidenceId: plan.evidenceId }),
    ...(plan.shownText === undefined ? {} : { shownText: plan.shownText }),
    ...(plan.familiarity === undefined ? {} : { family: 'place', familiarity: plan.familiarity }),
  };
}

/** Prior trace records usable as `shownHistory` for the next wake. */
export function associativeHistoryOfTraces(
  traces: readonly Readonly<Record<string, unknown>>[],
): AssociativeShownRecord[] {
  const out: AssociativeShownRecord[] = [];
  for (const trace of traces) {
    const depth = trace.depth;
    if (depth !== 'L0' && depth !== 'L1' && depth !== 'L2' && depth !== 'L3') continue;
    out.push({
      ...(typeof trace.turnId === 'string' ? { turnId: trace.turnId } : {}),
      ...(typeof trace.at === 'number' ? { at: trace.at } : {}),
      depth,
      ...(typeof trace.entryId === 'string' ? { entryId: trace.entryId } : {}),
      ...(typeof trace.evidenceId === 'string' ? { evidenceId: trace.evidenceId } : {}),
      ...(typeof trace.cueSignature === 'string' ? { cueSignature: trace.cueSignature } : {}),
      ...(typeof trace.family === 'string' ? { family: trace.family } : {}),
    });
  }
  return out;
}
