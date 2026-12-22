import { describe, expect, test } from 'vitest';
import {
  ASSOCIATIVE_RECALL_VERSION,
  associativeHistoryOfTraces,
  associativeNeighbors,
  associativeSceneSignature,
  associativeSeedOf,
  associativeSnippetText,
  associativeTraceOf,
  attentionCompetitionOf,
  buildAssociativeIndex,
  evaluateAssociativeCandidates,
  planAssociativeRecall,
  type AssociativeEntry,
  type AssociativeScene,
} from './associativeRecall';

const DAY = 86_400_000;
const shop = { id: 'bai-lu', name: '白鹿咖啡馆' };
const otherShop = { id: 'nan-jie', name: '南街咖啡铺' };

const cafeEntry: AssociativeEntry = {
  id: 'E1',
  at: 9 * DAY,
  atLabel: '第 9 天 15:00',
  learnedAt: 10 * DAY,
  correctedAt: 12 * DAY,
  text: '圣诞节下雪，我和小雪第一次在白鹿咖啡馆约会，她推荐黄油拿铁，我觉得好喝。',
  people: ['r2'],
  place: shop,
  goods: [
    {
      category: '咖啡',
      subcategory: '拿铁',
      product: '黄油拿铁',
      experience: '第一次约会',
      place: 'bai-lu',
    },
  ],
  season: '冬',
  festival: '春节',
  weather: 'snowy',
  activity: 'walking',
  evidenceId: 'E1',
};

type SceneExtra = { readonly [K in keyof AssociativeScene]?: AssociativeScene[K] | undefined };

const scene = (extra: SceneExtra = {}): AssociativeScene => {
  const base: Record<string, unknown> = {
    at: 190 * DAY,
    place: shop,
    people: ['r2'],
    season: '冬',
    festival: '春节',
    weather: 'snowy',
    activity: 'walking',
    attention: { activityStage: 'walking', items: [{ kind: 'here', text: '所在：白鹿咖啡馆' }] },
  };
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete base[key];
    else base[key] = value;
  }
  return base as AssociativeScene;
};

const plan = (
  sceneExtra: SceneExtra = {},
  options: {
    readonly entries?: readonly AssociativeEntry[];
    readonly history?: Parameters<typeof planAssociativeRecall>[0]['shownHistory'];
    readonly concerns?: readonly string[];
    readonly turnId?: string;
    readonly variant?: 'facts' | 'thought';
    readonly sceneChanged?: boolean;
    readonly freeWindow?: boolean;
  } = {},
) =>
  planAssociativeRecall({
    scene: scene(sceneExtra),
    entries: options.entries ?? [cafeEntry],
    shownHistory: options.history ?? [],
    concerns: options.concerns ?? [],
    seed: 'town-seed',
    actorId: 'r2',
    turnId: options.turnId ?? 'turn-1',
    variant: options.variant ?? 'facts',
    sceneChanged: options.sceneChanged ?? true,
    ...(options.freeWindow === undefined ? {} : { freeWindow: options.freeWindow }),
  });

