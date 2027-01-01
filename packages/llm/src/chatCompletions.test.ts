import { describe, expect, test } from 'vitest';
import {
  ChatCompletionError,
  createChatCompletionClient,
  type ChatCompletionRequest,
} from './chatCompletions';
import { createModelGateway, type ModelGateway } from './modelGateway';

type Call = { url: string; init: RequestInit };
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
const reply = (message: Record<string, unknown>, usage?: Record<string, unknown>) =>
  json({
    model: 'served-model',
    choices: [{ finish_reason: 'stop', message }],
    ...(usage ? { usage } : {}),
  });
const request: ChatCompletionRequest = {
  model: 'm',
  messages: [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'hi' },
    {
      role: 'assistant',
      content: null,
      toolCalls: [{ id: 'c1', name: 'town', arguments: '{"command":"help"}' }],
      reasoningContent: 'r',
    },
    { role: 'tool', toolCallId: 'c1', content: 'out' },
  ],
  tools: [{ name: 'town', description: 'd', parameters: { type: 'object' } }],
};
function client(responses: (() => Response | Promise<Response>)[], options = {}) {
  const calls: Call[] = [];
  const instance = createChatCompletionClient({
    endpoint: 'https://llm.example.test/v1',
    apiKey: 'secret-key',
    fetch: (url, init) => {
      calls.push({ url: url instanceof Request ? url.url : url.toString(), init: init! });
      const next = responses.shift();
      if (next === undefined) throw new Error('no scripted response');
      return Promise.resolve(next());
    },
    ...options,
  });
  return { instance, calls };
}

