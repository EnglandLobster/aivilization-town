import { describe, expect, test } from 'vitest';
import {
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
      shownHistory: [
        { depth: first.depth, family: 'place', ...(first.entryId && { entryId: first.entryId }) },
      ],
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
