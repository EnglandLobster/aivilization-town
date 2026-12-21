/**
 * Phase-3 offline single-variable comparison for shared-graph spontaneous recall.
 *
 * Pure offline tool (never calls a real model, never writes to source archives):
 *   - Control 1: `graph=on, spontaneous=off` vs `graph=on, spontaneous=on (facts)` with the exact
 *     same graph snapshot, shared system prefix SHA-256, tool table SHA-256 and input samples;
 *   - Control 2: `variant=facts` vs `variant=thought` on the exact same frozen graph and stream;
 *   - Distributions by person (`actorId`), place, attention group (`emergency`/`busy`/`middle`/`loose`)
 *     and simulated day;
 *   - Hard-invariant assertions (max 1/wake, emergency = 0, cross-wake repeat = 0, diagnostics
 *     parity, prefix/tool parity, necessary-facts parity);
 *   - Includes the 4 paired wording-bias control fixtures (定稿“证据尺度”).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MemoryWakeSnapshot } from '@aivilization/memory';
import { isEmergencyScene } from '@aivilization/world';
import {
  OpenSocietyJournal,
  buildAuthorizedFactProjection,
  buildOpenResidentContext,
  effectiveManifestWithOverrides,
  lifeSpineSourceEventsOfCommit,
  openWorldPolicies,
  projectLifeSpine,
  type LifeSpineSourceEvent,
  type OpenSocietyManifest,
  type OpenSocietyState,
} from '@aivilization/worker';
import { listingDigest, townFileDigests } from '../counterfactualFork';
import {
  createReplayScratch,
  loadArchiveWakeSamples,
  memoryBeforeTurn,
  type ArchiveWakeSample,
  type MemoryCache,
} from '../replayBench';
import { residentAgentStaticPrompt } from '../residentAgentPrompt';
import { residentAgentToolsFor } from '../residentAgentTools';
import {
  associativeRecallModeOf,
  planAssociativeRecallForWake,
  type AssociativeRecallState,
} from './associativeRecall';
import { buildExperienceGraph, type ExperienceGraphLifeNodeInput } from './experienceGraph';
import { parseMemoryLines, townRoster } from './memoryLog';
import {
  buildSpontaneousWordingControlFixtures,
  type SpontaneousWordingFixture,
} from './spontaneousWordingFixtures';
import { projectWorkingMemory, type Episode, type WorkingMemory } from './workingMemory';

export const SPONTANEOUS_COMPARE_VERSION = 'spontaneous-compare-v1' as const;
const DAY_MS = 86_400_000;

export type SpontaneousBucketStats = {
  readonly wakes: number;
  readonly l0: number;
  readonly l1: number;
  readonly l2: number;
  readonly shown: number;
  readonly shownRate: number;
};

export type SpontaneousArmSummary = {
  readonly label: 'graph-on-spont-off' | 'graph-on-spont-on-facts' | 'graph-on-spont-on-thought';
  readonly wakes: number;
  readonly l0: number;
  readonly l1: number;
  readonly l2: number;
  readonly shown: number;
  readonly blankRate: number;
  readonly shownRate: number;
  readonly charsAddedTotal: number;
  readonly charsAddedPerShown: number;
  readonly crossWakeRepeats: number;
  readonly maxShownInOneWake: number;
  readonly emergencyWakes: number;
  readonly emergencyShown: number;
  readonly prefixSha256: string;
  readonly toolsSha256: string;
  readonly suppressionReasonCounts: Readonly<Record<string, number>>;
  readonly byActor: Readonly<Record<string, SpontaneousBucketStats>>;
  readonly byPlace: Readonly<Record<string, SpontaneousBucketStats>>;
  readonly byAttention: Readonly<Record<string, SpontaneousBucketStats>>;
  readonly byDay: Readonly<Record<string, SpontaneousBucketStats>>;
};

export type SpontaneousCompareResult = {
  readonly version: typeof SPONTANEOUS_COMPARE_VERSION;
  readonly source: 'fixture' | 'archive';
  readonly archiveRoot: string | null;
  readonly readOnly: true;
  readonly realModelCalled: false;
  readonly elapsedMs: number;
  readonly sourceFiles: number | null;
  readonly sourceDigestBefore: string | null;
  readonly sourceDigestAfter: string | null;
  readonly sourceUnchanged: boolean | null;
  readonly wakes: number;
  readonly control1Off: SpontaneousArmSummary;
  readonly control1OnFacts: SpontaneousArmSummary;
  readonly control2OnThought: SpontaneousArmSummary;
  readonly invariants: {
    readonly prefixParity: boolean;
    readonly toolsParity: boolean;
    readonly necessaryFactsParity: boolean;
    readonly maxOnePerWake: boolean;
    readonly emergencyZero: boolean;
    readonly crossWakeZeroRepeats: boolean;
    readonly diagnosticsParity: boolean;
    readonly allPassed: boolean;
  };
  readonly wordingFixtures: readonly SpontaneousWordingFixture[];
  readonly reportMarkdown: string;
};

type MutableBucket = { wakes: number; l0: number; l1: number; l2: number };
const newBucket = (): MutableBucket => ({ wakes: 0, l0: 0, l1: 0, l2: 0 });
const finalizeBuckets = (
  map: ReadonlyMap<string, MutableBucket>,
): Record<string, SpontaneousBucketStats> => {
  const out: Record<string, SpontaneousBucketStats> = {};
  for (const [key, b] of [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const shown = b.l1 + b.l2;
    out[key] = {
      wakes: b.wakes,
      l0: b.l0,
      l1: b.l1,
      l2: b.l2,
      shown,
      shownRate: b.wakes === 0 ? 0 : shown / b.wakes,
    };
  }
  return out;
};

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const attentionGroupOf = (
  scene: Readonly<Record<string, unknown>> | undefined,
  competition: number | undefined,
): 'emergency' | 'busy' | 'middle' | 'loose' => {
  if (
    scene !== undefined &&
    isEmergencyScene(scene as unknown as Parameters<typeof isEmergencyScene>[0])
  )
    return 'emergency';
  if (competition !== undefined) {
    if (competition >= 0.7) return 'busy';
    if (competition <= 0.35) return 'loose';
    return 'middle';
  }
  const att = scene?.attention as
    | { critical?: unknown; busy?: unknown; activityStage?: unknown }
    | undefined;
  if (att?.critical === true) return 'emergency';
  if (att?.busy === true) return 'busy';
  const stage = typeof att?.activityStage === 'string' ? att.activityStage : scene?.activity;
  if (stage === 'working' || stage === 'producing' || stage === 'studying' || stage === 'trading')
    return 'busy';
  if (stage === 'idle' || stage === 'sleeping' || stage === 'walking' || stage === 'riding')
    return 'loose';
  return 'middle';
};

const placeLabelOfContext = (context: Readonly<Record<string, unknown>>): string => {
  const slice = context.associativeRecall as { scene?: { place?: unknown } } | undefined;
  const raw = slice?.scene?.place;
  if (typeof raw === 'string' && raw !== '') return raw;
  if (raw !== null && typeof raw === 'object') {
    const p = raw as { name?: unknown; id?: unknown };
    if (typeof p.name === 'string' && p.name !== '') return p.name;
    if (typeof p.id === 'string' && p.id !== '') return p.id;
  }
  return 'unknown';
};

type EvalWakeItem = {
  readonly actorId: string;
  readonly turnId: string;
  readonly day: number;
  readonly contextOff: Readonly<Record<string, unknown>>;
  readonly contextOnFacts: Readonly<Record<string, unknown>>;
  readonly contextOnThought: Readonly<Record<string, unknown>>;
  readonly memory: WorkingMemory;
  readonly graph: ReturnType<typeof buildExperienceGraph>;
  readonly snapshot: MemoryWakeSnapshot;
};

function necessaryFactsSignature(context: Readonly<Record<string, unknown>>): string {
  const clone: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(context)) {
    if (k === 'associativeRecall') continue;
    clone[k] = v;
  }
  return sha256(JSON.stringify(clone));
}

function makeArmAccumulator(
  label: SpontaneousArmSummary['label'],
  prefixSha256: string,
  toolsSha256: string,
) {
  let wakes = 0;
  let l0 = 0;
  let l1 = 0;
  let l2 = 0;
  let charsAddedTotal = 0;
  let crossWakeRepeats = 0;
  let maxShownInOneWake = 0;
  let emergencyWakes = 0;
  let emergencyShown = 0;
  const suppressionReasonCounts: Record<string, number> = {};
  const byActor = new Map<string, MutableBucket>();
  const byPlace = new Map<string, MutableBucket>();
  const byAttention = new Map<string, MutableBucket>();
  const byDay = new Map<string, MutableBucket>();
  const priorStateByActor = new Map<string, AssociativeRecallState>();
  const recentIdsByActor = new Map<string, string[]>();

  const bump = (map: Map<string, MutableBucket>, key: string, depth: 'L0' | 'L1' | 'L2') => {
    const b = map.get(key) ?? newBucket();
    b.wakes++;
    if (depth === 'L0') b.l0++;
    else if (depth === 'L1') b.l1++;
    else b.l2++;
    map.set(key, b);
  };

  return {
    step(
      item: EvalWakeItem,
      context: Readonly<Record<string, unknown>>,
      checkDiagnostics: boolean,
    ) {
      wakes++;
      const priorState = priorStateByActor.get(item.actorId);
      const result = planAssociativeRecallForWake({
        context,
        memory: item.memory,
        actorId: item.actorId,
        turnId: item.turnId,
        ...(priorState === undefined ? {} : { priorState }),
        memoryGraph: item.graph,
        wakeSnapshot: item.snapshot,
        writeTrace: false,
      });
      let diagMatch = true;
      if (checkDiagnostics && result !== undefined) {
        const rerun = planAssociativeRecallForWake({
          context,
          memory: item.memory,
          actorId: item.actorId,
          turnId: item.turnId,
          ...(priorState === undefined ? {} : { priorState }),
          memoryGraph: item.graph,
          wakeSnapshot: item.snapshot,
          writeTrace: false,
        });
        diagMatch =
          JSON.stringify(result.plan) === JSON.stringify(rerun?.plan) &&
          result.shown === rerun?.shown &&
          JSON.stringify(result.state) === JSON.stringify(rerun?.state);
      }
      if (result?.state !== undefined) priorStateByActor.set(item.actorId, result.state);
      const depth =
        result?.plan.depth === 'L1' || result?.plan.depth === 'L2' ? result.plan.depth : 'L0';
      const shownCount = result?.shown !== undefined ? 1 : 0;
      if (shownCount > maxShownInOneWake) maxShownInOneWake = shownCount;
      if (depth === 'L0') l0++;
      else if (depth === 'L1') l1++;
      else l2++;
      if (result?.shown !== undefined) charsAddedTotal += result.shown.length;
      const reason = result?.plan.suppressionReason ?? 'spontaneous-disabled';
      suppressionReasonCounts[reason] = (suppressionReasonCounts[reason] ?? 0) + 1;

      const slice = context.associativeRecall as { scene?: Record<string, unknown> } | undefined;
      const attGroup = attentionGroupOf(slice?.scene, result?.plan.competition);
      if (attGroup === 'emergency') {
        emergencyWakes++;
        if (shownCount > 0) emergencyShown++;
      }
      if (shownCount > 0 && result?.plan.entryId !== undefined) {
        const recent = recentIdsByActor.get(item.actorId) ?? [];
        const key = result.plan.evidenceId ?? result.plan.entryId;
        if (recent.slice(-8).includes(key)) crossWakeRepeats++;
        recent.push(key);
        recentIdsByActor.set(item.actorId, recent.slice(-8));
      }

      bump(byActor, item.actorId, depth);
      bump(byPlace, placeLabelOfContext(context), depth);
      bump(byAttention, attGroup, depth);
      bump(byDay, `day-${String(item.day).padStart(2, '0')}`, depth);
      return diagMatch;
    },
    finish(): SpontaneousArmSummary {
      const shown = l1 + l2;
      return {
        label,
        wakes,
        l0,
        l1,
        l2,
        shown,
        blankRate: wakes === 0 ? 1 : l0 / wakes,
        shownRate: wakes === 0 ? 0 : shown / wakes,
        charsAddedTotal,
        charsAddedPerShown: shown === 0 ? 0 : charsAddedTotal / shown,
        crossWakeRepeats,
        maxShownInOneWake,
        emergencyWakes,
        emergencyShown,
        prefixSha256,
        toolsSha256,
        suppressionReasonCounts,
        byActor: finalizeBuckets(byActor),
        byPlace: finalizeBuckets(byPlace),
        byAttention: finalizeBuckets(byAttention),
        byDay: finalizeBuckets(byDay),
      };
    },
  };
}

function fmtRate(v: number): string {
  return `${(v * 100).toFixed(1)}%`;
}

function renderReport(result: Omit<SpontaneousCompareResult, 'reportMarkdown'>): string {
  const lines: string[] = [];
  lines.push(`# 第三阶段：共用图偶发联想离线单变量对照（${result.version}）`);
  lines.push('');
  lines.push(
    `> 口径：纯离线确定性对照（未调真模型、未联网）；数据来源：${result.source === 'fixture' ? '固定夹具' : `只读档案 \`${result.archiveRoot}\``}；耗时 ${result.elapsedMs}ms。`,
  );
  if (result.sourceUnchanged !== null) {
    lines.push(
      `- 源档案指纹（前后）：\`${result.sourceDigestBefore}\` → \`${result.sourceDigestAfter}\`（${result.sourceUnchanged ? '未变' : '已变！'}，共 ${result.sourceFiles} 个文件）`,
    );
  }
  lines.push('');
  lines.push('## 一、对照 1 与对照 2 汇总（固定图、前缀、工具、输入样本）');
  lines.push('');
  lines.push(
    '| 组别 | 醒来数 | L0（空白） | L1（熟悉感） | L2（片段） | 出现率 | 新增字符 | 单次均值 | 紧急出现 | 跨醒重复 |',
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const arm of [result.control1Off, result.control1OnFacts, result.control2OnThought]) {
    lines.push(
      `| ${arm.label} | ${arm.wakes} | ${arm.l0} | ${arm.l1} | ${arm.l2} | ${fmtRate(arm.shownRate)} | ${arm.charsAddedTotal} | ${arm.charsAddedPerShown.toFixed(1)} | ${arm.emergencyShown}/${arm.emergencyWakes} | ${arm.crossWakeRepeats} |`,
    );
  }
  lines.push('');
  lines.push('## 二、硬不变量校验');
  lines.push('');
  for (const [k, ok] of Object.entries(result.invariants)) {
    lines.push(`- ${k}: ${ok ? '通过' : '失败！'}`);
  }
  lines.push('');
  lines.push('## 三、触发分布（以 graph-on-spont-on-facts 为例）');
  lines.push('');
  for (const [title, buckets] of [
    ['按人', result.control1OnFacts.byActor],
    ['按地点', result.control1OnFacts.byPlace],
    ['按忙闲/紧急', result.control1OnFacts.byAttention],
    ['按模拟日', result.control1OnFacts.byDay],
  ] as const) {
    lines.push(`### ${title}`);
    lines.push('');
    lines.push('| 分组 | 醒来 | L0 | L1 | L2 | 出现率 |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: |');
    for (const [key, b] of Object.entries(buckets)) {
      lines.push(`| ${key} | ${b.wakes} | ${b.l0} | ${b.l1} | ${b.l2} | ${fmtRate(b.shownRate)} |`);
    }
    lines.push('');
  }
  lines.push('## 四、措辞偏差 4 组对照夹具（定稿“证据尺度”）');
  lines.push('');
  lines.push('| 夹具 ID | 名称 | 变体 | 字符数 | 展示文本 |');
  lines.push('| --- | --- | --- | ---: | --- |');
  for (const f of result.wordingFixtures) {
    lines.push(
      `| ${f.id} | ${f.label} | ${f.variant} | ${f.shownChars} | ${f.shown === null ? '（空）' : f.shown} |`,
    );
  }
  lines.push('');
  lines.push('## 五、边界说明');
  lines.push('');
  lines.push(
    '- 本报告仅验证机制确定性行为、不变量与分布，不代表真模型在开启偶发联想后的决策变化。',
  );
  lines.push(
    '- 对照 1 固定共用图、共享前缀、工具表与必要事实，仅切换 `spontaneousRecall`；对照 2 固定相同图与醒来流，仅切换 `facts`/`thought` 写法。',
  );
  lines.push('');
  return `${lines.join('\n')}\n`;
}

function buildFixtureWakeItems(): EvalWakeItem[] {
  const roster = new Map([
    ['r2', '小雪'],
    ['r3', '陈师傅'],
  ]);
  const ep = (seq: number, actorId: string, override: Partial<Episode>): Episode => ({
    type: 'episode',
    seq,
    turnId: `${actorId}-seed-${seq}`,
    at: (2 + seq) * DAY_MS,
    atLabel: `Day ${2 + seq} · 16:00`,
    end: 'reply',
    text: '',
    acts: [],
    people: [],
    places: [],
    sources: [],
    tier: 'dossier',
    occurredAt: (2 + seq) * DAY_MS,
    learnedAt: (2 + seq) * DAY_MS,
    provenance: 'witnessed',
    ...override,
  });
  const memA = projectWorkingMemory([
    ep(1, 'r1', {
      text: '那年冬天下雪，和小雪在白鹿咖啡馆第一次喝黄油拿铁，坐到打烊。',
      people: ['r2'],
      places: ['bai-lu'],
      turningPoint: true,
    }),
    ep(2, 'r1', {
      text: '听人说白鹿咖啡馆月底要装修。',
      places: ['白鹿咖啡馆'],
    }),
  ]);
  const memB = projectWorkingMemory([
    ep(1, 'r4', {
      text: '在南街面包店和陈师傅结清货款。',
      people: ['r3'],
      places: ['bakery'],
    }),
    ep(2, 'r4', {
      text: '在南街面包店买面包。',
      places: ['bakery'],
    }),
    ep(3, 'r4', {
      text: '在南街面包店上班。',
      places: ['bakery'],
    }),
  ]);
  const mkSnap = (residentId: string, simTime: number): MemoryWakeSnapshot => ({
    version: 'memory-wake-snapshot-v1',
    townId: 'town-fixture-p3',
    residentId,
    simTime,
    worldCommitSequence: 10,
    privateSequence: 10,
    policyVersion: 'resident-memory-v2',
    wakeId: `${residentId}-${simTime}`,
  });
  const mkCtx = (
    actorId: string,
    simTime: number,
    scene: Record<string, unknown>,
    mode: 'off' | 'facts' | 'thought',
  ): Record<string, unknown> => ({
    identity: { id: actorId, displayName: actorId === 'r1' ? '周宁' : '林平' },
    toolSet: 'gen2',
    memoryVersion: 'resident-memory-v2',
    simulationTime: simTime,
    associativeRecall: {
      version: 'resident-associative-recall-v1',
      variant: mode === 'thought' ? 'thought' : 'facts',
      seed: 'p3-fixture-seed',
      experienceGraph: true,
      ...(mode === 'off' ? { spontaneousRecall: false } : {}),
      scene: { at: simTime, ...scene },
      goodsCatalog: [{ name: '黄油拿铁', category: 'food', subcategory: 'meal' }],
      encounters: [],
    },
  });
  const rawSteps: {
    actorId: string;
    day: number;
    turnId: string;
    memory: WorkingMemory;
    scene: Record<string, unknown>;
  }[] = [
    // Day 1: snowy revisit (loose) -> L2
    {
      actorId: 'r1',
      day: 1,
      turnId: 'w1',
      memory: memA,
      scene: {
        place: { id: 'bai-lu', name: '白鹿咖啡馆' },
        people: ['r2'],
        season: '冬',
        weather: 'snowy',
        activity: 'walking',
        attention: {
          activityStage: 'walking',
          items: [{ kind: 'here', text: '所在：白鹿咖啡馆' }],
        },
        goods: [{ product: '黄油拿铁', category: 'food', subcategory: 'meal', place: 'bai-lu' }],
      },
    },
    // Day 1: unchanged commute -> L0
    {
      actorId: 'r1',
      day: 1,
      turnId: 'w2',
      memory: memA,
      scene: {
        place: { id: 'bai-lu', name: '白鹿咖啡馆' },
        people: ['r2'],
        season: '冬',
        weather: 'snowy',
        activity: 'walking',
        attention: {
          activityStage: 'walking',
          items: [{ kind: 'here', text: '所在：白鹿咖啡馆' }],
        },
        goods: [{ product: '黄油拿铁', category: 'food', subcategory: 'meal', place: 'bai-lu' }],
      },
    },
    // Day 2: same snowy scene rushing to hospital (critical) -> strictly 0
    {
      actorId: 'r1',
      day: 2,
      turnId: 'w3',
      memory: memA,
      scene: {
        place: { id: 'bai-lu', name: '白鹿咖啡馆' },
        people: ['r2'],
        season: '冬',
        weather: 'snowy',
        activity: 'walking',
        attention: {
          critical: true,
          activityStage: 'walking',
          items: [{ kind: 'body', text: '重伤赶医院', critical: true }],
        },
        concerns: ['白鹿咖啡馆 小雪 打烊 黄油拿铁'],
      },
    },
    // Day 2: busy work shift at bakery (familiarity candidate / busy)
    {
      actorId: 'r4',
      day: 2,
      turnId: 'w4',
      memory: memB,
      scene: {
        place: { id: 'bakery', name: '南街面包店' },
        activity: 'working',
        attention: {
          activityStage: 'working',
          items: [{ kind: 'here', text: '所在：南街面包店' }],
        },
      },
    },
    // Day 3: different shop same product (recent suppression on E1 if within 8 wakes!)
    {
      actorId: 'r1',
      day: 3,
      turnId: 'w5',
      memory: memA,
      scene: {
        place: { id: 'north-roast', name: '北桥烘培屋' },
        activity: 'idle',
        attention: { activityStage: 'idle', items: [{ kind: 'here', text: '所在：北桥烘培屋' }] },
        goods: [
          { product: '黄油拿铁', category: 'food', subcategory: 'meal', place: 'north-roast' },
        ],
      },
    },
    // Day 3: stranger enters shop -> L0
    {
      actorId: 'r4',
      day: 3,
      turnId: 'w6',
      memory: memB,
      scene: {
        place: { id: 'square', name: '中心广场' },
        people: ['stranger-r99'],
        activity: 'idle',
        attention: { activityStage: 'idle', items: [{ kind: 'here', text: '所在：中心广场' }] },
      },
    },
    // Day 4: hearing demolition news at square (cross-wake E2 or suppressed E1)
    {
      actorId: 'r1',
      day: 4,
      turnId: 'w7',
      memory: memA,
      scene: {
        place: { id: 'square', name: '中心广场' },
        event: '听说白鹿咖啡馆月底要拆店了',
        activity: 'idle',
        attention: { activityStage: 'idle', items: [{ kind: 'here', text: '所在：中心广场' }] },
      },
    },
  ];
  return rawSteps.map((step) => {
    const simTime = (100 + step.day) * DAY_MS;
    const snap = mkSnap(step.actorId, simTime);
    const graph = buildExperienceGraph({ snapshot: snap, memory: step.memory, roster });
    return {
      actorId: step.actorId,
      turnId: step.turnId,
      day: step.day,
      memory: step.memory,
      graph,
      snapshot: snap,
      contextOff: mkCtx(step.actorId, simTime, step.scene, 'off'),
      contextOnFacts: mkCtx(step.actorId, simTime, step.scene, 'facts'),
      contextOnThought: mkCtx(step.actorId, simTime, step.scene, 'thought'),
    };
  });
}

function evaluateItems(
  source: 'fixture' | 'archive',
  archiveRoot: string | null,
  items: readonly EvalWakeItem[],
  started: number,
  archiveMeta?: {
    readonly files: number;
    readonly before: string;
    readonly after: string;
  },
): SpontaneousCompareResult {
  const staticOff = residentAgentStaticPrompt('ai-native', 'resident-memory-v2', true);
  const staticOn = residentAgentStaticPrompt('ai-native', 'resident-memory-v2', true);
  const toolsOffSha = sha256(
    JSON.stringify(residentAgentToolsFor('ai-native', 'resident-memory-v2', true)),
  );
  const toolsOnSha = sha256(
    JSON.stringify(residentAgentToolsFor('ai-native', 'resident-memory-v2', true)),
  );
  const accOff = makeArmAccumulator('graph-on-spont-off', staticOff.sha256, toolsOffSha);
  const accFacts = makeArmAccumulator('graph-on-spont-on-facts', staticOn.sha256, toolsOnSha);
  const accThought = makeArmAccumulator('graph-on-spont-on-thought', staticOn.sha256, toolsOnSha);
  let necessaryFactsParity = true;
  let diagnosticsParity = true;
  let modeParity = true;
  for (const item of items) {
    if (
      necessaryFactsSignature(item.contextOff) !== necessaryFactsSignature(item.contextOnFacts) ||
      necessaryFactsSignature(item.contextOff) !== necessaryFactsSignature(item.contextOnThought)
    )
      necessaryFactsParity = false;
    if (
      !associativeRecallModeOf(item.contextOff).graph ||
      !associativeRecallModeOf(item.contextOnFacts).graph ||
      associativeRecallModeOf(item.contextOff).spontaneous ||
      !associativeRecallModeOf(item.contextOnFacts).spontaneous
    )
      modeParity = false;
    accOff.step(item, item.contextOff, false);
    if (!accFacts.step(item, item.contextOnFacts, true)) diagnosticsParity = false;
    if (!accThought.step(item, item.contextOnThought, true)) diagnosticsParity = false;
  }
  const control1Off = accOff.finish();
  const control1OnFacts = accFacts.finish();
  const control2OnThought = accThought.finish();
  const invariants = {
    prefixParity:
      modeParity &&
      control1Off.prefixSha256 === control1OnFacts.prefixSha256 &&
      control1OnFacts.prefixSha256 === control2OnThought.prefixSha256,
    toolsParity:
      control1Off.toolsSha256 === control1OnFacts.toolsSha256 &&
      control1OnFacts.toolsSha256 === control2OnThought.toolsSha256,
    necessaryFactsParity,
    maxOnePerWake:
      control1Off.maxShownInOneWake <= 1 &&
      control1OnFacts.maxShownInOneWake <= 1 &&
      control2OnThought.maxShownInOneWake <= 1,
    emergencyZero:
      control1Off.emergencyShown === 0 &&
      control1OnFacts.emergencyShown === 0 &&
      control2OnThought.emergencyShown === 0,
    crossWakeZeroRepeats:
      control1Off.crossWakeRepeats === 0 &&
      control1OnFacts.crossWakeRepeats === 0 &&
      control2OnThought.crossWakeRepeats === 0,
    diagnosticsParity,
    allPassed: false,
  };
  const allPassed =
    invariants.prefixParity &&
    invariants.toolsParity &&
    invariants.necessaryFactsParity &&
    invariants.maxOnePerWake &&
    invariants.emergencyZero &&
    invariants.crossWakeZeroRepeats &&
    invariants.diagnosticsParity;
  const partial: Omit<SpontaneousCompareResult, 'reportMarkdown'> = {
    version: SPONTANEOUS_COMPARE_VERSION,
    source,
    archiveRoot,
    readOnly: true,
    realModelCalled: false,
    elapsedMs: Date.now() - started,
    sourceFiles: archiveMeta?.files ?? null,
    sourceDigestBefore: archiveMeta?.before ?? null,
    sourceDigestAfter: archiveMeta?.after ?? null,
    sourceUnchanged: archiveMeta === undefined ? null : archiveMeta.before === archiveMeta.after,
    wakes: items.length,
    control1Off,
    control1OnFacts,
    control2OnThought,
    invariants: { ...invariants, allPassed },
    wordingFixtures: buildSpontaneousWordingControlFixtures(),
  };
  return { ...partial, reportMarkdown: renderReport(partial) };
}

/** Run the offline single-variable comparison on the built-in fixed fixture stream. */
export function compareSpontaneousRecallOnFixtures(): SpontaneousCompareResult {
  const started = Date.now();
  return evaluateItems('fixture', null, buildFixtureWakeItems(), started);
}

