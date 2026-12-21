/**
 * Debug-phase local resident `feedback` tool, side-channel JSONL enrichment writer, and
 * read-only multi-town consensus aggregator (`feedback-report`).
 *
 * Isolation contract:
 * - Strictly local to `apps/residents`: never calls `apps/worker` capabilities, never writes
 *   `journal.jsonl`, never mutates world state, money, time, or other residents' views.
 * - Controlled by `AIVILIZATION_RESIDENT_FEEDBACK` (`on`/`1`/`true` vs `off`/`0`/`false`,
 *   defaulting to `on` during debugging under `ai-native`). Setting `off` restores the pure
 *   16-tool static surface byte for byte.
 * - When enabled under `ai-native`, every resident in the town receives the exact same 17-tool
 *   static schema and system prompt addendum (`prefixVariants === 1`).
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { ChatTool } from '@aivilization/llm';

export const RESIDENT_FEEDBACK_ENV = 'AIVILIZATION_RESIDENT_FEEDBACK';
export const RESIDENT_FEEDBACK_TOOL_NAME = 'submit_feedback' as const;
export const RESIDENT_FEEDBACK_FILE = 'feedback.jsonl' as const;
export const MAX_FEEDBACK_PER_WAKE = 3;
export const MAX_RECENT_TOOL_CALLS = 3;

export const FEEDBACK_KINDS = [
  'unreasonable_rule',
  'missing_capability',
  'ux_friction',
  'state_bug',
] as const;

export type ResidentFeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const FEEDBACK_KIND_LABELS: Readonly<Record<ResidentFeedbackKind, string>> = {
  unreasonable_rule: '不合理规则',
  missing_capability: '缺能力入口',
  ux_friction: '工具别扭',
  state_bug: '状态Bug',
};

const FEEDBACK_KIND_SET: ReadonlySet<string> = new Set(FEEDBACK_KINDS);

export const FEEDBACK_TARGET_MAX_LEN = 80;
export const FEEDBACK_WHAT_MAX_LEN = 280;
export const FEEDBACK_SUGGESTION_MAX_LEN = 180;

/**
 * Resolve whether the debug-phase `feedback` tool is enabled.
 * Defaults to `true` during the debug phase when the env var is unset or empty.
 */
export function resolveDebugFeedbackEnabled(
  explicit?: boolean,
  env: Readonly<Record<string, string | undefined>> = typeof process === 'undefined'
    ? {}
    : process.env,
): boolean {
  if (explicit !== undefined) return explicit;
  const raw = env[RESIDENT_FEEDBACK_ENV];
  if (raw === undefined || raw.trim() === '') return true;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'on' || normalized === '1' || normalized === 'true') return true;
  if (normalized === 'off' || normalized === '0' || normalized === 'false') return false;
  throw new Error(`${RESIDENT_FEEDBACK_ENV} must be on, 1, true, off, 0, or false`);
}

/** Static 4-parameter schema appended as tool #17 when debug feedback is enabled. */
export const AI_NATIVE_FEEDBACK_TOOL: ChatTool = {
  name: RESIDENT_FEEDBACK_TOOL_NAME,
  description:
    'Debug-phase feedback box: report anything that feels unreasonable, awkward to use, missing an entry point, economically broken, or stuck in a bad state while living/working in town. Free, zero time cost, invisible to other residents.',
  parameters: {
    type: 'object',
    properties: {
      kind: {
        type: 'string',
        enum: [...FEEDBACK_KINDS],
        description:
          'unreasonable_rule (price/cost/rule makes no sense), missing_capability (want to do X but no tool/option exists), ux_friction (tool/view is confusing or clumsy), state_bug (stuck/contradictory state)',
      },
      target: {
        type: 'string',
        maxLength: FEEDBACK_TARGET_MAX_LEN,
        description:
          "Short topic tag, e.g. tool name ('trade.buy', 'query.business'), recipe/item ('煮面条成本'), or rule ('房租/路程/税收')",
      },
      what: {
        type: 'string',
        minLength: 1,
        maxLength: FEEDBACK_WHAT_MAX_LEN,
        description:
          'What you wanted to do and why it felt unreasonable, clumsy, missing, or broken',
      },
      suggestion: {
        type: 'string',
        maxLength: FEEDBACK_SUGGESTION_MAX_LEN,
        description: 'Optional: what would feel natural or reasonable instead',
      },
    },
    required: ['kind', 'what'],
    additionalProperties: false,
  },
};

