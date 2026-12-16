/**
 * The natural perception section and the life-scheduler free-time wake wording render only when
 * the town sends them; legacy context keeps the historical dossier and wake bytes.
 */
import { describe, expect, test } from 'vitest';
import { renderDossier, renderDossierV2, renderWake } from './dossier';
import { wakeReasonText } from './plainText';
import { estimateTokens } from './tokens';

const standing = {
  version: 'resident-standing-v1',
  name: '阿甲',
  now: 'Day 2 · 09:00',
  day: 2,
  place: { id: 'tea', name: '茶馆' },
  residence: { id: 'home', name: '住宅' },
  body: { energy: 80, satiety: 70, health: 100 },
  balance: 120,
  job: null,
  roles: [],
  rolesTotal: 0,
  household: [],
  householdTotal: 0,
  educationScore: 50,
  inTownSince: 'founding',
  acquaintances: [],
  acquaintancesTotal: 0,
  provenance: 'world-fact',
};

const baseContext = (extra: Record<string, unknown> = {}) => ({
  identity: { id: 'r1', displayName: '阿甲', background: '', provenance: 'initial-background' },
  wakeReason: 'free-activity',
  simulationTime: 120_600_000,
  revision: 1,
  clock: { now: 'Day 2 · 09:30', nowMs: 120_600_000, dayLengthMs: 86_400_000 },
  budget: { maxCallsPerTurn: 40, usedCalls: 0 },
  standing,
  memories: { items: [], total: 0 },
  ...extra,
});

const perception = (total = 14) => ({
  version: 'resident-perception-v1',
  body: {
    satiety: 10,
    energy: 35,
    health: 80,
    ill: false,
    activityStage: 'idle',
  },
  weather: { kind: 'rainy', label: '下雨', since: 120_000_000 },
  here: {
    place: { id: 'tea', name: '茶馆' },
    people: [{ id: 'r2', name: '王二' }],
    totalPeople: 1,
    counters: [],
    totalCounters: 0,
    publicPosts: [],
    totalPublicPosts: 0,
  },
  unread: { items: [], total: 0 },
  appointments: { items: [], total: 0 },
  stakes: { lines: [], total: 0 },
  attention: {
    items: [
      { kind: 'body', text: '身体：饱腹 10，精力 35，健康 80', critical: true },
      { kind: 'here', text: '所在：茶馆；身边 1 人：王二' },
      { kind: 'message', text: '未读私信（王二）：「今晚对账」' },
    ],
    total,
  },
});

describe('natural perception dossier', () => {
  test('legacy contexts keep their dossier without the perception section', () => {
    const context = baseContext();
    const v1 = renderDossier(context, 3_600);
    const v2 = renderDossierV2(context, 3_600);
    expect(v1.text).not.toContain('【此刻感知】');
    expect(v2.text).not.toContain('【此刻感知】');
  });

  test('both dossier versions render the sent perception section, critical lines and bounded rest', () => {
    const context = baseContext({ perception: perception(14) });
    for (const rendered of [renderDossier(context, 3_600), renderDossierV2(context, 3_600)]) {
      expect(rendered.text).toContain('【此刻感知】');
      expect(rendered.text).toContain('身体：饱腹 10，精力 35，健康 80');
      expect(rendered.text).toContain('未读私信（王二）：「今晚对账」');
      expect(rendered.text).toContain('另有 11 条感知未列出');
      expect(rendered.tokens).toBeLessThanOrEqual(3_600);
    }
  });

  test('a critical perception line survives a very small budget', () => {
    const context = baseContext({ perception: perception(14) });
    const rendered = renderDossier(context, 160);
    expect(rendered.text).toContain('身体：饱腹 10，精力 35，健康 80');
    expect(rendered.tokens).toBeLessThanOrEqual(160);
  });
});

describe('objective free-life wake wording', () => {
  test('life-scheduler changes only the free-activity wording; legacy keeps its phrase', () => {
    expect(wakeReasonText('free-activity', (id) => id)).toBe(
      '到了你给自己约定的醒来时间，或一段空闲',
    );
    expect(wakeReasonText('free-activity', (id) => id, true)).toBe('此刻空闲，没有必须完成的事');
    const legacy = renderWake(baseContext(), 2_000);
    const scheduled = renderWake(
      baseContext({ lifeScheduler: { version: 'life-scheduler-v1' } }),
      2_000,
    );
    expect(legacy.text).toContain('到了你给自己约定的醒来时间，或一段空闲');
    expect(scheduled.text).toContain('此刻空闲，没有必须完成的事');
    expect(scheduled.text).not.toContain('到了你给自己约定的醒来时间');
    expect(estimateTokens(scheduled.text)).toBeLessThanOrEqual(2_000);
  });
});
