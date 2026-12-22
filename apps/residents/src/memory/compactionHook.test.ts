/**
 * resident-memory-v2 hook for the unified continuing conversation (resident-harness-14 §5, §8):
 * the memory view is filtered by what this wake is about even in a large window, preserves
 * provenance labels and citable [E#]/[J#] refs, reloads from disk after in-place compaction, and
 * records each wake as an enriched experience linked to related earlier ones.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { memoryHookFor } from './compactionHook';
import { appendMemoryEvent, loadWorkingMemory } from './memoryLog';
import {
  LARGE_TIER_MEMORY_BUDGET,
  RESIDENT_MEMORY_V2_VERSION,
  type Episode,
} from './workingMemory';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const directory = () => {
  const dir = mkdtempSync(join(tmpdir(), 'memory-hook-'));
  dirs.push(dir);
  return dir;
};

const day = 86_400_000;
const now = 100 * day + 9 * 3_600_000;

const context = (extra: Record<string, unknown> = {}) => ({
  identity: { id: 'r1', displayName: '李四', background: '', provenance: 'initial-background' },
  wakeReason: 'free-activity',
  task: '去茶馆看看',
  simulationTime: now,
  revision: 1,
  clock: { now: '第 100 天 09:00', nowMs: now, dayLengthMs: day },
  budget: { maxCallsPerTurn: 40, usedCalls: 0 },
  standing: {
    version: 'resident-standing-v1',
    name: '李四',
    now: '第 100 天 09:00',
    day: 100,
    place: { id: 'county-teahouse', name: '茶馆' },
    residence: { id: 'county-home-1', name: '西街一号院' },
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
  },
  personCards: [{ id: 'r2', name: '王二', why: ['here'], facts: [] }],
  ...extra,
});

const episode = (seq: number, extra: Partial<Episode> = {}): Episode => ({
  type: 'episode',
  seq,
  turnId: `t-${seq}`,
  at: now - (20 - seq) * 60_000,
  atLabel: `第 100 天 0${seq}:00`,
  end: 'reply',
  text: '普通的一天。',
  acts: [],
  people: [],
  sources: [],
  tier: 'dossier',
  ...extra,
});

test('v2 recordWake enriches the episode, links related experiences', () => {
  const dir = directory();
  appendMemoryEvent(
    dir,
    episode(1, {
      text: '在茶馆和王二谈了茶钱。',
      people: ['r2'],
      names: { r2: '王二' },
      places: ['茶馆'],
      provenance: 'witnessed',
    }),
  );
  const before = loadWorkingMemory(dir);
  const hook = memoryHookFor(RESIDENT_MEMORY_V2_VERSION);
  const messages = [
    { role: 'user' as const, content: '新的一觉醒来。' },
    {
      role: 'assistant' as const,
      content: '今天在茶馆见到王二，答应明天还他茶钱。',
    },
  ];
  const result = hook.recordWake({
    directory: dir,
    policy: RESIDENT_MEMORY_V2_VERSION,
    turnId: 'turn-2',
    context: context(),
    budget: LARGE_TIER_MEMORY_BUDGET,
    current: before,
    end: 'reply',
    status: 'completed',
    summary: '今天在茶馆见到王二，答应明天还他茶钱。',
    lastText: '今天在茶馆见到王二，答应明天还他茶钱。',
    messages,
    startIndex: 0,
    closingAt: undefined,
    closingText: undefined,
    heldCalls: [],
    tailTokens: 0,
    promptVersion: 'p',
  });

  expect(result.trace).toMatchObject({
    policy: RESIDENT_MEMORY_V2_VERSION,
    episode: 2,
  });
  const stored = result.state.episodes.find((item) => item.seq === 2);
  expect(stored).toMatchObject({
    text: '今天在茶馆见到王二，答应明天还他茶钱。',
    people: ['r2'],
    provenance: 'told',
    nature: '承诺',
    relatedSeqs: [1],
  });
  expect(stored?.places).toContain('茶馆');
  expect(stored?.places).toContain('county-teahouse');
});
