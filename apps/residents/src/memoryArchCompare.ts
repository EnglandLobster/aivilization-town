import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { MemoryArchitectureOverride } from '@aivilization/worker';
import { listingDigest, townFileDigests } from './counterfactualFork';
import {
  DEFAULT_REPLAY_SAMPLES,
  DEFAULT_REPLAY_SEED,
  runReplayBench,
  type ReplayBenchModel,
  type ReplayPromptSummary,
  type ReplayWakeDetails,
} from './replayBench';

export const MEMORY_ARCH_COMPARE_VERSION = 'memory-arch-compare-v1';

export type MemoryArchCompareOptions = {
  readonly archiveRoot: string;
  readonly samples?: number;
  readonly seed?: string;
  readonly model: ReplayBenchModel;
  readonly timeoutMs?: number;
  readonly memory?: 'memory-continuity-v1' | 'resident-memory-v2';
  readonly onProgress?: (group: MemoryArchCompareGroupKey, done: number, total: number) => void;
  readonly now?: () => number;
};

export const MEMORY_ARCH_COMPARE_GROUPS = [
  'off',
  'graph-only',
  'graph+spontaneous-facts',
  'graph+spontaneous-thought',
] as const;
export type MemoryArchCompareGroupKey = (typeof MEMORY_ARCH_COMPARE_GROUPS)[number];

export type MemoryArchPromptShape = {
  readonly version: string | null;
  readonly sha256: string | null;
  readonly systemBytes: number | null;
  readonly toolsBytes: number | null;
  readonly totalBytes: number | null;
  readonly wakes: number;
};

export type MemoryArchPromptDelta = {
  readonly systemBytes: number | null;
  readonly toolsBytes: number | null;
  readonly totalBytes: number | null;
  readonly constant: boolean;
  readonly distinct: readonly {
    readonly systemBytes: number | null;
    readonly toolsBytes: number | null;
    readonly totalBytes: number | null;
    readonly wakes: number;
  }[];
};

export type MemoryArchCompareGroup = {
  readonly key: MemoryArchCompareGroupKey;
  readonly label: string;
  readonly variant: 'facts' | 'thought' | null;
  readonly overrides: MemoryArchitectureOverride;
  readonly selectedSamples: number;
  readonly comparedSamples: number;
  readonly l0: number | null;
  readonly l1: number | null;
  readonly l2: number | null;
  readonly blankRate: number | null;
  readonly repeatRate: number | null;
  readonly shownWakes: number;
  readonly promptShapes: readonly MemoryArchPromptShape[];
  readonly userCharsMean: number | null;
  readonly replyCount: number;
};

export type MemoryArchPairComparison = {
  readonly base: MemoryArchCompareGroupKey;
  readonly treatment: MemoryArchCompareGroupKey;
  readonly comparedWakes: number;
  readonly prompt: MemoryArchPromptDelta;
  readonly userMessageChangedWakes: number;
  readonly replyChangedWakes: number;
  readonly replyChangedRatio: number;
  readonly userCharsMeanDelta: number | null;
};

export type MemoryArchCompareResult = {
  readonly version: typeof MEMORY_ARCH_COMPARE_VERSION;
  readonly archiveRoot: string;
  readonly seed: string;
  readonly requestedSamples: number;
  readonly model: string;
  readonly modelBackend: 'stub' | 'real';
  readonly elapsedMs: number;
  readonly sourceFiles: number;
  readonly sourceDigestBefore: string;
  readonly sourceDigestAfter: string;
  readonly sourceUnchanged: boolean;
  readonly readOnly: true;
  readonly writeBack: false;
  readonly realModelCalled: boolean;
  readonly groups: readonly MemoryArchCompareGroup[];
  readonly comparisons: readonly MemoryArchPairComparison[];
  readonly reportMarkdown: string;
};

const groupSpec = (
  key: MemoryArchCompareGroupKey,
): {
  readonly label: string;
  readonly variant: 'facts' | 'thought' | null;
  readonly overrides: MemoryArchitectureOverride;
} => {
  switch (key) {
    case 'off':
      return {
        label: '全关（无图无自发）',
        variant: null,
        overrides: {
          associativeRecall: false,
          experienceGraph: false,
          spontaneousRecall: false,
        },
      };
    case 'graph-only':
      return {
        label: '仅开图（主动查可用，无自发）',
        variant: null,
        overrides: {
          associativeRecall: false,
          experienceGraph: true,
          spontaneousRecall: false,
        },
      };
    case 'graph+spontaneous-facts':
      return {
        label: '图+自发（facts）',
        variant: 'facts',
        overrides: {
          associativeRecall: false,
          experienceGraph: true,
          spontaneousRecall: { variant: 'facts' },
        },
      };
    case 'graph+spontaneous-thought':
      return {
        label: '图+自发（thought）',
        variant: 'thought',
        overrides: {
          associativeRecall: false,
          experienceGraph: true,
          spontaneousRecall: { variant: 'thought' },
        },
      };
  }
};

