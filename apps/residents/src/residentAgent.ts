import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { OpenAgentDriver } from '@aivilization/agent-runtime';
import type {
  ChatAssistantMessage,
  ChatCompletionClient,
  ChatCompletionUsage,
  ChatMessage,
} from '@aivilization/llm';
import { RESIDENT_CLI_VERSION, RESIDENT_SKILL_VERSION } from './cliCatalog';
import { residentCliContext } from './cliContext';
import { diffContext, renderContextDiff } from './contextDiff';
import {
  RESIDENT_AGENT_PROMPT_SHA256,
  RESIDENT_AGENT_PROMPT_VERSION,
  RESIDENT_AGENT_SYSTEM_PROMPT,
  residentAgentUserMessage,
  residentAgentWakeMessage,
} from './residentAgentPrompt';
import {
  executeResidentAgentTool,
  RESIDENT_AGENT_TOOLS,
  type ResidentAgentInvoke,
} from './residentAgentTools';
import { townRequest, type TownConnection } from './townConnection';

/**
 * The native resident driver: an in-process tool loop over typed function tools, each executed
 * through the same identity-bound town API as a resident's terminal. A resident keeps one
 * continuing conversation, like a coding agent: the first wake opens it with the static system
 * prompt, the town reference and the full bounded context; every later wake appends one message
 * (the time, why they woke, and a structural diff of the context they were last given). Earlier
 * messages are never rewritten, so every request starts with the exact messages of the previous
 * one and the provider's prompt cache holds. Past a size threshold the resident writes a handoff
 * and the next wake opens a new conversation from the full context and that handoff
 * (`previousHandoff`). The conversation is a private file per resident; a cut-off wake's partial
 * messages are dropped and the next wake says so. A trace of each wake is written as research
 * evidence; model text in it establishes nothing, only committed events do.
 */
export const RESIDENT_AGENT_DRIVER_VERSION = 'resident-agent-v2';
export const RESIDENT_CONVERSATION_VERSION = 'resident-conversation-v1';
/**
 * Prompt tokens at which a conversation is closed after the wake: the resident writes a handoff
 * and the next wake starts a new conversation. About 2.5 times the opening of a real wake (system
 * prompt, tools, reference and context: about 24k tokens in the run of 2026-11-29), so a
 * conversation holds several wakes; well inside the 128k windows of current models, where long
 * contexts still read reliably; and a bound on the cost of every call, which grows with the
 * conversation even when most of it is served from the cache.
 */
export const DEFAULT_COMPACT_TOKENS = 64_000;
/** Prompt tokens at which a single wake is closed at once (a 128k window, less room to reply). */
export const DEFAULT_HARD_LIMIT_TOKENS = 112_000;
/** Size estimate when the provider reports no usage: about three characters per token. */
const CHARS_PER_TOKEN = 3;
/** Cap on one tool result kept in the conversation; the runtime bounds results at 24,000 data characters. */
export const MAX_TOOL_OUTPUT_CHARS = 24_000;
const DEFAULT_MAX_STEPS = 40;
/** Top-level context fields a wake message states itself or the conversation already holds. */
const NOT_DIFFED = new Set([
  'simulationTime',
  'revision',
  'wakeReason',
  'previousHandoff',
  'previousHandoffTruncated',
]);

