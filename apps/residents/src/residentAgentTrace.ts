import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ChatMessage } from '@aivilization/llm';
import type { TownReferenceText } from './residentConversation';
import {
  RESIDENT_AGENT_PROMPT_SHA256,
  RESIDENT_AGENT_PROMPT_VERSION,
  RESIDENT_AGENT_SYSTEM_PROMPT,
} from './residentAgentPrompt';
import { RESIDENT_AGENT_TOOLS } from './residentAgentTools';
import type { ToolTrace } from './residentAgentWake';

/**
 * The research trace of one wake (`agent/<id>/<turn>.json`), with the static system prompt, tools
 * and town reference stored once per version beside the residents' directories. Model text in a
 * trace establishes nothing; only committed events do.
 */

/** The town reference text, once per digest beside the residents' directories. */
export function storeTownReference(directory: string, reference: TownReferenceText) {
  const file = join(dirname(directory), `town-reference-${reference.digest.slice(0, 16)}.txt`);
  if (existsSync(file)) return;
  mkdirSync(dirname(directory), { recursive: true, mode: 0o700 });
  writeFileSync(file, reference.text, { mode: 0o600 });
}

/**
 * This wake's new messages with the full tool output; reasoning text is omitted. The system prompt
 * and the reference are stored once per version, so the trace names them.
 */
export function traceMessages(input: {
  readonly messages: readonly ChatMessage[];
  readonly startIndex: number;
  readonly tools: ReadonlyMap<number, ToolTrace>;
  /** The opening without the reference, when this wake opened a conversation with one. */
  readonly openedWith: { readonly reference: TownReferenceText; readonly opening: string } | null;
}) {
  return input.messages.slice(input.startIndex).map((message, offset) => {
    const index = input.startIndex + offset;
    if (index === 0) return { role: 'system', promptVersion: RESIDENT_AGENT_PROMPT_VERSION };
    if (index === 1 && input.openedWith !== null)
      return {
        role: 'user',
        townReference: input.openedWith.reference.digest,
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

export function writeResidentAgentTrace(
  directory: string,
  token: string,
  turnId: string,
  trace: Record<string, unknown>,
) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // The static system prompt and tools are stored once per version beside the residents' directories.
  const promptFile = join(
    dirname(directory),
    `system-prompt-${RESIDENT_AGENT_PROMPT_SHA256.slice(0, 16)}.txt`,
  );
  if (!existsSync(promptFile))
    writeFileSync(promptFile, RESIDENT_AGENT_SYSTEM_PROMPT, { mode: 0o600 });
  const toolsFile = join(
    dirname(directory),
    `tools-${RESIDENT_AGENT_PROMPT_SHA256.slice(0, 16)}.json`,
  );
  if (!existsSync(toolsFile))
    writeFileSync(toolsFile, JSON.stringify(RESIDENT_AGENT_TOOLS), { mode: 0o600 });
  const first = join(directory, `${turnId}.json`);
  const path = existsSync(first)
    ? join(directory, `${turnId}-attempt-${randomUUID()}.json`)
    : first;
  // The resident token is never placed in prompts; redact anyway in case a result echoes it.
  writeFileSync(path, JSON.stringify(trace, null, 2).replaceAll(token, '[REDACTED]'), {
    mode: 0o600,
  });
}