/** Fixed Chinese addendum appended to the end of the AI-Native system prompt when debug feedback is on. */
export const RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE_DEBUG_ADDENDUM = `# 调试期反馈箱（不影响镇内世界）
我依然作为真实生活在镇上的人做决定；调试期额外配有一个不影响镇内世界的 \`submit_feedback\` 记录口。当我在生活或经营中遇到规则或账本明显不合常理、想做的事缺入口、工具别扭不顺手，或状态异常卡住时，随时调一次 \`submit_feedback\` 实话实说记下来（不花时间不花钱，其他居民看不见）。记完继续过我的日子，一切顺畅时无需凑数调用。`;

export type FeedbackRecentToolCall = {
  readonly tool: string;
  readonly actOrTopic?: string;
  readonly ok: boolean;
  readonly error?: string;
};

export type FeedbackRecord = {
  readonly id: string;
  readonly recordedAt: string;
  readonly simulationTime: number;
  readonly dayTime?: string;
  readonly townId?: string;
  readonly actorId: string;
  readonly actorName?: string;
  readonly locationId?: string;
  readonly turnId?: string;
  readonly kind: ResidentFeedbackKind;
  readonly target: string;
  readonly what: string;
  readonly suggestion?: string;
  readonly recentToolCalls: readonly FeedbackRecentToolCall[];
};

export type FeedbackRecordResult =
  | { readonly recorded: true; readonly id: string; readonly record: FeedbackRecord }
  | { readonly recorded: false };

export type ResidentFeedbackSession = {
  readonly record: (entry: {
    readonly kind: ResidentFeedbackKind;
    readonly target: string;
    readonly what: string;
    readonly suggestion?: string;
  }) => FeedbackRecordResult;
  readonly noteToolCall: (call: {
    readonly tool: string;
    readonly arguments: string;
    readonly ok: boolean;
    readonly content: string;
  }) => void;
};

export type ResidentFeedbackSessionInput = {
  readonly townRoot?: string;
  readonly townId?: string;
  readonly actorId: string;
  readonly actorName?: string;
  readonly locationId?: string;
  readonly turnId?: string;
  readonly simulationTime?: number;
  readonly dayTime?: string;
  readonly now?: () => number;
  readonly onRecord?: (record: FeedbackRecord) => void;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

const clip = (text: string, maxLen: number): string =>
  text.length <= maxLen ? text : text.slice(0, maxLen);

export function isFeedbackKind(value: unknown): value is ResidentFeedbackKind {
  return typeof value === 'string' && FEEDBACK_KIND_SET.has(value);
}

/**
 * Derive `<townRoot>` from the standard driver directory layout `<townRoot>/<agent|opencode>/<actorId>`.
 * Returns `undefined` for custom directories so unit tests do not write stray files outside their fixtures.
 */
export function resolveTownRootFromDriverDirectory(directory: string): string | undefined {
  const parent = dirname(directory);
  const kindDir = basename(parent);
  if (kindDir === 'agent' || kindDir === 'opencode') return dirname(parent);
  return undefined;
}

/** Extract safe read-only context metadata for side-channel feedback enrichment. */
export function extractFeedbackMetaFromContext(
  context: Readonly<Record<string, unknown>>,
  actorId: string,
  turnId?: string,
): Omit<ResidentFeedbackSessionInput, 'townRoot' | 'now' | 'onRecord'> {
  const identity = isRecord(context.identity) ? context.identity : undefined;
  const standing = isRecord(context.standing) ? context.standing : undefined;
  const standingPlace =
    standing !== undefined && isRecord(standing.place) ? standing.place : undefined;
  const place = isRecord(context.place) ? context.place : undefined;
  const clock = isRecord(context.clock) ? context.clock : undefined;

  const actorName =
    nonEmptyString(identity?.name) ??
    nonEmptyString(standing?.name) ??
    nonEmptyString(context.name);
  const locationId =
    nonEmptyString(standingPlace?.id) ??
    nonEmptyString(standingPlace?.name) ??
    nonEmptyString(place?.id) ??
    nonEmptyString(context.placeId) ??
    nonEmptyString(context.locationId);
  const townId = nonEmptyString(context.townId) ?? nonEmptyString(context.simulationId);
  const simulationTime =
    typeof context.simulationTime === 'number'
      ? context.simulationTime
      : typeof clock?.nowMs === 'number'
        ? clock.nowMs
        : 0;
  const dayTime = nonEmptyString(clock?.now);

  return {
    actorId,
    simulationTime,
    ...(dayTime === undefined ? {} : { dayTime }),
    ...(townId === undefined ? {} : { townId }),
    ...(actorName === undefined ? {} : { actorName }),
    ...(locationId === undefined ? {} : { locationId }),
    ...(turnId === undefined ? {} : { turnId }),
  };
}

function summarizeRecentToolCall(call: {
  readonly tool: string;
  readonly arguments: string;
  readonly ok: boolean;
  readonly content: string;
}): FeedbackRecentToolCall {
  let actOrTopic: string | undefined;
  try {
    const parsed: unknown = call.arguments.trim() === '' ? {} : JSON.parse(call.arguments);
    if (isRecord(parsed)) {
      actOrTopic =
        nonEmptyString(parsed.act) ??
        nonEmptyString(parsed.topic) ??
        nonEmptyString(parsed.action) ??
        nonEmptyString(parsed.kind) ??
        nonEmptyString(parsed.to);
    }
  } catch {
    // Malformed tool JSON leaves actOrTopic undefined.
  }

  let error: string | undefined;
  if (!call.ok) {
    const plainMatch = /^Error \[([^\]]+)\]:/u.exec(call.content);
    if (plainMatch?.[1] !== undefined) {
      error = plainMatch[1];
    } else {
      try {
        const parsed: unknown = JSON.parse(call.content);
        if (isRecord(parsed)) {
          const errCode = nonEmptyString(parsed.error);
          const errMsg = nonEmptyString(parsed.message);
          error = errCode ?? errMsg;
        }
      } catch {
        error = nonEmptyString(call.content);
      }
    }
    if (error !== undefined) error = clip(error.replace(/\s+/gu, ' '), 120);
  }

  return {
    tool: call.tool,
    ...(actOrTopic === undefined ? {} : { actOrTopic: clip(actOrTopic, 64) }),
    ok: call.ok,
    ...(error === undefined ? {} : { error }),
  };
}