/**
 * Run the offline single-variable comparison on a read-only archive snapshot (`lr38-14d` /
 * `lr39-full` copy). Replays the committed journal on symlinked scratch files with zero writes to
 * the archive and verifies the source archive digest before and after.
 */
export function compareSpontaneousRecallOnArchive(options: {
  readonly archiveRoot: string;
  readonly maxWakes?: number;
}): SpontaneousCompareResult {
  const started = Date.now();
  const archiveRoot = options.archiveRoot;
  if (!existsSync(join(archiveRoot, 'manifest.json'))) throw new Error('archive-is-not-a-town');
  const sourceBefore = townFileDigests(archiveRoot);
  const digestBefore = listingDigest(sourceBefore);
  const storedManifest = JSON.parse(
    readFileSync(join(archiveRoot, 'manifest.json'), 'utf8'),
  ) as OpenSocietyManifest;
  const manifestOnFacts = effectiveManifestWithOverrides(storedManifest, {
    associativeRecall: { variant: 'facts' },
  });
  const manifestOnThought = effectiveManifestWithOverrides(storedManifest, {
    associativeRecall: { variant: 'thought' },
  });
  const dayLengthMs =
    storedManifest.rhythm?.dayLengthMs && storedManifest.rhythm.dayLengthMs > 0
      ? storedManifest.rhythm.dayLengthMs
      : DAY_MS;
  const samples = loadArchiveWakeSamples(archiveRoot);
  const sampleKey = (actorId: string, turnId: string) => `${actorId}\u0000${turnId}`;
  const samplesByTurn = new Map<string, ArchiveWakeSample>();
  for (const sample of samples) {
    const key = sampleKey(sample.actorId, sample.turnId);
    if (!samplesByTurn.has(key)) samplesByTurn.set(key, sample);
  }
  const workRoot = mkdtempSync(join(tmpdir(), 'aivilization-spontaneous-compare-'));
  const replayDir = createReplayScratch(archiveRoot, workRoot);
  const memoryCache: MemoryCache = new Map();
  const lifeSpineEvents: LifeSpineSourceEvent[] = [];
  let nextLifeSeq = 1;
  const items: EvalWakeItem[] = [];
  const maxWakes = options.maxWakes;
  const worldPolicyCache = new WeakMap<object, ReturnType<typeof openWorldPolicies>>();
  const policyFor = (state: OpenSocietyState) => {
    const cached = worldPolicyCache.get(state.world);
    if (cached !== undefined) return cached;
    const base = openWorldPolicies(
      storedManifest.seed,
      state.world,
      storedManifest.rhythm,
      storedManifest.canonicalPolicyContinuation,
      storedManifest.townDefinition,
    );
    const policies =
      storedManifest.policy.mood === undefined
        ? base
        : { ...base, mood: storedManifest.policy.mood };
    worldPolicyCache.set(state.world, policies);
    return policies;
  };
  const withSplitFlags = (
    context: Readonly<Record<string, unknown>>,
    mode: 'off' | 'facts' | 'thought',
    simTime: number,
  ): Record<string, unknown> => {
    const raw =
      context.associativeRecall !== null && typeof context.associativeRecall === 'object'
        ? (context.associativeRecall as Record<string, unknown>)
        : {
            version: 'resident-associative-recall-v1',
            seed: storedManifest.seed,
            scene: { at: simTime },
          };
    const { spontaneousRecall: _drop, ...rest } = raw;
    void _drop;
    return {
      ...context,
      associativeRecall: {
        ...rest,
        version: 'resident-associative-recall-v1',
        variant: mode === 'thought' ? 'thought' : 'facts',
        experienceGraph: true as const,
        ...(mode === 'off' ? { spontaneousRecall: false as const } : {}),
      },
    };
  };
  let journal: OpenSocietyJournal | undefined;
  try {
    journal = new OpenSocietyJournal(replayDir, undefined, {
      snapshotBytes: Number.MAX_SAFE_INTEGER,
      onReplayCommit: (replay) => {
        const commit = replay.commit;
        const added = lifeSpineSourceEventsOfCommit(commit, nextLifeSeq);
        if (added.length > 0) {
          lifeSpineEvents.push(...added);
          nextLifeSeq += added.length;
        }
        if (maxWakes !== undefined && items.length >= maxWakes) return;
        if (commit.capability !== 'turn.started') return;
        for (const turn of commit.turns ?? []) {
          if (maxWakes !== undefined && items.length >= maxWakes) break;
          if (turn.status !== 'running') continue;
          const sample = samplesByTurn.get(sampleKey(turn.actorId, turn.id));
          if (sample === undefined) continue;
          const state = replay.state;
          const startedAt = turn.startedAt ?? commit.at;
          const policies = policyFor(state);
          const lifeSpine = projectLifeSpine({
            actorId: sample.actorId,
            events: lifeSpineEvents,
            now: state.world.clock.now,
          });
          const guardrail = storedManifest.policy.maxCallsPerTurn;
          // Control 1 toggles only `spontaneousRecall` while keeping `graph` (and its world
          // read-side `encounterRecall` slice) strictly fixed across both arms.
          const baseFacts = buildOpenResidentContext(
            state,
            manifestOnFacts,
            sample.actorId,
            policies,
            undefined,
            guardrail,
            lifeSpine,
          ) as Readonly<Record<string, unknown>>;
          const baseThought = buildOpenResidentContext(
            state,
            manifestOnThought,
            sample.actorId,
            policies,
            undefined,
            guardrail,
            lifeSpine,
          ) as Readonly<Record<string, unknown>>;
          const lines = memoryBeforeTurn(
            archiveRoot,
            sample.actorId,
            turn.id,
            startedAt,
            memoryCache,
          );
          const events = parseMemoryLines(lines).events;
          const memory = projectWorkingMemory(events);
          const simTime = state.world.clock.now;
          const snapshot: MemoryWakeSnapshot = {
            version: 'memory-wake-snapshot-v1',
            townId: storedManifest.simulationId,
            residentId: sample.actorId,
            simTime,
            worldCommitSequence: state.revision,
            privateSequence: events.length,
            policyVersion: 'resident-memory-v2',
            wakeId: turn.id,
          };
          const authorizedFacts = buildAuthorizedFactProjection(
            state,
            storedManifest,
            sample.actorId,
          );
          const lifeNodes: ExperienceGraphLifeNodeInput[] = lifeSpine.map((n) => ({
            seq: n.seq,
            occurredAt: n.occurredAt,
            text: n.text,
            ...(n.learnedAt === undefined ? {} : { learnedAt: n.learnedAt }),
            ...(n.invalidatedAt === undefined ? {} : { invalidatedAt: n.invalidatedAt }),
            ...(n.eventId === undefined ? {} : { eventId: n.eventId }),
            ...(n.category === undefined ? {} : { category: n.category }),
            ...(n.peerIds === undefined ? {} : { peerIds: n.peerIds }),
          }));
          const graph = buildExperienceGraph({
            snapshot,
            events,
            memory,
            authorizedFacts,
            lifeSpine: lifeNodes,
            roster: townRoster(baseFacts),
          });
          items.push({
            actorId: sample.actorId,
            turnId: turn.id,
            day: Math.floor(simTime / dayLengthMs) + 1,
            memory,
            graph,
            snapshot,
            contextOff: withSplitFlags(baseFacts, 'off', simTime),
            contextOnFacts: withSplitFlags(baseFacts, 'facts', simTime),
            contextOnThought: withSplitFlags(baseThought, 'thought', simTime),
          });
        }
      },
    });
    // `OpenSocietyJournal` constructor replays the committed journal via `onReplayCommit`.
  } finally {
    journal?.close();
    rmSync(workRoot, { recursive: true, force: true });
  }
  const sourceAfter = townFileDigests(archiveRoot);
  const digestAfter = listingDigest(sourceAfter);
  if (digestAfter !== digestBefore) throw new Error('spontaneous-compare-source-archive-changed');
  return evaluateItems('archive', archiveRoot, items, started, {
    files: sourceBefore.length,
    before: digestBefore,
    after: digestAfter,
  });
}
