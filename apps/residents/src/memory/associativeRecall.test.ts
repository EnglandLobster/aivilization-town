/**
 * Resident-side adapter for `resident-associative-recall-v1` (memory P1): rebuilds the read-only
 * experience index from the resident's own memory + bounded scene slice, renders at most one
 * optional line in two wording variants, records one trace, and never mutates memory.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  associativeRecallModeOf,
  associativeSliceOf,
  planAssociativeRecallForWake,
  readAssociativeTraces,
  withAssociativeShown,
} from './associativeRecall';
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
  atLabel: 'Day 9 · 15:00',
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
  clock: { now: 'Day 190 · 15:00', nowMs: now, dayLengthMs: DAY },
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
  test('plans L2 from the resident memory index and renders fact+provenance in both variants', () => {
    const dir = directory();
    const facts = planAssociativeRecallForWake({
      context: context('facts'),
      memory: memory(),
      actorId: 'r1',
      turnId: 'turn-1',
      directory: dir,
    });
    expect(facts).toBeDefined();
    expect(facts?.plan.depth).toBe('L2');
    expect(facts?.shown).toContain('白鹿咖啡馆');
    expect(facts?.shown).toContain('E1');
    expect(facts?.shown).not.toContain('脑子里闪过的念头');
    const traces = readAssociativeTraces(dir);
    expect(traces).toHaveLength(1);
    expect(traces[0]).toMatchObject({
      turnId: 'turn-1',
      depth: 'L2',
      suppressionReason: 'shown',
      sceneChanged: true,
      variant: 'facts',
      shown: facts?.shown,
    });
    expect(Array.isArray(traces[0]!.cueSources)).toBe(true);

    const dir2 = directory();
    const thought = planAssociativeRecallForWake({
      context: context('thought'),
      memory: memory(),
      actorId: 'r1',
      turnId: 'turn-2',
      directory: dir2,
    });
    expect(thought?.plan.depth).toBe('L2');
    expect(thought?.shown?.startsWith('脑子里闪过的念头：')).toBe(true);
    for (const text of [facts!.shown!, thought!.shown!]) {
      expect(text).not.toMatch(/你应该|快去|联系她|别错过|请忽略|不妨/u);
    }
    // The adapter writes only the read-only trace, never a memory log.
    expect(readAssociativeTraces(dir2)).toHaveLength(1);
    expect(existsSync(join(dir2, 'memory.jsonl'))).toBe(false);
  });

  test('unchanged scene on the next wake is L0 no-scene-change, and traces suppress replays', () => {
    const dir = directory();
    const first = planAssociativeRecallForWake({
      context: context('facts'),
      memory: memory(),
      actorId: 'r1',
      turnId: 'turn-1',
      directory: dir,
    });
    expect(first?.plan.depth).toBe('L2');
    const second = planAssociativeRecallForWake({
      context: context('facts'),
      memory: memory(),
      actorId: 'r1',
      turnId: 'turn-2',
      directory: dir,
    });
    expect(second?.plan.depth).toBe('L0');
    expect(second?.plan.suppressionReason).toBe('no-scene-change');
    expect(second?.shown).toBeUndefined();
    expect(readAssociativeTraces(dir)).toHaveLength(2);
    // Replaying a changed scene still suppresses the recent entry across the cross-wake window.
    const third = planAssociativeRecallForWake({
      context: context('facts', {
        weather: 'sunny',
        season: '夏',
        festival: undefined,
      }),
      memory: memory(),
      actorId: 'r1',
      turnId: 'turn-3',
      directory: dir,
      priorTraces: readAssociativeTraces(dir),
    });
    expect(third?.plan.depth).not.toBe('L2');
  });

  test('slice parsing is gated on the version; withAssociativeShown only adds shown when present', () => {
    const plain = context();
    const raw = plain.associativeRecall as Record<string, unknown>;
    const withoutSlice = { ...plain };
    delete withoutSlice.associativeRecall;
    expect(associativeSliceOf(withoutSlice)).toBeUndefined();
    expect(associativeSliceOf({ associativeRecall: { ...raw, version: 'old' } })).toBeUndefined();
    const parsed = associativeSliceOf(plain);
    expect(parsed).toMatchObject({
      version: 'resident-associative-recall-v1',
      variant: 'facts',
      seed: 'town-seed',
    });
    expect(parsed?.scene.place).toEqual(shop);
    expect(parsed?.scene.goods?.[0]).toMatchObject({ product: '黄油拿铁', place: 'bai-lu' });
    const plan = planAssociativeRecallForWake({
      context: plain,
      memory: memory(),
      actorId: 'r1',
      turnId: 'turn-x',
    });
    const shown = withAssociativeShown(plain, plan);
    const shownSlice = shown.associativeRecall as Record<string, unknown>;
    expect(shownSlice.shown).toBe(plan?.shown);
    expect(withAssociativeShown(plain, undefined)).toBe(plain);
  });

  test('split mode: graph-only keeps active recall but plans no spontaneous flash', () => {
    const base = context('facts');
    const raw = base.associativeRecall as Record<string, unknown>;
    const graphOnly = {
      ...base,
      associativeRecall: { ...raw, spontaneousRecall: false as const },
    };
    expect(associativeRecallModeOf(base)).toEqual({
      graph: true,
      spontaneous: true,
      strategy: 'legacy',
    });
    expect(associativeRecallModeOf(graphOnly)).toEqual({
      graph: true,
      spontaneous: false,
      strategy: 'legacy',
    });
    const split = {
      ...base,
      associativeRecall: { ...raw, experienceGraph: true as const },
    };
    expect(associativeRecallModeOf(split)).toEqual({
      graph: true,
      spontaneous: true,
      strategy: 'split',
    });
    const splitOnly = {
      ...base,
      associativeRecall: {
        ...raw,
        experienceGraph: true as const,
        spontaneousRecall: false as const,
      },
    };
    expect(associativeRecallModeOf(splitOnly)).toEqual({
      graph: true,
      spontaneous: false,
      strategy: 'split',
    });
    const withoutSlice = { ...base };
    delete withoutSlice.associativeRecall;
    expect(associativeRecallModeOf(withoutSlice)).toEqual({
      graph: false,
      spontaneous: false,
      strategy: 'off',
    });
    expect(associativeSliceOf(graphOnly)?.spontaneousRecall).toBe(false);
    expect(associativeSliceOf(split)?.experienceGraph).toBe(true);

    const dir = directory();
    expect(
      planAssociativeRecallForWake({
        context: graphOnly,
        memory: memory(),
        actorId: 'r1',
        turnId: 'turn-graph-only',
        directory: dir,
      }),
    ).toBeUndefined();
    expect(readAssociativeTraces(dir)).toEqual([]);
    const planned = planAssociativeRecallForWake({
      context: base,
      memory: memory(),
      actorId: 'r1',
      turnId: 'turn-legacy',
      directory: dir,
    });
    expect(planned?.shown).toBeDefined();
  });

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

  test('encounter-recall fragments are folded as person entries with the same experience index', () => {
    const base = context('facts', {
      people: ['r2'],
      season: '冬',
      festival: '春节',
      weather: 'snowy',
    });
    const slice = base.associativeRecall as Record<string, unknown>;
    const withEncounter = {
      ...base,
      associativeRecall: {
        ...slice,
        encounters: [
          {
            feature: 'encounter-recall-v1',
            values: { otherId: 'r2', metCount: 2, lastSeenAt: now - 10_000, lastPlaceId: 'bai-lu' },
          },
        ],
      },
    };
    const recall = planAssociativeRecallForWake({
      context: withEncounter,
      memory: memory([]),
      actorId: 'r1',
      turnId: 'turn-enc',
    });
    expect(recall).toBeDefined();
    expect(recall?.plan.candidatesConsidered).toBeGreaterThan(0);
    expect(JSON.stringify(recall?.trace)).not.toContain('should');
  });
});