function wakeKey(actorId: string, turnId: string): string {
  return `${actorId}\u0000${turnId}`;
}

function replyTextOf(details: ReplayWakeDetails): string {
  return details.newTrace.assistants
    .map((message) => (typeof message.content === 'string' ? message.content.trim() : ''))
    .filter((text) => text !== '')
    .join('\n');
}

function promptShapesOf(details: readonly ReplayWakeDetails[]): readonly MemoryArchPromptShape[] {
  const shapes = new Map<string, MemoryArchPromptShape>();
  for (const detail of details) {
    const prompt: ReplayPromptSummary | null = detail.prompt;
    if (prompt === null) continue;
    const key = JSON.stringify([
      prompt.version,
      prompt.sha256,
      prompt.systemBytes,
      prompt.toolsBytes,
      prompt.totalBytes,
    ]);
    const current = shapes.get(key);
    if (current !== undefined) {
      shapes.set(key, { ...current, wakes: current.wakes + 1 });
      continue;
    }
    shapes.set(key, {
      version: prompt.version,
      sha256: prompt.sha256,
      systemBytes: prompt.systemBytes,
      toolsBytes: prompt.toolsBytes,
      totalBytes: prompt.totalBytes,
      wakes: 1,
    });
  }
  return [...shapes.values()].sort((a, b) => b.wakes - a.wakes);
}

function associativeCounts(details: readonly ReplayWakeDetails[]): {
  readonly wakes: number;
  readonly l0: number;
  readonly l1: number;
  readonly l2: number;
  readonly repeat: number;
  readonly shownWakes: number;
} {
  const traces = details
    .map((detail) => ({
      turnId: detail.sample.turnId,
      actorId: detail.sample.actorId,
      at:
        detail.associativeTrace !== null && typeof detail.associativeTrace.at === 'number'
          ? detail.associativeTrace.at
          : typeof detail.context.simulationTime === 'number'
            ? detail.context.simulationTime
            : 0,
      trace: detail.associativeTrace,
    }))
    .filter((entry) => entry.trace !== null);
  let l0 = 0;
  let l1 = 0;
  let l2 = 0;
  let repeat = 0;
  let shownWakes = 0;
  const byActor = new Map<string, typeof traces>();
  for (const entry of traces) {
    const depth = entry.trace?.depth;
    if (depth === 'L0') l0++;
    else if (depth === 'L1') l1++;
    else if (depth === 'L2') l2++;
    else continue;
    if (depth === 'L1' || depth === 'L2') shownWakes++;
    const list = byActor.get(entry.actorId) ?? [];
    list.push(entry);
    byActor.set(entry.actorId, list);
  }
  for (const list of byActor.values()) {
    list.sort((a, b) => a.at - b.at || a.turnId.localeCompare(b.turnId));
    for (let index = 0; index < list.length; index++) {
      const current = list[index]!;
      const entryId = current.trace?.entryId;
      if (typeof entryId !== 'string') continue;
      const recent = list.slice(Math.max(0, index - 8), index);
      if (
        recent.some(
          (prior) =>
            (prior.trace?.depth === 'L1' || prior.trace?.depth === 'L2') &&
            prior.trace?.entryId === entryId,
        )
      )
        repeat++;
    }
  }
  return { wakes: traces.length, l0, l1, l2, repeat, shownWakes };
}