/**
 * Create a per-wake local feedback session with:
 * - max 3 recorded entries per wake (anti-loop cap),
 * - rolling buffer of the last 3 non-feedback tool calls for automatic context enrichment,
 * - side-channel append to `<townRoot>/feedback.jsonl` when `townRoot` is provided.
 */
export function createResidentFeedbackSession(
  input: ResidentFeedbackSessionInput,
): ResidentFeedbackSession {
  let recordedCount = 0;
  const recent: FeedbackRecentToolCall[] = [];
  const clockNow = input.now ?? Date.now;

  return {
    noteToolCall(call) {
      if (call.tool === RESIDENT_FEEDBACK_TOOL_NAME) return;
      recent.push(summarizeRecentToolCall(call));
      if (recent.length > MAX_RECENT_TOOL_CALLS) {
        recent.splice(0, recent.length - MAX_RECENT_TOOL_CALLS);
      }
    },
    record(entry) {
      if (recordedCount >= MAX_FEEDBACK_PER_WAKE) {
        return { recorded: false };
      }
      recordedCount++;
      const id = randomUUID();
      const target = clip(entry.target.trim() || 'general', FEEDBACK_TARGET_MAX_LEN);
      const what = clip(entry.what.trim(), FEEDBACK_WHAT_MAX_LEN);
      const suggestion = nonEmptyString(entry.suggestion);
      const record: FeedbackRecord = {
        id,
        recordedAt: new Date(clockNow()).toISOString(),
        simulationTime: input.simulationTime ?? 0,
        ...(input.dayTime === undefined ? {} : { dayTime: input.dayTime }),
        ...(input.townId === undefined ? {} : { townId: input.townId }),
        actorId: input.actorId,
        ...(input.actorName === undefined ? {} : { actorName: input.actorName }),
        ...(input.locationId === undefined ? {} : { locationId: input.locationId }),
        ...(input.turnId === undefined ? {} : { turnId: input.turnId }),
        kind: entry.kind,
        target,
        what,
        ...(suggestion === undefined
          ? {}
          : { suggestion: clip(suggestion, FEEDBACK_SUGGESTION_MAX_LEN) }),
        recentToolCalls: [...recent],
      };

      if (input.townRoot !== undefined) {
        mkdirSync(input.townRoot, { recursive: true });
        appendFileSync(
          join(input.townRoot, RESIDENT_FEEDBACK_FILE),
          `${JSON.stringify(record)}\n`,
          { encoding: 'utf8', mode: 0o600 },
        );
      }
      input.onRecord?.(record);
      return { recorded: true, id, record };
    },
  };
}

