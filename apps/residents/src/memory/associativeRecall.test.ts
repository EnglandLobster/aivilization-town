/**
 * Resident-side adapter for `resident-associative-recall-v1` (memory P1): rebuilds the read-only
 * experience index from the resident's own memory + bounded scene slice, renders at most one
 * optional line in two wording variants, records one trace, and never mutates memory.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { planAssociativeRecallForWake, readAssociativeTraces } from './associativeRecall';
import { projectWorkingMemory, type Episode, type Jot, type WorkingMemory } from './workingMemory';
import { buildExperienceGraph } from './experienceGraph';
import type { MemoryWakeSnapshot } from '@aivilization/memory';

const DAY = 86_400_000;
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const directory = () => {
  const dir = mkdtempSync(join(tmpdir(), 'associative-adapter-'));
  dirs.push(dir);
  return dir;
};

const now = 190 * DAY;
const shop = { id: 'bai-lu', name: '白鹿咖啡馆' };
const episode: Episode = {
  type: 'episode',
  seq: 1,
  turnId: 't1',
  at: 9 * DAY,
  atLabel: '第 9 天 15:00',
  end: 'reply',
  text: '冬天圣诞节下雪，走路去白鹿咖啡馆，第一次喝黄油拿铁，和小雪一起。',
  acts: [],
  people: ['r2'],
  places: ['bai-lu'],
  sources: [],
  tier: 'dossier',
  occurredAt: 9 * DAY,
  learnedAt: 9 * DAY,
  provenance: 'witnessed',
};

const memory = (
  episodes: readonly Episode[] = [episode],
  jots: readonly Jot[] = [],
): WorkingMemory => projectWorkingMemory([...episodes, ...jots]);

const context = (
  variant: 'facts' | 'thought' = 'facts',
  sceneExtra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  identity: { id: 'r1', displayName: '李四', background: '', provenance: 'initial-background' },
  simulationTime: now,
  clock: { now: '第 190 天 15:00', nowMs: now, dayLengthMs: DAY },
  standing: {
    version: 'resident-standing-v1',
    name: '李四',
    place: shop,
    residence: null,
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
  personCards: [],
  associativeRecall: {
    version: 'resident-associative-recall-v1',
    variant,
    seed: 'town-seed',
    scene: {
      at: now,
      place: shop,
      people: ['r2'],
      season: '冬',
      festival: '春节',
      weather: 'snowy',
      activity: 'walking',
      attention: {
        activityStage: 'walking',
        items: [{ kind: 'here', text: '所在地：白鹿咖啡馆' }],
      },
      goods: [{ product: '黄油拿铁', category: 'food', subcategory: 'meal', place: 'bai-lu' }],
      ...sceneExtra,
    },
    goodsCatalog: [{ name: '黄油拿铁', category: 'food', subcategory: 'meal' }],
    encounters: [],
  },
});

const splitSnapshot: MemoryWakeSnapshot = {
  version: 'memory-wake-snapshot-v1',
  townId: 'town-r1',
  residentId: 'r1',
  simTime: now,
  worldCommitSequence: 1,
  privateSequence: 10,
  policyVersion: 'resident-memory-v2',
  wakeId: 'wake-split',
};

const splitGraph = (mem: WorkingMemory = memory()) =>
  buildExperienceGraph({
    snapshot: splitSnapshot,
    memory: mem,
    roster: new Map([['r2', '小雪']]),
  });

describe('associative recall adapter', () => {
  test('split strategy keeps compact state in the wake record and ignores/deletes diagnostics', () => {
    const base = context('facts');
    const raw = base.associativeRecall as Record<string, unknown>;
    const split = {
      ...base,
      associativeRecall: { ...raw, experienceGraph: true as const },
    };
    const dir = directory();
    const graph = splitGraph();
    const first = planAssociativeRecallForWake({
      context: split,
      memory: memory(),
      actorId: 'r1',
      turnId: 'turn-split-1',
      directory: dir,
      memoryGraph: graph,
      wakeSnapshot: splitSnapshot,
    });
    expect(first?.plan.depth).toBe('L2');
    expect(first?.state).toBeDefined();
    expect(first?.state?.lastSceneSignature).toBeTruthy();
    expect(first?.state?.lastDepth).toBe('L2');

    // The diagnostics trace is written for readers but never read as state: a forged prior trace
    // with a different depth/signature cannot alter the next split-planning decision.
    const traceBefore = readAssociativeTraces(dir);
    expect(traceBefore).toHaveLength(1);
    const forged = { ...traceBefore[0], depth: 'L0', sceneSignature: 'forged-scene' };
    rmSync(join(dir, 'associative-trace.jsonl'));
    writeFileSync(join(dir, 'associative-trace.jsonl'), `${JSON.stringify(forged)}\n`);
    // Compare identical priorState where the diagnostics trace is forged against a clean directory.
    const cleanDir = directory();
    const prior = first!.state!;
    const next = planAssociativeRecallForWake({
      context: split,
      memory: memory(),
      actorId: 'r1',
      turnId: 'turn-split-2',
      directory: dir,
      priorState: prior,
      memoryGraph: graph,
      wakeSnapshot: splitSnapshot,
    });
    const nextClean = planAssociativeRecallForWake({
      context: split,
      memory: memory(),
      actorId: 'r1',
      turnId: 'turn-split-2',
      directory: cleanDir,
      priorState: prior,
      memoryGraph: graph,
      wakeSnapshot: splitSnapshot,
    });
    expect(next?.plan).toEqual(nextClean?.plan);
    expect(next?.shown).toEqual(nextClean?.shown);
    // Same scene, next wake: no scene change, so nothing repeats even though the diagnostics
    // trace file was deleted between the two wakes.
    expect(next?.plan.depth).toBe('L0');
  });
});