export type ResidentAgentDriverOptions = {
  readonly connection: TownConnection;
  readonly client: ChatCompletionClient;
  readonly model: string;
  /** This resident's directory: the conversation file and one trace per wake. */
  readonly directory: string;
  /** Verification task text; absent in free mode. */
  readonly task?: string;
  /** Compaction threshold in prompt tokens (default 64,000). */
  readonly compactTokens?: number;
  /** A wake reaching this many prompt tokens is closed at once (default 112,000). */
  readonly hardLimitTokens?: number;
  /** Posts one capability call to the town; the real `/invoke` unless a test replaces it. */
  readonly invoke?: ResidentAgentInvoke;
  /**
   * Lead a conversation's first user message with the town reference (town-reference-v1).
   * Default on; off gives exactly the messages without it, for runs that compare the two.
   */
  readonly townReference?: boolean;
  /** Reads the town reference; GET /reference on the town unless a test replaces it. */
  readonly loadTownReference?: (connection: TownConnection) => Promise<TownReferenceText>;
};
export type TownReferenceText = {
  readonly version: string;
  readonly digest: string;
  readonly text: string;
};
/** The town's reference as served; refused unless its digest matches its text. */
export async function fetchTownReference(connection: TownConnection): Promise<TownReferenceText> {
  const value = (await townRequest(connection, '/reference')) as Partial<TownReferenceText> | null;
  if (
    typeof value?.version !== 'string' ||
    typeof value.text !== 'string' ||
    typeof value.digest !== 'string' ||
    createHash('sha256').update(value.text).digest('hex') !== value.digest
  )
    throw new Error('invalid-town-reference');
  return { version: value.version, digest: value.digest, text: value.text };
}

/** A resident's conversation as kept between wakes: `agent/<id>/conversation.json`. */
export type ResidentConversation = {
  readonly version: typeof RESIDENT_CONVERSATION_VERSION;
  /** `conversation-<turn that opened it>`; empty when no conversation is open. */
  readonly id: string;
  readonly driverVersion: string;
  readonly promptSha256: string;
  readonly model: string;
  readonly townReference: 'on' | 'off';
  /** Exactly the messages the next request starts with. */
  readonly messages: readonly ChatMessage[];
  /** The bounded context the resident was last given, for an exact diff. */
  readonly lastContext: Readonly<Record<string, unknown>>;
  readonly lastReference: TownReferenceText | null;
  readonly wakes: number;
  /** Size of the conversation at the end of the last wake, in prompt tokens (or estimated). */
  readonly sizeTokens: number;
  /** The next wake opens a new conversation. */
  readonly compactNext: boolean;
  /** A wake is running (written before it starts): found at the next wake, it was cut off. */
  readonly inFlight?: { readonly turnId: string };
  /** The last wake was cut off; the next wake message says so. */
  readonly interrupted?: {
    readonly turnId: string;
    readonly end: string;
    readonly townCommands: number | null;
    readonly error?: string;
  };
};
export function residentConversationPath(directory: string) {
  return join(directory, 'conversation.json');
}
export function loadResidentConversation(directory: string): ResidentConversation | undefined {
  const file = residentConversationPath(directory);
  if (!existsSync(file)) return undefined;
  const value = JSON.parse(readFileSync(file, 'utf8')) as ResidentConversation;
  if (value.version !== RESIDENT_CONVERSATION_VERSION) return undefined;
  return value;
}
function saveConversation(directory: string, conversation: ResidentConversation) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = residentConversationPath(directory);
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(conversation), { mode: 0o600 });
  renameSync(temporary, file);
}

type End =
  | 'reply'
  | 'waiting'
  | 'budget-exhausted'
  | 'step-limit'
  | 'conversation-full'
  | 'aborted'
  | 'provider-error';
type ToolTrace = {
  readonly callId: string;
  readonly tool: string;
  readonly arguments: string;
  readonly capability: string | null;
  readonly ok: boolean;
  readonly elapsedMs: number;
  readonly output: string;
};

const requestChars = (messages: readonly ChatMessage[]) =>
  JSON.stringify(messages).length + JSON.stringify(RESIDENT_AGENT_TOOLS).length;
const sizeOf = (usage: ChatCompletionUsage | undefined, messages: readonly ChatMessage[]) =>
  usage !== undefined && usage.promptTokens > 0
    ? usage.promptTokens + usage.completionTokens
    : Math.ceil(requestChars(messages) / CHARS_PER_TOKEN);
const errorOf = (content: string): unknown => {
  try {
    return (JSON.parse(content) as { error?: unknown } | null)?.error;
  } catch {
    return undefined;
  }
};
/** Lines that no longer hold and new lines, in order; the reference is a list of facts. */
function referenceChanges(before: string, after: string): string {
  const old = before.split('\n');
  const now = after.split('\n');
  const oldLines = new Set(old);
  const newLines = new Set(now);
  return [
    ...old.filter((line) => !newLines.has(line)).map((line) => `- ${line}`),
    ...now.filter((line) => !oldLines.has(line)).map((line) => `+ ${line}`),
  ].join('\n');
}
const CONVERSATION_FULL =
  'CONVERSATION FULL: this conversation closes after this reply. The next you starts a new one with the full context and this handoff only; your notebook and the town records remain. No more tools can run now. Reply in Chinese with your handoff: what you are doing, intend and owe, and what you are waiting for.';

