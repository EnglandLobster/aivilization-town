import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import type { ChatAssistantMessage, ChatMessage } from '@aivilization/llm';
import type { HeldCall } from './conversationRecords';
import { replaceFileDurably } from './durableFile';
import type { AssociativeRecallState } from './memory/associativeRecall';

/**
 * The store of a native resident's continuing conversation (`agent/<id>/conversation.json`): load,
 * save, the in-flight mark, and whether a wake continues the saved conversation or opens a new
 * one. Pure decisions apart from `load` and `save`.
 */
export const RESIDENT_CONVERSATION_VERSION = 'resident-conversation-v1';

/** A resident's conversation as kept between wakes: `agent/<id>/conversation.json`. */
export type ResidentConversation = {
  readonly version: typeof RESIDENT_CONVERSATION_VERSION;
  /** `conversation-<turn that opened it>`; empty when no conversation is open. */
  readonly id: string;
  readonly driverVersion: string;
  readonly promptSha256: string;
  readonly model: string;
  /** Exactly the messages the next request starts with. */
  readonly messages: readonly ChatMessage[];
  /** The bounded context the resident was last given, for an exact diff. */
  readonly lastContext: Readonly<Record<string, unknown>>;
  readonly wakes: number;
  /** Size of the conversation at the end of the last wake, in prompt tokens (or estimated). */
  readonly sizeTokens: number;
  /** The next wake opens a new conversation. */
  readonly compactNext: boolean;
  /**
   * Calls in `messages` whose answer it holds, with the source of the town's record of each, so a
   * later diff leaves those records out. Absent in files written before it: nothing matches.
   */
  readonly heldCalls?: readonly HeldCall[];
  /**
   * A wake is running (written before it starts, and again with each completed tool step it
   * saves): found at the next wake, it was cut off.
   */
  readonly inFlight?: { readonly turnId: string; readonly keptSteps?: number };
  /** The last wake was cut off; the next wake message says so. */
  readonly interrupted?: ConversationCutOff;
  /** memory-continuity-v1: the last memory entry (E<seq>) this conversation holds. */
  readonly memoryThrough?: number;
  /**
   * Level-1 batch compaction's next trigger in prompt tokens when the uncompactable floor stayed
   * above the soft watermark. Absent: trigger at `softCompactTokens` (all older files).
   */
  readonly softCompactNextTokens?: number;
  /**
   * Memory architecture phase 1: compact activation state kept only by the split
   * graph+spontaneous strategy with its existing wake record. Absent for old archives, the legacy
   * switch, and graph-only towns; the read-only diagnostics trace is never used as state.
   */
  readonly associativeRecallState?: AssociativeRecallState;
  /**
   * Memory architecture phase 2: the last wake compacted this conversation deterministically
   * from raw material, so the next wake's first request is measured as `compaction-rebuild`.
   * Optional additive field; cleared on the next ordinary save.
   */
  readonly compactionRebuildPending?: true;
};
export type ConversationCutOff = {
  readonly turnId: string;
  readonly end: string;
  readonly townCommands: number | null;
  readonly error?: string;
  /** Completed tool steps of the cut-off wake that the conversation keeps; absent: none. */
  readonly keptSteps?: number;
};
/** What a conversation must match to be continued: the driver, prompt and model. */
export type ConversationKey = {
  readonly driverVersion: string;
  readonly promptSha256: string;
  readonly model: string;
};
export type ConversationOpenReason =
  | 'first'
  | 'compaction'
  /** The provider found the saved conversation larger than the model's context. */
  | 'context-overflow'
  /** The saved conversation file could not be read and was moved aside. */
  | 'unreadable'
  | 'prompt-changed'
  /** A model change forced a safe reopen: incompatible protocol or smaller window. */
  | 'model-changed';