describe('multi-entry associative index and snippet wording', () => {
  test('index is rebuildable from pointers and normalizes cues deterministically', () => {
    const one = buildAssociativeIndex([cafeEntry]);
    const two = buildAssociativeIndex([cafeEntry]);
    expect(one.entryCues.get('E1')).toEqual(two.entryCues.get('E1'));
    expect(one.cues.get('place:place:bai-lu')?.has('E1')).toBe(true);
    expect(one.cues.get('goods:goods-product:product:黄油拿铁')?.has('E1')).toBe(true);
    expect(one.cues.get('goods:goods-offering:offering:bai-lu|黄油拿铁')?.has('E1')).toBe(true);
    expect(one.cues.get('time:season:冬')?.has('E1')).toBe(true);
    expect(one.cues.get('time:festival:春节')?.has('E1')).toBe(true);
    expect(one.cues.get('time:weather:snowy')?.has('E1')).toBe(true);
    expect(one.cues.get('activity:activity:walking')?.has('E1')).toBe(true);
  });

  test('same product at a different shop links by product type, while a generic category alone does not', () => {
    const isolated: AssociativeEntry = {
      id: 'E1',
      at: 9 * DAY,
      atLabel: '第 9 天 15:00',
      learnedAt: 9 * DAY,
      correctedAt: 12 * DAY,
      text: cafeEntry.text,
      place: shop,
      ...(cafeEntry.goods === undefined ? {} : { goods: cafeEntry.goods }),
      evidenceId: 'E1',
    };
    const elsewhere = evaluateAssociativeCandidates({
      scene: {
        at: 190 * DAY,
        place: otherShop,
        goods: [{ product: '黄油拿铁', place: 'nan-jie' }],
      },
      entries: [isolated],
    });
    const match = elsewhere.candidates.find((item) => item.entryId === 'E1');
    // Same product type ("别店同款") reaches the experience, but only through the goods family:
    // it is not treated as the same shop offering or the same place.
    expect(match).toBeDefined();
    expect(match?.matchedFamilies).toEqual(['goods']);
    expect(match?.suppressedBy).toBeUndefined();
    // Seeing only the generic category/subcategory elsewhere (different product) is too broad.
    const categoryOnly = evaluateAssociativeCandidates({
      scene: {
        at: 190 * DAY,
        place: otherShop,
        goods: [{ category: '咖啡', subcategory: '拿铁', place: 'nan-jie' }],
      },
      entries: [isolated],
    });
    expect(categoryOnly.candidates.find((item) => item.entryId === 'E1')?.suppressedBy).toBe(
      'below-threshold',
    );
  });

  test('snippet states fact and provenance only; both variants explain nothing extra', () => {
    const facts = associativeSnippetText(cafeEntry, 'facts');
    expect(facts).toContain('白鹿咖啡馆');
    expect(facts).toContain('E1');
    expect(facts).toContain('事后才得知');
    expect(facts).toContain('后来更正过');
    expect(facts).not.toContain('脑子里闪过的念头');
    const thought = associativeSnippetText(cafeEntry, 'thought');
    expect(thought.startsWith('脑子里闪过的念头：')).toBe(true);
    for (const text of [facts, thought]) {
      expect(text).not.toMatch(/你应该|联系她|回去看看|别错过|不妨|或许该|请忽略/u);
    }
  });

  test('pharmacy of factors: rare cue outranks a common place and common place alone stays L0', () => {
    const common = shop;
    const many: AssociativeEntry[] = Array.from({ length: 10 }, (_, index) => ({
      id: `C${index + 1}`,
      at: (index + 1) * DAY,
      text: `第 ${index + 1} 次路过白鹿咖啡馆`,
      place: common,
      evidenceId: `C${index + 1}`,
    }));
    const rare: AssociativeEntry = {
      id: 'R1',
      at: DAY,
      text: '在山顶小亭看日落',
      place: { id: 'hilltop', name: '山顶小亭' },
      evidenceId: 'R1',
    };
    const result = evaluateAssociativeCandidates({
      scene: scene({
        people: [],
        place: common,
        activity: 'idle',
        attention: { activityStage: 'idle' },
      }),
      entries: [...many, rare],
    });
    const rareCandidate = result.candidates.find((item) => item.entryId === 'R1');
    const commonCandidate = result.candidates.find((item) => item.entryId === 'C1');
    expect(rareCandidate).toBeUndefined(); // not a scene cue at all
    expect(commonCandidate?.suppressedBy).toBe('below-threshold');
    const atHill = plan(
      {
        place: { id: 'hilltop', name: '山顶小亭' },
        people: [],
        activity: 'idle',
        attention: { activityStage: 'idle' },
      },
      { entries: [...many, rare] },
    );
    expect(atHill.depth).toBe('L2');
    expect(atHill.entryId).toBe('R1');
  });

  test('category and subcategory share one goods family (independent co-occurrence not double-counted)', () => {
    const goodsOnly: AssociativeEntry = {
      id: 'G1',
      at: DAY,
      text: '第一次喝到黄油拿铁。',
      place: shop,
      goods: [{ category: '咖啡', subcategory: '拿铁', place: 'bai-lu' }],
      evidenceId: 'G1',
    };
    const result = evaluateAssociativeCandidates({
      scene: scene({
        people: [],
        activity: 'walking',
        attention: { activityStage: 'walking' },
        goods: [{ category: '咖啡', subcategory: '拿铁', place: 'bai-lu' }],
      }),
      entries: [goodsOnly],
    });
    const candidate = result.candidates.find((item) => item.entryId === 'G1');
    expect(candidate).toBeDefined();
    expect(candidate?.matchedFamilies).toEqual(['goods', 'place']);
    expect(candidate?.cooccurrence).toBeCloseTo(1.35);
    const onlyCategory = evaluateAssociativeCandidates({
      scene: {
        at: 190 * DAY,
        activity: 'walking',
        attention: { activityStage: 'walking' },
        goods: [{ category: '咖啡' }],
      },
      entries: [goodsOnly],
    }).candidates.find((item) => item.entryId === 'G1');
    expect(onlyCategory?.matchedFamilies).toEqual(['goods']);
    expect(onlyCategory?.cooccurrence).toBe(1);
  });

  test('habituation and cross-wake suppression stop replaying the same experience', () => {
    const first = plan({}, { sceneChanged: true });
    expect(first.depth).toBe('L2');
    expect(first.entryId).toBe('E1');
    const trace = associativeTraceOf(first);
    const sameSignature = plan(
      {},
      { sceneChanged: true, history: associativeHistoryOfTraces([trace]) },
    );
    expect(sameSignature.depth).toBe('L0');
    // Even a different scene cue leading to the same entry is suppressed across recent wakes.
    const otherCue = plan(
      {
        place: { id: 'river', name: '河边' },
        season: '夏',
        weather: 'sunny',
        goods: [],
        people: ['r2'],
      },
      { sceneChanged: true, history: associativeHistoryOfTraces([trace]) },
    );
    expect(otherCue.depth).toBe('L0');
    expect(['recently-shown', 'below-threshold', 'habituated']).toContain(
      otherCue.suppressionReason,
    );
  });

  test('sixth factor: attention competition nearly silences urgent/negotiation and loosens idle/sleep', () => {
    expect(
      attentionCompetitionOf(scene({ attention: { activityStage: 'working', items: [] } })),
    ).toBeGreaterThan(
      attentionCompetitionOf(scene({ attention: { activityStage: 'walking', items: [] } })),
    );
    expect(
      attentionCompetitionOf(scene({ attention: { activityStage: 'sleeping', items: [] } })),
    ).toBeLessThan(
      attentionCompetitionOf(scene({ attention: { activityStage: 'walking', items: [] } })),
    );
    const critical = plan({
      attention: {
        critical: true,
        activityStage: 'walking',
        items: [{ kind: 'other', text: '赶去医院', critical: true }],
      },
    });
    expect(critical.depth).toBe('L0');
    expect(['attention', 'below-threshold']).toContain(critical.suppressionReason);
    const negotiation = plan({
      pendingRequests: 1,
      attention: { activityStage: 'walking', items: [] },
    });
    expect(negotiation.depth).toBe('L0');
    expect(negotiation.suppressionReason).toBe('attention');
    const busy = plan({ attention: { activityStage: 'working', items: [] } });
    const idle = plan({ attention: { activityStage: 'idle', items: [] } });
    expect(idle.score).toBeGreaterThan(busy.score);
    // The always-present baseline location line does not turn a loose walking/idle wake into busy;
    // an extra nearby change or message does raise attention competition.
    const baselineHere = scene({
      attention: {
        activityStage: 'walking',
        items: [{ kind: 'here', text: '所在：白鹿咖啡馆（此刻身边没有别人）' }],
      },
    });
    expect(attentionCompetitionOf(baselineHere)).toBeLessThan(0.35);
    const nearbyChange = scene({
      attention: {
        activityStage: 'walking',
        items: [
          { kind: 'here', text: '所在：白鹿咖啡馆（此刻身边没有别人）' },
          { kind: 'here', text: '这里的柜台：白鹿咖啡馆 sells 咖啡 at 10' },
        ],
      },
    });
    expect(attentionCompetitionOf(nearbyChange)).toBeGreaterThanOrEqual(0.45);
    // Baseline household membership and rolling earnings are always present on a wake; they do
    // not turn an idle/walking window busy, while a pending family proposal or a real debt does.
    const baselineStakes = scene({
      attention: {
        activityStage: 'walking',
        items: [
          { kind: 'family', text: '家里：伴侣 阿青；亲属 小满' },
          { kind: 'business', text: '收入：近 7 天你挣了 120 元' },
        ],
      },
    });
    expect(attentionCompetitionOf(baselineStakes)).toBeLessThan(0.35);
    const pendingFamily = scene({
      attention: {
        activityStage: 'walking',
        items: [{ kind: 'family', text: '家里：伴侣 阿青；有 1 份待你回应的提议' }],
      },
    });
    expect(attentionCompetitionOf(pendingFamily)).toBeGreaterThanOrEqual(0.45);
    const activeDebt = scene({
      attention: {
        activityStage: 'walking',
        items: [{ kind: 'business', text: '账：你欠阿禾（r2） 200 元，明天到期' }],
      },
    });
    expect(attentionCompetitionOf(activeDebt)).toBeGreaterThanOrEqual(0.45);
  });

  test('sixth factor: resident concerns from own intentions/goals raise a candidate', () => {
    const lowConcern = evaluateAssociativeCandidates({
      scene: scene({ attention: { activityStage: 'idle', items: [] } }),
      entries: [cafeEntry],
    }).candidates.find((item) => item.entryId === 'E1');
    const highConcern = evaluateAssociativeCandidates({
      scene: scene({ attention: { activityStage: 'idle', items: [] } }),
      entries: [cafeEntry],
      concerns: ['想把白鹿咖啡馆的拿铁配方学回来，自己开一家咖啡店'],
    }).candidates.find((item) => item.entryId === 'E1');
    expect(lowConcern?.concern).toBe(0);
    expect(highConcern?.concern).toBeGreaterThan(0);
    expect(highConcern!.score).toBeGreaterThan(lowConcern!.score);
  });

  test('L1 familiarity is grounded in prior visits and not fabricated', () => {
    const visits: AssociativeEntry[] = Array.from({ length: 4 }, (_, index) => ({
      id: `V${index + 1}`,
      at: (index + 1) * DAY,
      text: `去白鹿咖啡馆坐了坐，第 ${index + 1} 次`,
      place: shop,
      evidenceId: `V${index + 1}`,
    }));
    const l1 = planAssociativeRecall({
      scene: {
        at: 190 * DAY,
        place: shop,
        people: [],
        activity: 'idle',
        goods: [],
        attention: { activityStage: 'idle', items: [] },
      },
      entries: visits,
      seed: 'town-seed',
      actorId: 'r2',
      turnId: 'turn-1',
      sceneChanged: true,
    });
    expect(l1.depth).toBe('L1');
    expect(l1.familiarity?.visits).toBe(4);
    expect(l1.familiarity?.text).toContain('以前来过');
  });

  test('L1 familiarity stays quiet at routine places and never recurs at the same place', () => {
    const visits = (count: number): AssociativeEntry[] =>
      Array.from({ length: count }, (_, index) => ({
        id: `V${index + 1}`,
        at: (index + 1) * DAY,
        text: `去白鹿咖啡馆坐了坐，第 ${index + 1} 次`,
        place: shop,
        evidenceId: `V${index + 1}`,
      }));
    const sceneAt = (): AssociativeScene => ({
      at: 190 * DAY,
      place: shop,
      people: [],
      activity: 'idle',
      goods: [],
      attention: { activityStage: 'idle', items: [] },
    });
    const routine = planAssociativeRecall({
      scene: sceneAt(),
      entries: visits(5),
      seed: 'town-seed',
      actorId: 'r2',
      turnId: 'routine',
      sceneChanged: true,
    });
    expect(routine.depth).toBe('L0');
    expect(routine.suppressionReason).toBe('habituated');
    const first = planAssociativeRecall({
      scene: sceneAt(),
      entries: visits(3),
      seed: 'town-seed',
      actorId: 'r2',
      turnId: 'first-l1',
      sceneChanged: true,
    });
    expect(first.depth).toBe('L1');
    const later = planAssociativeRecall({
      scene: sceneAt(),
      entries: visits(3),
      shownHistory: associativeHistoryOfTraces([associativeTraceOf(first)]),
      seed: 'town-seed',
      actorId: 'r2',
      turnId: 'later-l1',
      sceneChanged: true,
      freeWindow: true,
    });
    expect(later.depth).toBe('L0');
    expect(later.suppressionReason).toBe('habituated');
  });

  test('everyday person+place alone is insufficient evidence; corroboration or a specific cue is enough', () => {
    const home = { id: 'county-home-5', name: '南巷五号院' };
    const daily: AssociativeEntry = {
      id: 'D1',
      at: DAY,
      text: '在家和邻居一起吃饭。',
      people: ['r2'],
      place: home,
      evidenceId: 'D1',
    };
    const sceneAt = (extra: Partial<Omit<AssociativeScene, 'at'>> = {}): AssociativeScene => ({
      at: 190 * DAY,
      place: home,
      people: ['r2'],
      activity: 'idle',
      goods: [],
      attention: { activityStage: 'idle', items: [] },
      ...extra,
    });
    const alone = planAssociativeRecall({
      scene: sceneAt(),
      entries: [daily],
      seed: 'town-seed',
      actorId: 'r2',
      turnId: 'alone',
      sceneChanged: true,
    });
    expect(alone.depth).toBe('L0');
    expect(alone.suppressionReason).toBe('insufficient-evidence');
    // A routine activity stage (sleeping at home with a household member) is still ambient
    // context, not enough corroboration for a full snippet.
    const sleeping = planAssociativeRecall({
      scene: sceneAt({
        activity: 'sleeping',
        attention: { activityStage: 'sleeping', items: [] },
      }),
      entries: [{ ...daily, activity: 'sleeping' }],
      seed: 'town-seed',
      actorId: 'r2',
      turnId: 'sleeping',
      sceneChanged: true,
    });
    expect(sleeping.depth).toBe('L0');
    expect(sleeping.suppressionReason).toBe('insufficient-evidence');
    const festivalEntry: AssociativeEntry = { ...daily, festival: '春节' };
    const corroborated = planAssociativeRecall({
      scene: sceneAt({ festival: '春节' }),
      entries: [festivalEntry],
      seed: 'town-seed',
      actorId: 'r2',
      turnId: 'festival',
      sceneChanged: true,
    });
    expect(corroborated.depth).toBe('L2');
    expect(corroborated.entryId).toBe('D1');
  });

  test('bounded 1-2 hop lookup follows rare shared nodes and never spreads through a hub', () => {
    const hub: AssociativeEntry[] = Array.from({ length: 6 }, (_, index) => ({
      id: `H${index + 1}`,
      at: (index + 1) * DAY,
      text: `在中心小学第 ${index + 1} 次上课`,
      place: { id: 'county-school', name: '中心小学' },
      evidenceId: `H${index + 1}`,
    }));
    const entries: AssociativeEntry[] = [
      {
        id: 'A',
        at: DAY,
        text: '和好友阿明在旧书店见面',
        place: { id: 'old-book', name: '旧书店' },
        people: ['friend'],
        evidenceId: 'A',
      },
      {
        id: 'B',
        at: 2 * DAY,
        text: '和阿明吃了面',
        place: { id: 'noodle', name: '面馆' },
        people: ['friend'],
        evidenceId: 'B',
      },
      ...hub,
      {
        id: 'H7',
        at: 7 * DAY,
        text: '在中心小学旁边和陌生人说话',
        place: { id: 'county-school', name: '中心小学' },
        evidenceId: 'H7',
      },
    ];
    const index = buildAssociativeIndex(entries);
    const neighbors = associativeNeighbors(index, ['A'], { maxHops: 4, maxCueFanout: 4 });
    expect(neighbors.map((item) => item.entryId)).toContain('B');
    expect(neighbors.every((item) => item.hops <= 2)).toBe(true);
    const fromHub = associativeNeighbors(index, ['H1'], { maxCueFanout: 4 });
    expect(fromHub.map((item) => item.entryId)).not.toContain('H7');
    expect(fromHub.map((item) => item.entryId)).not.toContain('A');
  });

  test('gate: unchanged scene outside a free window does nothing; idle window can still be silent', () => {
    const unchanged = plan({}, { sceneChanged: false, freeWindow: false });
    expect(unchanged.depth).toBe('L0');
    expect(unchanged.suppressionReason).toBe('no-scene-change');
    expect(plan({}, { sceneChanged: false, freeWindow: true }).depth).toBe('L2');
    expect(associativeSceneSignature(scene())).toBe(associativeSceneSignature(scene()));
    expect(associativeSceneSignature(scene())).not.toBe(
      associativeSceneSignature(scene({ weather: 'sunny' })),
    );
  });

  test('independent deterministic seed stream reproduces the same plan and jitter', () => {
    const a = plan({}, { turnId: 'turn-1' });
    const b = plan({}, { turnId: 'turn-1' });
    expect(a).toEqual(b);
    expect(a.seed).toBe(associativeSeedOf('town-seed', 'r2', 'turn-1'));
    expect(a.version).toBe(ASSOCIATIVE_RECALL_VERSION);
    expect(plan({}, { turnId: 'turn-2' }).seed).not.toBe(a.seed);
  });
});

