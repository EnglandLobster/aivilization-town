import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  OpenSocietyJournal,
  buildOpenResidentContext,
  effectiveManifestWithOverrides,
  lifeSpineSourceEventsOfCommit,
  openWorldPolicies,
  projectLifeSpine,
  type LifeSpineSourceEvent,
  type OpenSocietyManifest,
  type OpenSocietyState,
} from '@aivilization/worker';
import { renderWake } from './brainInput/dossier';
import { listingDigest, townFileDigests } from './counterfactualFork';
import { planAssociativeRecallForWake, withAssociativeShown } from './memory/associativeRecall';
import { parseMemoryLines } from './memory/memoryLog';
import { projectWorkingMemory } from './memory/workingMemory';
import {
  RESIDENT_AGENT_PROMPT_SHA256_ASSOCIATIVE,
  RESIDENT_AGENT_PROMPT_VERSION,
  RESIDENT_AGENT_PROMPT_VERSION_ASSOCIATIVE,
  RESIDENT_AGENT_SYSTEM_PROMPT_G2,
  RESIDENT_AGENT_SYSTEM_PROMPT_G2_ASSOCIATIVE,
} from './residentAgentPrompt';
import { ASSOCIATIVE_RECALL_GUIDANCE } from './associativeRecallText';
import {
  RESIDENT_AGENT_TOOLS_G2_V2,
  RESIDENT_AGENT_TOOLS_G2_V2_ASSOCIATIVE,
} from './residentAgentTools';
import {
  createReplayScratch,
  loadArchiveWakeSamples,
  memoryBeforeTurn,
  type ArchiveWakeSample,
  type MemoryCache,
} from './replayBench';

export const ASSOCIATIVE_RECOMPUTE_VERSION = 'associative-recompute-v1';

export type AssociativeDayMetrics = {
  readonly day: number;
  readonly wakes: number;
  readonly l0: number;
  readonly l1: number;
  readonly l2: number;
  readonly shownRate: number;
  readonly l1Rate: number;
  readonly l2Rate: number;
  readonly busyWakes: number;
  readonly busyShownRate: number;
  readonly looseWakes: number;
  readonly looseShownRate: number;
  readonly middleWakes: number;
  readonly middleShownRate: number;
};

export type AssociativeShownCueCount = {
  readonly l1: number;
  readonly l2: number;
  readonly total: number;
};

export type AssociativeRecomputeOptions = {
  readonly archiveRoot: string;
  /** Wording variant to measure; `facts` is the default. */
  readonly variant?: 'facts' | 'thought';
  readonly now?: () => number;
};