export function residentConversationPath(directory: string) {
  return join(directory, 'conversation.json');
}
/** A conversation file that could not be read as one, moved aside so a new conversation opens. */
type QuarantinedConversation = {
  /** Where the unreadable file now is (`conversation.json.corrupt.<ms>`). */
  readonly path: string;
  readonly error: string;
};
type ConversationRead = {
  readonly conversation: ResidentConversation | undefined;
  readonly quarantined?: QuarantinedConversation;
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
/** Why a parsed file of this version is not a conversation; undefined when it is one. */
function shapeError(value: Record<string, unknown>): string | undefined {
  if (typeof value.id !== 'string') return 'invalid-conversation-id';
  if (!Array.isArray(value.messages) || !value.messages.every(isRecord))
    return 'invalid-conversation-messages';
  if (!isRecord(value.lastContext)) return 'invalid-conversation-context';
  return undefined;
}
/**
 * The saved conversation, if any. A file of another version is ignored (and replaced at the next
 * save). A file that cannot be parsed, or is not shaped like a conversation (torn by a crash
 * before saves were flushed, or damaged on disk), is renamed to `conversation.json.corrupt.<ms>`
 * and reported, and the wake opens a new conversation: one damaged file costs one resident their
 * working memory, never the run. A failure to read the file at all (a disk error) is thrown.
 */
export function readResidentConversation(
  directory: string,
  now: () => number = Date.now,
): ConversationRead {
  const file = residentConversationPath(directory);
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { conversation: undefined };
    throw error;
  }
  let value: unknown;
  let error: string | undefined;
  try {
    value = JSON.parse(text);
  } catch (caught) {
    error = `unparsable-conversation: ${caught instanceof Error ? caught.message : String(caught)}`;
  }
  if (error === undefined && !isRecord(value)) error = 'conversation-not-an-object';
  if (error === undefined && isRecord(value)) {
    if (value.version !== RESIDENT_CONVERSATION_VERSION) return { conversation: undefined };
    error = shapeError(value);
    if (error === undefined) return { conversation: value as ResidentConversation };
  }
  let path = `${file}.corrupt.${now()}`;
  if (existsSync(path)) path = `${path}-${randomUUID().slice(0, 8)}`;
  renameSync(file, path);
  return { conversation: undefined, quarantined: { path, error: error ?? 'invalid-conversation' } };
}
/** The saved conversation (see `readResidentConversation`; a damaged file is moved aside). */
export function loadResidentConversation(directory: string): ResidentConversation | undefined {
  return readResidentConversation(directory).conversation;
}
/**
 * Written whole to a temporary file, flushed to disk and renamed, so neither a reader nor a crash
 * or power loss leaves half a conversation.
 */
export function saveResidentConversation(directory: string, conversation: ResidentConversation) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  replaceFileDurably(residentConversationPath(directory), JSON.stringify(conversation));
}
function emptyResidentConversation(key: ConversationKey): ResidentConversation {
  return {
    version: RESIDENT_CONVERSATION_VERSION,
    id: '',
    ...key,
    messages: [],
    lastContext: {},
    wakes: 0,
    sizeTokens: 0,
    compactNext: false,
  };
}

/** Why a wake opens a new conversation instead of continuing the saved one; undefined: continue. */
export function conversationOpenReason(
  saved: ResidentConversation | undefined,
  key: ConversationKey,
): ConversationOpenReason | undefined {
  if (saved === undefined || saved.messages.length === 0) return 'first';
  if (saved.compactNext) return 'compaction';
  if (saved.driverVersion !== key.driverVersion || saved.promptSha256 !== key.promptSha256)
    return 'prompt-changed';
  // A different model is not by itself a reason to discard the standard OpenAI message history;
  // planConversation checks protocol compatibility and the new model's window before continuing.
  return undefined;
}

/** Context-window limits of the driver a wake is about to run on. */
export type ConversationLimits = {
  /** One too long for this backend is folded by the caller; else it is left for a new one. */
  readonly folds?: boolean;
  readonly hardLimitTokens: number;
  readonly contextWindowTokens: number;
  /** Level-1 trigger the new driver starts from; a model switch drops the old debounce. */
  readonly softCompactTokens: number;
};
/** One trace-level record of a model switch, written once on the wake that crosses models. */
export type ModelSwitchTrace = {
  readonly event: 'model-switch';
  readonly from: string;
  readonly to: string;
  readonly action: 'continued' | 'reopened';
  readonly reason?: string;
  readonly strippedProviderPrivateFields: boolean;
  readonly persistentMemoryReloaded?: boolean;
};
export type ConversationPlan = {
  readonly openReason?: ConversationOpenReason;
  readonly continued?: ResidentConversation;
  readonly modelSwitch?: ModelSwitchTrace;
  readonly resetReason?: 'protocol-incompatible' | 'window-shrink';
  readonly resetNote?: string;
};

const STANDARD_MESSAGE_KEYS: Readonly<Record<ChatMessage['role'], ReadonlySet<string>>> = {
  system: new Set(['role', 'content']),
  user: new Set(['role', 'content']),
  tool: new Set(['role', 'content', 'toolCallId']),
  assistant: new Set(['role', 'content', 'toolCalls', 'reasoningContent']),
};

/**
 * Rebuilds saved messages in the standardized OpenAI chat format (system/user/assistant/tool with
 * tool_calls and tool_call_id), dropping any provider-private keys. Returns undefined when a
 * message cannot be expressed in that format, so a model switch can reset safely instead of
 * sending an incompatible history. `stripProviderPrivateFields` also removes reasoningContent,
 * which belongs to the previous provider (e.g. DeepSeek thinking mode) and is not portable.
 */
