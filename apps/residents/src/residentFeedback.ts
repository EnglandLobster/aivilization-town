/**
 * Debug-phase local resident `feedback` tool, and its side-channel JSONL writer. Whoever runs a town
 * reads `feedback.jsonl`.
 *
 * Isolation contract:
 * - Strictly local to `apps/residents`: never calls `apps/worker` capabilities, never writes
 *   `journal.jsonl`, never mutates world state, money, time, or other residents' views.
 * - Controlled by `AIVILIZATION_RESIDENT_FEEDBACK` (`on`/`1`/`true` vs `off`/`0`/`false`,
 *   defaulting to `on` during debugging). Every resident of a run gets the same tools array and
 *   prompt either way, so the provider's cached prefix is shared.
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { ResidentToolDefinition } from '@aivilization/worker';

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

/** The feedback box as a tool, offered beside the others while debugging. */
export const RESIDENT_FEEDBACK_TOOL: ResidentToolDefinition = {
  name: RESIDENT_FEEDBACK_TOOL_NAME,
  description:
    'Tell the developers when a rule makes no sense, something you want to do has no way in, a tool is awkward, or you are stuck. Costs nothing; nobody in town sees it.',
  parameters: {
    type: 'object',
    properties: {
      kind: {
        type: 'string',
        enum: FEEDBACK_KINDS,
        description:
          'unreasonable_rule: a price or rule makes no sense. missing_capability: no way to do it. ux_friction: a tool or table is confusing. state_bug: stuck or contradictory state',
      },
      target: {
        type: 'string',
        maxLength: FEEDBACK_TARGET_MAX_LEN,
        description: 'The tool, item or rule it is about, e.g. market_buy, 煮面条, 房租',
      },
      what: {
        type: 'string',
        maxLength: FEEDBACK_WHAT_MAX_LEN,
        description: 'What you wanted to do and what went wrong',
      },
      suggestion: {
        type: 'string',
        maxLength: FEEDBACK_SUGGESTION_MAX_LEN,
        description: 'What would feel natural instead',
      },
    },
    required: ['kind', 'what'],
    additionalProperties: false,
  },
};

/** Fixed Chinese addendum appended to the end of the AI-Native system prompt when debug feedback is on. */
export const RESIDENT_AGENT_SYSTEM_PROMPT_DEBUG_ADDENDUM = `# 调试期反馈箱（不影响镇内世界）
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

export type FeedbackInput = {
  readonly kind: ResidentFeedbackKind;
  readonly target: string;
  readonly what: string;
  readonly suggestion?: string;
};

export type ResidentFeedbackSession = {
  readonly record: (entry: FeedbackInput) => FeedbackRecordResult;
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

/**
 * Derive `<townRoot>` from the standard driver directory layout `<townRoot>/agent/<actorId>`.
 * Returns `undefined` for custom directories so unit tests do not write stray files outside their fixtures.
 */
export function resolveTownRootFromDriverDirectory(directory: string): string | undefined {
  const parent = dirname(directory);
  const kindDir = basename(parent);
  if (kindDir === 'agent') return dirname(parent);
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
