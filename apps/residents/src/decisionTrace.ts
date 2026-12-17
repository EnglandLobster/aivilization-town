import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { forEachCommittedRecord, type OpenSocietyCommit } from '@aivilization/worker';
import { readMemoryLog } from './memory/memoryLog';
import type { MemoryEvent } from './memory/workingMemory';

export const DECISION_TRACE_VERSION = 'decision-trace-v1';
export const DECISION_TRACE_DISCLAIMER =
  '调取了某条记忆不能证明因果。本工具只呈现已提交事实、居民自述与时间相邻关系，不对居民决定打分或作好坏裁决。';

export type DecisionTraceEvidenceLabel = '事件事实' | '居民自述' | '旁观推断';

export type DecisionTraceEntry = {
  readonly label: DecisionTraceEvidenceLabel;
  readonly category: string;
  readonly at: number | null;
  readonly sequence?: number;
  readonly source: string;
  readonly summary: string;
  readonly data?: Readonly<Record<string, unknown>>;
};

export type DecisionTraceResult = {
  readonly version: typeof DECISION_TRACE_VERSION;
  readonly root: string;
  readonly actorId: string;
  readonly fromMs: number | null;
  readonly toMs: number | null;
  readonly elapsedMs: number;
  readonly disclaimer: string;
  readonly counts: Readonly<Record<DecisionTraceEvidenceLabel, number>>;
  readonly entries: readonly DecisionTraceEntry[];
  readonly reportMarkdown: string;
};

export type DecisionTraceOptions = {
  readonly root: string;
  readonly actorId: string;
  readonly fromMs?: number;
  readonly toMs?: number;
  readonly now?: () => number;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const textOf = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : '';
const quote = (value: string) => JSON.stringify(value);
const excerpt = (value: string, limit = 1200) =>
  value.length > limit ? `${value.slice(0, limit)}…` : value;

const PUBLIC_WORLD_EVENTS = new Set([
  'MarketPriceIndexRecorded',
  'ExternalMarketRebalanced',
  'EconomicCompositionRecorded',
  'ExternalTradeBalancesDecayed',
]);

type SpacePermission = {
  readonly ownerId: string;
  readonly visibility: 'public' | 'private';
  readonly members: readonly string[];
};
type GroupPermission = {
  readonly ownerId: string;
  readonly members: readonly string[];
};

function traceFilesOf(root: string, actorId: string): string[] {
  const dir = join(root, 'agent', actorId);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => /^turn-.*\.json$/u.test(file) && !file.includes('-attempt-'))
    .sort()
    .map((file) => join(dir, file));
}

