/**
 * The tools a resident is given and what a call of one does.
 *
 * The town's tools come from the town itself (`TOWN_TOOLS`): a call goes there exactly as the model
 * wrote it, and the town checks and runs it. Two tools are the resident's own memory and stay here.
 * The model reads every answer as short text (`residentAgentReceipt.ts`).
 */
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import {
  isTownTool,
  readToolArguments,
  TOWN_TOOLS,
  type ResidentToolDefinition,
} from '@aivilization/worker';
import type { ResidentMemorySession } from './memory/memorySession';
import { formatLocalError, formatLocalReceipt, formatTownReceipt } from './residentAgentReceipt';
import {
  RESIDENT_FEEDBACK_TOOL,
  RESIDENT_FEEDBACK_TOOL_NAME,
  type FeedbackInput,
  type ResidentFeedbackSession,
} from './residentFeedback';
import { newRequestId, townRequest, type TownConnection } from './townConnection';

/** Posts one capability call to the town as the connection's resident. */
export type ResidentAgentInvoke = (
  request: OpenToolRequest,
  connection: TownConnection,
) => Promise<unknown>;
export const invokeTown: ResidentAgentInvoke = (request, connection) =>
  townRequest(connection, '/invoke', request);

export type ResidentAgentToolOutcome = {
  /** The capability that was reached, if any (a refused name or argument never gets that far). */
  readonly capability?: string;
  /** The mechanism operation a call ran. */
  readonly operation?: string;
  readonly arguments?: Readonly<Record<string, unknown>>;
  /** It was done, or the table was read. */
  readonly ok: boolean;
  /** The town's own reason for a refusal nobody has words for: for the trace, never for the model. */
  readonly cause?: string;
  /** What the model sees (before the driver's size cap): plain text or compact TSV. */
  readonly content: string;
};

export const RECALL_MEMORY_TOOL: ResidentToolDefinition = {
  name: 'recall_memory',
  description:
    'Search your own memory: what you lived through, noted down or heard about people. For current prices, IDs and records use query_table.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', maxLength: 200, description: 'Words to look for' },
      person: { type: 'string', maxLength: 96, description: 'Only about this resident ID or name' },
      place: { type: 'string', maxLength: 96, description: 'Only at this place ID or name' },
      about: { type: 'string', maxLength: 96, description: 'Only about this topic or record ID' },
      provenance: {
        type: 'string',
        enum: ['witnessed', 'told', 'hearsay', 'guess'],
        description: 'Only what you learned this way',
      },
      offset: { type: 'integer', minimum: 0, description: 'Skip this many rows (default 0)' },
      limit: { type: 'integer', minimum: 1, maximum: 30, description: 'Rows (default 10)' },
    },
    required: [],
    additionalProperties: false,
  },
};

export const REMEMBER_NOTE_TOOL: ResidentToolDefinition = {
  name: 'remember_note',
  description:
    'Write one line into your own memory: a fact, a guess, a turning point, or an intention you hold. It changes nothing in the town.',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', maxLength: 120, description: 'One short line' },
      kind: {
        type: 'string',
        enum: ['note', 'guess', 'turning_point', 'intention', 'temperament'],
        description:
          'Default note, or intention with horizon or status; temperament rewords how you see yourself (needs ref_id)',
      },
      about: {
        type: 'string',
        maxLength: 96,
        description: 'Person, firm, place or topic it is about; for an intention, the opportunity',
      },
      when: {
        type: 'string',
        maxLength: 60,
        description: 'When to be reminded, e.g. 明天 08:00',
      },
      ref_id: {
        type: 'string',
        maxLength: 120,
        description:
          'What it replaces: a memory (J3, E12), an intention ID, or the temperament dimension',
      },
      horizon: {
        type: 'string',
        enum: ['now', 'short', 'medium', 'long'],
        description: 'How far ahead the intention reaches (default short)',
      },
      status: {
        type: 'string',
        enum: ['active', 'shelved', 'achieved', 'failed', 'abandoned'],
        description: 'How the intention (ref_id) stands now',
      },
    },
    required: ['text'],
    additionalProperties: false,
  },
};

export const MEMORY_TOOLS = [RECALL_MEMORY_TOOL, REMEMBER_NOTE_TOOL] as const;

/** The tools every resident has, in one fixed order (the provider caches this prefix). */
export const RESIDENT_TOOLS: readonly ResidentToolDefinition[] = [
  TOWN_TOOLS[0],
  ...MEMORY_TOOLS,
  ...TOWN_TOOLS.slice(1),
];
/** With the feedback box of the debugging phase (`AIVILIZATION_RESIDENT_FEEDBACK`). */
export const RESIDENT_TOOLS_WITH_FEEDBACK: readonly ResidentToolDefinition[] = [
  ...RESIDENT_TOOLS,
  RESIDENT_FEEDBACK_TOOL,
];
export const residentAgentToolsFor = (debugFeedback = false): readonly ResidentToolDefinition[] =>
  debugFeedback ? RESIDENT_TOOLS_WITH_FEEDBACK : RESIDENT_TOOLS;

/** Whether a tool changes something in the town (not a read, a memory line or the wake's end). */
export const isTownAct = (name: string): boolean =>
  isTownTool(name) && name !== 'query_table' && name !== 'wait_until';

type ToolOptions = {
  readonly memory?: ResidentMemorySession;
  readonly debugFeedback?: boolean;
  readonly feedback?: ResidentFeedbackSession;
};

/** The arguments as the model wrote them, or undefined when they are not one JSON object. */
function writtenArguments(raw: string): Readonly<Record<string, unknown>> | undefined {
  if (raw.trim() === '') return {};
  try {
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Readonly<Record<string, unknown>>)
      : undefined;
  } catch {
    return undefined;
  }
}

