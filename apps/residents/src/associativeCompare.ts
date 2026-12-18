import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listingDigest, townFileDigests } from './counterfactualFork';
import { echoingMetricsOfReplies, type DiversityEchoing } from './diversityReport';
import {
  DEFAULT_REPLAY_SAMPLES,
  DEFAULT_REPLAY_SEED,
  runReplayBench,
  type ReplayBenchModel,
  type ReplayWakeDetails,
} from './replayBench';

export const ASSOCIATIVE_COMPARE_VERSION = 'associative-compare-v1';

export type AssociativeCompareOptions = {
  readonly archiveRoot: string;
  readonly samples?: number;
  readonly seed?: string;
  readonly model: ReplayBenchModel;
  readonly variant?: 'facts' | 'thought';
  readonly timeoutMs?: number;
  readonly memory?: 'memory-continuity-v1' | 'resident-memory-v2';
  readonly onProgress?: (group: 'off' | 'on', done: number, total: number) => void;
  readonly now?: () => number;
};

export type AssociativeCompareGroup = {
  readonly label: 'off' | 'on';
  readonly variant: 'facts' | 'thought' | null;
  readonly selectedSamples: number;
  readonly comparedSamples: number;
  readonly blankRate: number | null;
  readonly repeatRate: number | null;
  readonly l0: number | null;
  readonly l1: number | null;
  readonly l2: number | null;
  readonly echoing: DiversityEchoing;
  readonly offTaskWakes: number;
  readonly offTaskRatio: number;
  readonly offTaskAmongShownWakes: number;
  readonly offTaskAmongShownRatio: number;
  readonly shownWakes: number;
  readonly replyCount: number;
};

