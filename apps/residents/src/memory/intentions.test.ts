/**
 * `resident-intentions-v1` / `resident-temperament-v1`: four-horizon intentions coexist and may
 * conflict; only the resident changes their state; cues pull an active intention into the wake's
 * dossier instead of listing a todo list; the log stores everything beside memory-v2's jots and
 * blocks, and old logs keep their exact projection keys.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { renderDossierV2 } from '../brainInput/dossier';
import { identityBrief } from '../residentAgentBrief';
import { createResidentMemorySession } from './memorySession';
import { appendMemoryEvent, loadWorkingMemory, readMemoryLog } from './memoryLog';
import { applyIntentionCall, triggeredIntentions } from './intentions';
import { applyTemperamentChanges } from './temperament';
import {
  projectWorkingMemory,
  type Intention,
  type IntentionEvent,
  type MemoryEvent,
  type TemperamentChange,
  type WorkingMemory,
} from './workingMemory';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const directory = () => {
  const dir = mkdtempSync(join(tmpdir(), 'resident-intentions-'));
  dirs.push(dir);
  return dir;
};

const connection = { endpoint: 'http://127.0.0.1:1', token: 't' };
const invoke = () => Promise.resolve({ ok: true, data: {} });

const standing = {
  version: 'resident-standing-v1',
  name: '李四',
  now: 'Day 2 · 09:30',
  day: 2,
  place: { id: 'county-teahouse', name: '茶馆' },
  residence: { id: 'county-home-1', name: '西街一号院' },
  body: { energy: 80, satiety: 70, health: 100 },
  balance: 120,
  job: null,
  roles: [],
  rolesTotal: 0,
  household: [{ id: 'r2', name: '王二', relation: '邻居' }],
  householdTotal: 1,
  educationScore: 50,
  inTownSince: 'founding',
  acquaintances: [],
  acquaintancesTotal: 0,
  provenance: 'world-fact',
};

const baseContext = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  identity: { id: 'r1', displayName: '李四', background: '', provenance: 'initial-background' },
  wakeReason: 'free-activity',
  toolSet: 'gen2',
  memoryVersion: 'resident-memory-v2',
  intentionsVersion: 'resident-intentions-v1',
  simulationTime: 120_600_000,
  clock: { now: 'Day 2 · 09:30', nowMs: 120_600_000, dayLengthMs: 86_400_000 },
  standing,
  personCards: [
    {
      id: 'r2',
      name: '王二',
      why: ['here'],
      facts: [],
      met: { count: 2, lastAt: 'Day 2 · 09:00' },
      reach: 'message',
    },
  ],
  placeMenu: { lines: ['[buy1] 买茶 2 元'], total: 1 },
  reminders: [
    { id: 'rm1', ownerId: 'r1', at: 120_500_000, text: 'Day 2 · 18:00 前还茶钱', done: false },
  ],
  ...extra,
});

const eventFor = (
  existing: readonly Intention[],
  nextSeq: number,
  args: Record<string, unknown>,
  at = 120_600_000,
): IntentionEvent => {
  const result = applyIntentionCall({
    args,
    existing,
    nextSeq,
    at,
    turnId: 't1',
  });
  if (!result.ok || result.event === undefined) throw new Error('intention event expected');
  return result.event;
};

const intentionMemory = (events: readonly IntentionEvent[]): WorkingMemory =>
  projectWorkingMemory(events);

describe('intention state machine', () => {
  test('four horizons coexist and may conflict; nothing resolves them automatically', () => {
    const events: IntentionEvent[] = [];
    const specs: [string, string, Record<string, unknown>][] = [
      ['I1', '当下', { text: '先吃口饭', horizon: 'now' }],
      ['I2', '短期', { text: '和王二谈工钱', horizon: 'short', cuePeople: '王二' }],
      ['I3', '中期', { text: '攒够买房首付', horizon: 'medium', cuePlace: '银行' }],
      ['I4', '长期', { text: '开一家自己的店', horizon: 'long', cueOpportunity: '盘店' }],
      ['I5', '冲突', { text: '拿钱去投朋友的生意', horizon: 'medium', cuePeople: '王二' }],
    ];
    for (const [, , args] of specs) {
      const event = eventFor(
        events.map((entry) => entry.intention),
        events.length + 1,
        args,
      );
      events.push(event);
    }
    const memory = intentionMemory(events);
    expect(memory.intentions?.map((entry) => entry.horizon)).toEqual([
      'now',
      'short',
      'medium',
      'long',
      'medium',
    ]);
    expect(memory.intentions?.every((entry) => entry.status === 'active')).toBe(true);
    expect(memory.intentions?.map((entry) => entry.id)).toEqual(['I1', 'I2', 'I3', 'I4', 'I5']);
    expect(memory.nextIntentionSeq).toBe(6);
    // The state machine has no conflict verdict and leaves both active for the resident to choose.
    expect(memory.intentions?.filter((entry) => entry.status === 'active')).toHaveLength(5);
  });

  test('the resident alone shelves, resumes, finishes, fails or abandons an intention', () => {
    let intentions: Intention[] = [];
    let next = 1;
    const apply = (args: Record<string, unknown>, at: number) => {
      const result = applyIntentionCall({
        args,
        existing: intentions,
        nextSeq: next,
        at,
        turnId: `t-${at}`,
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return result;
      if (result.changed && result.event !== undefined) {
        const index = intentions.findIndex((entry) => entry.id === result.intention.id);
        if (index === -1) {
          intentions = [...intentions, result.intention];
          next = Math.max(next, result.intention.seq + 1);
        } else {
          intentions = intentions.map((entry, i) => (i === index ? result.intention : entry));
        }
      }
      return result;
    };
    const created = apply({ text: '照顾生病的母亲', horizon: 'short' }, 100);
    expect(created.ok && created.event?.action).toBe('set');
    const invest = apply({ text: '跟朋友合伙投资', horizon: 'medium' }, 110);
    expect(invest.ok && invest.event?.action).toBe('set');

    const shelved = apply({ text: '跟朋友合伙投资', status: 'shelved' }, 120);
    expect(shelved.ok && shelved.event?.action).toBe('shelve');
    expect(intentions[1]?.status).toBe('shelved');
    const resumed = apply({ intentionId: 'I2', status: 'active' }, 130);
    expect(resumed.ok && resumed.event?.action).toBe('resume');
    const failed = apply({ intentionId: 'I2', status: 'failed' }, 140);
    expect(failed.ok && failed.event?.action).toBe('fail');
    const abandoned = apply({ intentionId: 'I2', status: 'abandoned' }, 150);
    expect(abandoned.ok && abandoned.event?.action).toBe('abandon');
    const achieved = apply({ intentionId: 'I1', status: 'achieved' }, 160);
    expect(achieved.ok && achieved.event?.action).toBe('achieve');
    expect(intentions.map((entry) => [entry.id, entry.status])).toEqual([
      ['I1', 'achieved'],
      ['I2', 'abandoned'],
    ]);

    const unchanged = apply({ intentionId: 'I1', status: 'achieved' }, 170);
    expect(unchanged.ok && unchanged.changed).toBe(false);
    const unknown = applyIntentionCall({
      args: { intentionId: 'I99', status: 'shelved' },
      existing: intentions,
      nextSeq: next,
      at: 180,
      turnId: 't',
    });
    expect(unknown.ok).toBe(false);
    const noHorizon = applyIntentionCall({
      args: { text: '没写层次' },
      existing: [],
      nextSeq: 1,
      at: 180,
      turnId: 't',
    });
    expect(noHorizon.ok).toBe(false);
  });
});

describe('memory-v2 session integration', () => {
  test('intentions and temperament revisions share memory.jsonl, remember/recall and the log projection', async () => {
    const dir = directory();
    const context = baseContext({
      temperament: {
        version: 'resident-temperament-v1',
        risk: '遇事先看一看再动。',
        curiosity: '对新鲜事容易起兴趣。',
        material: '日子安稳就挺好。',
        competition: '不爱跟人争。',
      },
    });
    const first = createResidentMemorySession({
      directory: dir,
      context,
      memory: projectWorkingMemory([]),
      turnId: 't1',
    });
    const set = await first.remember(
      {
        text: '攒钱给母亲看病',
        horizon: 'short',
        cuePeople: '王二',
        cuePlace: '茶馆',
        cueTime: '明天 8:00',
      },
      connection,
      invoke,
    );
    expect(set.ok).toBe(true);
    expect(JSON.parse(set.content)).toMatchObject({ ok: true, message: '记下了', ref: 'I1' });
    const second = await first.remember(
      { text: '攒钱开个小铺', horizon: 'long' },
      connection,
      invoke,
    );
    expect(JSON.parse(second.content)).toMatchObject({ ok: true, ref: 'I2' });
    // A plain sentence remains a jot in the same log.
    const jot = await first.remember({ text: '今天茶馆的茶便宜' }, connection, invoke);
    expect(jot.content).toBe(JSON.stringify({ ok: true, message: '记下了' }));
    const revised = await first.remember(
      {
        temperamentDimension: 'material',
        temperamentWording: '如今觉得够用就好，不必样样都攒。',
      },
      connection,
      invoke,
    );
    expect(revised.ok).toBe(true);

    const events = readMemoryLog(dir).events;
    expect(events.map((event) => event.type)).toEqual([
      'intention',
      'intention',
      'jot',
      'temperament',
    ]);
    const after = loadWorkingMemory(dir);
    expect(after.intentions?.map((entry) => [entry.id, entry.horizon, entry.status])).toEqual([
      ['I1', 'short', 'active'],
      ['I2', 'long', 'active'],
    ]);
    expect(after.temperamentChanges).toHaveLength(1);
    expect(after.temperamentChanges?.[0]).toMatchObject({
      dimension: 'material',
      wording: '如今觉得够用就好，不必样样都攒。',
    });
    // JSON round trip and projection are stable for replay.
    expect(projectWorkingMemory(readMemoryLog(dir).events)).toEqual(after);

    // A new wake recalls the intentions with their refs and cues, and can update by ref or words.
    const recallSession = createResidentMemorySession({
      directory: dir,
      context,
      memory: after,
      turnId: 't2',
    });
    const recalled = JSON.parse(recallSession.recall({ query: '开个小铺' }).content) as {
      ok: boolean;
      items: Record<string, unknown>[];
    };
    expect(recalled.ok).toBe(true);
    expect(recalled.items).toEqual([
      expect.objectContaining({
        kind: 'intention',
        ref: 'I2',
        horizon: 'long',
        status: 'active',
        text: '攒钱开个小铺',
      }),
    ]);
    const byPerson = JSON.parse(recallSession.recall({ person: '王二' }).content) as {
      items: Record<string, unknown>[];
    };
    expect(byPerson.items).toEqual([
      expect.objectContaining({ kind: 'intention', ref: 'I1', text: '攒钱给母亲看病' }),
    ]);
    const recTemperament = JSON.parse(recallSession.recall({ query: '够用' }).content) as {
      items: Record<string, unknown>[];
    };
    expect(recTemperament.items).toEqual([
      expect.objectContaining({ kind: 'memory', section: '气质' }),
    ]);

    const shelve = await recallSession.remember(
      { text: '攒钱给母亲看病', status: 'shelved' },
      connection,
      invoke,
    );
    expect(shelve.ok).toBe(true);
    const updated = loadWorkingMemory(dir).intentions?.find((entry) => entry.id === 'I1');
    expect(updated?.status).toBe('shelved');
    const eventsAfter = readMemoryLog(dir).events;
    const lastEvent = eventsAfter.at(-1);
    expect(lastEvent).toMatchObject({ type: 'intention', action: 'shelve' });
    if (lastEvent?.type === 'intention')
      expect(lastEvent.intention).toMatchObject({ id: 'I1', status: 'shelved' });

    // The revised temperament overlays the founding phrase for display, without touching identity.
    const effective = applyTemperamentChanges(context, after.temperamentChanges);
    expect(identityBrief(effective)).toContain('如今觉得够用就好，不必样样都攒。');
    expect(identityBrief(effective)).toContain('先天气质');
    expect(identityBrief(context)).toContain('日子安稳就挺好。');
  });
});

describe('cue-triggered reminders', () => {
  test('only matching active intentions surface, grouped by person, place, opportunity and time cues', () => {
    const events: IntentionEvent[] = [];
    const add = (text: string, horizon: string, extra: Record<string, unknown> = {}) => {
      const event = eventFor(
        events.map((entry) => entry.intention),
        events.length + 1,
        { text, horizon, ...extra },
      );
      events.push(event);
    };
    add('当面问王二工钱', 'short', { cuePeople: '王二' });
    add('去茶馆找老板', 'now', { cuePlace: '茶馆' });
    add('看到买茶机会就下手', 'short', { cueOpportunity: '买茶' });
    add('到点还茶钱', 'now', { cueTime: '09:30' });
    add('没有线索的心事', 'long');
    add('早已搁置的计划', 'medium', { cuePeople: '王二', status: 'shelved' });
    add('已经失败的计划', 'medium', { cuePlace: '茶馆', status: 'failed' });
    add('已经放弃的计划', 'long', { cueOpportunity: '买茶', status: 'abandoned' });
    const memory = intentionMemory(events);

    const context = baseContext();
    const triggered = triggeredIntentions(memory.intentions, context);
    expect(triggered.map((entry) => entry.intention.text)).toEqual([
      '当面问王二工钱',
      '去茶馆找老板',
      '看到买茶机会就下手',
      '到点还茶钱',
    ]);
    expect(triggered.map((entry) => entry.reason)).toEqual([
      '见到王二',
      '到了茶馆',
      '有机会：买茶',
      '时间到了',
    ]);

    const rendered = renderDossierV2(context, 2_600, { memory });
    expect(rendered.text).toContain('【此刻想起】');
    expect(rendered.text).toContain('当面问王二工钱');
    expect(rendered.text).toContain('去茶馆找老板');
    expect(rendered.text).toContain('看到买茶机会就下手');
    expect(rendered.text).toContain('到点还茶钱');
    expect(rendered.text).not.toContain('没有线索的心事');
    expect(rendered.text).not.toContain('早已搁置的计划');
    expect(rendered.text).not.toContain('已经失败的计划');
    expect(rendered.text).not.toContain('已经放弃的计划');
    expect(rendered.tokens).toBeLessThanOrEqual(2_600);

    // A town without the intentions clause never shows the scene section or reminders.
    const legacy = renderDossierV2({ ...context, intentionsVersion: undefined }, 2_600, { memory });
    expect(legacy.text).not.toContain('【此刻想起】');
    expect(legacy.text).not.toContain('当面问王二工钱');
  });

  test('a plain town log without the new events keeps its exact projection keys', () => {
    const old = projectWorkingMemory([]);
    expect(Object.keys(old).sort()).toEqual(
      [
        'checkpoint',
        'consolidation',
        'consolidationAt',
        'episodes',
        'jots',
        'nextJotSeq',
        'nextSeq',
        'pending',
      ].sort(),
    );
    expect('intentions' in old).toBe(false);
    expect('temperamentChanges' in old).toBe(false);

    const dir = directory();
    const events: MemoryEvent[] = [];
    const change: TemperamentChange = {
      type: 'temperament',
      turnId: 't',
      at: 10,
      dimension: 'risk',
      wording: '如今更愿意试一试。',
    };
    events.push(change);
    for (const event of events) appendMemoryEvent(dir, event);
    expect(readMemoryLog(dir).skipped).toBe(0);
    expect(loadWorkingMemory(dir).temperamentChanges).toEqual([change]);
    expect(projectWorkingMemory(readMemoryLog(dir).events)).toEqual(loadWorkingMemory(dir));
  });
});