export type AssociativeRecomputeResult = {
  readonly version: typeof ASSOCIATIVE_RECOMPUTE_VERSION;
  readonly archiveRoot: string;
  readonly variant: 'facts' | 'thought';
  readonly readOnly: true;
  readonly writeBack: false;
  readonly elapsedMs: number;
  readonly sourceFiles: number;
  readonly sourceDigestBefore: string;
  readonly sourceDigestAfter: string;
  readonly sourceUnchanged: boolean;
  readonly wakes: number;
  readonly evaluatedWakes: number;
  readonly l0: number;
  readonly l1: number;
  readonly l2: number;
  readonly blankRate: number;
  readonly shownRate: number;
  readonly showRate: number;
  readonly repeatWithinWindow: number;
  readonly repeatRate: number;
  readonly duplicateShownRate: number;
  readonly cueSourceCounts: Readonly<Record<string, number>>;
  readonly matchedCueFamilyCounts: Readonly<Record<string, number>>;
  /** Shown-only breakdown by matched cue kind (`family:kind`), e.g. `place:place`. */
  readonly shownByCueKind: Readonly<Record<string, AssociativeShownCueCount>>;
  /** Shown-only breakdown by the entry pointer that surfaced (episode/jot/lifeSpine/encounter or familiarity-place). */
  readonly shownByEntrySource: Readonly<Record<string, AssociativeShownCueCount>>;
  /** Most frequent shown cue values (`family:kind:key`), for spotting high-frequency places/people/goods. */
  readonly topShownCueValues: readonly {
    readonly cue: string;
    readonly l1: number;
    readonly l2: number;
    readonly total: number;
  }[];
  /** Wakes grouped by the plan's suppression/result reason. */
  readonly suppressionReasonCounts: Readonly<Record<string, number>>;
  /** L1 familiarity shown, grouped by prior visit count (`visits`), to find frequent-place L1. */
  readonly familiarityVisitsCounts: Readonly<Record<string, number>>;
  /** L2 shown, grouped by score band, to tune the threshold with data rather than a guess. */
  readonly l2ScoreBuckets: Readonly<Record<string, number>>;
  /** L2 shown, grouped by the sorted set of matched cue kinds (`place:place+person:person`). */
  readonly l2CueKindCombos: Readonly<Record<string, number>>;
  /** Per-day wakes, depth mix, overall/busy/loose show rates (archive day label). */
  readonly perDay: readonly AssociativeDayMetrics[];
  readonly busyWakes: number;
  readonly busyShownRate: number;
  readonly looseWakes: number;
  readonly looseShownRate: number;
  readonly middleWakes: number;
  readonly middleShownRate: number;
  readonly necessaryInfoMisses: number;
  readonly crossResidentLeaks: number;
  readonly extraWakes: number;
  readonly wakeCharsAddedTotal: number;
  readonly wakeCharsAddedPerShownWake: number;
  readonly wakeCharsAddedMeanAllWakes: number;
  readonly prefixOffVersion: string;
  readonly prefixOnVersion: string;
  readonly prefixOffSha256: string;
  readonly prefixOnSha256: string;
  readonly fixedPrefixBytesAdded: number;
  readonly prefixStableAcrossWakes: boolean;
  readonly snippetFinalLineViolations: number;
  readonly snippetInPrefixViolations: number;
  readonly reportMarkdown: string;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const jsonOf = (value: unknown): string => JSON.stringify(value ?? null);

function necessaryInfoDifferences(
  off: Readonly<Record<string, unknown>>,
  on: Readonly<Record<string, unknown>>,
): number {
  const keys = new Set([...Object.keys(off), ...Object.keys(on)]);
  let misses = 0;
  for (const key of keys) {
    if (key === 'associativeRecall') continue;
    if (key === 'self') {
      const offSelf = isObject(off.self) ? { ...off.self } : off.self;
      const onSelf = isObject(on.self) ? { ...on.self } : on.self;
      if (isObject(offSelf) && isObject(onSelf)) {
        const offRest = { ...offSelf };
        const onRest = { ...onSelf };
        delete offRest.encounterRecall;
        delete onRest.encounterRecall;
        if (jsonOf(offRest) !== jsonOf(onRest)) misses++;
      } else if (jsonOf(offSelf) !== jsonOf(onSelf)) misses++;
      continue;
    }
    if (jsonOf(off[key]) !== jsonOf(on[key])) misses++;
  }
  return misses;
}

const evidenceBelongs = (
  evidenceId: string | undefined,
  memory: ReturnType<typeof projectWorkingMemory>,
  lifeSpineEventIds: ReadonlySet<string>,
  lifeSpineSeqs: ReadonlySet<number>,
  encounterIds: ReadonlySet<string>,
): boolean => {
  if (evidenceId === undefined) return true;
  if (/^E\d+$/u.test(evidenceId)) {
    const seq = Number(evidenceId.slice(1));
    return memory.episodes.some((episode) => episode.seq === seq);
  }
  if (/^J\d+$/u.test(evidenceId)) {
    const seq = Number(evidenceId.slice(1));
    return memory.jots.some((jot) => jot.seq === seq);
  }
  if (/^L\d+$/u.test(evidenceId)) {
    const seq = Number(evidenceId.slice(1));
    return lifeSpineSeqs.has(seq) || lifeSpineEventIds.has(evidenceId);
  }
  if (evidenceId.startsWith('encounter:'))
    return encounterIds.has(evidenceId.slice('encounter:'.length));
  return lifeSpineEventIds.has(evidenceId);
};

function stageGroup(competition: number): 'busy' | 'loose' | 'middle' {
  if (competition >= 0.7) return 'busy';
  if (competition <= 0.35) return 'loose';
  return 'middle';
}

function percent(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

function fmt(value: number, digits = 3): string {
  return Number.isFinite(value) ? value.toFixed(digits) : '0';
}

function renderRecomputeReport(result: Omit<AssociativeRecomputeResult, 'reportMarkdown'>): string {
  const lines: string[] = [];
  lines.push(`# 居民经历串联（记忆 P1）离线只读重算（${result.version}）`);
  lines.push('');
  lines.push(
    '> 口径：本报告是确定性离线重算（未调用任何真模型），只按档案内已提交的醒来时刻重建上下文与记忆，',
  );
  lines.push('> 统计的是机制在真实旧档案上的行为，不代表真模型在开启该功能后的行为变化。');
  lines.push('');
  lines.push(`- 档案（纯只读）：\`${result.archiveRoot}\``);
  lines.push(
    `- 源档案指纹（前后）：\`${result.sourceDigestBefore}\` → \`${result.sourceDigestAfter}\`（${result.sourceUnchanged ? '未变' : '已变！'}，共 ${result.sourceFiles} 个文件）`,
  );
  lines.push(`- 写法变体：\`${result.variant}\`；耗时：${result.elapsedMs}ms`);
  lines.push(
    `- 醒来总数（档案 turn 轨迹）：${result.wakes}；实际重建评估：${result.evaluatedWakes}`,
  );
  lines.push('');
  lines.push('## 浮现率与重复率');
  lines.push('');
  lines.push(
    `- 深度分布：L0（空白）=${result.l0}（空白率 ${fmt(result.blankRate)}）；L1（熟悉感）=${result.l1}；L2（一段片段）=${result.l2}；出现任一条=${result.l1 + result.l2}（${fmt(result.showRate)}）。`,
  );
  lines.push(
    `- 重复：跨醒窗口内重播已示片段=${result.repeatWithinWindow}（重复率 ${fmt(result.repeatRate)}）；历史上重复出现同一片段=${result.duplicateShownRate === 0 ? 0 : fmt(result.duplicateShownRate)}。`,
  );
  if (result.perDay.length > 0) {
    lines.push('');
    lines.push('### 按天出现率');
    lines.push('');
    lines.push('| 天 | 醒来 | L0 | L1 | L2 | 出现率 | L2率 | 忙时出现率 | 宽松出现率 |');
    lines.push('|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const day of result.perDay) {
      lines.push(
        `| ${day.day} | ${day.wakes} | ${day.l0} | ${day.l1} | ${day.l2} | ${fmt(day.shownRate)} | ${fmt(day.l2Rate)} | ${day.busyWakes === 0 ? '—' : fmt(day.busyShownRate)} | ${day.looseWakes === 0 ? '—' : fmt(day.looseShownRate)} |`,
      );
    }
  }
  lines.push('');
  lines.push('## 线索来源分布');
  lines.push('');
  const cue = Object.entries(result.cueSourceCounts).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  lines.push(
    `- 场景线索（每次醒来可有多个）：${cue.length === 0 ? '（无）' : cue.map(([key, count]) => `${key}×${count}`).join('、')}`,
  );
  const matched = Object.entries(result.matchedCueFamilyCounts).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  lines.push(
    `- 出现候选的线索族（含被抑制候选）：${matched.length === 0 ? '（无）' : matched.map(([key, count]) => `${key}×${count}`).join('、')}`,
  );
  lines.push('');
  lines.push('### 实际出现（L1/L2）的线索入口与条目来源');
  lines.push('');
  const shownKinds = Object.entries(result.shownByCueKind).sort(
    (a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0]),
  );
  lines.push(
    `- 按线索类型拆（同一条可命中多个线索）：${shownKinds.length === 0 ? '（无）' : shownKinds.map(([key, c]) => `${key}总${c.total}（L1 ${c.l1} / L2 ${c.l2}）`).join('、')}`,
  );
  const shownSources = Object.entries(result.shownByEntrySource).sort(
    (a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0]),
  );
  lines.push(
    `- 按入口条目拆：${shownSources.length === 0 ? '（无）' : shownSources.map(([key, c]) => `${key}总${c.total}（L1 ${c.l1} / L2 ${c.l2}）`).join('、')}`,
  );
  if (result.topShownCueValues.length > 0) {
    lines.push(
      `- 高频出现线索值（前 ${result.topShownCueValues.length}）：${result.topShownCueValues.map((entry) => `${entry.cue}×${entry.total}（L1 ${entry.l1} / L2 ${entry.l2}）`).join('、')}`,
    );
  }
  const suppressed = Object.entries(result.suppressionReasonCounts).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  lines.push(
    `- 抑制/结果原因：${suppressed.length === 0 ? '（无）' : suppressed.map(([key, count]) => `${key}×${count}`).join('、')}`,
  );
  const visitBuckets = Object.entries(result.familiarityVisitsCounts).sort(
    (a, b) => Number(a[0]) - Number(b[0]) || a[0].localeCompare(b[0], 'en'),
  );
  lines.push(
    `- L1 熟悉感出现时的历史到访条数：${visitBuckets.length === 0 ? '（无）' : visitBuckets.map(([key, count]) => `${key}次×${count}`).join('、')}`,
  );
  const l2Scores = Object.entries(result.l2ScoreBuckets).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'),
  );
  lines.push(
    `- L2 片段分数分布：${l2Scores.length === 0 ? '（无）' : l2Scores.map(([key, count]) => `${key}×${count}`).join('、')}`,
  );
  const combos = Object.entries(result.l2CueKindCombos).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'),
  );
  lines.push(
    `- L2 匹配线索组合（前 15）：${
      combos.length === 0
        ? '（无）'
        : combos
            .slice(0, 15)
            .map(([key, count]) => `${key}×${count}`)
            .join('、')
    }`,
  );
  lines.push('');
  lines.push('## 忙闲差别（沿用现有感知注意力竞争值）');
  lines.push('');
  lines.push(
    `- 忙/急（竞争值 ≥ 0.7）：${result.busyWakes} 次醒来，出现率 ${fmt(result.busyShownRate)}。`,
  );
  lines.push(
    `- 宽松（竞争值 ≤ 0.35）：${result.looseWakes} 次醒来，出现率 ${fmt(result.looseShownRate)}。`,
  );
  lines.push(`- 中间：${result.middleWakes} 次醒来，出现率 ${fmt(result.middleShownRate)}。`);
  lines.push('');
  lines.push('## 硬底线与代价');
  lines.push('');
  lines.push(
    `- 必要信息遗漏（peerFacts/约定/欠款/待回应等上下文逐键对比）：${result.necessaryInfoMisses}（必须 0）`,
  );
  lines.push(
    `- 跨居民泄露（所示片段证据必须属于本人记忆/人生经历/本人遇见过的人）：${result.crossResidentLeaks}（必须 0）`,
  );
  lines.push(
    `- 额外唤醒：${result.extraWakes}（必须 0；本机制只决定醒来简报里是否多一行，不触发醒来或模型调用）`,
  );
  lines.push(
    `- 输入增量（醒来简报渲染字符）：出现片段时合计 +${result.wakeCharsAddedTotal} 字；平均每次出现 +${fmt(result.wakeCharsAddedPerShownWake, 1)} 字；按全部醒来平均 +${fmt(result.wakeCharsAddedMeanAllWakes, 2)} 字。`,
  );
  lines.push(
    `- 固定前缀（只加一次、可缓存）：关闭 \`${result.prefixOffVersion}\` / ${result.prefixOffSha256.slice(0, 16)}…，开启 \`${result.prefixOnVersion}\` / ${result.prefixOnSha256.slice(0, 16)}…；系统前言+工具表净增 ${result.fixedPrefixBytesAdded} 字节。`,
  );
  lines.push(
    `- 前缀跨醒稳定：${result.prefixStableAcrossWakes ? '是' : '否'}；片段未出现在固定前缀中违规：${result.snippetInPrefixViolations}；片段从未落在末节/最后一行违规：${result.snippetFinalLineViolations}。`,
  );
  lines.push('');
  lines.push('## 真实限制');
  lines.push('');
  lines.push(
    '- 本重算只重建上下文并运行纯规划器，不运行真模型、不重放真模型动作；不能证明开启后居民是否会偏离手头事务、变少趋同或消费变化。',
  );
  lines.push(
    '- 真模型同种子开/关对照留给 operator 命令 `associative-compare`（`facts` / `thought` 两种写法），本次未调用真模型。',
  );
  lines.push('- 所在档案中大量醒来没有旧记忆条目或没有独立线索，因此空白率天然很高；这不是配额。');
  lines.push('');
  return `${lines.join('\n')}\n`;
}

