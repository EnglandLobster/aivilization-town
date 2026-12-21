import type { OpenToolRequest } from '@aivilization/agent-runtime';
import type { ChatTool } from '@aivilization/llm';
import { townRequest, type TownConnection } from './townConnection';
import {
  AI_NATIVE_DEBUG_LOCAL_TOOLS,
  AI_NATIVE_DEBUG_TOOL_NAMES,
  AI_NATIVE_LOCAL_TOOLS,
  AI_NATIVE_MUTATING_TOOLS,
  AI_NATIVE_RESIDENT_TOOLS,
  AI_NATIVE_RESIDENT_TOOLS_DEBUG,
  AI_NATIVE_SUBMIT_FEEDBACK_TOOL_NAME,
  AI_NATIVE_TOOL_NAMES,
  AI_NATIVE_WORKER_TOOLS,
  executeAiNativeTool,
} from './residentAgentToolsAiNative';
import { formatLocalError } from './residentAgentReceipt';
import type { ResidentFeedbackSession } from './residentFeedback';
import type { ResidentMemorySession } from './memory/memorySession';

export {
  AI_NATIVE_DEBUG_LOCAL_TOOLS,
  AI_NATIVE_DEBUG_TOOL_NAMES,
  AI_NATIVE_LOCAL_TOOLS,
  AI_NATIVE_MUTATING_TOOLS,
  AI_NATIVE_RESIDENT_TOOLS,
  AI_NATIVE_RESIDENT_TOOLS_DEBUG,
  AI_NATIVE_SUBMIT_FEEDBACK_TOOL_NAME,
  AI_NATIVE_TOOL_NAMES,
  AI_NATIVE_WORKER_TOOLS,
};

/** Posts one capability call to the town as the connection's resident. */
export type ResidentAgentInvoke = (
  request: OpenToolRequest,
  connection: TownConnection,
) => Promise<unknown>;
export const invokeTown: ResidentAgentInvoke = (request, connection) =>
  townRequest(connection, '/invoke', request);

export type ResidentAgentToolOutcome = {
  /** The capability that reached the town, if any (a refused name or argument never does). */
  readonly capability?: string;
  /** The mechanism operation a call ran. */
  readonly operation?: string;
  readonly arguments?: Readonly<Record<string, unknown>>;
  /** The town answered ok, or help was given. */
  readonly ok: boolean;
  /** What the model sees (before the driver's size cap): plain text or compact TSV. */
  readonly content: string;
};

/**
 * The single resident tool table: 26 `snake_case` Coding-Agent-native tools
 * (+ optional debug `submit_feedback`).
 */
export const residentAgentToolsFor = (debugFeedback = false): readonly ChatTool[] =>
  debugFeedback ? AI_NATIVE_RESIDENT_TOOLS_DEBUG : AI_NATIVE_RESIDENT_TOOLS;

/**
 * Execute one resident tool call strictly through the single 26-tool `ai-native` harness.
 */
export async function executeResidentAgentTool(
  call: { readonly name: string; readonly arguments: string },
  connection: TownConnection,
  invoke: ResidentAgentInvoke = invokeTown,
  options: {
    readonly balanceOfPayments?: boolean;
    readonly seenLines?: readonly string[];
    readonly memory?: ResidentMemorySession;
    readonly debugFeedback?: boolean;
    readonly feedback?: ResidentFeedbackSession;
  } = {},
): Promise<ResidentAgentToolOutcome> {
  let rawArgs: Record<string, unknown> = {};
  if (call.arguments.trim() !== '') {
    try {
      const parsed: unknown = JSON.parse(call.arguments);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return formatLocalError(
          'invalid-arguments',
          `${call.name} 参数必须是 JSON 对象。`,
          '请传入符合工具 schema 的 JSON 对象。',
        );
      }
      rawArgs = parsed as Record<string, unknown>;
    } catch {
      return formatLocalError(
        'malformed-json',
        `${call.name} 参数不是合法 JSON。`,
        '请检查参数 JSON 格式后重试。',
      );
    }
  }
  return executeAiNativeTool(call.name, rawArgs, connection, invoke, options.memory, {
    ...(options.debugFeedback === undefined ? {} : { debugFeedback: options.debugFeedback }),
    ...(options.feedback === undefined ? {} : { feedback: options.feedback }),
  });
}
