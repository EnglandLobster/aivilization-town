import { createHash } from 'node:crypto';
import { chatCompletionRequestBody, type ChatMessage, type ChatTool } from '@aivilization/llm';
import { estimateTokens } from './brainInput/tokens';
import { estimateRequestTokens, messageTokens } from './softCompaction';
/** Resident request-level measurement (written to the trace under the split policy). */
export const REQUEST_CLASSES = ['first', 'continuation', 'compaction-rebuild'] as const;
export type RequestClass = (typeof REQUEST_CLASSES)[number];
export type BriefingColumnLength = {
  readonly tokens: number;
  readonly chars: number;
};
export type RequestMeasurement = {
  readonly index: number;
  readonly class: RequestClass;
  readonly ok: boolean;
  readonly error?: string;
  readonly contextOverflow: boolean;
  readonly status?: number;
  /** Actual provider prompt tokens; null when the provider gave no usage (failed attempts). */
  readonly actualPromptTokens: number | null;
  readonly cachedPromptTokens: number | null;
  readonly completionTokens: number | null;
  /** Estimated tokens of the serialized request (messages + tool table). */
  readonly estimatedTokens: number;
  readonly serializedChars: number;
  /** actualPromptTokens - estimatedTokens; null when actual is unknown. */
  readonly errorTokens: number | null;
  readonly errorRatio: number | null;
  readonly systemSha256: string;
  readonly toolsSha256: string;
  readonly sharedPrefixSha256: string;
  /** Total estimated tokens/chars of all non-system (dialogue) messages in the request. */
  readonly conversationTokens: number;
  readonly conversationChars: number;
  /**
   * The wake's dynamic briefing message:
   * its estimated tokens/chars and position in `sent`. Zero/null when the request carries no
   * briefing message (for example a bare closing prompt).
   */
  readonly dynamicTokens: number;
  readonly dynamicChars: number;
  readonly dynamicMessageIndex: number | null;
  /** Four briefing columns parsed from that dynamic message. */
  readonly columns: {
    readonly facts: BriefingColumnLength;
    readonly self: BriefingColumnLength;
    readonly spontaneous: BriefingColumnLength;
    readonly scene: BriefingColumnLength;
  };
  readonly briefingTokens: number;
  readonly messageCount: number;
  readonly toolCount: number;
  readonly elapsedMs: number;
  readonly providerAttempts?: number;
};

