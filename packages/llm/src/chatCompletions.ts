import type { OpenAiCompatibleFetch } from './openAiCompatibleProvider';
import type { ModelAdmission, ModelGateway } from './modelGateway';

/**
 * A provider-agnostic client for OpenAI-compatible `/chat/completions` with function tools: one
 * request per call, no streaming, no conversation state. Callers own the tool loop, and whether to
 * ask again: a failure that may pass (a network error, a timeout, HTTP 408/429/5xx, an unreadable
 * body) is marked `retryable`, with the delay the provider states. An answer that the request
 * is larger than the model's context is marked (`contextOverflow`) and is not. The API key
 * is sent only as a bearer header and is never part of an error message.
 */
export type ChatTool = {
  readonly name: string;
  readonly description: string;
  readonly parameters: Readonly<Record<string, unknown>>;
};
export type ChatToolCall = {
  readonly id: string;
  readonly name: string;
  readonly arguments: string;
};
export type ChatAssistantMessage = {
  readonly role: 'assistant';
  readonly content: string | null;
  readonly toolCalls?: readonly ChatToolCall[];
  /** Some providers (e.g. DeepSeek thinking mode) require this to be sent back within a tool loop. */
  readonly reasoningContent?: string;
};
export type ChatMessage =
  | { readonly role: 'system' | 'user'; readonly content: string }
  | ChatAssistantMessage
  | { readonly role: 'tool'; readonly toolCallId: string; readonly content: string };
export type ChatCompletionRequest = {
  /** Return transport measurements with the response. Never part of the wire request. */
  readonly measureRequest?: boolean;
  readonly model: string;
  readonly messages: readonly ChatMessage[];
  readonly tools: readonly ChatTool[];
  /**
   * Kept for callers that say it explicitly; `auto` is the only value. Never send `none`: the
   * engine clears the tools block on `none`, collapsing the shared prefix cache for the request.
   */
  readonly toolChoice?: 'auto';
  readonly signal?: AbortSignal;
  /**
   * A stable ID of the conversation this request continues. Sent in the client's session header
   * when one is configured: some gateways route and cache by it, and some refuse a request
   * without it.
   */
  readonly sessionId?: string;
  /** Its class and admission clock at the client's gateway (default: a scheduled request). */
  readonly admission?: ModelAdmission;
  /** Optional output-token cap (`max_tokens`); omitted from the body when unset. */
  readonly maxTokens?: number;
  /** Optional `parallel_tool_calls` flag; sent only when defined and `tools` is non-empty. */
  readonly parallelToolCalls?: boolean;
};
export type ChatCompletionUsage = {
  readonly promptTokens: number;
  /** Prompt tokens the provider served from its prefix cache (0 when it does not report them). */
  readonly cachedPromptTokens: number;
  readonly completionTokens: number;
};
export type ChatCompletionResult = {
  readonly measurement?: { readonly serializedChars: number; readonly cacheReported: boolean };
  readonly model: string;
  readonly message: ChatAssistantMessage;
  readonly finishReason: string;
  readonly usage?: ChatCompletionUsage;
};
export type ChatCompletionClient = {
  /** The exact URL requests are posted to (no credentials). */
  readonly url: string;
  complete(request: ChatCompletionRequest): Promise<ChatCompletionResult>;
};
export type ChatCompletionClientConfig = {
  /** A base URL such as `https://host/v1`, or the full `.../chat/completions` URL. */
  readonly endpoint: string;
  readonly apiKey?: string;
  readonly fetch?: OpenAiCompatibleFetch;
  /** Per-request timeout; the caller's signal still applies (default: none). */
  readonly timeoutMs?: number;
  /** Header that carries a request's `sessionId`, e.g. `x-opencode-session` (default: none). */
  readonly sessionHeader?: string;
  /**
   * Fields every request body carries besides the client's own, for a provider's options such as
   * `{"chat_template_kwargs": {"enable_thinking": false}}`. The client's fields win on a clash.
   */
  readonly extraBody?: Readonly<Record<string, unknown>>;
  /**
   * Default `max_tokens` for every request unless the request overrides it (positive integer).
   * Omitted from the wire body when unset.
   */
  readonly maxTokens?: number;
  /**
   * Default `parallel_tool_calls` for every tool-bearing request unless the request overrides it.
   * Omitted from the wire body when unset or when `request.tools` is empty.
   */
  readonly parallelToolCalls?: boolean;
  /**
   * The slot pool every caller of this client shares (default: none, nothing waits). A request
   * waits for a slot by its admission class; its timeout starts once it has one.
   */
  readonly gateway?: ModelGateway;
};
export class ChatCompletionError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
    /**
     * The provider answered that the request is larger than the model's context window or its
     * request-size limit. Never retryable: the same request cannot succeed, a shorter one can.
     */
    readonly contextOverflow = false,
    /** The delay the provider stated with this answer, where it stated one. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ChatCompletionError';
  }
}

/**
 * Provider answers meaning the request exceeds the model's context window or the provider's
 * request-size limit. Re-expressed from pi-ai's `utils/overflow.js` (@earendil-works/pi-ai 1.7.0,
 * MIT). OpenAI-compatible servers, DeepSeek among them, answer "This model's maximum context
 * length is N tokens ... Please reduce the length of the messages."
 */