/**
 * Read-only offline recomputation over an existing real archive: replays the journal once from
 * genesis on symlinked scratch files (no snapshots, no writes to the archive), rebuilds the wake
 * context and resident working memory at every archived wake, runs the deterministic associative
 * planner with an in-memory trace history, and compares the on/off contexts for necessary-info
 * parity, prefix bytes and input characters. Source digests are verified before and after.
 */
export function recomputeAssociativeRecall(
  options: AssociativeRecomputeOptions,
): AssociativeRecomputeResult {
  const started = (options.now ?? Date.now)();
  const archiveRoot = options.archiveRoot;
  if (!existsSync(join(archiveRoot, 'manifest.json'))) throw new Error('archive-is-not-a-town');
  const variant = options.variant ?? 'facts';
  const sourceBefore = townFileDigests(archiveRoot);
  const sourceDigestBefore = listingDigest(sourceBefore);
  const storedManifest = JSON.parse(
    readFileSync(join(archiveRoot, 'manifest.json'), 'utf8'),
  ) as OpenSocietyManifest;
  const offManifest = effectiveManifestWithOverrides(storedManifest, {
    associativeRecall: false,
  });
  const onManifest = effectiveManifestWithOverrides(storedManifest, {
    associativeRecall: { variant },
  });
  if (
    onManifest === offManifest &&
    !storedManifest.enabledG2Features?.includes('resident-associative-recall')
  )
    throw new Error('archive-manifest-has-no-gen2-associative-definition');
  const sampleKey = (actorId: string, turnId: string) => `${actorId}\u0000${turnId}`;
  const samples = loadArchiveWakeSamples(archiveRoot);
  const samplesByTurn = new Map<string, ArchiveWakeSample>();
  for (const sample of samples) {
    const key = sampleKey(sample.actorId, sample.turnId);
    if (!samplesByTurn.has(key)) samplesByTurn.set(key, sample);
  }
  const workRoot = mkdtempSync(join(tmpdir(), 'aivilization-associative-recompute-'));
  const replayDir = createReplayScratch(archiveRoot, workRoot);
  const memoryCache: MemoryCache = new Map();
  const tracesByActor = new Map<string, Record<string, unknown>[]>();
  const shownByActor = new Map<string, Set<string>>();
  const lifeSpineEvents: LifeSpineSourceEvent[] = [];
  let nextLifeSeq = 1;
  let evaluated = 0;
  let l0 = 0;
  let l1 = 0;
  let l2 = 0;
  let repeatWithinWindow = 0;
  let duplicateShownCount = 0;
  const cueSourceCounts: Record<string, number> = {};
  const matchedCueFamilyCounts: Record<string, number> = {};
  const shownByCueKind: Record<string, { l1: number; l2: number; total: number }> = {};
  const shownByEntrySource: Record<string, { l1: number; l2: number; total: number }> = {};
  const shownCueValueCounts: Record<string, { l1: number; l2: number; total: number }> = {};
  const suppressionReasonCounts: Record<string, number> = {};
  const familiarityVisitsCounts: Record<string, number> = {};
  const l2ScoreBuckets: Record<string, number> = {};
  const l2CueKindCombos: Record<string, number> = {};
  type MutableDay = {
    day: number;
    wakes: number;
    l0: number;
    l1: number;
    l2: number;
    busyWakes: number;
    busyShown: number;
    looseWakes: number;
    looseShown: number;
    middleWakes: number;
    middleShown: number;
  };
  const perDayMap = new Map<number, MutableDay>();
  const groupWakes = { busy: 0, loose: 0, middle: 0 };
  const groupShown = { busy: 0, loose: 0, middle: 0 };
  const bumpShown = (
    counts: Record<string, { l1: number; l2: number; total: number }>,
    key: string,
    depth: string,
  ) => {
    const current = counts[key] ?? { l1: 0, l2: 0, total: 0 };
    if (depth === 'L1') current.l1++;
    else if (depth === 'L2') current.l2++;
    current.total++;
    counts[key] = current;
  };
  let necessaryInfoMisses = 0;
  let crossResidentLeaks = 0;
  let wakeCharsAddedTotal = 0;
  let shownWakes = 0;
  let snippetFinalLineViolations = 0;
  let snippetInPrefixViolations = 0;
  const seenPrefixHashes = new Set<string>();
  let guidanceOccurrencesOn = 0;
  let guidanceOccurrencesOff = 0;
  const countOccurrences = (text: string, needle: string) => text.split(needle).length - 1;
  const promptOffSerialized = JSON.stringify({
    system: RESIDENT_AGENT_SYSTEM_PROMPT_G2,
    tools: RESIDENT_AGENT_TOOLS_G2_V2,
  });
  const promptOnSerialized = JSON.stringify({
    system: RESIDENT_AGENT_SYSTEM_PROMPT_G2_ASSOCIATIVE,
    tools: RESIDENT_AGENT_TOOLS_G2_V2_ASSOCIATIVE,
  });
  const sha256Of = (text: string) => createHash('sha256').update(text).digest('hex');
  const prefixOffSha256 = sha256Of(promptOffSerialized);
  const prefixOnSha256 = sha256Of(promptOnSerialized);
  if (prefixOnSha256 !== RESIDENT_AGENT_PROMPT_SHA256_ASSOCIATIVE)
    throw new Error('associative-recompute-prefix-digest-mismatch');
  guidanceOccurrencesOff = countOccurrences(
    RESIDENT_AGENT_SYSTEM_PROMPT_G2,
    ASSOCIATIVE_RECALL_GUIDANCE,
  );
  guidanceOccurrencesOn = countOccurrences(
    RESIDENT_AGENT_SYSTEM_PROMPT_G2_ASSOCIATIVE,
    ASSOCIATIVE_RECALL_GUIDANCE,
  );
  if (guidanceOccurrencesOff !== 0 || guidanceOccurrencesOn !== 1)
    throw new Error('associative-recompute-guidance-not-once-in-prefix');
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
  const memoryV2On = storedManifest.enabledG2Features?.includes('resident-memory-v2') === true;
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
        // A running turn is echoed on every command commit during its turn; only the
        // `turn.started` commit is the archived wake's start, so evaluate each wake once there.
        if (commit.capability !== 'turn.started') return;
        const turns = commit.turns ?? [];
        for (const turn of turns) {
          if (turn.status !== 'running') continue;
          const sample = samplesByTurn.get(sampleKey(turn.actorId, turn.id));
          if (sample === undefined) continue;
          evaluated++;
          const actorId = sample.actorId;
          const state = replay.state;
          const startedAt = turn.startedAt ?? commit.at;
          const policies = policyFor(state);
          const lifeSpine = memoryV2On
            ? projectLifeSpine({
                actorId,
                events: lifeSpineEvents,
                now: state.world.clock.now,
              })
            : undefined;
          const guardrail = storedManifest.policy.maxCallsPerTurn;
          const contextOff = buildOpenResidentContext(
            state,
            offManifest,
            actorId,
            policies,
            undefined,
            guardrail,
            lifeSpine,
          ) as Readonly<Record<string, unknown>>;
          const contextOn = buildOpenResidentContext(
            state,
            onManifest,
            actorId,
            policies,
            undefined,
            guardrail,
            lifeSpine,
          ) as Readonly<Record<string, unknown>>;
          necessaryInfoMisses += necessaryInfoDifferences(contextOff, contextOn);
          const lines = memoryBeforeTurn(archiveRoot, actorId, turn.id, startedAt, memoryCache);
          const memory = projectWorkingMemory(parseMemoryLines(lines).events);
          const priorTraces = tracesByActor.get(actorId) ?? [];
          const recall = planAssociativeRecallForWake({
            context: contextOn,
            memory,
            actorId,
            turnId: turn.id,
            priorTraces,
            writeTrace: false,
          });
          if (recall === undefined) continue;
          const trace = recall.trace;
          // The associative explanation lives in the fixed shared prefix; every wake sees the
          // exact same prefix bytes/digest, and only the wake tail may gain the optional snippet.
          // Hash the live prompt/tool constants each wake so a mutation would break stability.
          seenPrefixHashes.add(
            sha256Of(
              JSON.stringify({
                system: RESIDENT_AGENT_SYSTEM_PROMPT_G2_ASSOCIATIVE,
                tools: RESIDENT_AGENT_TOOLS_G2_V2_ASSOCIATIVE,
              }),
            ),
          );
          const history = [...priorTraces, trace];
          tracesByActor.set(actorId, history);
          const depth = trace.depth;
          if (depth === 'L0') l0++;
          else if (depth === 'L1') l1++;
          else if (depth === 'L2') l2++;
          const shown = depth === 'L1' || depth === 'L2';
          const group = stageGroup(
            typeof trace.competition === 'number' ? trace.competition : 0.45,
          );
          const dayKey = sample.day;
          const day =
            perDayMap.get(dayKey) ??
            ({
              day: dayKey,
              wakes: 0,
              l0: 0,
              l1: 0,
              l2: 0,
              busyWakes: 0,
              busyShown: 0,
              looseWakes: 0,
              looseShown: 0,
              middleWakes: 0,
              middleShown: 0,
            } satisfies MutableDay);
          day.wakes++;
          if (depth === 'L0') day.l0++;
          else if (depth === 'L1') day.l1++;
          else if (depth === 'L2') day.l2++;
          if (group === 'busy') {
            day.busyWakes++;
            if (shown) day.busyShown++;
          } else if (group === 'loose') {
            day.looseWakes++;
            if (shown) day.looseShown++;
          } else {
            day.middleWakes++;
            if (shown) day.middleShown++;
          }
          perDayMap.set(dayKey, day);
          const suppressionReason =
            typeof trace.suppressionReason === 'string' ? trace.suppressionReason : 'unknown';
          suppressionReasonCounts[suppressionReason] =
            (suppressionReasonCounts[suppressionReason] ?? 0) + 1;
          if (shown) {
            shownWakes++;
            groupShown[group]++;
            if (Array.isArray(trace.matchedCueKinds)) {
              for (const cueKind of trace.matchedCueKinds)
                if (typeof cueKind === 'string' && cueKind !== '')
                  bumpShown(shownByCueKind, cueKind, depth);
            }
            if (typeof trace.entrySource === 'string' && trace.entrySource !== '')
              bumpShown(shownByEntrySource, trace.entrySource, depth);
            if (Array.isArray(trace.matchedCueKeys)) {
              for (const key of trace.matchedCueKeys)
                if (typeof key === 'string' && key !== '')
                  bumpShown(shownCueValueCounts, key, depth);
            } else if (typeof trace.cueSignature === 'string') {
              // Legacy traces without matchedCueKeys: familiarity signatures have no `|` inside
              // a key, but a goods-offering key can, so this fallback is only for old records.
              for (const key of trace.cueSignature.split('|'))
                if (key !== '') bumpShown(shownCueValueCounts, key, depth);
            }
            if (depth === 'L1' && isObject(trace.familiarity)) {
              const visits = trace.familiarity.visits;
              if (typeof visits === 'number') {
                const key = String(visits);
                familiarityVisitsCounts[key] = (familiarityVisitsCounts[key] ?? 0) + 1;
              }
            }
            if (depth === 'L2') {
              const score = typeof trace.score === 'number' ? trace.score : 0;
              const band =
                score < 0.5
                  ? '<0.5'
                  : score < 0.75
                    ? '0.5-0.75'
                    : score < 1
                      ? '0.75-1'
                      : score < 1.5
                        ? '1-1.5'
                        : score < 2
                          ? '1.5-2'
                          : '2+';
              l2ScoreBuckets[band] = (l2ScoreBuckets[band] ?? 0) + 1;
              if (Array.isArray(trace.matchedCueKinds)) {
                const combo = trace.matchedCueKinds
                  .filter((kind): kind is string => typeof kind === 'string')
                  .sort()
                  .join('+');
                l2CueKindCombos[combo] = (l2CueKindCombos[combo] ?? 0) + 1;
              }
            }
          }
          groupWakes[group]++;
          if (Array.isArray(trace.cueSources))
            for (const cue of trace.cueSources)
              if (typeof cue === 'string') cueSourceCounts[cue] = (cueSourceCounts[cue] ?? 0) + 1;
          if (Array.isArray(trace.matchedCueFamilies))
            for (const family of trace.matchedCueFamilies)
              if (typeof family === 'string')
                matchedCueFamilyCounts[family] = (matchedCueFamilyCounts[family] ?? 0) + 1;
          const entryId = typeof trace.entryId === 'string' ? trace.entryId : undefined;
          if (shown && entryId !== undefined) {
            const earlier = priorTraces.slice(-8);
            if (
              earlier.some(
                (record) =>
                  (record.depth === 'L1' || record.depth === 'L2') && record.entryId === entryId,
              )
            )
              repeatWithinWindow++;
            const seen = shownByActor.get(actorId) ?? new Set<string>();
            if (seen.has(entryId)) duplicateShownCount++;
            seen.add(entryId);
            shownByActor.set(actorId, seen);
          }
          const evidenceId = typeof trace.evidenceId === 'string' ? trace.evidenceId : undefined;
          if (shown) {
            const shownText = typeof recall.shown === 'string' ? recall.shown : '';
            if (shownText !== '' && promptOnSerialized.includes(shownText))
              snippetInPrefixViolations++;
            const wakeBaseline = renderWake(contextOn, 12_000).text;
            const wakeOn = renderWake(withAssociativeShown(contextOn, recall), 12_000).text;
            const delta = wakeOn.length - wakeBaseline.length;
            if (delta > 0) wakeCharsAddedTotal += delta;
            const marker = '【脑子里闪过】';
            const at = wakeOn.indexOf(marker);
            if (at >= 0) {
              const rest = wakeOn.slice(at + marker.length);
              const lineEnd = rest.indexOf('\n');
              const afterLine = lineEnd >= 0 ? rest.slice(lineEnd + 1) : '';
              if (afterLine.trim() === '') snippetFinalLineViolations++;
            }
            if (depth === 'L2') {
              const slice = recall.slice;
              const lifeSpineIds = new Set<string>();
              const lifeSpineSeqs = new Set<number>();
              const ownSpine = Array.isArray(contextOn.lifeSpine) ? contextOn.lifeSpine : [];
              for (const milestone of ownSpine) {
                if (!isObject(milestone)) continue;
                if (typeof milestone.eventId === 'string') lifeSpineIds.add(milestone.eventId);
                if (typeof milestone.seq === 'number') lifeSpineSeqs.add(milestone.seq);
              }
              const encounterIds = new Set<string>();
              for (const fragment of slice.encounters ?? []) {
                const otherId = fragment.values?.otherId;
                if (typeof otherId === 'string') encounterIds.add(otherId);
              }
              if (!evidenceBelongs(evidenceId, memory, lifeSpineIds, lifeSpineSeqs, encounterIds))
                crossResidentLeaks++;
            }
          }
        }
      },
    });
  } finally {
    journal?.close();
    rmSync(workRoot, { recursive: true, force: true });
  }
  const sourceAfter = townFileDigests(archiveRoot);
  const sourceDigestAfter = listingDigest(sourceAfter);
  const sourceUnchanged = sourceDigestAfter === sourceDigestBefore;
  if (!sourceUnchanged) throw new Error('associative-recompute-source-archive-changed');
  const elapsedMs = (options.now ?? Date.now)() - started;
  const total = evaluated;
  const shownCount = l1 + l2;
  const duplicateShownRate = percent(duplicateShownCount, shownCount);
  const fixedPrefixBytesAdded =
    Buffer.byteLength(promptOnSerialized) - Buffer.byteLength(promptOffSerialized);
  const topShownCueValues = Object.entries(shownCueValueCounts)
    .map(([cue, count]) => ({
      cue,
      l1: count.l1,
      l2: count.l2,
      total: count.total,
    }))
    .sort((a, b) => b.total - a.total || a.cue.localeCompare(b.cue, 'en'))
    .slice(0, 25);
  const perDay: AssociativeDayMetrics[] = [...perDayMap.values()]
    .sort((a, b) => a.day - b.day)
    .map((day) => ({
      day: day.day,
      wakes: day.wakes,
      l0: day.l0,
      l1: day.l1,
      l2: day.l2,
      shownRate: percent(day.l1 + day.l2, day.wakes),
      l1Rate: percent(day.l1, day.wakes),
      l2Rate: percent(day.l2, day.wakes),
      busyWakes: day.busyWakes,
      busyShownRate: percent(day.busyShown, day.busyWakes),
      looseWakes: day.looseWakes,
      looseShownRate: percent(day.looseShown, day.looseWakes),
      middleWakes: day.middleWakes,
      middleShownRate: percent(day.middleShown, day.middleWakes),
    }));
  const partial: Omit<AssociativeRecomputeResult, 'reportMarkdown'> = {
    version: ASSOCIATIVE_RECOMPUTE_VERSION,
    archiveRoot,
    variant,
    readOnly: true,
    writeBack: false,
    elapsedMs,
    sourceFiles: sourceBefore.length,
    sourceDigestBefore,
    sourceDigestAfter,
    sourceUnchanged,
    wakes: samples.length,
    evaluatedWakes: evaluated,
    l0,
    l1,
    l2,
    blankRate: percent(l0, total),
    shownRate: percent(shownCount, total),
    showRate: percent(shownCount, total),
    repeatWithinWindow,
    repeatRate: percent(repeatWithinWindow, total),
    duplicateShownRate,
    cueSourceCounts,
    matchedCueFamilyCounts,
    shownByCueKind,
    shownByEntrySource,
    topShownCueValues,
    suppressionReasonCounts,
    familiarityVisitsCounts,
    l2ScoreBuckets,
    l2CueKindCombos,
    perDay,
    busyWakes: groupWakes.busy,
    busyShownRate: percent(groupShown.busy, groupWakes.busy),
    looseWakes: groupWakes.loose,
    looseShownRate: percent(groupShown.loose, groupWakes.loose),
    middleWakes: groupWakes.middle,
    middleShownRate: percent(groupShown.middle, groupWakes.middle),
    necessaryInfoMisses,
    crossResidentLeaks,
    extraWakes: 0,
    wakeCharsAddedTotal,
    wakeCharsAddedPerShownWake: shownWakes === 0 ? 0 : wakeCharsAddedTotal / shownWakes,
    wakeCharsAddedMeanAllWakes: percent(wakeCharsAddedTotal, total),
    prefixOffVersion: RESIDENT_AGENT_PROMPT_VERSION,
    prefixOnVersion: RESIDENT_AGENT_PROMPT_VERSION_ASSOCIATIVE,
    prefixOffSha256,
    prefixOnSha256,
    fixedPrefixBytesAdded,
    prefixStableAcrossWakes:
      seenPrefixHashes.size === 1 &&
      seenPrefixHashes.has(prefixOnSha256) &&
      guidanceOccurrencesOff === 0 &&
      guidanceOccurrencesOn === 1,
    snippetFinalLineViolations,
    snippetInPrefixViolations,
  };
  const reportMarkdown = renderRecomputeReport(partial);
  return { ...partial, reportMarkdown };
}
