import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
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
import { parseResidentCommand } from './commandLine';
import { runResidentCli, type CliOutput } from './residentCli';
import {
  RESIDENT_AGENT_PROMPT_SHA256,
  RESIDENT_AGENT_PROMPT_VERSION,
  RESIDENT_AGENT_SYSTEM_PROMPT,
  RESIDENT_AGENT_TOOL,
  residentAgentUserMessage,
} from './residentAgentPrompt';
import { townRequest, type TownConnection } from './townConnection';

/**
 * The native resident driver: an in-process tool loop with exactly one tool, `town`, executed
 * through the same restricted grammar and identity-bound CLI as a resident's terminal. Every
 * opportunity is a fresh conversation built from the runtime's bounded context; nothing is
 * carried between opportunities except what the town itself records. The final reply is the
 * handoff. A trace of every completion and command is written as research evidence; model text
 * in it establishes nothing, only committed events do.
 */
export const RESIDENT_AGENT_DRIVER_VERSION = 'resident-agent-v1';
/** Conversation size before the oldest command results are replaced by a stub. */
export const DEFAULT_CONVERSATION_CHARS = 96_000;
/** Safety cap on one command's output; the runtime already bounds results (24,000 data chars). */
const MAX_TOOL_OUTPUT_CHARS = 48_000;
const DEFAULT_MAX_STEPS = 40;

