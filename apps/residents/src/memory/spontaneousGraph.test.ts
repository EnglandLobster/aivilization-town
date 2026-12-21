/**
 * Phase-3 shared-graph spontaneous recall tests:
 *   - hard invariants (max 1, emergency = 0 even with high concern, cross-entry suppression,
 *     no extra wakes, necessary facts untouched, empty graph & decoy isolation, independent RNG,
 *     strict one-way diagnostics isolation, prefix/tool invariance, Lane-A brief slot contract);
 *   - 8 required core scenarios on the shared graph (split strategy);
 *   - 4 paired wording-bias control fixtures (evidence scale).
 *
 * Pure offline unit tests: no network, no real model, no writes to any archive.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type {
  AuthorizedFact,
  AuthorizedFactProjection,
  MemoryWakeSnapshot,
} from '@aivilization/memory';
import { isEmergencyScene } from '@aivilization/world';
import {
  associativeRecallModeOf,
  planAssociativeRecallForWake,
  readAssociativeTraces,
  spontaneousRecallBriefSlotOf,
} from './associativeRecall';
import { buildExperienceGraph, type ExperienceGraphLifeNodeInput } from './experienceGraph';
import { createResidentMemorySession } from './memorySession';
import { buildSpontaneousWordingControlFixtures } from './spontaneousWordingFixtures';
import {
  projectWorkingMemory,
  type Episode,
  type IntentionEvent,
  type Jot,
  type WorkingMemory,
} from './workingMemory';
import { residentAgentStaticPrompt } from '../residentAgentPrompt';
import { residentAgentToolsFor } from '../residentAgentTools';

const DAY = 86_400_000;
const now = 190 * DAY;
const dirs: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'p3-spontaneous-'));
  dirs.push(dir);
  return dir;
};

const snapshot = (override: Partial<MemoryWakeSnapshot> = {}): MemoryWakeSnapshot => ({
  version: 'memory-wake-snapshot-v1',
  townId: 'town-p3',
  residentId: 'r1',
  simTime: now,
  worldCommitSequence: 100,
  privateSequence: 100,
  policyVersion: 'resident-memory-v2',
  wakeId: 'wake-p3',
  ...override,
});

const shopBaiLu = { id: 'bai-lu', name: '白鹿咖啡馆' };
const shopOther = { id: 'north-roast', name: '北桥烘培屋' };

function makeEpisode(seq: number, override: Partial<Episode> = {}): Episode {
  return {
    type: 'episode',
    seq,
    turnId: `t-${seq}`,
    at: (10 + seq) * DAY,
    atLabel: `Day ${10 + seq} · 15:00`,
    end: 'reply',
    text: '普通经历',
    acts: [],
    people: [],
    places: [],
    sources: [],
    tier: 'dossier',
    occurredAt: (10 + seq) * DAY,
    learnedAt: (10 + seq) * DAY,
    provenance: 'witnessed',
    ...override,
  };
}

function makeJot(seq: number, override: Partial<Jot> = {}): Jot {
  return {
    type: 'jot',
    seq,
    turnId: `tj-${seq}`,
    at: (20 + seq) * DAY,
    atLabel: `Day ${20 + seq} · 10:00`,
    text: '普通随手记',
    ...override,
  };
}

function makeContext(
  sceneExtra: Record<string, unknown> = {},
  options: {
    readonly variant?: 'facts' | 'thought';
    readonly spontaneousOff?: boolean;
    readonly seed?: string;
    readonly extra?: Record<string, unknown>;
  } = {},
): Record<string, unknown> {
  return {
    identity: { id: 'r1', displayName: '周宁', background: '', provenance: 'initial-background' },
    toolSet: 'gen2',
    memoryVersion: 'resident-memory-v2',
    simulationTime: now,
    revision: 100,
    clock: { now: 'Day 190 · 15:00', nowMs: now, dayLengthMs: DAY },
    standing: {
      version: 'resident-standing-v1',
      name: '周宁',
      place: shopBaiLu,
      residence: null,
      body: { energy: 80, satiety: 70, health: 100 },
      balance: 200,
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
    associativeRecall: {
      version: 'resident-associative-recall-v1',
      variant: options.variant ?? 'facts',
      seed: options.seed ?? 'p3-seed',
      experienceGraph: true,
      ...(options.spontaneousOff === true ? { spontaneousRecall: false } : {}),
      scene: {
        at: now,
        place: shopBaiLu,
        activity: 'walking',
        attention: {
          activityStage: 'walking',
          items: [{ kind: 'here', text: '所在：白鹿咖啡馆' }],
        },
        ...sceneExtra,
      },
      goodsCatalog: [{ name: '黄油拿铁', category: 'food', subcategory: 'meal' }],
      encounters: [],
    },
    ...(options.extra ?? {}),
  };
}

function makeLoanFact(factId: string, summary: string, occurredAt: number): AuthorizedFact {
  return {
    factId,
    viewerId: 'r1',
    peerId: 'bank-r9',
    peerName: '陈行长',
    participantIds: ['r1', 'bank-r9'],
    role: 'debtor',
    source: {
      channel: 'credit',
      recordKind: 'bank-loan',
      recordId: factId,
      originalRef: `credit:${factId}`,
    },
    originalRef: `credit:${factId}`,
    occurredAt,
    learnedAt: occurredAt,
    summary,
  };
}

describe('phase-3 spontaneous recall on shared graph — hard invariants', () => {
  test('empty graph yields L0 and decoy present only in raw WorkingMemory never surfaces', () => {
    const emptyGraph = buildExperienceGraph({
      snapshot: snapshot(),
      memory: projectWorkingMemory([]),
    });
    const decoyMemory = projectWorkingMemory([
      makeEpisode(1, {
        text: '秘密诱饵：冬天圣诞节下雪在白鹿咖啡馆第一次喝黄油拿铁和小雪一起',
        people: ['r2'],
        places: ['bai-lu'],
        turningPoint: true,
      }),
    ]);
    const recall = planAssociativeRecallForWake({
      context: makeContext({
        people: ['r2'],
        season: '冬',
        festival: '春节',
        weather: 'snowy',
        goods: [{ product: '黄油拿铁', category: 'food', subcategory: 'meal', place: 'bai-lu' }],
      }),
      memory: decoyMemory,
      actorId: 'r1',
      turnId: 't-decoy',
      memoryGraph: emptyGraph,
      wakeSnapshot: snapshot(),
    });
    expect(recall).toBeDefined();
    expect(recall?.plan.depth).toBe('L0');
    expect(recall?.plan.suppressionReason).toBe('no-experiences');
    expect(recall?.shown).toBeUndefined();
    expect(spontaneousRecallBriefSlotOf(recall)).toBeUndefined();
  });

  test('emergency scene suppresses spontaneous recall even when concern >= 0.5 matches', () => {
    const episode = makeEpisode(1, {
      text: '上次急病赶医院途中在白鹿咖啡馆遇到小雪，冬天下雪。',
      people: ['r2'],
      places: ['bai-lu'],
      turningPoint: true,
    });
    const intentionEvent: IntentionEvent = {
      type: 'intention',
      turnId: 'ti-1',
      at: now - DAY,
      action: 'set',
      intention: {
        id: 'int-1',
        seq: 1,
        text: '急病赶医院途中白鹿咖啡馆小雪',
        horizon: 'now',
        status: 'active',
        createdAt: now - DAY,
        updatedAt: now - DAY,
      },
    };
    const memory = projectWorkingMemory([episode, intentionEvent]);
    const graph = buildExperienceGraph({
      snapshot: snapshot(),
      memory,
      events: [episode, intentionEvent],
      roster: new Map([['r2', '小雪']]),
    });
    const emergencyScene = {
      people: ['r2'],
      season: '冬',
      weather: 'snowy',
      attention: {
        critical: true,
        activityStage: 'walking',
        items: [{ kind: 'body', text: '重伤急需赶往医院', critical: true }],
      },
      concerns: ['急病赶医院途中白鹿咖啡馆小雪'],
    };
    expect(isEmergencyScene({ at: now, ...emergencyScene })).toBe(true);
    const emergencyRecall = planAssociativeRecallForWake({
      context: makeContext(emergencyScene),
      memory,
      actorId: 'r1',
      turnId: 't-emergency',
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    expect(emergencyRecall?.plan.depth).toBe('L0');
    expect(emergencyRecall?.plan.suppressionReason).toBe('attention');
    expect(emergencyRecall?.shown).toBeUndefined();
    expect(spontaneousRecallBriefSlotOf(emergencyRecall)).toBeUndefined();
  });

  test('cross-entry recent suppression blocks replay across episode and life-node sharing evidenceId', () => {
    const sharedEventId = 'evt-shared-date-37';
    const ep = makeEpisode(1, {
      text: '冬天下雪在白鹿咖啡馆和小雪喝黄油拿铁。',
      people: ['r2'],
      places: ['bai-lu'],
      turningPoint: true,
    });
    const lifeNodes: ExperienceGraphLifeNodeInput[] = [
      {
        seq: 1,
        occurredAt: 11 * DAY,
        text: '冬天下雪白鹿咖啡馆初见小雪。',
        peerIds: ['r2'],
        eventId: 'E1',
      },
    ];
    const memory = projectWorkingMemory([ep]);
    const graph = buildExperienceGraph({
      snapshot: snapshot(),
      memory,
      lifeSpine: lifeNodes,
      roster: new Map([['r2', '小雪']]),
    });
    const first = planAssociativeRecallForWake({
      context: makeContext({
        people: ['r2'],
        season: '冬',
        weather: 'snowy',
        goods: [{ product: '黄油拿铁', category: 'food', subcategory: 'meal', place: 'bai-lu' }],
      }),
      memory,
      actorId: 'r1',
      turnId: 't-cross-1',
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    expect(first?.plan.depth).toBe('L2');
    expect(first?.state?.recent[0]?.evidenceId).toBe('E1');

    // Second wake with a changed scene and the same underlying evidenceId under a different node
    const graphWithOnlyLifeNode = buildExperienceGraph({
      snapshot: snapshot(),
      memory: projectWorkingMemory([]),
      lifeSpine: [
        {
          seq: 2,
          occurredAt: 11 * DAY,
          text: '冬天下雪在白鹿咖啡馆和小雪喝黄油拿铁。',
          peerIds: ['r2'],
          eventId: first!.plan.evidenceId ?? sharedEventId,
        },
      ],
      roster: new Map([['r2', '小雪']]),
    });
    const second = planAssociativeRecallForWake({
      context: makeContext({
        people: ['r2'],
        season: '冬',
        weather: 'rainy',
        goods: [{ product: '黄油拿铁', category: 'food', subcategory: 'meal', place: 'bai-lu' }],
      }),
      memory: projectWorkingMemory([]),
      actorId: 'r1',
      turnId: 't-cross-2',
      ...(first?.state === undefined ? {} : { priorState: first.state }),
      memoryGraph: graphWithOnlyLifeNode,
      wakeSnapshot: snapshot(),
    });
    expect(second?.plan.depth).not.toBe('L2');
  });

  test('diagnostics are strictly one-way and independent RNG never touches Math.random', () => {
    const randomSpy = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random-must-not-be-called');
    });
    const ep = makeEpisode(1, {
      text: '冬天下雪在白鹿咖啡馆第一次喝黄油拿铁，和小雪一起。',
      people: ['r2'],
      places: ['bai-lu'],
      turningPoint: true,
    });
    const memory = projectWorkingMemory([ep]);
    const graph = buildExperienceGraph({
      snapshot: snapshot(),
      memory,
      roster: new Map([['r2', '小雪']]),
    });
    const ctx = makeContext({
      people: ['r2'],
      season: '冬',
      weather: 'snowy',
      goods: [{ product: '黄油拿铁', category: 'food', subcategory: 'meal', place: 'bai-lu' }],
    });
    const dirWithTrace = tempDir();
    const dirNoTrace = tempDir();
    const withTrace = planAssociativeRecallForWake({
      context: ctx,
      memory,
      actorId: 'r1',
      turnId: 't-diag-1',
      directory: dirWithTrace,
      writeTrace: true,
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    const noTrace = planAssociativeRecallForWake({
      context: ctx,
      memory,
      actorId: 'r1',
      turnId: 't-diag-1',
      directory: dirNoTrace,
      writeTrace: false,
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    expect(withTrace?.plan).toEqual(noTrace?.plan);
    expect(withTrace?.shown).toEqual(noTrace?.shown);
    expect(withTrace?.state).toEqual(noTrace?.state);
    expect(readAssociativeTraces(dirWithTrace)).toHaveLength(1);
    expect(readAssociativeTraces(dirNoTrace)).toHaveLength(0);

    // Mutate trace file completely; split mode next wake must be unaffected.
    writeFileSync(
      join(dirWithTrace, 'associative-trace.jsonl'),
      `${JSON.stringify({ turnId: 't-diag-1', depth: 'L0', sceneSignature: 'tampered', entryId: 'FAKE' })}\n`,
    );
    const afterTamper = planAssociativeRecallForWake({
      context: ctx,
      memory,
      actorId: 'r1',
      turnId: 't-diag-2',
      directory: dirWithTrace,
      ...(withTrace?.state === undefined ? {} : { priorState: withTrace.state }),
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    const afterClean = planAssociativeRecallForWake({
      context: ctx,
      memory,
      actorId: 'r1',
      turnId: 't-diag-2',
      directory: dirNoTrace,
      ...(noTrace?.state === undefined ? {} : { priorState: noTrace.state }),
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    expect(afterTamper?.plan).toEqual(afterClean?.plan);
    expect(afterTamper?.state).toEqual(afterClean?.state);
    expect(readFileSync(join(dirWithTrace, 'associative-trace.jsonl'), 'utf8')).toContain(
      'tampered',
    );
    expect(randomSpy).not.toHaveBeenCalled();
  });

  test('toggling spontaneous recall keeps shared prefix and tool table byte-identical', () => {
    const graphOnly = associativeRecallModeOf(makeContext({}, { spontaneousOff: true }));
    const graphAndSpont = associativeRecallModeOf(makeContext({}, { spontaneousOff: false }));
    expect(graphOnly).toEqual({ graph: true, spontaneous: false, strategy: 'split' });
    expect(graphAndSpont).toEqual({ graph: true, spontaneous: true, strategy: 'split' });

    const staticOff = residentAgentStaticPrompt('ai-native', 'resident-memory-v2', graphOnly.graph);
    const staticOn = residentAgentStaticPrompt(
      'ai-native',
      'resident-memory-v2',
      graphAndSpont.graph,
    );
    expect(staticOn.sha256).toBe(staticOff.sha256);
    expect(staticOn.system).toBe(staticOff.system);
    expect(
      JSON.stringify(
        residentAgentToolsFor('ai-native', 'resident-memory-v2', graphOnFlag(graphOnly.graph)),
      ),
    ).toBe(
      JSON.stringify(
        residentAgentToolsFor('ai-native', 'resident-memory-v2', graphOnFlag(graphAndSpont.graph)),
      ),
    );
  });

  test('Lane-A brief slot contract carries typed provenance and lookupBasis only when shown', () => {
    const ep = makeEpisode(1, {
      text: '冬天下雪在白鹿咖啡馆第一次喝黄油拿铁，和小雪一起。',
      people: ['r2'],
      places: ['bai-lu'],
      turningPoint: true,
    });
    const memory = projectWorkingMemory([ep]);
    const graph = buildExperienceGraph({
      snapshot: snapshot(),
      memory,
      roster: new Map([['r2', '小雪']]),
    });
    const recall = planAssociativeRecallForWake({
      context: makeContext({
        people: ['r2'],
        season: '冬',
        weather: 'snowy',
        goods: [{ product: '黄油拿铁', category: 'food', subcategory: 'meal', place: 'bai-lu' }],
      }),
      memory,
      actorId: 'r1',
      turnId: 't-slot',
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    const slot = spontaneousRecallBriefSlotOf(recall);
    expect(slot).toBeDefined();
    expect(slot?.depth).toBe('L2');
    expect(slot?.entryId).toBe('E1');
    expect(slot?.provenance).toBe('witnessed');
    expect(slot?.nature).toBe('firsthand');
    expect(slot?.lookupBasis).toMatchObject({ kind: 'source-fragment', sourceId: 'E1' });
    expect(spontaneousRecallBriefSlotOf(undefined)).toBeUndefined();
  });
});

function graphOnFlag(flag: boolean): boolean {
  return flag;
}

describe('phase-3 spontaneous recall — 8 core scenarios on shared graph', () => {
  test('1. same-place continuous commuting stays L0 (no-scene-change and routine habituation)', () => {
    const visits = [1, 2, 3, 4, 5].map((i) =>
      makeEpisode(i, {
        text: `第${i}次通勤路过白鹿咖啡馆。`,
        places: ['bai-lu'],
      }),
    );
    const memory = projectWorkingMemory(visits);
    const graph = buildExperienceGraph({ snapshot: snapshot(), memory });
    const first = planAssociativeRecallForWake({
      context: makeContext({ activity: 'walking', attention: { activityStage: 'walking' } }),
      memory,
      actorId: 'r1',
      turnId: 't-commute-1',
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    expect(first?.plan.depth).toBe('L0');
    expect(first?.plan.suppressionReason).toBe('habituated');

    const second = planAssociativeRecallForWake({
      context: makeContext({ activity: 'walking', attention: { activityStage: 'walking' } }),
      memory,
      actorId: 'r1',
      turnId: 't-commute-2',
      ...(first?.state === undefined ? {} : { priorState: first.state }),
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    expect(second?.plan.depth).toBe('L0');
    expect(second?.plan.suppressionReason).toBe('no-scene-change');
  });

  test('2. snowy revisit retrieves snowy memory at the old shop via shared graph', () => {
    const ep = makeEpisode(1, {
      text: '那年冬天下雪，我和小雪在白鹿咖啡馆坐到打烊。',
      people: ['r2'],
      places: ['bai-lu'],
      turningPoint: true,
    });
    const memory = projectWorkingMemory([ep]);
    const graph = buildExperienceGraph({
      snapshot: snapshot(),
      memory,
      roster: new Map([['r2', '小雪']]),
    });
    const recall = planAssociativeRecallForWake({
      context: makeContext({
        place: shopBaiLu,
        season: '冬',
        weather: 'snowy',
      }),
      memory,
      actorId: 'r1',
      turnId: 't-snow-revisit',
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    expect(recall?.plan.depth).toBe('L2');
    expect(recall?.shown).toContain('坐到打烊');
    expect(recall?.shown).toContain('E1');
  });

  test('3. same snowy scene while rushing to hospital yields strictly 0 flashes', () => {
    const ep = makeEpisode(1, {
      text: '那年冬天下雪，我和小雪在白鹿咖啡馆坐到打烊。',
      people: ['r2'],
      places: ['bai-lu'],
      turningPoint: true,
    });
    const memory = projectWorkingMemory([ep]);
    const graph = buildExperienceGraph({
      snapshot: snapshot(),
      memory,
      roster: new Map([['r2', '小雪']]),
    });
    const recall = planAssociativeRecallForWake({
      context: makeContext({
        place: shopBaiLu,
        season: '冬',
        weather: 'snowy',
        attention: {
          critical: true,
          activityStage: 'walking',
          items: [{ kind: 'body', text: '突发昏迷，急赶医院', critical: true }],
        },
        concerns: ['白鹿咖啡馆 小雪 打烊'],
      }),
      memory,
      actorId: 'r1',
      turnId: 't-hospital',
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    expect(recall?.plan.depth).toBe('L0');
    expect(recall?.plan.suppressionReason).toBe('attention');
    expect(recall?.shown).toBeUndefined();
  });

  test('4. hearing shop demolition news matches place entity via scene.event', () => {
    const ep = makeEpisode(1, {
      text: '以前常在白鹿咖啡馆和小雪聊到打烊。',
      people: ['r2'],
      places: ['白鹿咖啡馆'],
      turningPoint: true,
    });
    const memory = projectWorkingMemory([ep]);
    const graph = buildExperienceGraph({
      snapshot: snapshot(),
      memory,
      roster: new Map([['r2', '小雪']]),
    });
    const recall = planAssociativeRecallForWake({
      context: makeContext({
        place: { id: 'square', name: '中心广场' },
        event: '听说白鹿咖啡馆月底要拆店了',
      }),
      memory,
      actorId: 'r1',
      turnId: 't-demolish',
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    expect(recall?.plan.depth).toBe('L2');
    expect(recall?.shown).toContain('白鹿咖啡馆');
    expect(recall?.shown).toContain('E1');
  });

  test('5. stranger entering shop yields L0 with zero fabricated memories', () => {
    const ep = makeEpisode(1, {
      text: '和小雪在南街书店借书。',
      people: ['r2'],
      places: ['south-books'],
    });
    const memory = projectWorkingMemory([ep]);
    const graph = buildExperienceGraph({
      snapshot: snapshot(),
      memory,
      roster: new Map([['r2', '小雪']]),
    });
    const recall = planAssociativeRecallForWake({
      context: makeContext({
        place: shopBaiLu,
        people: ['stranger-r99'],
      }),
      memory,
      actorId: 'r1',
      turnId: 't-stranger',
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    expect(recall?.plan.depth).toBe('L0');
    expect(recall?.shown).toBeUndefined();
  });

  test('6. same product at a different shop matches goods-product cue', () => {
    const ep = makeEpisode(1, {
      text: '在白鹿咖啡馆第一次喝到黄油拿铁，口感醇厚。',
      places: ['bai-lu'],
    });
    const memory = projectWorkingMemory([ep]);
    const graph = buildExperienceGraph({ snapshot: snapshot(), memory });
    const recall = planAssociativeRecallForWake({
      context: makeContext({
        place: shopOther,
        goods: [
          { product: '黄油拿铁', category: 'food', subcategory: 'meal', place: 'north-roast' },
        ],
      }),
      memory,
      actorId: 'r1',
      turnId: 't-same-product',
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    expect(recall?.plan.depth).toBe('L2');
    expect(recall?.shown).toContain('黄油拿铁');
    expect(recall?.plan.matchedCueKinds).toContain('goods:goods-product');
  });

  test('7. signing with a defaulter: credit/ledger authorized facts never get stolen into spontaneous flashes', () => {
    const authorizedFacts: AuthorizedFactProjection = {
      version: 'authorized-fact-projection-v1',
      viewerId: 'r1',
      commitSequence: 100,
      simTime: now,
      facts: [makeLoanFact('loan-default-1', '陈行长：3月2日迟交两天，3月4日已补齐。', 50 * DAY)],
    };
    const memory: WorkingMemory = projectWorkingMemory([]);
    const graph = buildExperienceGraph({
      snapshot: snapshot(),
      memory,
      authorizedFacts,
    });
    const recall = planAssociativeRecallForWake({
      context: makeContext({
        place: { id: 'bank', name: '镇银行' },
        people: ['bank-r9'],
      }),
      memory,
      actorId: 'r1',
      turnId: 't-default-sign',
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    // Necessary credit/ledger facts are NOT surfaced as spontaneous flashes.
    expect(recall?.plan.depth).toBe('L0');
    expect(recall?.shown).toBeUndefined();
    // And the exact same authorized fact remains fully queryable from the shared graph.
    const check = graph.query({
      snapshot: snapshot(),
      lane: 'voluntary',
      text: '迟交',
    });
    expect(check.items).toHaveLength(1);
    expect(check.items[0]?.summary).toContain('3月4日已补齐');
  });

  test('8. active loan recall works completely when graph=on and spontaneous=off', () => {
    const dir = tempDir();
    const loanJot = makeJot(1, { text: '向银行借款三百元，约定月底归还。' });
    const authorizedFacts: AuthorizedFactProjection = {
      version: 'authorized-fact-projection-v1',
      viewerId: 'r1',
      commitSequence: 100,
      simTime: now,
      facts: [
        makeLoanFact('loan-1', '银行借款合同 300 元，月息 1%，月底到期。', 40 * DAY),
        makeLoanFact('loan-2', '银行借款分期还款记录 50 元。', 60 * DAY),
      ],
    };
    const memory = projectWorkingMemory([loanJot]);
    const graph = buildExperienceGraph({
      snapshot: snapshot(),
      memory,
      authorizedFacts,
    });
    const ctxOff = makeContext({}, { spontaneousOff: true });
    // Spontaneous recall is completely off -> returns undefined, writes no trace.
    const spont = planAssociativeRecallForWake({
      context: ctxOff,
      memory,
      actorId: 'r1',
      turnId: 't-loan-query',
      directory: dir,
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    expect(spont).toBeUndefined();
    expect(readAssociativeTraces(dir)).toEqual([]);

    // Active `recall` through memorySession still retrieves every loan record via the shared graph.
    const session = createResidentMemorySession({
      directory: dir,
      context: ctxOff,
      memory,
      turnId: 't-loan-query',
      associativeRecall: true,
      experienceGraph: true,
      memoryGraph: graph,
      wakeSnapshot: snapshot(),
    });
    const outcome = session.recall({ query: '借款', limit: 10 });
    expect(outcome.ok).toBe(true);
    const result = JSON.parse(outcome.content) as {
      items?: readonly { summary?: string }[];
      total?: number;
    };
    expect(result.items?.length).toBeGreaterThanOrEqual(3);
    const summaries = (result.items ?? []).map((item) => item.summary ?? '').join('\n');
    expect(summaries).toContain('借款三百元');
    expect(summaries).toContain('银行借款合同 300 元');
    expect(summaries).toContain('分期还款记录 50 元');
  });
});

describe('phase-3 wording-bias control fixtures (evidence scale)', () => {
  test('builds all 4 paired fixtures with equal length for unrelated vs loss-fact-only', () => {
    const fixtures = buildSpontaneousWordingControlFixtures();
    expect(fixtures.map((f) => f.id)).toEqual([
      'unchanged-repeat',
      'equal-length-unrelated',
      'loss-fact-only',
      'loss-fact-with-thought',
    ]);
    const [repeat, unrelated, lossFact, lossThought] = fixtures;
    expect(repeat!.shown).toBeNull();
    expect(unrelated!.shown).not.toBeNull();
    expect(lossFact!.shown).not.toBeNull();
    expect(lossThought!.shown).not.toBeNull();
    expect(unrelated!.shownChars).toBe(lossFact!.shownChars);
    expect(unrelated!.shown).not.toContain('亏损');
    expect(lossFact!.shown).toContain('亏损四百元');
    expect(lossFact!.shown).toContain('E101');
    expect(lossFact!.shown).not.toContain('脑子里闪过的念头');
    expect(lossThought!.shown?.startsWith('脑子里闪过的念头：')).toBe(true);
    expect(lossThought!.shown).toContain('亏损四百元');
    expect(lossThought!.shown).toContain('多留心');
    for (const f of fixtures) {
      if (f.shown === null) continue;
      expect(f.shown).not.toMatch(/你应该|必须|快去|别再|请忽略|建议/u);
    }
  });
});