type BriefingColumnKey = 'facts' | 'self' | 'spontaneous' | 'scene';
const BRIEFING_HEADINGS: Readonly<Record<string, BriefingColumnKey>> = {
  // New four-column headings (lane A).
  此刻有关的事实: 'facts',
  我: 'self',
  脑子里闪过: 'spontaneous',
  眼前的人和事: 'scene',
  // Legacy headings mapped onto the same four columns while both formats coexist.
  此刻: 'facts',
  此刻感知: 'facts',
  此刻的你: 'facts',
  我的利害账: 'facts',
  有约要履行: 'facts',
  '身份、工作或家里的变化': 'facts',
  我是谁: 'self',
  上次停在: 'self',
  上次醒来时你留给自己的交接: 'self',
  今天记下的: 'self',
  我的笔记本: 'self',
  此刻想起: 'spontaneous',
  想起旧事: 'spontaneous',
  为什么醒: 'scene',
  此处可做: 'scene',
  待你回应: 'scene',
  此刻说明: 'scene',
  听到的话: 'scene',
  身边所见: 'scene',
  和你利害相关的新事: 'scene',
  未读私信: 'scene',
  路牌: 'scene',
  见到某人: 'scene',
  人生脉络: 'scene',
  到了某地: 'scene',
  心事到点: 'scene',
  我的记忆: 'scene',
  记忆: 'scene',
  近来经历: 'scene',
  你不在本对话时活的经历: 'scene',
  这次牵涉的人: 'scene',
};
function briefingColumnsOf(text: string) {
  const blank = () => ({ tokens: 0, chars: 0 });
  const columns = { facts: blank(), self: blank(), spontaneous: blank(), scene: blank() };
  // Measure only the designated wake message. Include separators up to the next heading.
  const headings = [...text.matchAll(/^【([^】\n]+)】/gmu)];
  headings.forEach((match, i) => {
    const key = BRIEFING_HEADINGS[match[1]!];
    if (!key || !Object.hasOwn(columns, key)) return;
    const section = text.slice(match.index, headings[i + 1]?.index);
    columns[key].chars += section.length;
    columns[key].tokens += estimateTokens(section);
  });
  return columns;
}
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export function measureRequest(input: {
  readonly model: string;
  readonly briefingIndex: number;
  readonly index: number;
  readonly requestClass: RequestClass;
  readonly serializedChars?: number | undefined;
  readonly sent: readonly ChatMessage[];
  readonly offered: readonly ChatTool[];
  readonly ok: boolean;
  readonly error?: string | undefined;
  readonly contextOverflow?: boolean | undefined;
  readonly status?: number | undefined;
  readonly actualPromptTokens?: number | undefined;
  readonly cachedPromptTokens?: number | undefined;
  readonly completionTokens?: number | undefined;
  readonly providerAttempts?: number | undefined;
  readonly elapsedMs: number;
}): RequestMeasurement {
  const { sent, offered } = input;
  const systemMessage =
    sent[0]?.role === 'system' && typeof sent[0].content === 'string' ? sent[0].content : '';
  const wire = chatCompletionRequestBody({ model: input.model, messages: sent, tools: offered });
  const toolsJson = JSON.stringify(wire.tools ?? []);
  const dynamicMessages = sent.filter((message) => message.role !== 'system');
  const conversationTokens = dynamicMessages.reduce(
    (sum, message) => sum + messageTokens(message),
    0,
  );
  const conversationChars = JSON.stringify(wire.messages.filter((m) => m.role !== 'system')).length;
  const estimatedTokens = estimateRequestTokens(sent, offered);
  const briefing = sent[input.briefingIndex];
  const dynamic = briefing?.role === 'user' ? briefing.content : '';
  const columns = briefingColumnsOf(dynamic);
  const briefingTokens =
    columns.facts.tokens + columns.self.tokens + columns.spontaneous.tokens + columns.scene.tokens;
  const actualPromptTokens =
    input.ok && input.actualPromptTokens !== undefined && input.actualPromptTokens > 0
      ? input.actualPromptTokens
      : null;
  return {
    index: input.index,
    class: input.requestClass,
    ok: input.ok,
    ...(input.error === undefined ? {} : { error: input.error }),
    contextOverflow: input.contextOverflow === true,
    ...(input.status === undefined ? {} : { status: input.status }),
    actualPromptTokens,
    cachedPromptTokens:
      input.ok && input.cachedPromptTokens !== undefined ? input.cachedPromptTokens : null,
    completionTokens:
      input.ok && input.completionTokens !== undefined ? input.completionTokens : null,
    estimatedTokens,
    serializedChars: input.serializedChars ?? JSON.stringify(wire).length,
    errorTokens: actualPromptTokens === null ? null : actualPromptTokens - estimatedTokens,
    errorRatio:
      actualPromptTokens === null || estimatedTokens <= 0
        ? null
        : (actualPromptTokens - estimatedTokens) / estimatedTokens,
    systemSha256: sha256(systemMessage),
    toolsSha256: sha256(toolsJson),
    sharedPrefixSha256: sha256(JSON.stringify({ system: systemMessage, tools: wire.tools })),
    conversationTokens,
    conversationChars,
    dynamicTokens: estimateTokens(dynamic),
    dynamicChars: dynamic.length,
    dynamicMessageIndex: input.briefingIndex,
    columns,
    briefingTokens,
    messageCount: sent.length,
    toolCount: offered.length,
    elapsedMs: input.elapsedMs,
    ...(input.providerAttempts === undefined ? {} : { providerAttempts: input.providerAttempts }),
  };
}