export type FeedbackSample = {
  readonly townId: string;
  readonly actorId: string;
  readonly actorName?: string;
  readonly dayTime?: string;
  readonly what: string;
  readonly suggestion?: string;
  readonly recentToolCalls: readonly FeedbackRecentToolCall[];
};

export type FeedbackCluster = {
  readonly kind: ResidentFeedbackKind;
  readonly target: string;
  readonly normalizedTarget: string;
  readonly uniqueActors: number;
  readonly totalCount: number;
  readonly towns: readonly string[];
  readonly topErrors: readonly { readonly error: string; readonly count: number }[];
  readonly samples: readonly FeedbackSample[];
};

export type FeedbackReport = {
  readonly root: string;
  readonly sourceFiles: readonly string[];
  readonly totalEntries: number;
  readonly uniqueActors: number;
  readonly towns: readonly string[];
  readonly byKind: Readonly<Record<ResidentFeedbackKind, number>>;
  readonly malformedLines: number;
  readonly clusters: readonly FeedbackCluster[];
};

/** Normalize a target tag for consensus clustering across spelling/casing/punctuation noise. */
export function normalizeFeedbackTarget(raw: string | undefined): string {
  const cleaned = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[`'"“”‘’()（）[\]【】]/gu, '')
    .replace(/\s*[·/\\.]+\s*/gu, '.')
    .replace(/\s+/gu, ' ')
    .trim();
  return cleaned === '' ? 'general' : cleaned;
}

type DiscoveredSource = {
  readonly file: string;
  readonly defaultTownId: string;
};

function discoverFeedbackSources(root: string): DiscoveredSource[] {
  const resolved = resolve(root);
  const sources: DiscoveredSource[] = [];
  const singleFile = join(resolved, RESIDENT_FEEDBACK_FILE);
  if (existsSync(singleFile)) {
    sources.push({ file: singleFile, defaultTownId: basename(resolved) });
  }
  const townsDir = join(resolved, 'towns');
  if (existsSync(townsDir)) {
    const entries = readdirSync(townsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    for (const townName of entries) {
      const townFile = join(townsDir, townName, RESIDENT_FEEDBACK_FILE);
      if (existsSync(townFile)) {
        sources.push({ file: townFile, defaultTownId: townName });
      }
    }
  }
  return sources;
}

function parseFeedbackLine(
  line: string,
  defaultTownId: string,
): (FeedbackRecord & { readonly townId: string }) | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  if (!isFeedbackKind(parsed.kind)) return undefined;
  const what = nonEmptyString(parsed.what);
  const actorId = nonEmptyString(parsed.actorId);
  if (what === undefined || actorId === undefined) return undefined;
  const target = nonEmptyString(parsed.target) ?? 'general';
  const townId = nonEmptyString(parsed.townId) ?? defaultTownId;
  const recentRaw = Array.isArray(parsed.recentToolCalls) ? parsed.recentToolCalls : [];
  const recentToolCalls: FeedbackRecentToolCall[] = [];
  for (const item of recentRaw) {
    if (!isRecord(item)) continue;
    const tool = nonEmptyString(item.tool);
    if (tool === undefined || typeof item.ok !== 'boolean') continue;
    const actOrTopic = nonEmptyString(item.actOrTopic);
    const error = nonEmptyString(item.error);
    recentToolCalls.push({
      tool,
      ...(actOrTopic === undefined ? {} : { actOrTopic }),
      ok: item.ok,
      ...(error === undefined ? {} : { error }),
    });
  }
  const id = nonEmptyString(parsed.id) ?? 'unknown';
  const recordedAt = nonEmptyString(parsed.recordedAt) ?? '';
  const simulationTime = typeof parsed.simulationTime === 'number' ? parsed.simulationTime : 0;
  const dayTime = nonEmptyString(parsed.dayTime);
  const actorName = nonEmptyString(parsed.actorName);
  const locationId = nonEmptyString(parsed.locationId);
  const turnId = nonEmptyString(parsed.turnId);
  const suggestion = nonEmptyString(parsed.suggestion);

  return {
    id,
    recordedAt,
    simulationTime,
    ...(dayTime === undefined ? {} : { dayTime }),
    townId,
    actorId,
    ...(actorName === undefined ? {} : { actorName }),
    ...(locationId === undefined ? {} : { locationId }),
    ...(turnId === undefined ? {} : { turnId }),
    kind: parsed.kind,
    target,
    what,
    ...(suggestion === undefined ? {} : { suggestion }),
    recentToolCalls,
  };
}

/**
 * Read-only consensus aggregation over `<root>/feedback.jsonl` or `<root>/towns/*\/feedback.jsonl`.
 * Clusters by normalized `(kind, target)` and ranks clusters by independent resident consensus
 * (`uniqueActors`) descending.
 */
export function buildFeedbackReport(root: string): FeedbackReport {
  const resolvedRoot = resolve(root);
  const sources = discoverFeedbackSources(resolvedRoot);
  const byKind: Record<ResidentFeedbackKind, number> = {
    unreasonable_rule: 0,
    missing_capability: 0,
    ux_friction: 0,
    state_bug: 0,
  };
  const globalActors = new Set<string>();
  const globalTowns = new Set<string>();
  let totalEntries = 0;
  let malformedLines = 0;

  type ClusterAcc = {
    readonly kind: ResidentFeedbackKind;
    readonly normalizedTarget: string;
    readonly displayCounts: Map<string, number>;
    readonly actors: Set<string>;
    readonly towns: Set<string>;
    readonly errors: Map<string, number>;
    readonly entries: (FeedbackRecord & { readonly townId: string })[];
  };
  const clusterMap = new Map<string, ClusterAcc>();

  for (const source of sources) {
    const content = readFileSync(source.file, 'utf8');
    for (const rawLine of content.split('\n')) {
      const line = rawLine.trim();
      if (line === '') continue;
      const entry = parseFeedbackLine(line, source.defaultTownId);
      if (entry === undefined) {
        malformedLines++;
        continue;
      }
      totalEntries++;
      byKind[entry.kind]++;
      const actorKey = `${entry.townId}:${entry.actorId}`;
      globalActors.add(actorKey);
      globalTowns.add(entry.townId);

      const normalizedTarget = normalizeFeedbackTarget(entry.target);
      const key = `${entry.kind}\u0000${normalizedTarget}`;
      let acc = clusterMap.get(key);
      if (acc === undefined) {
        acc = {
          kind: entry.kind,
          normalizedTarget,
          displayCounts: new Map(),
          actors: new Set(),
          towns: new Set(),
          errors: new Map(),
          entries: [],
        };
        clusterMap.set(key, acc);
      }
      acc.displayCounts.set(entry.target, (acc.displayCounts.get(entry.target) ?? 0) + 1);
      acc.actors.add(actorKey);
      acc.towns.add(entry.townId);
      for (const call of entry.recentToolCalls) {
        if (!call.ok && call.error !== undefined) {
          acc.errors.set(call.error, (acc.errors.get(call.error) ?? 0) + 1);
        }
      }
      acc.entries.push(entry);
    }
  }

  const clusters: FeedbackCluster[] = [];
  for (const acc of clusterMap.values()) {
    const canonicalTarget =
      [...acc.displayCounts.entries()].sort(
        (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
      )[0]?.[0] ?? acc.normalizedTarget;

    // Pick up to 3 representative samples, preferring distinct actors first, then entries with suggestions/context.
    const scored = [...acc.entries].sort((a, b) => {
      const scoreA = (a.suggestion !== undefined ? 2 : 0) + (a.recentToolCalls.length > 0 ? 1 : 0);
      const scoreB = (b.suggestion !== undefined ? 2 : 0) + (b.recentToolCalls.length > 0 ? 1 : 0);
      return scoreB - scoreA || a.id.localeCompare(b.id);
    });
    const picked: (FeedbackRecord & { readonly townId: string })[] = [];
    const seenActors = new Set<string>();
    for (const item of scored) {
      const actorKey = `${item.townId}:${item.actorId}`;
      if (seenActors.has(actorKey)) continue;
      seenActors.add(actorKey);
      picked.push(item);
      if (picked.length >= 3) break;
    }
    if (picked.length < 3) {
      const pickedIds = new Set(picked.map((p) => p.id));
      for (const item of scored) {
        if (pickedIds.has(item.id)) continue;
        picked.push(item);
        if (picked.length >= 3) break;
      }
    }

    const topErrors = [...acc.errors.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([error, count]) => ({ error, count }));

    clusters.push({
      kind: acc.kind,
      target: canonicalTarget,
      normalizedTarget: acc.normalizedTarget,
      uniqueActors: acc.actors.size,
      totalCount: acc.entries.length,
      towns: [...acc.towns].sort(),
      topErrors,
      samples: picked.map((item) => ({
        townId: item.townId,
        actorId: item.actorId,
        ...(item.actorName === undefined ? {} : { actorName: item.actorName }),
        ...(item.dayTime === undefined ? {} : { dayTime: item.dayTime }),
        what: item.what,
        ...(item.suggestion === undefined ? {} : { suggestion: item.suggestion }),
        recentToolCalls: item.recentToolCalls,
      })),
    });
  }

  clusters.sort(
    (a, b) =>
      b.uniqueActors - a.uniqueActors ||
      b.totalCount - a.totalCount ||
      a.kind.localeCompare(b.kind) ||
      a.normalizedTarget.localeCompare(b.normalizedTarget),
  );

  return {
    root: resolvedRoot,
    sourceFiles: sources.map((s) => s.file),
    totalEntries,
    uniqueActors: globalActors.size,
    towns: [...globalTowns].sort(),
    byKind,
    malformedLines,
    clusters,
  };
}

function formatRecentCall(call: FeedbackRecentToolCall): string {
  const head = call.actOrTopic === undefined ? call.tool : `${call.tool}(${call.actOrTopic})`;
  if (call.ok) return `${head}:ok`;
  return `${head}:err=${call.error ?? 'unknown'}`;
}

/** Render a concise, human-readable Chinese Markdown consensus report. */
export function renderFeedbackReportMarkdown(report: FeedbackReport): string {
  const lines: string[] = [
    '# 居民调试反馈共识报告',
    '',
    `- 目录：\`${report.root}\``,
    `- 来源文件：${report.sourceFiles.length} 个`,
    `- 涉及镇：${report.towns.length > 0 ? report.towns.join(', ') : '（无）'}`,
    `- 总反馈数：${report.totalEntries}`,
    `- 独立居民人数：${report.uniqueActors}`,
    ...(report.malformedLines > 0 ? [`- 未能解析行数：${report.malformedLines}`] : []),
    '',
    '## 按类型分布',
    '',
    '| 类型 | 中文 | 条数 |',
    '| --- | --- | ---: |',
    ...FEEDBACK_KINDS.map(
      (kind) => `| \`${kind}\` | ${FEEDBACK_KIND_LABELS[kind]} | ${report.byKind[kind]} |`,
    ),
    '',
    '## 共识排行榜（按独立居民数降序）',
    '',
  ];

  if (report.clusters.length === 0) {
    lines.push('暂无有效居民反馈记录。', '');
    return lines.join('\n');
  }

  for (const [index, cluster] of report.clusters.entries()) {
    lines.push(
      `### ${index + 1}. [${FEEDBACK_KIND_LABELS[cluster.kind]}] \`${cluster.target}\` — ${cluster.uniqueActors} 位居民 / ${cluster.totalCount} 次`,
      '',
      `- 涉及镇：${cluster.towns.join(', ')}`,
      ...(cluster.topErrors.length > 0
        ? [`- 常见报错：${cluster.topErrors.map((e) => `\`${e.error}\` (${e.count})`).join('、')}`]
        : []),
      '- 代表性原话：',
    );
    for (const sample of cluster.samples) {
      const who = sample.actorName ? `${sample.actorName}(${sample.actorId})` : sample.actorId;
      const when = sample.dayTime ? ` · ${sample.dayTime}` : '';
      const recent =
        sample.recentToolCalls.length > 0
          ? ` | 前序调用：${sample.recentToolCalls.map(formatRecentCall).join(' -> ')}`
          : '';
      const suggestion = sample.suggestion ? ` | 建议：${sample.suggestion}` : '';
      lines.push(`  - [${sample.townId}] ${who}${when}：${sample.what}${suggestion}${recent}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}