function pct(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

function fmt(value: number | null, digits = 3): string {
  return value === null || !Number.isFinite(value) ? '—' : value.toFixed(digits);
}

function fmtBytes(value: number | null): string {
  return value === null ? '—' : `${value}`;
}

function userCharsMeanOf(details: readonly ReplayWakeDetails[]): number | null {
  if (details.length === 0) return null;
  return details.reduce((sum, detail) => sum + detail.newTrace.userChars, 0) / details.length;
}

function promptDeltaOf(
  baseDetails: readonly ReplayWakeDetails[],
  treatmentDetails: readonly ReplayWakeDetails[],
  keys: readonly string[],
): MemoryArchPromptDelta {
  const baseByKey = new Map(
    baseDetails.map((detail) => [wakeKey(detail.sample.actorId, detail.sample.turnId), detail]),
  );
  const treatmentByKey = new Map(
    treatmentDetails.map((detail) => [
      wakeKey(detail.sample.actorId, detail.sample.turnId),
      detail,
    ]),
  );
  const distinct = new Map<
    string,
    {
      systemBytes: number | null;
      toolsBytes: number | null;
      totalBytes: number | null;
      wakes: number;
    }
  >();
  for (const key of keys) {
    const base = baseByKey.get(key)?.prompt ?? null;
    const treatment = treatmentByKey.get(key)?.prompt ?? null;
    if (base === null || treatment === null) continue;
    const deltaOf = (a: number | null, b: number | null): number | null =>
      a === null || b === null ? null : b - a;
    const delta = {
      systemBytes: deltaOf(base.systemBytes, treatment.systemBytes),
      toolsBytes: deltaOf(base.toolsBytes, treatment.toolsBytes),
      totalBytes: deltaOf(base.totalBytes, treatment.totalBytes),
    };
    const mapKey = JSON.stringify(delta);
    const current = distinct.get(mapKey);
    if (current !== undefined) distinct.set(mapKey, { ...current, wakes: current.wakes + 1 });
    else distinct.set(mapKey, { ...delta, wakes: 1 });
  }
  const entries = [...distinct.values()].sort((a, b) => b.wakes - a.wakes);
  const first = entries[0];
  return {
    systemBytes: first?.systemBytes ?? null,
    toolsBytes: first?.toolsBytes ?? null,
    totalBytes: first?.totalBytes ?? null,
    constant: entries.length === 1,
    distinct: entries,
  };
}

function comparePair(
  baseKey: MemoryArchCompareGroupKey,
  treatmentKey: MemoryArchCompareGroupKey,
  baseDetails: readonly ReplayWakeDetails[],
  treatmentDetails: readonly ReplayWakeDetails[],
  keys: readonly string[],
): MemoryArchPairComparison {
  const baseByKey = new Map(
    baseDetails.map((detail) => [wakeKey(detail.sample.actorId, detail.sample.turnId), detail]),
  );
  const treatmentByKey = new Map(
    treatmentDetails.map((detail) => [
      wakeKey(detail.sample.actorId, detail.sample.turnId),
      detail,
    ]),
  );
  let userMessageChangedWakes = 0;
  let replyChangedWakes = 0;
  for (const key of keys) {
    const base = baseByKey.get(key);
    const treatment = treatmentByKey.get(key);
    if (base === undefined || treatment === undefined) continue;
    if (base.newTrace.userMessage !== treatment.newTrace.userMessage) userMessageChangedWakes++;
    if (replyTextOf(base) !== replyTextOf(treatment)) replyChangedWakes++;
  }
  const baseUserMean = userCharsMeanOf(baseDetails);
  const treatmentUserMean = userCharsMeanOf(treatmentDetails);
  return {
    base: baseKey,
    treatment: treatmentKey,
    comparedWakes: keys.length,
    prompt: promptDeltaOf(baseDetails, treatmentDetails, keys),
    userMessageChangedWakes,
    replyChangedWakes,
    replyChangedRatio: pct(replyChangedWakes, keys.length),
    userCharsMeanDelta:
      baseUserMean === null || treatmentUserMean === null ? null : treatmentUserMean - baseUserMean,
  };
}

function renderReport(result: Omit<MemoryArchCompareResult, 'reportMarkdown'>): string {
  const lines: string[] = [];
  lines.push(`# 记忆架构第一阶段分开关回放对照（${result.version}）`);
  lines.push('');
  lines.push(`- 档案（纯只读）：\`${result.archiveRoot}\``);
  lines.push(
    `- 源档案指纹（前后）：\`${result.sourceDigestBefore}\` → \`${result.sourceDigestAfter}\`（${result.sourceUnchanged ? '未变' : '已变！'}，共 ${result.sourceFiles} 个文件）`,
  );
  lines.push(
    `- 同种子：\`${result.seed}\`；分组抽样：${result.requestedSamples}；模型后端：${result.modelBackend}（${result.model}）；耗时 ${result.elapsedMs}ms`,
  );
  lines.push(
    `- 本次是否调用真模型：${result.realModelCalled ? '是（真实模型分组）' : '否（桩模型/本地只按旧回答回放）'}`,
  );
  lines.push('');
  lines.push('## 分组指标（实际请求前缀与工具字节）');
  lines.push('');
  lines.push(
    '| 分组 | 比较醒来 | 空白率(L0) | 出现醒来 | 图前缀版本 | 系统字节 | 工具字节 | 前缀+工具字节 | 用户消息平均字符 |',
  );
  lines.push('| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: |');
  for (const group of result.groups) {
    const shapes = group.promptShapes;
    if (shapes.length === 0) {
      lines.push(
        `| ${group.label} | ${group.comparedSamples} | ${fmt(group.blankRate)} | ${group.shownWakes} | — | — | — | — | ${fmt(group.userCharsMean, 1)} |`,
      );
      continue;
    }
    for (const [index, shape] of shapes.entries()) {
      const label = index === 0 ? group.label : `${group.label}（另一前缀）`;
      lines.push(
        `| ${label} | ${group.comparedSamples} | ${fmt(group.blankRate)} | ${group.shownWakes} | ${shape.version ?? '—'} (${shape.wakes} 醒) | ${fmtBytes(shape.systemBytes)} | ${fmtBytes(shape.toolsBytes)} | ${fmtBytes(shape.totalBytes)} | ${fmt(group.userCharsMean, 1)} |`,
      );
    }
  }
  lines.push('');
  lines.push('## 配对比较（字节差 = 后者 - 前者）');
  lines.push('');
  lines.push(
    '| 基线 → 处理 | 比较醒来 | 系统字节差 | 工具字节差 | 前缀+工具字节差 | 用户消息变化醒来 | 回复变化醒来 | 用户消息平均字符差 |',
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const pair of result.comparisons) {
    lines.push(
      `| ${pair.base} → ${pair.treatment} | ${pair.comparedWakes} | ${fmtBytes(pair.prompt.systemBytes)}${pair.prompt.constant ? '' : '（不恒定）'} | ${fmtBytes(pair.prompt.toolsBytes)}${pair.prompt.constant ? '' : '（不恒定）'} | ${fmtBytes(pair.prompt.totalBytes)}${pair.prompt.constant ? '' : '（不恒定）'} | ${pair.userMessageChangedWakes} | ${pair.replyChangedWakes} (${fmt(pair.replyChangedRatio)}) | ${fmt(pair.userCharsMeanDelta, 2)} |`,
    );
  }
  lines.push('');
  lines.push('## 说明与限制');
  lines.push('');
  lines.push(
    '- 四组只改内存里的有效 manifest：`off` 全关；`graph-only` 只开 `resident-experience-graph`（`recall` 扩展字段和图切片可用，`spontaneousRecall:false` 不发自发片段）；`graph+spontaneous-facts`/`graph+spontaneous-thought` 在此基础上开 `resident-spontaneous-recall` 两种写法。原档案的 manifest、journal 与文件指纹不被改写。',
  );
  lines.push(
    '- 前缀/工具字节来自每次醒来实际写入 trace 目录的 `system-prompt-*.txt` 与 `tools-*.json` 文件大小；同一组按相同 sha256/版本聚合。回放只证明字节与确定性行为差异，不证明真模型会如何回应；`--model-backend stub` 只回放旧回答，`replyChangedWakes` 在桩模型下预期为 0（除非请求上下文改变了桩模型解析）。',
  );
  lines.push(
    '- 样本是同一档案、同一种子抽出的醒来；每组单独重放档案前缀并在临时分叉中运行，不触碰源档案。',
  );
  lines.push('');
  return `${lines.join('\n')}\n`;
}

/**
 * Replay benchmark for the phase-1 split switches: compares all-off against graph-only, and both
 * graph+spontaneous wording variants against graph-only, measuring the actual shared
 * system-prompt/tool bytes plus wake/reply changes. Read-only on the archive; never calls a real
 * model unless the caller supplies a real `ReplayBenchModel`.
 */
export async function runMemoryArchCompare(
  options: MemoryArchCompareOptions,
): Promise<MemoryArchCompareResult> {
  const started = (options.now ?? Date.now)();
  const archiveRoot = options.archiveRoot;
  if (!existsSync(join(archiveRoot, 'manifest.json'))) throw new Error('archive-is-not-a-town');
  const samples = options.samples ?? DEFAULT_REPLAY_SAMPLES;
  const seed = options.seed ?? DEFAULT_REPLAY_SEED;
  const sourceBefore = townFileDigests(archiveRoot);
  const sourceDigestBefore = listingDigest(sourceBefore);
  const detailsByGroup = new Map<MemoryArchCompareGroupKey, Map<string, ReplayWakeDetails>>();
  const resultsByGroup = new Map<
    MemoryArchCompareGroupKey,
    Awaited<ReturnType<typeof runReplayBench>>
  >();
  for (const key of MEMORY_ARCH_COMPARE_GROUPS) {
    const spec = groupSpec(key);
    const details = new Map<string, ReplayWakeDetails>();
    detailsByGroup.set(key, details);
    const specOverrides = spec.overrides;
    const result = await runReplayBench({
      archiveRoot,
      samples,
      seed,
      model: options.model,
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      ...(options.memory === undefined ? {} : { memory: options.memory }),
      ...(specOverrides.associativeRecall === undefined
        ? {}
        : { associativeRecall: specOverrides.associativeRecall }),
      ...(specOverrides.experienceGraph === undefined
        ? {}
        : { experienceGraph: specOverrides.experienceGraph }),
      ...(specOverrides.spontaneousRecall === undefined
        ? {}
        : { spontaneousRecall: specOverrides.spontaneousRecall }),
      onWake: (detail) => {
        details.set(wakeKey(detail.sample.actorId, detail.sample.turnId), detail);
      },
      ...(options.onProgress === undefined
        ? {}
        : { onProgress: (done, total) => options.onProgress?.(key, done, total) }),
    });
    resultsByGroup.set(key, result);
  }
  const sourceAfter = townFileDigests(archiveRoot);
  const sourceDigestAfter = listingDigest(sourceAfter);
  const sourceUnchanged = sourceDigestAfter === sourceDigestBefore;
  if (!sourceUnchanged) throw new Error('memory-arch-compare-source-archive-changed');

  const firstResult = resultsByGroup.get('off')!;
  const comparedKeys = firstResult.samples
    .filter((sample) => sample.error === null && sample.newEnd !== null)
    .map((sample) => wakeKey(sample.actorId, sample.turnId))
    .filter((key) =>
      MEMORY_ARCH_COMPARE_GROUPS.every((group) => detailsByGroup.get(group)?.has(key)),
    );
  const detailsOf = (key: MemoryArchCompareGroupKey): ReplayWakeDetails[] =>
    comparedKeys
      .map((wake) => detailsByGroup.get(key)?.get(wake))
      .filter((detail): detail is ReplayWakeDetails => detail !== undefined);

  const groups: MemoryArchCompareGroup[] = MEMORY_ARCH_COMPARE_GROUPS.map((key) => {
    const spec = groupSpec(key);
    const result = resultsByGroup.get(key)!;
    const details = detailsOf(key);
    const counts = associativeCounts(details);
    return {
      key,
      label: spec.label,
      variant: spec.variant,
      overrides: spec.overrides,
      selectedSamples: result.selectedSamples,
      comparedSamples: comparedKeys.length,
      l0: counts.l0,
      l1: counts.l1,
      l2: counts.l2,
      blankRate: counts.wakes === 0 ? null : pct(counts.l0, counts.wakes),
      repeatRate: counts.wakes === 0 ? null : pct(counts.repeat, counts.wakes),
      shownWakes: counts.shownWakes,
      promptShapes: promptShapesOf(details),
      userCharsMean: userCharsMeanOf(details),
      replyCount: details.length,
    };
  });
  const detailsOff = detailsOf('off');
  const detailsGraph = detailsOf('graph-only');
  const detailsFacts = detailsOf('graph+spontaneous-facts');
  const detailsThought = detailsOf('graph+spontaneous-thought');
  const comparisons: MemoryArchPairComparison[] = [
    comparePair('off', 'graph-only', detailsOff, detailsGraph, comparedKeys),
    comparePair('graph-only', 'graph+spontaneous-facts', detailsGraph, detailsFacts, comparedKeys),
    comparePair(
      'graph-only',
      'graph+spontaneous-thought',
      detailsGraph,
      detailsThought,
      comparedKeys,
    ),
  ];
  const elapsedMs = (options.now ?? Date.now)() - started;
  const partial: Omit<MemoryArchCompareResult, 'reportMarkdown'> = {
    version: MEMORY_ARCH_COMPARE_VERSION,
    archiveRoot,
    seed,
    requestedSamples: samples,
    model: firstResult.model,
    modelBackend: firstResult.modelBackend,
    elapsedMs,
    sourceFiles: sourceBefore.length,
    sourceDigestBefore,
    sourceDigestAfter,
    sourceUnchanged,
    readOnly: true,
    writeBack: false,
    realModelCalled: firstResult.modelBackend === 'real',
    groups,
    comparisons,
  };
  return { ...partial, reportMarkdown: renderReport(partial) };
}