export function standardizeConversationMessages(
  messages: readonly unknown[],
  options: { readonly stripProviderPrivateFields?: boolean } = {},
):
  | { readonly messages: ChatMessage[]; readonly strippedProviderPrivateFields: boolean }
  | undefined {
  const strip = options.stripProviderPrivateFields === true;
  let stripped = false;
  const out: ChatMessage[] = [];
  for (const raw of messages) {
    if (!isRecord(raw)) return undefined;
    const role = raw.role;
    if (role !== 'system' && role !== 'user' && role !== 'tool' && role !== 'assistant')
      return undefined;
    if (Object.keys(raw).some((key) => !STANDARD_MESSAGE_KEYS[role].has(key))) stripped = true;
    if (role === 'system' || role === 'user') {
      if (typeof raw.content !== 'string') return undefined;
      out.push({ role, content: raw.content });
      continue;
    }
    if (role === 'tool') {
      if (typeof raw.toolCallId !== 'string' || typeof raw.content !== 'string') return undefined;
      out.push({ role: 'tool', toolCallId: raw.toolCallId, content: raw.content });
      continue;
    }
    if (role === 'assistant') {
      if (raw.content !== null && typeof raw.content !== 'string') return undefined;
      let toolCalls: ChatAssistantMessage['toolCalls'];
      if (raw.toolCalls !== undefined) {
        if (!Array.isArray(raw.toolCalls)) return undefined;
        const calls: { readonly id: string; readonly name: string; readonly arguments: string }[] =
          [];
        for (const call of raw.toolCalls) {
          if (
            !isRecord(call) ||
            typeof call.id !== 'string' ||
            typeof call.name !== 'string' ||
            typeof call.arguments !== 'string'
          )
            return undefined;
          if (
            Object.keys(call).some((key) => key !== 'id' && key !== 'name' && key !== 'arguments')
          )
            stripped = true;
          calls.push({ id: call.id, name: call.name, arguments: call.arguments });
        }
        toolCalls = calls;
      }
      const reasoning = raw.reasoningContent;
      if (reasoning !== undefined && typeof reasoning !== 'string') stripped = true;
      const message: ChatAssistantMessage = {
        role: 'assistant',
        content: raw.content,
        ...(toolCalls === undefined ? {} : { toolCalls }),
        ...(!strip && typeof reasoning === 'string' ? { reasoningContent: reasoning } : {}),
      };
      if (strip && typeof reasoning === 'string') stripped = true;
      out.push(message);
      continue;
    }
    return undefined;
  }
  return { messages: out, strippedProviderPrivateFields: stripped };
}

export const MODEL_SWITCH_WINDOW_REOPENED_NOTE =
  '之前那段对话太长，这次换了一段新的；记忆和镇上的记录都还在。';
export const MODEL_SWITCH_PROTOCOL_REOPENED_NOTE =
  '之前那段对话接不上了，这次换了一段新的；记忆和镇上的记录都还在。';

/**
 * What the next wake does with the saved conversation: continue it (the standard cross-model
 * message history survives a compatible model change, with provider-private fields stripped),
 * open a new one for the existing reasons, or safely reopen after a model switch whose protocol
 * or window cannot hold it. A reset always says why so the caller can carry the handoff/memory.
 */
export function planConversation(
  saved: ResidentConversation | undefined,
  key: ConversationKey,
  limits: ConversationLimits,
): ConversationPlan {
  const switching =
    saved !== undefined && saved.model !== key.model
      ? { from: saved.model, to: key.model }
      : undefined;
  const baseReason = conversationOpenReason(saved, key);
  if (baseReason !== undefined) {
    return {
      openReason: baseReason,
      ...(switching === undefined
        ? {}
        : {
            modelSwitch: {
              event: 'model-switch' as const,
              ...switching,
              action: 'reopened' as const,
              reason: baseReason,
              strippedProviderPrivateFields: false,
            },
          }),
    };
  }
  if (saved === undefined) return {};
  const sizeTokens = saved.sizeTokens ?? 0;
  const tooLong =
    limits.folds !== true &&
    (sizeTokens >= limits.hardLimitTokens || sizeTokens >= limits.contextWindowTokens);
  if (switching === undefined)
    return tooLong
      ? {
          openReason: 'context-overflow',
          resetReason: 'window-shrink',
          resetNote: MODEL_SWITCH_WINDOW_REOPENED_NOTE,
        }
      : { continued: saved };
  const standardized = standardizeConversationMessages(saved.messages, {
    stripProviderPrivateFields: true,
  });
  if (standardized === undefined) {
    return {
      openReason: 'model-changed',
      resetReason: 'protocol-incompatible',
      resetNote: MODEL_SWITCH_PROTOCOL_REOPENED_NOTE,
      modelSwitch: {
        event: 'model-switch',
        ...switching,
        action: 'reopened',
        reason: 'protocol-incompatible',
        strippedProviderPrivateFields: false,
      },
    };
  }
  if (tooLong) {
    return {
      openReason: 'model-changed',
      resetReason: 'window-shrink',
      resetNote: MODEL_SWITCH_WINDOW_REOPENED_NOTE,
      modelSwitch: {
        event: 'model-switch',
        ...switching,
        action: 'reopened',
        reason: 'window-shrink',
        strippedProviderPrivateFields: standardized.strippedProviderPrivateFields,
      },
    };
  }
  return {
    continued: {
      ...saved,
      model: key.model,
      messages: standardized.messages,
      // The old model's level-1 debounce threshold is not the new model's; start from its
      // configured soft watermark.
      softCompactNextTokens: limits.softCompactTokens,
    },
    modelSwitch: {
      event: 'model-switch',
      ...switching,
      action: 'continued',
      strippedProviderPrivateFields: standardized.strippedProviderPrivateFields,
    },
  };
}

