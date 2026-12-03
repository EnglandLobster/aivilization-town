import type { OpenAiCompatibleFetch } from './openAiCompatibleProvider';
import type { RequestLimiter } from './requestLimiter';

/**
 * A provider-agnostic client for OpenAI-compatible `/chat/completions` with function tools: one
 * request per call, no streaming, no conversation state. Callers own the tool loop. Transient
 * failures (network errors, timeouts, HTTP 408/429/5xx, unreadable bodies) are retried with
 * jittered exponential backoff, or after the delay the provider states; a provider's
 * `x-should-retry` overrides the status. Anything else fails at once. An answer that the request
 * is larger than the model's context is marked (`contextOverflow`) and not retried. The API key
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
  readonly model: string;
  readonly messages: readonly ChatMessage[];
  readonly tools: readonly ChatTool[];
  readonly toolChoice?: 'auto' | 'none';
  readonly signal?: AbortSignal;
  /**
   * A stable ID of the conversation this request continues. Sent in the client's session header
   * when one is configured: some gateways route and cache by it, and some refuse a request
   * without it.
   */
  readonly sessionId?: string;
};
export type ChatCompletionUsage = {
  readonly promptTokens: number;
  /** Prompt tokens the provider served from its prefix cache (0 when it does not report them). */
  readonly cachedPromptTokens: number;
  readonly completionTokens: number;
};
export type ChatCompletionResult = {
  readonly model: string;
  readonly message: ChatAssistantMessage;
  readonly finishReason: string;
  readonly usage?: ChatCompletionUsage;
  /** Requests made, including retries. */
  readonly attempts: number;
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
  /** Total requests per completion, including the first (default 3). */
  readonly maxAttempts?: number;
  /**
   * First retry delay; doubles per retry (default 1000 ms). Each delay is drawn between half and
   * all of it, so many clients failing together do not retry together.
   */
  readonly retryBaseMs?: number;
  /** Per-request timeout; the caller's signal still applies (default: none). */
  readonly timeoutMs?: number;
  /** Header that carries a request's `sessionId`, e.g. `x-opencode-session` (default: none). */
  readonly sessionHeader?: string;
  /** Uniform in [0, 1) for retry jitter (default `Math.random`; tests inject it). */
  readonly random?: () => number;
  /** Waits between attempts, rejecting when `signal` aborts (default: a timer; tests inject it). */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /**
   * Limits requests per minute and in flight across every caller of this client (default: no
   * limit). Each attempt, a retry included, waits for its turn; the per-request timeout starts
   * once it has one.
   */
  readonly limiter?: RequestLimiter;
};
/** Longest wait between two attempts, whatever the provider asks. */
const MAX_RETRY_DELAY_MS = 60_000;
export class ChatCompletionError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
    readonly attempts = 1,
    /**
     * The provider answered that the request is larger than the model's context window or its
     * request-size limit. Never retryable: the same request cannot succeed, a shorter one can.
     */
    readonly contextOverflow = false,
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
  const maxAttempts = config.maxAttempts ?? 3;
  const retryBaseMs = config.retryBaseMs ?? 1000;
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20)
    throw new Error('maxAttempts must be an integer in [1, 20]');
  if (config.apiKey !== undefined && !config.apiKey.trim()) throw new Error('apiKey is empty');
  const fetchImplementation = config.fetch ?? fetch;
  const random = config.random ?? Math.random;
  const sleep = config.sleep ?? delay;
  const redact = (text: string) =>
    config.apiKey ? text.replaceAll(config.apiKey, '[REDACTED]') : text;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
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
      const body = JSON.stringify(requestBody(request));
      for (let attempt = 1; ; attempt++) {
        request.signal?.throwIfAborted();
        let failure: ChatCompletionError;
        let retryAfterMs: number | undefined;
        let release: (() => void) | undefined;
        try {
          release = await config.limiter?.acquire(request.signal);
          const signals = [
            ...(request.signal ? [request.signal] : []),
            ...(config.timeoutMs === undefined ? [] : [AbortSignal.timeout(config.timeoutMs)]),
          ];
          const response = await fetchImplementation(url, {
            method: 'POST',
            headers:
              sessionHeader === undefined || request.sessionId === undefined
                ? headers
                : { ...headers, [sessionHeader]: request.sessionId },
            body,
            ...(signals.length === 0 ? {} : { signal: AbortSignal.any(signals) }),
          });
          if (response.ok) {
            const text = await response.text();
            try {
              return {
                ...parseResponse(JSON.parse(text) as unknown, request.model),
                attempts: attempt,
              };
            } catch (error) {
              failure = new ChatCompletionError(
                `unreadable chat completion: ${error instanceof Error ? error.message : 'invalid'}`,
                true,
                response.status,
              );
            }
          } else {
            const answer = await response.text().catch(() => '');
            const text = redact(answer.slice(0, 500));
            const status = response.status;
            const overflow = isContextOverflowAnswer(status, answer.slice(0, 4000));
            failure = new ChatCompletionError(
              `chat completion failed with HTTP ${status}${text ? `: ${text}` : ''}`,
              !overflow && retryableAnswer(status, response.headers),
              status,
              1,
              overflow,
            );
            retryAfterMs = statedRetryDelayMs(response.headers);
          }
        } catch (error) {
          // The caller's own abort ends the request; it is not a provider failure to retry.
          if (request.signal?.aborted) throw error;
          failure = new ChatCompletionError(
            `chat completion request failed: ${redact(error instanceof Error ? error.message : String(error))}`,
            true,
          );
        } finally {
          release?.();
        }
        if (!failure.retryable || attempt >= maxAttempts)
          throw new ChatCompletionError(
            failure.message,
            failure.retryable,
            failure.status,
            attempt,
            failure.contextOverflow,
          );
        // Jitter spreads clients that failed together: the backoff is drawn from its upper half;
        // a delay the provider stated is kept as the earliest time and stretched by up to 25%.
        const wait =
          retryAfterMs === undefined
            ? retryBaseMs * 2 ** (attempt - 1) * (0.5 + 0.5 * random())
            : retryAfterMs * (1 + 0.25 * random());
        await sleep(Math.min(wait, MAX_RETRY_DELAY_MS), request.signal);
      }
    },
  };
}