describe('chat completions client', () => {
  test('posts OpenAI tool-calling wire format and parses tool calls and cache usage', async () => {
    const { instance, calls } = client([
      () =>
        reply(
          {
            content: null,
            tool_calls: [
              { id: 'a', type: 'function', function: { name: 'town', arguments: '{"x":1}' } },
              { type: 'function', function: { name: 'town', arguments: { command: 'help' } } },
            ],
          },
          {
            prompt_tokens: 100,
            completion_tokens: 7,
            prompt_tokens_details: { cached_tokens: 64 },
          },
        ),
    ]);
    const result = await instance.complete(request);
    expect(calls[0]!.url).toBe('https://llm.example.test/v1/chat/completions');
    expect(calls[0]!.init.headers).toEqual({
      'content-type': 'application/json',
      'user-agent': 'aivilization-town',
      authorization: 'Bearer secret-key',
    });
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      model: 'm',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'c1',
              type: 'function',
              function: { name: 'town', arguments: '{"command":"help"}' },
            },
          ],
          reasoning_content: 'r',
        },
        { role: 'tool', tool_call_id: 'c1', content: 'out' },
      ],
      tools: [
        {
          type: 'function',
          function: { name: 'town', description: 'd', parameters: { type: 'object' } },
        },
      ],
      tool_choice: 'auto',
    });
    expect(result).toEqual({
      model: 'served-model',
      message: {
        role: 'assistant',
        content: null,
        toolCalls: [
          { id: 'a', name: 'town', arguments: '{"x":1}' },
          { id: 'call_1', name: 'town', arguments: '{"command":"help"}' },
        ],
      },
      finishReason: 'stop',
      usage: { promptTokens: 100, cachedPromptTokens: 64, completionTokens: 7 },
    });
  });

  test('a failure that may pass is marked so, with the wait the provider states; it is sent once and the key stays out of it', async () => {
    const inAMinute = new Date(Date.now() + 60_000).toUTCString();
    for (const [answer, told] of [
      [() => json({}, 429, { 'retry-after-ms': '250', 'retry-after': '9' }), [true, 429, 250]],
      [() => json({}, 503, { 'retry-after': '2' }), [true, 503, 2000]],
      [() => json({}, 500, { 'retry-after': 'soon' }), [true, 500, undefined]],
      [() => new Response('<html>gateway</html>'), [true, 200, undefined]],
      [() => Promise.reject(new TypeError('no way to secret-key')), [true, undefined, undefined]],
      [() => json({ error: 'bad key secret-key' }, 401), [false, 401, undefined]],
    ] as const) {
      const { instance, calls } = client([answer, () => reply({ content: 'never' })]);
      const error = await instance.complete(request).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ChatCompletionError);
      const { retryable, status, retryAfterMs, message } = error as ChatCompletionError;
      expect([retryable, status, retryAfterMs]).toEqual(told);
      expect(message).not.toContain('secret-key');
      expect(calls).toHaveLength(1);
    }
    const { instance } = client([() => json({}, 429, { 'retry-after': inAMinute })]);
    const { retryAfterMs } = (await instance
      .complete(request)
      .catch((e: unknown) => e)) as ChatCompletionError;
    expect(retryAfterMs).toBeGreaterThan(55_000);
    expect(retryAfterMs).toBeLessThanOrEqual(60_000);
  });

  test('an answer that the request exceeds the context is marked, and never as one that may pass', async () => {
    const answers: [number, string, boolean][] = [
      // DeepSeek / OpenAI
      [
        400,
        '{"error":{"message":"This model\'s maximum context length is 131072 tokens. However, you requested 140000 tokens. Please reduce the length of the messages."}}',
        true,
      ],
      [400, '{"error":{"code":"context_length_exceeded"}}', true],
      [400, 'Range of input length should be [1, 98304]', true], // DashScope
      [400, 'invalid params, context window exceeds limit', true], // MiniMax
      [400, 'Your request exceeded model token limit: 262144', true], // Kimi
      [400, '{"code":"1261","message":"Prompt exceeds max length"}', true], // z.ai
      [413, '', true],
      [500, "Input length (265330) exceeds model's maximum context length (262144).", true],
      [429, 'too many tokens per minute', false],
      [400, 'Rate limit reached: too many tokens', false],
      [400, '{"error":"missing session header"}', false],
      [401, '{"error":"no such key"}', false],
      // A quota, a plan's limit or a concurrency limit is not the size of this request.
      [403, 'Monthly token limit exceeded', false],
      [400, 'You exceeded your current quota: too many tokens', false],
      [400, 'Request exceeds the limit of 4 concurrent requests', false],
    ];
    for (const [status, body, overflow] of answers) {
      const { instance } = client([() => new Response(body, { status })]);
      const error = await instance.complete(request).catch((e: unknown) => e);
      expect(error, `${status} ${body}`).toMatchObject({
        contextOverflow: overflow,
        status,
        retryable: status === 429,
      });
    }
  });

  test('an abort right after a gateway slot is acquired sends nothing and returns the slot', async () => {
    const controller = new AbortController();
    const real = createModelGateway({ maxConcurrent: 1 });
    const gateway: ModelGateway = {
      ...real,
      acquire: async (admission, signal) => {
        const lease = await real.acquire(admission, signal);
        controller.abort('run-stopped');
        return lease;
      },
    };
    let calls = 0;
    const instance = createChatCompletionClient({
      endpoint: 'https://llm.example.test/v1',
      gateway,
      fetch: () => {
        calls++;
        return Promise.resolve(reply({ content: 'late' }));
      },
    });
    await expect(instance.complete({ ...request, signal: controller.signal })).rejects.toBe(
      'run-stopped',
    );
    expect(calls).toBe(0);
    expect(real.snapshot().inFlight).toBe(0);
  });

  test('a per-request timeout may pass', async () => {
    const { instance } = client([], {
      timeoutMs: 10,
      fetch: (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) =>
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason as Error)),
        ),
    });
    await expect(instance.complete(request)).rejects.toMatchObject({ retryable: true });
  });
});

test('request measurement counts transport extras and distinguishes absent cache usage from a real zero', async () => {
  const { instance, calls } = client(
    [
      () => reply({ content: '好' }, { prompt_tokens: 42 }),
      () =>
        reply(
          { content: '好' },
          { prompt_tokens: 42, prompt_tokens_details: { cached_tokens: 0 } },
        ),
    ],
    { extraBody: { temperature: 0.5 } },
  );
  for (const cacheReported of [false, true]) {
    const result = await instance.complete({ ...request, measureRequest: true });
    const body = calls.at(-1)!.init.body as string;
    expect(body).not.toContain('measureRequest');
    expect(result.measurement).toEqual({ serializedChars: body.length, cacheReported });
  }
});