export type AssociativeCompareResult = {
  readonly version: typeof ASSOCIATIVE_COMPARE_VERSION;
  readonly archiveRoot: string;
  readonly seed: string;
  readonly requestedSamples: number;
  readonly model: string;
  readonly modelBackend: 'stub' | 'real';
  readonly variant: 'facts' | 'thought';
  readonly elapsedMs: number;
  readonly sourceFiles: number;
  readonly sourceDigestBefore: string;
  readonly sourceDigestAfter: string;
  readonly sourceUnchanged: boolean;
  readonly readOnly: true;
  readonly writeBack: false;
  readonly realModelCalled: boolean;
  readonly off: AssociativeCompareGroup;
  readonly on: AssociativeCompareGroup;
  readonly changedReplyWakes: number;
  readonly changedReplyRatio: number;
  readonly reportMarkdown: string;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const STOP_BIGRAMS = new Set([
  '我们',
  '你们',
  '他们',
  '她们',
  '自己',
  '这个',
  '那个',
  '这些',
  '那些',
  '什么',
  '怎么',
  '为什么',
  '因为',
  '所以',
  '但是',
  '然后',
  '如果',
  '就是',
  '不是',
  '没有',
  '可以',
  '已经',
  '现在',
  '今天',
  '昨天',
  '明天',
  '时候',
  '一起',
  '一个',
  '一次',
  '一天',
  '一点',
  '还有',
  '还是',
  '或者',
  '以及',
  '之后',
  '之前',
  '当时',
  '这里',
  '那里',
  '地方',
  '事情',
  '觉得',
  '知道',
  '看到',
  '听到',
  '起来',
  '出来',
  '下来',
  '上去',
  '过去',
  '回来',
  '一直',
  '可能',
  '应该',
  '需要',
  '想要',
  '打算',
  '准备',
  '开始',
  '结束',
  '完成',
  '发现',
  '记得',
  '想起',
]);

function contentTerms(text: string): Set<string> {
  const terms = new Set<string>();
  for (const run of text.match(/[\p{Script=Han}]+/gu) ?? [])
    for (let index = 0; index + 1 < run.length; index++) {
      const bigram = run.slice(index, index + 2);
      if (!STOP_BIGRAMS.has(bigram)) terms.add(bigram);
    }
  for (const word of text.toLowerCase().match(/[a-z0-9]{2,}/gu) ?? []) terms.add(word);
  return terms;
}

function taskTermsOf(context: Readonly<Record<string, unknown>>): Set<string> {
  const current = {
    wakeReason: context.wakeReason,
    pendingRequests: context.pendingRequests,
    perception: context.perception,
    nearby: context.nearby,
    nearbyPeople: context.nearbyPeople,
    stakes: context.stakes,
    stakesFeed: context.stakesFeed,
    appointments: context.appointments,
    lifeInbox: context.lifeInbox,
    inbox: context.inbox,
    notebook: context.notebook,
    action: context.action,
    self: context.self,
    standing: context.standing,
    personCards: context.personCards,
    peerFacts: context.peerFacts,
    overheard: context.overheard,
    places: context.places,
    lifeSpine: context.lifeSpine,
  };
  return contentTerms(JSON.stringify(current));
}

function shownFactOf(shownText: string): string {
  const withoutThought = shownText.replace(/^脑子里闪过的念头：/u, '').trim();
  return withoutThought.replace(/（[^（）]*）$/u, '').trim();
}

function transcriptTextOf(details: ReplayWakeDetails): string {
  const parts: string[] = [];
  for (const message of details.newTrace.assistants) {
    if (typeof message.content === 'string' && message.content.trim() !== '')
      parts.push(message.content.trim());
    for (const call of message.toolCalls ?? []) parts.push(`${call.name} ${call.arguments}`);
  }
  return parts.join('\n');
}

function replyTextOf(details: ReplayWakeDetails): string {
  return details.newTrace.assistants
    .map((message) => (typeof message.content === 'string' ? message.content.trim() : ''))
    .filter((text) => text !== '')
    .join('\n');
}

function classifyOffTask(
  details: ReplayWakeDetails,
  shownText: string | undefined,
  taskTerms: ReadonlySet<string>,
): boolean {
  if (shownText === undefined || shownText.trim() === '') return false;
  const factTerms = contentTerms(shownFactOf(shownText));
  const transcript = transcriptTextOf(details);
  if (transcript === '') return false;
  for (const term of factTerms) {
    if (taskTerms.has(term)) continue;
    if (transcript.includes(term)) return true;
  }
  return false;
}

function dayLengthOfManifest(root: string): number {
  const raw = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  const rhythm = isObject(raw.rhythm) ? raw.rhythm : undefined;
  const fromRhythm =
    rhythm && typeof rhythm.dayLengthMs === 'number' ? rhythm.dayLengthMs : undefined;
  if (fromRhythm !== undefined && fromRhythm > 0) return fromRhythm;
  const policies = isObject(raw.worldPolicies) ? raw.worldPolicies : undefined;
  const calendar = policies && isObject(policies.calendar) ? policies.calendar : undefined;
  const fromCalendar =
    calendar && typeof calendar.dayLengthMs === 'number' ? calendar.dayLengthMs : undefined;
  return fromCalendar !== undefined && fromCalendar > 0 ? fromCalendar : 86_400_000;
}

function echoingForDetails(
  details: readonly ReplayWakeDetails[],
  dayLengthMs: number,
): DiversityEchoing {
  const replies = details.flatMap((detail) => {
    const text = replyTextOf(detail);
    if (text === '') return [];
    const at =
      typeof detail.context.simulationTime === 'number' ? detail.context.simulationTime : 0;
    return [
      {
        id: `${detail.sample.actorId}/${detail.sample.turnId}`,
        actorId: detail.sample.actorId,
        at,
        day: Math.floor(at / dayLengthMs) + 1,
        text,
      },
    ];
  });
  return echoingMetricsOfReplies(replies);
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

function renderReport(result: Omit<AssociativeCompareResult, 'reportMarkdown'>): string {
  const lines: string[] = [];
  lines.push(`# 居民经历串联（记忆 P1）真模型开/关同种子对照（${result.version}）`);
  lines.push('');
  lines.push(`- 档案（纯只读）：\`${result.archiveRoot}\``);
  lines.push(
    `- 源档案指纹（前后）：\`${result.sourceDigestBefore}\` → \`${result.sourceDigestAfter}\`（${result.sourceUnchanged ? '未变' : '已变！'}，共 ${result.sourceFiles} 个文件）`,
  );
  lines.push(
    `- 同种子：\`${result.seed}\`；分组抽样：${result.requestedSamples}；模型后端：${result.modelBackend}（${result.model}）；写法变体：\`${result.variant}\``,
  );
  lines.push(
    `- 本次是否调用真模型：${result.realModelCalled ? '是（真实模型分组）' : '否（桩模型/本地只按旧回答回放）'}；耗时 ${result.elapsedMs}ms`,
  );
  lines.push('');
  lines.push('## 两组指标');
  lines.push('');
  lines.push(
    '| 分组 | 比较醒来 | 空白率(L0) | 重复率 | 词袋Jaccard | 三元组Jaccard | 礼貌模板占比 | 不同回复占比 | 偏离手头事务(全体) | 偏离手头事务(配对片段探针) |',
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const group of [result.off, result.on]) {
    lines.push(
      `| ${group.label === 'off' ? '关闭' : `开启(${result.variant})`} | ${group.comparedSamples} | ${fmt(group.blankRate)} | ${fmt(group.repeatRate)} | ${fmt(group.echoing.wordBagJaccardMean)} | ${fmt(group.echoing.ngramJaccardMean)} | ${fmt(group.echoing.politeReplyRatio)} | ${fmt(group.echoing.distinctReplyRatio)} | ${fmt(group.offTaskRatio)} (${group.offTaskWakes}/${group.comparedSamples}) | ${fmt(group.offTaskAmongShownRatio)} (${group.offTaskAmongShownWakes}/${group.shownWakes}) |`,
    );
  }
  lines.push('');
  lines.push('## 说明与限制');
  lines.push('');
  lines.push(
    '- 关闭组不注入任何联想片段（空白率/重复率不适用，记为 —）；开启组空白率/重复率来自每次醒来写出的只读轨迹。每次醒来在独立分叉里重放，跨醒抑制历史只在原实时进程轨迹中延续，分叉单醒回放不携带；样本间重复按同居民同片段在邻近已示醒来中再次出现统计。',
  );
  lines.push(
    '- “偏离手头事务”是确定性词面代理：把开启组同一次醒来里确定性规划本会浮现的片段事实（去除出处）切成二元组，去掉当前上下文（醒来原因、注意力、待回应、往来事实、约定、身边、行动、笔记本等）里已出现的词，若新回答或工具调用文本命中其余词，记为一次偏离。关闭组与开启组用同一配对探针，分母相同；“配对片段探针”列只在开启组该次醒来有片段时统计。它只是可复跑的观测代理，不等于语义判断，也不对居民打分。',
  );
  lines.push(
    '- 空白率/重复率与“回声/趋同”指标分开报告；真正推荐是否默认开启，需在快卡回来后用真模型跑本命令并人工复核，不能由本次桩测试代替。',
  );
  lines.push('');
  return `${lines.join('\n')}\n`;
}

/**
 * Future real-model comparison command: replay the same archived wake sample with the associative
 * switch off and on (same seed, same wording variant) and report blank/repeat rates, the
 * diversity-report Echoing metrics, and the deterministic off-task lexical proxy. Never calls a
 * real model unless the caller passes a real `ReplayBenchModel` client (operator CLI enforces
 * the same explicit backend flag as replay-bench).
 */
export async function runAssociativeCompare(
  options: AssociativeCompareOptions,
): Promise<AssociativeCompareResult> {
  const started = (options.now ?? Date.now)();
  const archiveRoot = options.archiveRoot;
  if (!existsSync(join(archiveRoot, 'manifest.json'))) throw new Error('archive-is-not-a-town');
  const variant = options.variant ?? 'facts';
  const samples = options.samples ?? DEFAULT_REPLAY_SAMPLES;
  const seed = options.seed ?? DEFAULT_REPLAY_SEED;
  const sourceBefore = townFileDigests(archiveRoot);
  const sourceDigestBefore = listingDigest(sourceBefore);
  const dayLengthMs = dayLengthOfManifest(archiveRoot);
  const wakeKey = (actorId: string, turnId: string) => `${actorId}\u0000${turnId}`;
  const detailsOff = new Map<string, ReplayWakeDetails>();
  const detailsOn = new Map<string, ReplayWakeDetails>();
  const common = {
    archiveRoot,
    samples,
    seed,
    model: options.model,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.memory === undefined ? {} : { memory: options.memory }),
  };
  const offResult = await runReplayBench({
    ...common,
    associativeRecall: false,
    onWake: (details) => {
      detailsOff.set(wakeKey(details.sample.actorId, details.sample.turnId), details);
    },
    ...(options.onProgress === undefined
      ? {}
      : { onProgress: (done, total) => options.onProgress?.('off', done, total) }),
  });
  const onResult = await runReplayBench({
    ...common,
    associativeRecall: { variant },
    onWake: (details) => {
      detailsOn.set(wakeKey(details.sample.actorId, details.sample.turnId), details);
    },
    ...(options.onProgress === undefined
      ? {}
      : { onProgress: (done, total) => options.onProgress?.('on', done, total) }),
  });
  const sourceAfter = townFileDigests(archiveRoot);
  const sourceDigestAfter = listingDigest(sourceAfter);
  const sourceUnchanged = sourceDigestAfter === sourceDigestBefore;
  if (!sourceUnchanged) throw new Error('associative-compare-source-archive-changed');
  const comparedKeys = onResult.samples
    .filter((sample) => sample.error === null && sample.newEnd !== null)
    .map((sample) => wakeKey(sample.actorId, sample.turnId))
    .filter((key) => detailsOn.has(key) && detailsOff.has(key));
  const onDetails = comparedKeys
    .map((key) => detailsOn.get(key))
    .filter((detail): detail is ReplayWakeDetails => detail !== undefined);
  const offDetails = comparedKeys
    .map((key) => detailsOff.get(key))
    .filter((detail): detail is ReplayWakeDetails => detail !== undefined);
  const onCounts = associativeCounts(onDetails);
  const onShownByWake = new Map<string, string>();
  for (const detail of onDetails) {
    const shown = detail.associativeTrace?.shown;
    if (typeof shown === 'string' && shown !== '')
      onShownByWake.set(wakeKey(detail.sample.actorId, detail.sample.turnId), shown);
  }
  const classifyGroup = (details: readonly ReplayWakeDetails[]) => {
    let offTaskWakes = 0;
    let offTaskAmongShown = 0;
    let shownWakes = 0;
    for (const detail of details) {
      const shown = onShownByWake.get(wakeKey(detail.sample.actorId, detail.sample.turnId));
      const taskTerms = taskTermsOf(detail.context);
      const offTask = classifyOffTask(detail, shown, taskTerms);
      if (offTask) offTaskWakes++;
      if (shown === undefined) continue;
      shownWakes++;
      if (offTask) offTaskAmongShown++;
    }
    return { offTaskWakes, offTaskAmongShown, shownWakes };
  };
  const offClass = classifyGroup(offDetails);
  const onClass = classifyGroup(onDetails);
  const echoingOff = echoingForDetails(offDetails, dayLengthMs);
  const echoingOn = echoingForDetails(onDetails, dayLengthMs);
  let changedReplyWakes = 0;
  for (const key of comparedKeys) {
    const offText = replyTextOf(detailsOff.get(key)!);
    const onText = replyTextOf(detailsOn.get(key)!);
    if (offText !== onText) changedReplyWakes++;
  }
  const offGroup: AssociativeCompareGroup = {
    label: 'off',
    variant: null,
    selectedSamples: offResult.selectedSamples,
    comparedSamples: comparedKeys.length,
    blankRate: null,
    repeatRate: null,
    l0: null,
    l1: null,
    l2: null,
    echoing: echoingOff,
    offTaskWakes: offClass.offTaskWakes,
    offTaskRatio: pct(offClass.offTaskWakes, comparedKeys.length),
    offTaskAmongShownWakes: offClass.offTaskAmongShown,
    offTaskAmongShownRatio: pct(offClass.offTaskAmongShown, offClass.shownWakes),
    shownWakes: offClass.shownWakes,
    replyCount: echoingOff.replies,
  };
  const onGroup: AssociativeCompareGroup = {
    label: 'on',
    variant,
    selectedSamples: onResult.selectedSamples,
    comparedSamples: comparedKeys.length,
    blankRate: onCounts.wakes === 0 ? null : pct(onCounts.l0, onCounts.wakes),
    repeatRate: onCounts.wakes === 0 ? null : pct(onCounts.repeat, onCounts.wakes),
    // Same window semantics as offline recomputation: last 8 traces per actor, denominator all wakes.
    l0: onCounts.l0,
    l1: onCounts.l1,
    l2: onCounts.l2,
    echoing: echoingOn,
    offTaskWakes: onClass.offTaskWakes,
    offTaskRatio: pct(onClass.offTaskWakes, comparedKeys.length),
    offTaskAmongShownWakes: onClass.offTaskAmongShown,
    offTaskAmongShownRatio: pct(onClass.offTaskAmongShown, onClass.shownWakes),
    shownWakes: onClass.shownWakes,
    replyCount: echoingOn.replies,
  };
  const elapsedMs = (options.now ?? Date.now)() - started;
  const partial: Omit<AssociativeCompareResult, 'reportMarkdown'> = {
    version: ASSOCIATIVE_COMPARE_VERSION,
    archiveRoot,
    seed,
    requestedSamples: samples,
    model: onResult.model,
    modelBackend: onResult.modelBackend,
    variant,
    elapsedMs,
    sourceFiles: sourceBefore.length,
    sourceDigestBefore,
    sourceDigestAfter,
    sourceUnchanged,
    readOnly: true,
    writeBack: false,
    realModelCalled: onResult.modelBackend === 'real',
    off: offGroup,
    on: onGroup,
    changedReplyWakes,
    changedReplyRatio: pct(changedReplyWakes, comparedKeys.length),
  };
  const reportMarkdown = renderReport(partial);
  return { ...partial, reportMarkdown };
}