export type ResidentAgentDriverOptions = {
  readonly connection: TownConnection;
  readonly client: ChatCompletionClient;
  readonly model: string;
  /** This resident's evidence directory; one trace per turn. */
  readonly directory: string;
  /** Verification task text; absent in free mode. */
  readonly task?: string;
  readonly maxConversationChars?: number;
  /** Executes one parsed command; the real CLI unless a test replaces it. */
  readonly runCommand?: (argv: readonly string[], connection: TownConnection) => Promise<CliOutput>;
  /**
   * Lead the first user message with the town reference (town-reference-v1). Default on; off
   * gives exactly the messages without it, for runs that compare the two.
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
type End = 'reply' | 'waiting' | 'budget-exhausted' | 'step-limit' | 'aborted' | 'provider-error';
type ToolTrace = {
  readonly callId: string;
  readonly command: string;
  readonly exitCode: number | null;
  readonly elapsedMs: number;
  readonly output: string;
};

const parsedOutput = (output: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(output);
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};
const messageChars = (message: ChatMessage) =>
  (message.content?.length ?? 0) +
  (message.role === 'assistant'
    ? (message.toolCalls ?? []).reduce((sum, call) => sum + call.arguments.length, 0)
    : 0);
const stub = (command: string) =>
  JSON.stringify({
    command,
    note: 'result elided to keep this conversation short; re-run to read',
  });

export function createResidentAgentDriver(options: ResidentAgentDriverOptions): OpenAgentDriver {
  const runCommand = options.runCommand ?? runResidentCli;
  const budgetChars = options.maxConversationChars ?? DEFAULT_CONVERSATION_CHARS;
  return {
    id: `agent:${options.model}`,
    run: async (input) => {
      const started = Date.now();
      const context = residentCliContext(input.context);
      const budget = (input.context as { budget?: { maxCallsPerTurn?: unknown } }).budget;
      const maxSteps =
        typeof budget?.maxCallsPerTurn === 'number' ? budget.maxCallsPerTurn : DEFAULT_MAX_STEPS;
      // The reference leads the first user message so the cached prefix (system prompt, then
      // reference) is the same for every resident of the town; a failed read only omits it.
      let reference: TownReferenceText | undefined;
      let referenceError: string | undefined;
      if (options.townReference !== false) {
        try {
          reference = await (options.loadTownReference ?? fetchTownReference)(options.connection);
        } catch (caught) {
          referenceError = caught instanceof Error ? caught.message : String(caught);
        }
      }
      const userMessage = residentAgentUserMessage(context, options.task);
      const messages: ChatMessage[] = [
        { role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT },
        {
          role: 'user',
          content: reference === undefined ? userMessage : `${reference.text}\n\n${userMessage}`,
        },
      ];
      // Original command output by message index (providers may reuse call IDs across replies),
      // kept for the trace even after the conversation elides it.
      const tools = new Map<number, ToolTrace>();
      const steps: Record<string, unknown>[] = [];
      const usage = { completions: 0, promptTokens: 0, cachedPromptTokens: 0, completionTokens: 0 };
      let commands = 0;
      let end: End = 'reply';
      let summary = '';
      let lastText = '';
      let error: string | undefined;
      // After the budget or step limit, one completion without tools asks for the handoff.
      let closing: 'budget-exhausted' | 'step-limit' | undefined;
      /**
       * Over the budget, replace the oldest command results (before `keepFrom`) with a stub until
       * half the room after the opening messages is free. Every rewrite of history invalidates the
       * provider's prompt cache from that point on, so it frees a lot at once and happens rarely,
       * instead of trimming a little on every step once the conversation is long.
       */
      const elide = (keepFrom: number): string[] => {
        const elided: string[] = [];
        let total = messages.reduce((sum, message) => sum + messageChars(message), 0);
        if (total <= budgetChars) return elided;
        const opening = messageChars(messages[0]!) + messageChars(messages[1]!);
        const target = opening + Math.max(0, budgetChars - opening) / 2;
        for (let index = 2; index < keepFrom && total > target; index++) {
          const message = messages[index]!;
          if (message.role !== 'tool') continue;
          const replacement = stub(tools.get(index)?.command ?? '');
          if (message.content.length <= replacement.length) continue;
          total -= message.content.length - replacement.length;
          messages[index] = { ...message, content: replacement };
          elided.push(message.toolCallId);
        }
        return elided;
      };
      try {
        for (let step = 1; ; step++) {
          const from = Date.now();
          const result = await options.client.complete({
            model: options.model,
            messages,
            tools: [RESIDENT_AGENT_TOOL],
            ...(closing ? { toolChoice: 'none' as const } : {}),
            signal: input.signal,
          });
          addUsage(usage, result.usage);
          const message: ChatAssistantMessage = result.message;
          messages.push(message);
          const batchStart = messages.length;
          const text = message.content?.trim() ?? '';
          if (text) lastText = text;
          const calls = closing ? [] : (message.toolCalls ?? []);
          steps.push({
            step,
            latencyMs: Date.now() - from,
            attempts: result.attempts,
            model: result.model,
            finishReason: result.finishReason,
            usage: result.usage ?? null,
            toolCalls: calls.length,
          });
          if (calls.length === 0) {
            summary = text || lastText;
            end = closing ?? 'reply';
            break;
          }
          let stop: 'waiting' | 'budget-exhausted' | undefined;
          for (const call of calls) {
            if (stop !== undefined || input.signal.aborted) {
              // Every call needs an answer before the closing completion; nothing more runs.
              messages.push({
                role: 'tool',
                toolCallId: call.id,
                content: JSON.stringify({ ok: false, error: 'not-run-opportunity-ended' }),
              });
              continue;
            }
            const executed = await executeCall(call, options.connection, runCommand);
            if (executed.ran) commands++;
            tools.set(messages.length, { callId: call.id, ...executed.trace });
            messages.push({ role: 'tool', toolCallId: call.id, content: executed.content });
            const result = parsedOutput(executed.trace.output);
            if (executed.argv?.[0] === 'schedule' && executed.argv[1] === 'wait' && result.ok) {
              stop = 'waiting';
              // The handoff the resident wrote for the wait wins over text in the same reply,
              // which is usually narration ("I'll wait now").
              summary = flagValue(executed.argv, '--summary') || text;
            } else if (result.error === 'turn-budget-exhausted') stop = 'budget-exhausted';
          }
          input.signal.throwIfAborted();
          if (stop === 'waiting') {
            end = 'waiting';
            break;
          }
          if (stop === 'budget-exhausted' || step >= maxSteps) {
            closing = stop ?? 'step-limit';
            messages.push({
              role: 'user',
              content: `OPPORTUNITY ENDED (${closing}): no more commands can run now. Reply with your brief handoff.`,
            });
          }
          const elided = elide(batchStart);
          if (elided.length > 0) steps.at(-1)!.elidedBefore = elided;
        }
      } catch (caught) {
        end = input.signal.aborted ? 'aborted' : 'provider-error';
        error = caught instanceof Error ? caught.message : String(caught);
      }
      const status = end === 'aborted' || end === 'provider-error' ? 'provider-error' : 'completed';
      if (status === 'provider-error')
        summary = lastText || `(no handoff: ${end} after ${commands} town commands)`;
      if (reference !== undefined) storeTownReference(options.directory, reference);
      const townReference =
        options.townReference === false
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
        usage: { ...usage, townCommands: commands },
        steps,
        // The conversation with original command output; reasoning text is deliberately omitted.
        messages: messages.map((message, index) => {
          if (index === 0) return { role: 'system', promptVersion: RESIDENT_AGENT_PROMPT_VERSION };
          // The reference is stored once per digest next to the system prompt, like it.
          if (index === 1 && reference !== undefined)
            return { role: 'user', townReference: reference.digest, content: userMessage };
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
function flagValue(argv: readonly string[], flag: string): string {
  const index = argv.indexOf(flag);
  return index < 0 ? '' : (argv[index + 1] ?? '');
}

type Executed = {
  /** The command reached the CLI (grammar and tool arguments were valid). */
  readonly ran: boolean;
  readonly argv?: readonly string[];
  /** What the model sees. */
  readonly content: string;
  readonly trace: Omit<ToolTrace, 'callId'>;
};
/** Malformed arguments and refused grammar go back to the model as a tool error, never a crash. */
async function executeCall(
  call: { readonly name: string; readonly arguments: string },
  connection: TownConnection,
  runCommand: NonNullable<ResidentAgentDriverOptions['runCommand']>,
): Promise<Executed> {
  const from = Date.now();
  const refuse = (command: string, error: string): Executed => {
    const output = JSON.stringify({
      ok: false,
      error,
      help: 'Call town with {"command": "<one town command>"}; quote text with single quotes; no pipes, redirection or chaining.',
    });
    return {
      ran: false,
      content: output,
      trace: { command, exitCode: null, elapsedMs: Date.now() - from, output },
    };
  };
  if (call.name !== RESIDENT_AGENT_TOOL.name) return refuse('', `unknown-tool:${call.name}`);
  let command: unknown;
  try {
    command = (JSON.parse(call.arguments) as { command?: unknown } | null)?.command;
  } catch {
    return refuse('', 'invalid-tool-arguments-json');
  }
  if (typeof command !== 'string' || !command.trim())
    return refuse('', 'invalid-tool-arguments-expected-command-string');
  const line = /^\s*town(\s|$)/.test(command) ? command.trim() : `town ${command.trim()}`;
  let argv: string[];
  try {
    argv = parseResidentCommand(line);
  } catch (error) {
    return refuse(line, error instanceof Error ? error.message : 'invalid-command');
  }
  let result: CliOutput;
  try {
    result = await runCommand(argv, connection);
  } catch (error) {
    result = {
      exitCode: 2,
      output: JSON.stringify({
        ok: false,
        error: error instanceof Error ? error.message : 'cli-error',
      }),
    };
  }
  const output =
    result.output.length > MAX_TOOL_OUTPUT_CHARS
      ? `${result.output.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n[output truncated: ${result.output.length - MAX_TOOL_OUTPUT_CHARS} more characters; narrow the query]`
      : result.output;
  return {
    ran: true,
    argv,
    content: output,
    trace: {
      command: line,
      exitCode: result.exitCode,
      elapsedMs: Date.now() - from,
      output: result.output,
    },
  };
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
  // The static system prompt is stored once per version next to the residents' directories.
  const promptFile = join(
    dirname(options.directory),
    `system-prompt-${RESIDENT_AGENT_PROMPT_SHA256.slice(0, 16)}.txt`,
  );
  if (!existsSync(promptFile))
    writeFileSync(promptFile, RESIDENT_AGENT_SYSTEM_PROMPT, { mode: 0o600 });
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