function readTraceFile(path: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    return isObject(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function memoryEventAt(event: MemoryEvent): number {
  return event.at;
}

/** `note` carries a memory search only when it has a non-empty `search` argument. */
function isMemoryToolCall(name: string, args: string): boolean {
  if (/memory|recall|remember/iu.test(name)) return true;
  if (name !== 'note') return false;
  try {
    const parsed: unknown = JSON.parse(args);
    return isObject(parsed) && typeof parsed.search === 'string' && parsed.search.trim() !== '';
  } catch {
    return false;
  }
}

/**
 * Read-only decision-chain trace: only committed journal facts readable by or involving the
 * resident, the resident's own wake traces and memory log, and clearly separated neutral observer
 * links. It never opens a writer, writes files, or changes any simulation state.
 */
export function exportDecisionTrace(options: DecisionTraceOptions): DecisionTraceResult {
  const started = (options.now ?? Date.now)();
  const root = options.root;
  const actorId = options.actorId;
  const fromMs = options.fromMs ?? null;
  const toMs = options.toMs ?? null;
  if (actorId === '') throw new Error('decision-trace-actor-required');
  if (fromMs !== null && (!Number.isSafeInteger(fromMs) || fromMs < 0))
    throw new Error('decision-trace-from-ms-invalid');
  if (toMs !== null && (!Number.isSafeInteger(toMs) || toMs < 0))
    throw new Error('decision-trace-to-ms-invalid');
  if (fromMs !== null && toMs !== null && fromMs > toMs)
    throw new Error('decision-trace-time-range-invalid');
  if (!existsSync(join(root, 'manifest.json'))) throw new Error('decision-trace-not-a-town');
  const inRange = (at: number | null): boolean =>
    at === null || ((fromMs === null || at >= fromMs) && (toMs === null || at <= toMs));

  const entries: DecisionTraceEntry[] = [];
  const add = (entry: DecisionTraceEntry) => {
    if (inRange(entry.at)) entries.push(entry);
  };
  const commitSource = (commit: OpenSocietyCommit) =>
    `journal.jsonl#${commit.sequence}@${commit.at}`;

  const turnTimes = new Map<string, { start: number; end?: number }>();
  const spaces = new Map<string, SpacePermission>();
  const groups = new Map<string, GroupPermission>();

  forEachCommittedRecord(root, (commit) => {
    for (const turn of commit.turns ?? []) {
      const existing = turnTimes.get(turn.id);
      if (existing === undefined) turnTimes.set(turn.id, { start: turn.startedAt });
      else existing.start = Math.min(existing.start, turn.startedAt);
      if (turn.status !== 'running') {
        const record = turnTimes.get(turn.id)!;
        record.end = Math.max(record.end ?? commit.at, commit.at);
      }
    }
    // Turn lifecycle for this resident is an objective fact of what the town recorded.
    for (const turn of commit.turns ?? []) {
      if (turn.actorId !== actorId) continue;
      add({
        label: '事件事实',
        category: 'turn-lifecycle',
        at: commit.at,
        sequence: commit.sequence,
        source: commitSource(commit),
        summary: `醒来记录 ${turn.id}：状态 ${turn.status}，原因 ${turn.reason}，调用 ${turn.calls} 次`,
        data: { turnId: turn.id, status: turn.status, reason: turn.reason, calls: turn.calls },
      });
      // The handoff/summary is the resident's own words, never an objective fact.
      if (turn.summary !== '') {
        add({
          label: '居民自述',
          category: 'turn-handoff',
          at: commit.at,
          sequence: commit.sequence,
          source: commitSource(commit),
          summary: `醒来交接自述（${turn.id}）：${excerpt(turn.summary, 600)}`,
          data: { turnId: turn.id, summary: turn.summary },
        });
      }
    }
    // The resident's own committed tool calls and refusals.
    if (commit.actorId === actorId) {
      add({
        label: '事件事实',
        category: 'resident-action',
        at: commit.at,
        sequence: commit.sequence,
        source: commitSource(commit),
        summary: `已提交动作 ${commit.capability}（${commit.result.ok ? '已接受' : `被拒：${commit.result.error ?? '未知'}`}）`,
        data: {
          requestId: commit.requestId,
          capability: commit.capability,
          ok: commit.result.ok,
          ...(commit.result.error === undefined ? {} : { error: commit.result.error }),
          revision: commit.result.revision,
        },
      });
    }
    // World events: public market facts plus events naming this resident.
    for (const event of commit.worldEvents ?? []) {
      const payload = JSON.stringify(event.payload);
      if (!PUBLIC_WORLD_EVENTS.has(event.type) && !payload.includes(quote(actorId))) continue;
      add({
        label: '事件事实',
        category: 'world-event',
        at: commit.at,
        sequence: commit.sequence,
        source: `journal.jsonl#${commit.sequence} world-event#${typeof event.sequence === 'number' ? event.sequence : '?'}`,
        summary: `世界事件 ${event.type}`,
        data: {
          type: event.type,
          sequence: event.sequence,
          occurredAt: event.occurredAt,
          payload: event.payload,
        },
      });
    }
    // Face-to-face statements: only the speaker and named recipients may read the words.
    for (const statement of commit.inPersonStatements ?? []) {
      const speaker = statement.speakerId === actorId;
      const recipient = statement.recipientIds.includes(actorId);
      if (!speaker && !recipient) continue;
      add({
        label: speaker ? '居民自述' : '事件事实',
        category: speaker ? 'in-person-speech' : 'in-person-heard',
        at: statement.at,
        sequence: commit.sequence,
        source: commitSource(commit),
        summary: speaker
          ? `面谈发言（地点 ${statement.locationId}，对象 ${statement.recipientIds.join('、')}）：${excerpt(statement.content, 500)}`
          : `听到面谈发言（说话人 ${statement.speakerId}，地点 ${statement.locationId}）：${excerpt(statement.content, 500)}`,
        data: {
          id: statement.id,
          speakerId: statement.speakerId,
          recipientIds: statement.recipientIds,
          locationId: statement.locationId,
          content: statement.content,
        },
      });
    }
    // Household facts involving this resident.
    for (const event of commit.householdEvents ?? []) {
      if (!JSON.stringify(event).includes(quote(actorId))) continue;
      add({
        label: '事件事实',
        category: 'household-event',
        at: commit.at,
        sequence: commit.sequence,
        source: commitSource(commit),
        summary: `家庭登记事件 ${event.type}`,
        data: { event },
      });
    }
    // Private cognition belongs only to its owner; never leak another resident's personal notes.
    for (const event of commit.cognitiveEvents ?? []) {
      if (event.entry.ownerId !== actorId) continue;
      add({
        label: '居民自述',
        category: 'personal-cognition',
        at: event.entry.updatedAt,
        sequence: commit.sequence,
        source: commitSource(commit),
        summary: `个人认知记录 ${event.entry.kind}/${event.entry.key}：${excerpt(event.entry.statement, 500)}`,
        data: { entry: event.entry },
      });
    }
    // Information spaces, documents and private messages filtered by read permission.
    for (const event of commit.informationEvents ?? []) {
      if (event.type === 'SpaceCreated' || event.type === 'SpaceChanged') {
        const space = event.space;
        spaces.set(space.id, {
          ownerId: space.ownerId,
          visibility: space.visibility,
          members: space.members,
        });
        const readable =
          space.visibility === 'public' ||
          space.ownerId === actorId ||
          space.members.includes(actorId);
        if (!readable) continue;
        add({
          label: '事件事实',
          category: 'information-space',
          at: commit.at,
          sequence: commit.sequence,
          source: commitSource(commit),
          summary: `信息空间 ${event.type}：${space.title}（${space.visibility}）`,
          data: { type: event.type, space },
        });
        continue;
      }
      if (
        event.type === 'DocumentCreated' ||
        event.type === 'DocumentUpdated' ||
        event.type === 'DocumentDeleted'
      ) {
        const document = event.document;
        const space = spaces.get(document.spaceId);
        const readable =
          space === undefined
            ? document.authorId === actorId
            : space.visibility === 'public' ||
              space.ownerId === actorId ||
              space.members.includes(actorId);
        if (!readable) continue;
        const self = document.authorId === actorId;
        add({
          label: self ? '居民自述' : '事件事实',
          category: self ? 'public-expression' : 'information-document',
          at: document.updatedAt,
          sequence: commit.sequence,
          source: commitSource(commit),
          summary: `${self ? '本人公开文档' : '可读文档'} ${event.type}：${document.title ?? document.path}（作者 ${document.authorId}，空间 ${document.spaceId}）${event.type === 'DocumentDeleted' ? '' : `：${excerpt(document.content, 400)}`}`,
          data: { type: event.type, document },
        });
        continue;
      }
      if (event.type === 'MessageSent' || event.type === 'MessageRead') {
        const message = event.message;
        const self = message.senderId === actorId;
        const recipient = message.recipientId === actorId;
        if (!self && !recipient) continue;
        add({
          label: self ? '居民自述' : '事件事实',
          category: self ? 'private-message-sent' : 'private-message-received',
          at: message.sentAt,
          sequence: commit.sequence,
          source: commitSource(commit),
          summary: `${event.type === 'MessageRead' ? '私信已读' : self ? '本人发送私信' : '收到私信'}：${self ? `发给 ${message.recipientId}` : `来自 ${message.senderId}`}：${excerpt(message.content, 400)}`,
          data: { type: event.type, message },
        });
      }
    }
    // Group chat: only members of the group (or its owner) can read its messages.
    for (const event of commit.communicationEvents ?? []) {
      if (event.type === 'GroupChanged') {
        const group = event.group;
        groups.set(group.id, { ownerId: group.ownerId, members: group.members });
        if (!group.members.includes(actorId) && group.ownerId !== actorId) continue;
        add({
          label: '事件事实',
          category: 'group-membership',
          at: group.at,
          sequence: commit.sequence,
          source: commitSource(commit),
          summary: `群组 ${group.title}（${group.id}）成员更新`,
          data: { group },
        });
        continue;
      }
      if (event.type === 'GroupMessageSent') {
        const message = event.message;
        const group = groups.get(message.groupId);
        const readable =
          group === undefined
            ? message.authorId === actorId
            : group.members.includes(actorId) || group.ownerId === actorId;
        if (!readable) continue;
        const self = message.authorId === actorId;
        add({
          label: self ? '居民自述' : '事件事实',
          category: self ? 'public-expression' : 'group-message',
          at: message.at,
          sequence: commit.sequence,
          source: commitSource(commit),
          summary: `${self ? '本人在群组发言' : '可读群组发言'}（群 ${message.groupId}，作者 ${message.authorId}）：${excerpt(message.content, 400)}`,
          data: { message },
        });
        continue;
      }
      if (event.type === 'GroupMessagesRead' && event.ownerId === actorId) {
        add({
          label: '事件事实',
          category: 'group-messages-read',
          at: commit.at,
          sequence: commit.sequence,
          source: commitSource(commit),
          summary: `本人已读群消息 ${event.messageIds.length} 条`,
          data: { messageIds: event.messageIds },
        });
      }
    }
  });

  // Wake traces: what the resident was shown, called, received, and said.
  for (const traceFile of traceFilesOf(root, actorId)) {
    const trace = readTraceFile(traceFile);
    if (trace === undefined) continue;
    const turnId =
      textOf(trace.turnId) ||
      traceFile
        .split('/')
        .at(-1)!
        .replace(/\.json$/u, '');
    const times = turnTimes.get(turnId);
    const at = times?.start ?? null;
    const traceSource = `agent/${actorId}/${traceFile.split('/').at(-1)!}`;
    add({
      label: '事件事实',
      category: 'wake-trace',
      at,
      source: traceSource,
      summary: `醒来轨迹：模型 ${textOf(trace.model) || '未知'}，提示词 ${textOf(trace.promptVersion) || '未知'}，状态 ${textOf(trace.status) || '未知'}，结束 ${textOf(trace.end) || '未知'}，步数 ${Array.isArray(trace.steps) ? trace.steps.length : 0}`,
      data: {
        turnId,
        model: trace.model ?? null,
        promptVersion: trace.promptVersion ?? null,
        status: trace.status ?? null,
        end: trace.end ?? null,
        steps: trace.steps ?? [],
        requests: trace.requests ?? [],
        usage: trace.usage ?? null,
        startedAt: trace.startedAt ?? null,
        elapsedMs: trace.elapsedMs ?? null,
      },
    });
    const memoryTrace = isObject(trace.memory) ? trace.memory : undefined;
    if (memoryTrace !== undefined) {
      add({
        label: '事件事实',
        category: 'memory-snapshot',
        at,
        source: `${traceSource}#memory`,
        summary: `醒来记忆快照：策略 ${textOf(memoryTrace.policy) || '未记录'}，本回合 episode ${textOf(memoryTrace.episode) || '—'}，展示记忆行 ${textOf(memoryTrace.renderedLines) || '0'}，待整理 ${textOf(memoryTrace.pending) || '0'}`,
        data: { memory: memoryTrace },
      });
      const fold = isObject(memoryTrace.fold) ? memoryTrace.fold : undefined;
      if (fold !== undefined && typeof fold.reply === 'string' && fold.reply !== '') {
        add({
          label: '居民自述',
          category: 'memory-fold',
          at,
          source: `${traceSource}#memory.fold`,
          summary: `记忆整理回复：${excerpt(fold.reply, 500)}`,
          data: { fold },
        });
      }
    }
    const messages = Array.isArray(trace.messages) ? trace.messages : [];
    let index = 0;
    for (const rawMessage of messages) {
      index++;
      if (!isObject(rawMessage)) continue;
      const role = textOf(rawMessage.role);
      const source = `${traceSource}#messages[${index - 1}]`;
      if (role === 'system') continue;
      if (role === 'user') {
        const content = typeof rawMessage.content === 'string' ? rawMessage.content : '';
        add({
          label: '事件事实',
          category: 'dossier-snapshot',
          at,
          source,
          summary: `醒来时展示给居民的简报/上下文快照（${content.length} 字）：${excerpt(content, 400)}`,
          data: { content, townReference: rawMessage.townReference ?? null },
        });
        continue;
      }
      if (role === 'assistant') {
        const calls = Array.isArray(rawMessage.toolCalls) ? rawMessage.toolCalls : [];
        for (const call of calls) {
          if (!isObject(call)) continue;
          const name = textOf(call.name);
          const args = textOf(call.arguments);
          const memoryCall = isMemoryToolCall(name, args);
          add({
            label: '事件事实',
            category: memoryCall ? 'memory-retrieval' : 'tool-call',
            at,
            source,
            summary: `${memoryCall ? '调取/写入记忆' : '工具调用'} ${name} ${excerpt(args, 300)}`,
            data: { name, arguments: args, id: call.id ?? null },
          });
        }
        if (typeof rawMessage.content === 'string' && rawMessage.content.trim() !== '') {
          add({
            label: '居民自述',
            category: 'assistant-text',
            at,
            source,
            summary: `居民自述：${excerpt(rawMessage.content, 600)}`,
            data: { content: rawMessage.content },
          });
        }
        continue;
      }
      if (role === 'tool') {
        const tool = textOf(rawMessage.tool);
        const ok = rawMessage.ok === true;
        const output = textOf(rawMessage.output);
        const args = textOf(rawMessage.arguments);
        add({
          label: '事件事实',
          category: isMemoryToolCall(tool, args) ? 'memory-retrieval-result' : 'tool-result',
          at,
          source,
          summary: `工具结果 ${tool || '未知'}（${ok ? '成功' : '被拒'}）：${excerpt(output, 500)}`,
          data: {
            tool,
            ok,
            output,
            ...(rawMessage.error === undefined ? {} : { error: rawMessage.error }),
          },
        });
      }
    }
  }

  // Resident memory log is the resident's own record, never a town fact.
  for (const event of readMemoryLog(join(root, 'agent', actorId)).events) {
    const at = memoryEventAt(event);
    const text =
      event.type === 'episode' || event.type === 'checkpoint' || event.type === 'jot'
        ? event.text
        : event.type === 'consolidation'
          ? event.raw
          : event.type === 'intention'
            ? `${event.action} ${event.intention.horizon} ${event.intention.status}: ${event.intention.text}`
            : event.type === 'temperament'
              ? `${event.dimension}: ${event.wording}`
              : '';
    add({
      label: '居民自述',
      category: `memory-log-${event.type}`,
      at,
      source: `agent/${actorId}/memory.jsonl`,
      summary: `居民记忆日志 ${event.type}：${excerpt(text, 500)}`,
      data: { event },
    });
  }

  // Neutral observer links: temporal adjacency only, explicitly not causal.
  for (const entry of [...entries]) {
    if (entry.category !== 'memory-retrieval') continue;
    const sameTurn = entries.filter(
      (other) =>
        other !== entry &&
        other.at === entry.at &&
        (other.category === 'resident-action' ||
          other.category === 'tool-call' ||
          other.category === 'assistant-text'),
    );
    if (sameTurn.length === 0) continue;
    entries.push({
      label: '旁观推断',
      category: 'temporal-link',
      at: entry.at,
      source: entry.source,
      summary: `同一醒来（t=${entry.at}）的记录中同时还有 ${sameTurn.length} 条行动/表达；这里只列出时间相邻的记录顺序，调取了某条记忆不能证明因果。`,
      data: {
        memoryCall: entry.summary,
        followingCategories: sameTurn.map((other) => other.category),
      },
    });
  }
  const actorActions = entries.filter((entry) => entry.category === 'resident-action');
  for (const action of actorActions) {
    const actionAt = action.at;
    if (actionAt === null) continue;
    const next = entries.find(
      (other) =>
        other !== action &&
        other.at !== null &&
        other.at > actionAt &&
        (other.category === 'world-event' ||
          other.category === 'assistant-text' ||
          other.label === '居民自述'),
    );
    if (next === undefined || next.at === null) continue;
    entries.push({
      label: '旁观推断',
      category: 'temporal-follow',
      at: next.at,
      ...(next.sequence === undefined ? {} : { sequence: next.sequence }),
      source: action.source,
      summary: `居民动作 ${action.summary} 之后 ${next.at - actionAt}ms 出现「${next.summary.slice(0, 120)}」；仅为时间相邻，不作因果或好坏判断。`,
      data: { actionAt, followingAt: next.at, followingCategory: next.category },
    });
  }

  const ordered = entries
    .map((entry, order) => ({ entry, order }))
    .sort((a, b) => {
      const atA = a.entry.at ?? Number.MAX_SAFE_INTEGER;
      const atB = b.entry.at ?? Number.MAX_SAFE_INTEGER;
      if (atA !== atB) return atA - atB;
      const seqA = a.entry.sequence ?? 0;
      const seqB = b.entry.sequence ?? 0;
      if (seqA !== seqB) return seqA - seqB;
      return a.order - b.order;
    })
    .map(({ entry }) => entry);
  const counts: Record<DecisionTraceEvidenceLabel, number> = {
    事件事实: 0,
    居民自述: 0,
    旁观推断: 0,
  };
  for (const entry of ordered) counts[entry.label]++;
  const result: Omit<DecisionTraceResult, 'reportMarkdown'> = {
    version: DECISION_TRACE_VERSION,
    root,
    actorId,
    fromMs,
    toMs,
    elapsedMs: (options.now ?? Date.now)() - started,
    disclaimer: DECISION_TRACE_DISCLAIMER,
    counts,
    entries: ordered,
  };
  return { ...result, reportMarkdown: renderDecisionTraceReport(result) };
}

function renderDecisionTraceReport(result: Omit<DecisionTraceResult, 'reportMarkdown'>): string {
  const lines: string[] = [];
  lines.push(`# 决策链追溯报告（${result.version}）`);
  lines.push('');
  lines.push(`- 居民：\`${result.actorId}\``);
  lines.push(`- 源档案（只读）：\`${result.root}\``);
  lines.push(
    `- 查询时间范围：${result.fromMs === null ? '最早' : result.fromMs} → ${result.toMs === null ? '最新' : result.toMs}（模拟时钟毫秒）`,
  );
  lines.push(
    `- 证据条目：${result.entries.length} 条（[事件事实] ${result.counts['事件事实']}，[居民自述] ${result.counts['居民自述']}，[旁观推断] ${result.counts['旁观推断']}）`,
  );
  lines.push('');
  lines.push(
    '> 证据口径：本报告严格区分 [事件事实]（已提交日志、工具结果、记忆调取记录与醒来时展示给居民的上下文快照）、[居民自述]（居民模型/记忆日志/本人公开表达中的第一人称文字）与 [旁观推断]（只表示时间先后或相关关系，非因果）。' +
      DECISION_TRACE_DISCLAIMER,
  );
  lines.push('');
  lines.push('## 时间线');
  if (result.entries.length === 0) {
    lines.push('');
    lines.push('（该时间范围内没有符合条件的可读记录。）');
    return `${lines.join('\n')}\n`;
  }
  for (const entry of result.entries) {
    lines.push('');
    lines.push(
      `### ${entry.at === null ? '时间未知' : `t=${entry.at}`} [${entry.label}] ${entry.category}`,
    );
    lines.push(entry.summary);
    lines.push(
      `来源：\`${entry.source}\`${entry.sequence === undefined ? '' : `（提交序号 ${entry.sequence}）`}`,
    );
    if (
      entry.category === 'dossier-snapshot' &&
      isObject(entry.data) &&
      typeof entry.data.content === 'string'
    ) {
      lines.push('```text');
      lines.push(entry.data.content);
      lines.push('```');
    } else if (
      isObject(entry.data) &&
      typeof entry.data.content === 'string' &&
      entry.label === '居民自述'
    ) {
      lines.push('```text');
      lines.push(entry.data.content);
      lines.push('```');
    }
  }
  return `${lines.join('\n')}\n`;
}