export function createResidentAgentDriver(options: ResidentAgentDriverOptions): OpenAgentDriver {
  const invoke = options.invoke;
  const compactTokens = options.compactTokens ?? DEFAULT_COMPACT_TOKENS;
  const hardLimitTokens = options.hardLimitTokens ?? DEFAULT_HARD_LIMIT_TOKENS;
  const referenceSetting = options.townReference === false ? 'off' : 'on';
  return {
    id: `agent:${options.model}`,
    run: async (input) => {
      const started = Date.now();
      const context: Readonly<Record<string, unknown>> = residentCliContext(input.context);
      const budget = (input.context as { budget?: { maxCallsPerTurn?: unknown } }).budget;
      const maxSteps =
        typeof budget?.maxCallsPerTurn === 'number' ? budget.maxCallsPerTurn : DEFAULT_MAX_STEPS;
      // The reference leads a conversation's first user message so the cached prefix (system
      // prompt, tools, then reference) is the same for every resident; a failed read omits it.
      let reference: TownReferenceText | undefined;
      let referenceError: string | undefined;
      if (referenceSetting === 'on') {
        try {
          reference = await (options.loadTownReference ?? fetchTownReference)(options.connection);
        } catch (caught) {
          referenceError = caught instanceof Error ? caught.message : String(caught);
        }
      }

      // Continue the saved conversation, or open a new one.
      const saved = loadResidentConversation(options.directory);
      // A wake still marked running was stopped with its runner; that is newer than any cut-off
      // the file records.
      const interrupted: ResidentConversation['interrupted'] =
        saved?.inFlight === undefined
          ? saved?.interrupted
          : { turnId: saved.inFlight.turnId, end: 'runner-stopped', townCommands: null };
      const notes =
        interrupted === undefined
          ? []
          : [
              `your previous wake (${interrupted.turnId}) was cut off (${interrupted.end}${interrupted.error === undefined ? '' : `: ${interrupted.error}`}) after ${interrupted.townCommands ?? 'an unknown number of'} tool calls that reached the town. What it said and saw is not in this conversation; only the town's records show what took effect.`,
            ];
      const openReason =
        saved === undefined || saved.messages.length === 0
          ? 'first'
          : saved.compactNext
            ? 'compaction'
            : saved.driverVersion !== RESIDENT_AGENT_DRIVER_VERSION ||
                saved.promptSha256 !== RESIDENT_AGENT_PROMPT_SHA256
              ? 'prompt-changed'
              : saved.model !== options.model
                ? 'model-changed'
                : saved.townReference !== referenceSetting
                  ? 'reference-setting-changed'
                  : undefined;
      const continued = openReason === undefined ? saved : undefined;
      const conversationId = continued?.id ?? `conversation-${input.turnId}`;
      const userMessage = residentAgentUserMessage(context, options.task);
      let opening: string | undefined;
      let wakeMessage: string;
      if (continued === undefined) {
        opening =
          notes.length === 0
            ? userMessage
            : `${userMessage}\n\n${notes.map((n) => `NOTE: ${n}`).join('\n')}`;
        wakeMessage = reference === undefined ? opening : `${reference.text}\n\n${opening}`;
      } else {
        // A reference not read when the conversation opened arrives here whole, as new lines.
        const changed =
          reference !== undefined && reference.digest !== continued.lastReference?.digest
            ? reference
            : undefined;
        wakeMessage = residentAgentWakeMessage({
          simulationTime: context.simulationTime,
          revision: context.revision,
          wakeReason: context.wakeReason,
          changes: renderContextDiff(diffContext(continued.lastContext, context, NOT_DIFFED)),
          ...(changed === undefined
            ? {}
            : {
                referenceChanges: referenceChanges(
                  continued.lastReference?.text ?? '',
                  changed.text,
                ),
              }),
          notes,
          ...(options.task === undefined ? {} : { task: options.task }),
        });
      }
      const messages: ChatMessage[] =
        continued === undefined
          ? [
              { role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT },
              { role: 'user', content: wakeMessage },
            ]
          : [...continued.messages, { role: 'user', content: wakeMessage }];
      const startIndex = continued === undefined ? 0 : continued.messages.length;
      // Written before anything runs, so a runner stopped mid-wake is noticed at the next wake.
      // A first wake has no file yet; an empty conversation holds the mark.
      saveConversation(options.directory, {
        ...(saved ?? emptyConversation(options, referenceSetting)),
        inFlight: { turnId: input.turnId },
        ...(interrupted === undefined ? {} : { interrupted }),
      });

      // Tool results with their full output by message index, for the trace.
      const tools = new Map<number, ToolTrace>();
      const steps: Record<string, unknown>[] = [];
      const usage = { completions: 0, promptTokens: 0, cachedPromptTokens: 0, completionTokens: 0 };
      let commands = 0;
      let end: End = 'reply';
      let summary = '';
      let lastText = '';
      let error: string | undefined;
      let sizeTokens = 0;
      let compactNext = false;
      let handoff: 'written' | 'failed' | undefined;
      // After the budget, step limit or hard size limit, one completion without tools asks for
      // the handoff.
      let closing: 'budget-exhausted' | 'step-limit' | 'conversation-full' | undefined;
      const answerUnrun = (calls: readonly { readonly id: string }[]) => {
        // Every call needs an answer before the conversation can go on; nothing more runs.
        for (const call of calls)
          messages.push({
            role: 'tool',
            toolCallId: call.id,
            content: JSON.stringify({ ok: false, error: 'not-run-wake-ended' }),
          });
      };
      const complete = async (toolChoice: 'none' | undefined) => {
        const from = Date.now();
        const result = await options.client.complete({
          model: options.model,
          messages,
          tools: RESIDENT_AGENT_TOOLS,
          ...(toolChoice ? { toolChoice } : {}),
          signal: input.signal,
        });
        addUsage(usage, result.usage);
        sizeTokens = sizeOf(result.usage, messages);
        const message: ChatAssistantMessage = result.message;
        messages.push(message);
        const text = message.content?.trim() ?? '';
        if (text) lastText = text;
        steps.push({
          step: steps.length + 1,
          latencyMs: Date.now() - from,
          attempts: result.attempts,
          model: result.model,
          finishReason: result.finishReason,
          usage: result.usage ?? null,
          toolCalls: message.toolCalls?.length ?? 0,
        });
        return { message, text };
      };
      try {
        for (let step = 1; ; step++) {
          const { message, text } = await complete(closing ? 'none' : undefined);
          const calls = message.toolCalls ?? [];
          if (closing || calls.length === 0) {
            answerUnrun(calls);
            summary = text || lastText;
            end = closing ?? 'reply';
            break;
          }
          let stop: 'waiting' | 'budget-exhausted' | undefined;
          for (const [index, call] of calls.entries()) {
            if (stop !== undefined || input.signal.aborted) {
              answerUnrun(calls.slice(index));
              break;
            }
            const from = Date.now();
            const outcome = await executeResidentAgentTool(call, options.connection, invoke);
            if (outcome.capability !== undefined) commands++;
            const content =
              outcome.content.length > MAX_TOOL_OUTPUT_CHARS
                ? `${outcome.content.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n[output truncated: ${outcome.content.length - MAX_TOOL_OUTPUT_CHARS} more characters; narrow the query]`
                : outcome.content;
            tools.set(messages.length, {
              callId: call.id,
              tool: call.name,
              arguments: call.arguments,
              capability: outcome.capability ?? null,
              ok: outcome.ok,
              elapsedMs: Date.now() - from,
              output: outcome.content,
            });
            messages.push({ role: 'tool', toolCallId: call.id, content });
            if (outcome.capability === 'schedule.wait' && outcome.ok) {
              stop = 'waiting';
              // The handoff the resident wrote for the wait wins over text in the same reply,
              // which is usually narration ("I'll wait now").
              const written = outcome.arguments?.summary;
              summary = (typeof written === 'string' && written) || text;
            } else if (errorOf(outcome.content) === 'turn-budget-exhausted')
              stop = 'budget-exhausted';
          }
          input.signal.throwIfAborted();
          if (stop === 'waiting') {
            end = 'waiting';
            break;
          }
          if (sizeTokens >= hardLimitTokens) {
            closing = 'conversation-full';
            compactNext = true;
            messages.push({ role: 'user', content: CONVERSATION_FULL });
          } else if (stop === 'budget-exhausted' || step >= maxSteps) {
            closing = stop ?? 'step-limit';
            messages.push({
              role: 'user',
              content: `WAKE ENDED (${closing}): no more tools can run now. Reply with your brief handoff.`,
            });
          }
        }
        if (closing === 'conversation-full') handoff = 'written';
        else if (sizeTokens >= compactTokens) {
          // Over the threshold: the resident writes the handoff the next conversation opens with.
          compactNext = true;
          const before = messages.length;
          messages.push({ role: 'user', content: CONVERSATION_FULL });
          try {
            const { message, text } = await complete('none');
            answerUnrun(message.toolCalls ?? []);
            if (text) summary = text;
            handoff = 'written';
          } catch {
            // The wake itself completed; the next conversation opens with the earlier handoff.
            messages.length = before;
            handoff = 'failed';
          }
        }
      } catch (caught) {
        end = input.signal.aborted ? 'aborted' : 'provider-error';
        error = caught instanceof Error ? caught.message : String(caught);
      }
      const status = end === 'aborted' || end === 'provider-error' ? 'provider-error' : 'completed';
      if (status === 'provider-error') {
        summary = lastText || `(no handoff: ${end} after ${commands} tool calls)`;
        // The cut-off wake's partial messages are dropped: the conversation stays as the last
        // completed wake left it, and the next wake message says what happened.
        const cutOff = {
          turnId: input.turnId,
          end,
          townCommands: commands,
          ...(error === undefined ? {} : { error }),
        };
        const kept = { ...(saved ?? emptyConversation(options, referenceSetting)) };
        delete kept.inFlight;
        saveConversation(options.directory, { ...kept, interrupted: cutOff });
      } else {
        saveConversation(options.directory, {
          version: RESIDENT_CONVERSATION_VERSION,
          id: conversationId,
          driverVersion: RESIDENT_AGENT_DRIVER_VERSION,
          promptSha256: RESIDENT_AGENT_PROMPT_SHA256,
          model: options.model,
          townReference: referenceSetting,
          messages,
          lastContext: context,
          // What the resident now holds: this wake's reference, else the one they had.
          lastReference: reference ?? continued?.lastReference ?? null,
          wakes: (continued?.wakes ?? 0) + 1,
          sizeTokens,
          compactNext,
        });
      }
      if (reference !== undefined) storeTownReference(options.directory, reference);
      const townReference =
        referenceSetting === 'off'
          ? 'off'
          : reference === undefined
            ? { error: referenceError }
            : {
                version: reference.version,
                digest: reference.digest,
                chars: reference.text.length,
              };
      writeTrace(options, input.turnId, {
        driver: 'agent',
        driverVersion: RESIDENT_AGENT_DRIVER_VERSION,
        promptVersion: RESIDENT_AGENT_PROMPT_VERSION,
        promptSha256: RESIDENT_AGENT_PROMPT_SHA256,
        transport: RESIDENT_CLI_VERSION,
        skillVersion: RESIDENT_SKILL_VERSION,
        townReference,
        model: options.model,
        endpointHost: new URL(options.client.url).host,
        actorId: input.actorId,
        turnId: input.turnId,
        mode: options.task === undefined ? 'free' : 'verification',
        startedAt: new Date(started).toISOString(),
        elapsedMs: Date.now() - started,
        status,
        end,
        ...(error === undefined ? {} : { error }),
        conversation: {
          id: conversationId,
          startIndex,
          opened: openReason ?? null,
          // A cut-off wake's messages are not kept in the conversation.
          kept: status === 'completed',
          sizeTokens,
          compactNext,
          ...(handoff === undefined ? {} : { handoff }),
          ...(interrupted === undefined ? {} : { previousCutOff: interrupted }),
        },
        usage: { ...usage, townCommands: commands },
        steps,
        // This wake's new messages with the full tool output; reasoning text is omitted.
        messages: messages.slice(startIndex).map((message, offset) => {
          const index = startIndex + offset;
          if (index === 0) return { role: 'system', promptVersion: RESIDENT_AGENT_PROMPT_VERSION };
          // The reference is stored once per digest next to the system prompt, like it.
          if (index === 1 && continued === undefined && reference !== undefined)
            return { role: 'user', townReference: reference.digest, content: opening };
          if (message.role === 'tool') {
            const trace = tools.get(index);
            return trace === undefined ? message : { role: 'tool', ...trace };
          }
          if (message.role !== 'assistant' || message.reasoningContent === undefined)
            return message;
          const { reasoningContent, ...rest } = message;
          return { ...rest, reasoningChars: reasoningContent.length };
        }),
      });
      return {
        status,
        summary: (summary || 'No textual handoff.').slice(-4000),
        usage: { ...usage, townCommands: commands },
      };
    },
  };
}