export async function executeResidentAgentTool(
  call: { readonly name: string; readonly arguments: string },
  connection: TownConnection,
  invoke: ResidentAgentInvoke = invokeTown,
  options: ToolOptions = {},
): Promise<ResidentAgentToolOutcome> {
  const args = writtenArguments(call.arguments);
  if (args === undefined)
    return formatLocalError(
      'malformed-arguments',
      `${call.name} 的参数不是一个完整的 JSON 对象，没有执行。`,
      '检查引号和括号后重发。',
    );
  if (isTownTool(call.name)) return callTown(call.name, args, connection, invoke);
  switch (call.name) {
    case RECALL_MEMORY_TOOL.name:
      return recall(args, options.memory);
    case REMEMBER_NOTE_TOOL.name:
      return remember(args, options.memory, connection, invoke);
    case RESIDENT_FEEDBACK_TOOL_NAME:
      if (options.debugFeedback === true || options.feedback !== undefined)
        return giveFeedback(args, options.feedback);
      break;
    default:
      break;
  }
  return formatLocalError(
    'unknown-tool',
    `没有名为 ${call.name} 的工具。`,
    `可用工具：${residentAgentToolsFor(options.debugFeedback)
      .map((tool) => tool.name)
      .join('、')}。`,
  );
}

async function callTown(
  name: string,
  args: Readonly<Record<string, unknown>>,
  connection: TownConnection,
  invoke: ResidentAgentInvoke,
): Promise<ResidentAgentToolOutcome> {
  const reached = { capability: name, arguments: args };
  try {
    const answer = await invoke(
      { name, arguments: args, requestId: newRequestId(connection) },
      connection,
    );
    const cause =
      typeof answer === 'object' && answer !== null && 'cause' in answer ? answer.cause : undefined;
    return {
      ...reached,
      ...(typeof cause === 'string' ? { cause } : {}),
      ...formatTownReceipt(name, answer, args),
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'transport-error';
    return {
      ...reached,
      ...formatLocalError(
        reason,
        `没有收到 ${name} 的回音（${reason}），不知道办成了没有。`,
        '先用 query_table 看看结果，再决定要不要重试。',
      ),
    };
  }
}

const NO_MEMORY = formatLocalError(
  'memory-unavailable',
  '这次醒来没有接上你的记忆。',
  '要留给下次的话写进 wait_until 的 summary。',
);
const refusedArguments = (
  err: Extract<ReturnType<typeof readToolArguments>, { ok: false }>['err'],
): ResidentAgentToolOutcome => formatLocalError(err.error, err.message, err.next);

function recall(
  raw: Readonly<Record<string, unknown>>,
  memory: ResidentMemorySession | undefined,
): ResidentAgentToolOutcome {
  const read = readToolArguments(RECALL_MEMORY_TOOL, raw);
  if (!read.ok) return refusedArguments(read.err);
  if (memory === undefined) return NO_MEMORY;
  const outcome = memory.recall(read.args);
  return { ...outcome, ...formatLocalReceipt('recall_memory', outcome) };
}

async function remember(
  raw: Readonly<Record<string, unknown>>,
  memory: ResidentMemorySession | undefined,
  connection: TownConnection,
  invoke: ResidentAgentInvoke,
): Promise<ResidentAgentToolOutcome> {
  const read = readToolArguments(REMEMBER_NOTE_TOOL, raw);
  if (!read.ok) return refusedArguments(read.err);
  if (memory === undefined) return NO_MEMORY;
  const { text, about, when, ref_id: ref, horizon, status } = read.args;
  // How far ahead it reaches, how it stands: whatever has these is an intention, called so or not.
  const plain = read.args.kind === undefined || read.args.kind === 'note';
  const kind =
    plain && (horizon !== undefined || status !== undefined) ? 'intention' : read.args.kind;
  if (kind !== 'intention' && (horizon !== undefined || status !== undefined))
    return formatLocalError(
      'argument-not-used-here',
      'horizon 和 status 只用于打算；没有记下。',
      `记打算就用 kind="intention"；记成 ${String(kind)} 就去掉这两个参数。`,
    );
  if (kind === 'temperament' && ref === undefined)
    return formatLocalError(
      'missing-argument',
      '改写性情要用 ref_id 说明是哪一方面。',
      '各方面的名字见简报【我】一栏。',
    );
  const outcome = await memory.remember(
    kind === 'intention'
      ? {
          intention: text,
          text,
          intentionId: ref,
          horizon: horizon ?? (ref === undefined ? 'short' : undefined),
          status,
          cueTime: when,
          cueOpportunity: about,
        }
      : kind === 'temperament'
        ? { temperament: { dimension: ref, wording: text } }
        : {
            text,
            about,
            when,
            supersedes: ref,
            ...(kind === 'guess' ? { stance: 'guess' } : {}),
            ...(kind === 'turning_point' ? { turningPoint: true } : {}),
          },
    connection,
    invoke,
  );
  return { ...outcome, ...formatLocalReceipt('remember_note', outcome) };
}

function giveFeedback(
  raw: Readonly<Record<string, unknown>>,
  session: ResidentFeedbackSession | undefined,
): ResidentAgentToolOutcome {
  const read = readToolArguments(RESIDENT_FEEDBACK_TOOL, raw);
  if (!read.ok) return refusedArguments(read.err);
  const saved = session?.record({ target: 'general', ...read.args } as FeedbackInput);
  return {
    ok: true,
    content:
      saved?.recorded === false
        ? '这次醒来的反馈已经够多了，这条没有再记。'
        : '反馈记下了，继续过你的日子。',
  };
}
