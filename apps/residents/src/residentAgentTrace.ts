import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createFileOnce } from './durableFile';
import type { ChatMessage } from '@aivilization/llm';
import type { TownReferenceText } from './residentConversation';
import {
  RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE,
  RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE,
  RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE,
} from './residentAgentPrompt';
import { AI_NATIVE_RESIDENT_TOOLS } from './residentAgentTools';
import type { ToolTrace } from './residentAgentWake';

/**
 * The research trace of one wake (`agent/<id>/<turn>.json`), with the static system prompt, tools
 * and town reference stored once per version beside the residents' directories. Model text in a
 * trace establishes nothing; only committed events do. Every file is created whole or not at all
 * (`createFileOnce`): residents waking at once share the per-version files, and a reader never
 * sees half a trace.
 */

/** The town reference text, once per digest beside the residents' directories. */
export function storeTownReference(directory: string, reference: TownReferenceText) {
  const file = join(dirname(directory), `town-reference-${reference.digest.slice(0, 16)}.txt`);
  if (existsSync(file)) return;
  mkdirSync(dirname(directory), { recursive: true, mode: 0o700 });
  createFileOnce(file, reference.text);
}

/**
 * This wake's new messages with the full tool output; reasoning text is omitted. The system prompt
 * and the reference are stored once per version, so the trace names them.
 */
export function traceMessages(input: {
  readonly messages: readonly ChatMessage[];
  readonly startIndex: number;
  readonly tools: ReadonlyMap<number, ToolTrace>;
  /** The opening (and reference when one led it), when this wake opened a conversation. */
  readonly openedWith: { readonly reference?: TownReferenceText; readonly opening: string } | null;
  /** The static prompt version of this wake; defaults to the current AI-Native prompt. */
  readonly promptVersion?: string;
}) {
  return input.messages.slice(input.startIndex).map((message, offset) => {
    const index = input.startIndex + offset;
    if (index === 0)
      return {
        role: 'system',
        promptVersion: input.promptVersion ?? RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE,
      };
    if (index === 1 && input.openedWith !== null)
      return {
        role: 'user',
        ...(input.openedWith.reference === undefined
          ? {}
          : { townReference: input.openedWith.reference.digest }),
        content: input.openedWith.opening,
      };
    if (message.role === 'tool') {
      const trace = input.tools.get(index);
      return trace === undefined ? message : { role: 'tool', ...trace };
    }
    if (message.role !== 'assistant' || message.reasoningContent === undefined) return message;
    const { reasoningContent, ...rest } = message;
    return { ...rest, reasoningChars: reasoningContent.length };
  });
}

/** A static prompt and tools, stored once per digest beside the residents' directories. */
export type StaticPrompt = {
  readonly sha256: string;
  readonly system: string;
  readonly tools: readonly unknown[];
};
const CONTINUING_PROMPT: StaticPrompt = {
  sha256: RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE,
  system: RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE,
  tools: AI_NATIVE_RESIDENT_TOOLS,
};

export function writeResidentAgentTrace(
  directory: string,
  token: string,
  turnId: string,
  trace: Record<string, unknown>,
  prompt: StaticPrompt = CONTINUING_PROMPT,
) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // The static system prompt and tools are stored once per version beside the residents' directories.
  const promptFile = join(dirname(directory), `system-prompt-${prompt.sha256.slice(0, 16)}.txt`);
  if (!existsSync(promptFile)) createFileOnce(promptFile, prompt.system);
  const toolsFile = join(dirname(directory), `tools-${prompt.sha256.slice(0, 16)}.json`);
  if (!existsSync(toolsFile)) createFileOnce(toolsFile, JSON.stringify(prompt.tools));
  // The resident token is never placed in prompts; redact anyway in case a result echoes it.
  const text = JSON.stringify(trace, null, 2).replaceAll(token, '[REDACTED]');
  // A retried turn (the same turn handed back) keeps every attempt's trace.
  if (!createFileOnce(join(directory, `${turnId}.json`), text))
    createFileOnce(join(directory, `${turnId}-attempt-${randomUUID()}.json`), text);
}