describe('eight deterministic scenarios', () => {
  test('1 ordinary commuting repeated passing stays quiet after the first familiar pass', () => {
    const commute: AssociativeEntry[] = [
      {
        id: 'E1',
        at: DAY,
        text: '早上沿着路口走去上班。',
        place: { id: 'crossroad', name: '十字路口' },
        activity: 'walking',
        evidenceId: 'E1',
      },
      {
        id: 'E2',
        at: 2 * DAY,
        text: '傍晚又路过十字路口。',
        place: { id: 'crossroad', name: '十字路口' },
        activity: 'walking',
        evidenceId: 'E2',
      },
    ];
    const sceneAt: AssociativeScene = {
      at: 190 * DAY,
      place: { id: 'crossroad', name: '十字路口' },
      people: [],
      activity: 'walking',
      goods: [],
      attention: { activityStage: 'walking', items: [] },
    };
    const first = planAssociativeRecall({
      scene: sceneAt,
      entries: commute,
      seed: 'commute-seed',
      actorId: 'r2',
      turnId: 'commute-1',
      sceneChanged: true,
    });
    // The first ordinary pass gives at most a familiarity line; repeated identical passes are
    // habituated and stay blank, never a quota.
    expect(first.depth).toBe('L1');
    expect(first.suppressionReason).toBe('familiarity');
    const repeated = planAssociativeRecall({
      scene: sceneAt,
      entries: commute,
      shownHistory: associativeHistoryOfTraces([associativeTraceOf(first)]),
      seed: 'commute-seed',
      actorId: 'r2',
      turnId: 'commute-2',
      sceneChanged: true,
    });
    expect(repeated.depth).toBe('L0');
    expect(repeated.suppressionReason).toBe('habituated');
  });

  test('2 six months later snow festival revisit of the old shop brings one sourced snippet', () => {
    const result = plan({}, { sceneChanged: true, turnId: 'revisit' });
    expect(result.depth).toBe('L2');
    expect(result.entryId).toBe('E1');
    expect(result.shownText).toContain('白鹿咖啡馆');
    expect(result.shownText).toContain('E1');
    expect(result.matchedCueFamilies).toEqual(expect.arrayContaining(['person', 'place', 'time']));
  });

  test('3 same place while rushing to hospital is almost silent', () => {
    const result = plan({
      attention: {
        critical: true,
        activityStage: 'walking',
        items: [{ kind: 'other', text: '赶往医院', critical: true }],
      },
      event: '赶去医院',
    });
    expect(result.depth).toBe('L0');
    expect(result.shownText).toBeUndefined();
  });

  test('4 suddenly learning the shop will be demolished matches through the named place without inventing causality', () => {
    const result = plan(
      {
        place: { id: 'home', name: '河沿八号院' },
        people: [],
        goods: [],
        season: undefined,
        festival: undefined,
        weather: undefined,
        activity: undefined,
        event: '听说白鹿咖啡馆要拆了',
        attention: { activityStage: 'walking', items: [] },
      },
      { sceneChanged: true },
    );
    expect(result.depth).toBe('L2');
    expect(result.entryId).toBe('E1');
    expect(result.shownText).toContain('白鹿咖啡馆');
    expect(result.matchedCueFamilies).toEqual(['place']);
    // Only the original experience fact + provenance; no fabricated combined story about demolition.
    expect(result.shownText).not.toContain('拆了');
  });

  test('5 a stranger entering the same shop has no experiences, so blank', () => {
    const result = plan({}, { entries: [], sceneChanged: true });
    expect(result.depth).toBe('L0');
    expect(result.suppressionReason).toBe('no-experiences');
  });

  test('6 same product at a different shop links by product type, but a generic category does not', () => {
    const { activity: _activity, ...cafeEntryWithoutActivity } = cafeEntry;
    void _activity;
    const entryNoPerson: AssociativeEntry = { ...cafeEntryWithoutActivity, people: [] };
    const elsewhere = plan(
      {
        place: otherShop,
        people: [],
        goods: [{ product: '黄油拿铁', place: 'nan-jie' }],
        season: undefined,
        festival: undefined,
        weather: undefined,
        activity: undefined,
        attention: { activityStage: 'walking', items: [] },
      },
      { entries: [entryNoPerson], sceneChanged: true },
    );
    // "别店同款" can reach the same experience through the product type, without pretending it
    // was the same shop.
    expect(elsewhere.depth).toBe('L2');
    expect(elsewhere.entryId).toBe('E1');
    expect(elsewhere.matchedCueFamilies).toEqual(['goods']);
    const categoryOnly = plan(
      {
        place: otherShop,
        people: [],
        goods: [{ category: '咖啡', subcategory: '拿铁', place: 'nan-jie' }],
        season: undefined,
        festival: undefined,
        weather: undefined,
        activity: undefined,
        attention: { activityStage: 'walking', items: [] },
      },
      { entries: [entryNoPerson], sceneChanged: true },
    );
    // A generic category/subcategory alone is not "the same cup" and stays silent.
    expect(categoryOnly.depth).toBe('L0');
  });

  test('7 signing with a previously defaulting person defers to necessary info, not spontaneous recall', () => {
    const defaulted: AssociativeEntry = {
      id: 'D1',
      at: 3 * DAY,
      text: '阿贵上次签约后违约，欠了一笔货款。',
      people: ['r9'],
      organization: 'market',
      evidenceId: 'D1',
    };
    const result = plan(
      {
        people: ['r9'],
        attention: { activityStage: 'walking', items: [] },
        pendingRequests: 1,
      },
      { entries: [defaulted], sceneChanged: true },
    );
    // Necessary facts (peerFacts/pending requests) are a separate reliable path and never depend
    // on this spontaneous planner; pending negotiation nearly silences associative recall.
    expect(result.depth).toBe('L0');
    expect(result.suppressionReason).toBe('attention');
    expect(result.shownText).toBeUndefined();
  });
});