/**
 * The cut-off the next wake reports. A wake still marked running was stopped with its runner; that
 * is newer than any cut-off the file records.
 */
export function pendingCutOff(
  saved: ResidentConversation | undefined,
): ConversationCutOff | undefined {
  if (saved?.inFlight === undefined) return saved?.interrupted;
  const { turnId, keptSteps } = saved.inFlight;
  return {
    turnId,
    end: 'runner-stopped',
    townCommands: null,
    ...(keptSteps === undefined ? {} : { keptSteps }),
  };
}
/**
 * The note the next wake carries about a cut-off wake. `continued`: the wake continues the
 * conversation that kept the cut-off wake's steps; a new conversation holds none of them.
 */
export function cutOffNote(cutOff: ConversationCutOff, continued: boolean): string {
  const did =
    cutOff.townCommands === null ? '做到哪一步不清楚' : `已经调用过 ${cutOff.townCommands} 次工具`;
  const kept = (cutOff.keptSteps ?? 0) > 0;
  return `上次醒来中途断了（${did}），没来得及交接。${
    continued && kept
      ? '断开前做完的步骤都在上面；之后的事有没有办成，用 query_table 查一下再继续。'
      : '那次说过、看过的不在这段对话里；办成了什么，用 query_table 查一下再继续。'
  }`;
}
export const CONVERSATION_UNREADABLE_NOTE =
  '之前那段对话读不出来了，这次换了一段新的；记忆和镇上的记录都还在。';
/** The note a conversation opened in place of one the provider found too large carries. */
export const CONTEXT_OVERFLOW_REOPENED_NOTE = MODEL_SWITCH_WINDOW_REOPENED_NOTE;

/**
 * The mark written before a wake runs, so a runner stopped mid-wake is noticed at the next wake.
 * A first wake has no file yet; an empty conversation holds the mark.
 */
export function inFlightConversation(
  saved: ResidentConversation | undefined,
  key: ConversationKey,
  turnId: string,
  cutOff: ConversationCutOff | undefined,
): ResidentConversation {
  return {
    ...(saved ?? emptyResidentConversation(key)),
    inFlight: { turnId },
    ...(cutOff === undefined ? {} : { interrupted: cutOff }),
  };
}

/**
 * After a cut-off wake. With no completed tool step the conversation stays as the last completed
 * wake left it. With one or more, `withSteps` is the conversation that keeps the wake's opening
 * and its completed steps (a prefix of the wake's last request, so the provider's cache still
 * holds). Either way the next wake message says what happened.
 */
export function conversationAfterCutOff(
  saved: ResidentConversation | undefined,
  key: ConversationKey,
  cutOff: ConversationCutOff,
  withSteps?: ResidentConversation,
): ResidentConversation {
  const kept = { ...(withSteps ?? saved ?? emptyResidentConversation(key)) };
  delete kept.inFlight;
  return { ...kept, interrupted: cutOff };
}

/** The messages with reasoning text left out of every assistant message. */
export function withoutReasoning(messages: readonly ChatMessage[]): ChatMessage[] {
  return messages.map((message) => {
    if (message.role !== 'assistant' || message.reasoningContent === undefined) return message;
    const rest = { ...message };
    delete rest.reasoningContent;
    return rest;
  });
}

/**
 * The messages up to `end`, which follows a completed step, so every tool call in them has its
 * answer. Checked anyway, since a provider refuses a conversation with an unanswered call:
 * undefined if one is not answered, and then nothing of the wake is kept.
 */
export function completedPrefix(
  messages: readonly ChatMessage[],
  end: number,
): ChatMessage[] | undefined {
  const kept = messages.slice(0, end);
  const answered = new Set(kept.flatMap((m) => (m.role === 'tool' ? [m.toolCallId] : [])));
  const complete = kept.every(
    (message) =>
      message.role !== 'assistant' ||
      (message.toolCalls ?? []).every((call) => answered.has(call.id)),
  );
  return complete ? kept : undefined;
}