/**
 * Whether a failed HTTP answer is worth another attempt: 408, 429 and 5xx, unless the provider's
 * `x-should-retry` says otherwise (`true` retries any status, `false` none), as the OpenAI and
 * Anthropic SDKs do (rule taken from pi-ai's `utils/provider-retry.js`, MIT).
 */
function retryableAnswer(status: number, headers: Headers): boolean {
  const shouldRetry = headers.get('x-should-retry')?.trim().toLowerCase();
  if (shouldRetry === 'true') return true;
  if (shouldRetry === 'false') return false;
  return status === 408 || status === 429 || status >= 500;
}
/** The delay the provider asks for: `retry-after-ms` (milliseconds), else `retry-after` (seconds). */
function statedRetryDelayMs(headers: Headers): number | undefined {
  const parse = (name: string) => {
    const value = headers.get(name)?.trim();
    const number = value ? Number(value) : NaN;
    return Number.isFinite(number) && number >= 0 ? number : undefined;
  };
  const ms = parse('retry-after-ms');
  if (ms !== undefined) return ms;
  const seconds = parse('retry-after');
  return seconds === undefined ? undefined : seconds * 1000;
}

function requestBody(request: ChatCompletionRequest) {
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
          tool_choice: request.toolChoice ?? 'auto',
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

function parseResponse(value: unknown, requestedModel: string) {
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
  return {
    model: typeof response.model === 'string' && response.model ? response.model : requestedModel,
    message: {
      role: 'assistant' as const,
      content: typeof message.content === 'string' ? message.content : null,
      ...(toolCalls.length === 0 ? {} : { toolCalls }),
      ...(typeof message.reasoning_content === 'string'
        ? { reasoningContent: message.reasoning_content }
        : {}),
    },
    finishReason: typeof choice.finish_reason === 'string' ? choice.finish_reason : 'unknown',
    ...(usage === undefined
      ? {}
      : {
          usage: {
            promptTokens: count(usage.prompt_tokens),
            // OpenAI reports prompt_tokens_details.cached_tokens; DeepSeek prompt_cache_hit_tokens.
            cachedPromptTokens: count(details.cached_tokens ?? usage.prompt_cache_hit_tokens),
            completionTokens: count(usage.completion_tokens),
          },
        }),
  };
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    };
    const abort = () => {
      done();
      reject(signal?.reason instanceof Error ? signal.reason : new Error('aborted'));
    };
    const timer = setTimeout(() => {
      done();
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
  });
}