function emptyConversation(
  options: ResidentAgentDriverOptions,
  townReference: 'on' | 'off',
): ResidentConversation {
  return {
    version: RESIDENT_CONVERSATION_VERSION,
    id: '',
    driverVersion: RESIDENT_AGENT_DRIVER_VERSION,
    promptSha256: RESIDENT_AGENT_PROMPT_SHA256,
    model: options.model,
    townReference,
    messages: [],
    lastContext: {},
    lastReference: null,
    wakes: 0,
    sizeTokens: 0,
    compactNext: false,
  };
}
function addUsage(
  total: {
    completions: number;
    promptTokens: number;
    cachedPromptTokens: number;
    completionTokens: number;
  },
  usage: ChatCompletionUsage | undefined,
) {
  total.completions++;
  total.promptTokens += usage?.promptTokens ?? 0;
  total.cachedPromptTokens += usage?.cachedPromptTokens ?? 0;
  total.completionTokens += usage?.completionTokens ?? 0;
}

/** The town reference text, once per digest beside the residents' directories. */
function storeTownReference(directory: string, reference: TownReferenceText) {
  const file = join(dirname(directory), `town-reference-${reference.digest.slice(0, 16)}.txt`);
  if (existsSync(file)) return;
  mkdirSync(dirname(directory), { recursive: true, mode: 0o700 });
  writeFileSync(file, reference.text, { mode: 0o600 });
}
function writeTrace(
  options: ResidentAgentDriverOptions,
  turnId: string,
  trace: Record<string, unknown>,
) {
  mkdirSync(options.directory, { recursive: true, mode: 0o700 });
  // The static system prompt and tools are stored once per version beside the residents' directories.
  const promptFile = join(
    dirname(options.directory),
    `system-prompt-${RESIDENT_AGENT_PROMPT_SHA256.slice(0, 16)}.txt`,
  );
  if (!existsSync(promptFile))
    writeFileSync(promptFile, RESIDENT_AGENT_SYSTEM_PROMPT, { mode: 0o600 });
  const toolsFile = join(
    dirname(options.directory),
    `tools-${RESIDENT_AGENT_PROMPT_SHA256.slice(0, 16)}.json`,
  );
  if (!existsSync(toolsFile))
    writeFileSync(toolsFile, JSON.stringify(RESIDENT_AGENT_TOOLS), { mode: 0o600 });
  const first = join(options.directory, `${turnId}.json`);
  const path = existsSync(first)
    ? join(options.directory, `${turnId}-attempt-${randomUUID()}.json`)
    : first;
  // The resident token is never placed in prompts; redact anyway in case a result echoes it.
  writeFileSync(
    path,
    JSON.stringify(trace, null, 2).replaceAll(options.connection.token, '[REDACTED]'),
    { mode: 0o600 },
  );
}