const CONTEXT_OVERFLOW_PATTERNS: readonly RegExp[] = [
  /prompt (?:is )?too long/i, // Anthropic; z.ai
  /prompt exceeds max length/i, // z.ai (China endpoint)
  /(?<![a-z0-9_])request_too_large(?![a-z0-9_])/i, // Anthropic request-size code
  /input is too long for requested model/i, // Amazon Bedrock
  /exceeds the context window/i, // OpenAI
  /exceeds (?:the )?(?:model'?s )?maximum context length(?: of [\d,]+ tokens?|\s*\([\d,]+\))/i, // OpenAI-compatible proxies (LiteLLM)
  /context window exceeded/i, // LiteLLM
  /input token count.*exceeds the maximum/i, // Google Gemini
  /maximum prompt length is \d+/i, // xAI
  /reduce the length of the messages/i, // OpenAI, DeepSeek, Groq
  /maximum context length is \d+ tokens/i, // OpenAI, DeepSeek, OpenRouter
  /exceeds (?:the )?maximum allowed input length of [\d,]+ tokens?/i, // OpenRouter
  /input \(\d+ tokens\) is longer than the model'?s context length \(\d+ tokens\)/i, // Together AI
  /exceeds the limit of \d+/i, // GitHub Copilot
  /exceeds the available context size/i, // llama.cpp
  /greater than the context length/i, // LM Studio
  /context window exceeds limit/i, // MiniMax
  /exceeded model token limit/i, // Kimi (Moonshot)
  /too large for model with \d+ maximum context length/i, // Mistral
  /prompt has [\d,]+ tokens?, but the configured context size is [\d,]+ tokens?/i, // DS4
  /model_context_window_exceeded/i, // z.ai
  /prompt too long; exceeded (?:max )?context length/i, // Ollama
  /range of input length should be/i, // Alibaba DashScope (Qwen)
  /context[_ ]length[_ ]exceeded/i,
  /too many tokens/i,
  /token limit exceeded/i,
];
/**
 * Answers that match a pattern above but are about the request rate, a quota or a concurrency
 * limit, not the size of this request.
 */
const NOT_CONTEXT_OVERFLOW_PATTERNS: readonly RegExp[] = [
  /rate limit/i,
  /too many requests/i,
  /quota/i,
  /billing/i,
  /usage limit/i,
  /concurren/i,
  /per (?:minute|hour|day|week|month)/i,
  /(?:daily|weekly|monthly)/i,
];
/** Statuses about access, payment or the request rate: never an answer about size. */
const NOT_CONTEXT_OVERFLOW_STATUSES = [401, 402, 403, 429];

/**
 * Whether a failed HTTP answer says the request is too large: HTTP 413, or a known message. A
 * wrong yes costs a resident their conversation, so answers about access, payment, rate, quota
 * or concurrency are never one, whatever their wording.
 */
export function isContextOverflowAnswer(status: number, body: string): boolean {
  if (status === 413) return true;
  if (
    NOT_CONTEXT_OVERFLOW_STATUSES.includes(status) ||
    NOT_CONTEXT_OVERFLOW_PATTERNS.some((pattern) => pattern.test(body))
  )
    return false;
  return CONTEXT_OVERFLOW_PATTERNS.some((pattern) => pattern.test(body));
}

/**
 * Whether a completion stopped at the output-token limit (`length` on OpenAI-compatible servers,
 * `max_tokens` on gateways that pass Anthropic's reason through). Its text and tool calls may be
 * cut: a tool call's `arguments` is passed on as received, so it may be truncated JSON, and the
 * list of calls may be missing its last ones.
 */
export function endedAtOutputLimit(finishReason: string): boolean {
  return ['length', 'max_tokens', 'max_output_tokens'].includes(finishReason.toLowerCase());
}

export function chatCompletionsUrl(endpoint: string): string {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error('chat endpoint must be an absolute http(s) URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new Error('chat endpoint must be an absolute http(s) URL');
  if (url.username || url.password)
    throw new Error('chat endpoint must not contain credentials; pass the key separately');
  if (!url.pathname.endsWith('/chat/completions'))
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/chat/completions`;
  return url.toString();
}

export function createChatCompletionClient(
  config: ChatCompletionClientConfig,
): ChatCompletionClient {
  const url = chatCompletionsUrl(config.endpoint);
  assertPositiveSafeInteger(config.maxTokens, 'maxTokens');
  if (config.apiKey !== undefined && !config.apiKey.trim()) throw new Error('apiKey is empty');
  const fetchImplementation = config.fetch ?? fetch;
  const redact = (text: string) =>
    config.apiKey ? text.replaceAll(config.apiKey, '[REDACTED]') : text;
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    // Who is asking, said plainly to every server.
    'user-agent': 'aivilization-town',
  };
  if (config.apiKey !== undefined) headers.authorization = `Bearer ${config.apiKey}`;
  const sessionHeader = config.sessionHeader?.toLowerCase();
  if (
    sessionHeader !== undefined &&
    (!/^[a-z0-9-]+$/.test(sessionHeader) || sessionHeader in headers)
  )
    throw new Error('sessionHeader must be a header name other than the ones the client sets');
  return {
    url,
    complete: async (request) => {
      const effectiveRequest: ChatCompletionRequest = {
        ...request,
        ...(request.maxTokens === undefined && config.maxTokens !== undefined
          ? { maxTokens: config.maxTokens }
          : {}),
        ...(request.parallelToolCalls === undefined && config.parallelToolCalls !== undefined
          ? { parallelToolCalls: config.parallelToolCalls }
          : {}),
      };
      const body = JSON.stringify({
        ...config.extraBody,
        ...chatCompletionRequestBody(effectiveRequest),
      });
      const lease = await config.gateway?.acquire(request.admission, request.signal);
      try {
        // An abort that came as the slot was taken sends nothing.
        request.signal?.throwIfAborted();
        const signals = [
          ...(request.signal === undefined ? [] : [request.signal]),
          ...(config.timeoutMs === undefined ? [] : [AbortSignal.timeout(config.timeoutMs)]),
        ];
        let response: Response;
        let text: string;
        try {
          response = await fetchImplementation(url, {
            method: 'POST',
            headers:
              sessionHeader === undefined || request.sessionId === undefined
                ? headers
                : { ...headers, [sessionHeader]: request.sessionId },
            body,
            signal: AbortSignal.any(signals),
          });
          text = await response.text();
        } catch (error) {
          // The caller's own abort ends the request; it is not a provider failure.
          if (request.signal?.aborted) throw error;
          throw new ChatCompletionError(
            `chat completion request failed: ${redact(error instanceof Error ? error.message : String(error))}`,
            true,
          );
        }
        const { status } = response;
        if (!response.ok) {
          const overflow = isContextOverflowAnswer(status, text.slice(0, 4000));
          const said = redact(text.slice(0, 500));
          throw new ChatCompletionError(
            `chat completion failed with HTTP ${status}${said ? `: ${said}` : ''}`,
            !overflow && (status === 408 || status === 429 || status >= 500),
            status,
            overflow,
            statedRetryDelayMs(response.headers),
          );
        }
        try {
          return parseResponse(
            JSON.parse(text) as unknown,
            request.model,
            request.measureRequest ? body.length : undefined,
          );
        } catch (error) {
          throw new ChatCompletionError(
            `unreadable chat completion: ${error instanceof Error ? error.message : 'invalid'}`,
            true,
            status,
          );
        }
      } finally {
        lease?.release();
      }
    },
  };
}

/** The delay the provider asks for: `retry-after-ms`, else `retry-after` in seconds or as a date. */
function statedRetryDelayMs(headers: Headers): number | undefined {
  const ms = Number(headers.get('retry-after-ms') ?? NaN);
  if (ms > 0) return ms;
  const after = headers.get('retry-after');
  if (after === null) return undefined;
  const rest = Number.isFinite(Number(after))
    ? Number(after) * 1000
    : Date.parse(after) - Date.now();
  return rest > 0 ? rest : undefined;
}

function assertPositiveSafeInteger(value: number | undefined, name: string): void {
  if (value !== undefined && (!Number.isSafeInteger(value) || value < 1))
    throw new Error(`${name} must be a positive integer`);
}

export function chatCompletionRequestBody(request: ChatCompletionRequest) {
  assertPositiveSafeInteger(request.maxTokens, 'maxTokens');
  return {
    model: request.model,
    messages: request.messages.map((message) => {
      if (message.role === 'tool')
        return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
      if (message.role !== 'assistant') return { role: message.role, content: message.content };
      return {
        role: 'assistant',
        content: message.content,
        ...(message.toolCalls?.length
          ? {
              tool_calls: message.toolCalls.map((call) => ({
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: call.arguments },
              })),
            }
          : {}),
        ...(message.reasoningContent === undefined
          ? {}
          : { reasoning_content: message.reasoningContent }),
      };
    }),
    ...(request.maxTokens === undefined ? {} : { max_tokens: request.maxTokens }),
    ...(request.tools.length === 0
      ? {}
      : {
          tools: request.tools.map((tool) => ({
            type: 'function',
            function: {
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
            },
          })),
          // Always `auto`, even if an old caller passes the removed `none` through an untyped
          // boundary: `none` clears the tools block at the engine and breaks the shared prefix.
          tool_choice: 'auto',
          ...(request.parallelToolCalls === undefined
            ? {}
            : { parallel_tool_calls: request.parallelToolCalls }),
        }),
  };
}

const record = (value: unknown, name: string): Record<string, unknown> => {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${name} must be an object`);
  return value as Record<string, unknown>;
};
const count = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;

function parseResponse(value: unknown, requestedModel: string, serializedChars?: number) {
  const response = record(value, 'response');
  if (!Array.isArray(response.choices) || response.choices.length === 0)
    throw new Error('response has no choices');
  const choice = record(response.choices[0], 'choice');
  const message = record(choice.message, 'message');
  if (
    message.content !== null &&
    message.content !== undefined &&
    typeof message.content !== 'string'
  )
    throw new Error('message content must be a string');
  // DeepSeek, Qwen: `reasoning_content`; OpenRouter and those like it: `reasoning`.
  const reasoning = message.reasoning_content ?? message.reasoning;
  const toolCalls = (Array.isArray(message.tool_calls) ? message.tool_calls : []).map(
    (item: unknown, index): ChatToolCall => {
      const call = record(item, 'tool call');
      const fn = record(call.function, 'tool call function');
      if (typeof fn.name !== 'string') throw new Error('tool call name must be a string');
      return {
        id: typeof call.id === 'string' && call.id ? call.id : `call_${index}`,
        name: fn.name,
        // Some servers send parsed objects; the wire format is a JSON string. Not parsed here:
        // the caller parses it, and after a `length` finish it may be cut (`endedAtOutputLimit`).
        arguments:
          typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {}),
      };
    },
  );
  const usage =
    response.usage === null || typeof response.usage !== 'object'
      ? undefined
      : (response.usage as Record<string, unknown>);
  const details =
    usage?.prompt_tokens_details !== null && typeof usage?.prompt_tokens_details === 'object'
      ? (usage.prompt_tokens_details as Record<string, unknown>)
      : {};
  const cached = details.cached_tokens;
  return {
    ...(serializedChars === undefined
      ? {}
      : {
          measurement: {
            serializedChars,
            cacheReported: typeof cached === 'number' && Number.isFinite(cached) && cached >= 0,
          },
        }),
    model: typeof response.model === 'string' && response.model ? response.model : requestedModel,
    message: {
      role: 'assistant' as const,
      content: typeof message.content === 'string' ? message.content : null,
      ...(toolCalls.length === 0 ? {} : { toolCalls }),
      ...(typeof reasoning === 'string' ? { reasoningContent: reasoning } : {}),
    },
    finishReason: typeof choice.finish_reason === 'string' ? choice.finish_reason : 'unknown',
    ...(usage === undefined
      ? {}
      : {
          usage: {
            promptTokens: count(usage.prompt_tokens),
            cachedPromptTokens: count(cached),
            completionTokens: count(usage.completion_tokens),
          },
        }),
  };
}
