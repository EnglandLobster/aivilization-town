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
    retryBaseMs: 1,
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
      attempts: 1,
    });
  });

  test('retries 429, 5xx, network errors and unreadable bodies with jittered backoff, then succeeds', async () => {
    const waits: number[] = [];
    const draws = [0, 0.5, 0, 0.999];
    const { instance, calls } = client(
      [
        () => json({ error: 'slow down' }, 429, { 'retry-after': '0' }),
        () => json({ error: 'down' }, 503),
        () => {
          throw new TypeError('fetch failed');
        },
        () => new Response('<html>gateway</html>', { status: 200 }),
        () => reply({ content: 'ok' }),
      ],
      {
        maxAttempts: 5,
        retryBaseMs: 100,
        random: () => draws.shift()!,
        sleep: (ms: number) => {
          waits.push(ms);
          return Promise.resolve();
        },
      },
    );
    const result = await instance.complete(request);
    // A 429 with a stated delay is a full queue, waited out without using an attempt.
    expect(result.attempts).toBe(4);
    expect(result.message.content).toBe('ok');
    expect(calls).toHaveLength(5);
    // The stated 0 s; then 100, 200 and 400 ms backoff, each drawn from its upper half.
    expect(waits).toEqual([0, 75, 100, 399.8]);
  });

  test('retry-after-ms wins over retry-after; a stated delay is stretched, never shortened; 60 s at most', async () => {
    const waits: number[] = [];
    const { instance } = client(
      [
        () => json({}, 429, { 'retry-after-ms': '250', 'retry-after': '9' }),
        () => json({}, 503, { 'retry-after': '2' }),
        () => json({}, 503, { 'retry-after': '3600' }),
        () => json({}, 503, { 'retry-after': 'soon', 'retry-after-ms': '-1' }),
        () => reply({ content: 'ok' }),
      ],
      {
        maxAttempts: 5,
        retryBaseMs: 1000,
        random: () => 0.4,
        sleep: (ms: number) => {
          waits.push(ms);
          return Promise.resolve();
        },
      },
    );
    await instance.complete(request);
    // Stated delays are full queues and use no attempt; unreadable ones fall back to the backoff
    // of the first attempt (1 s × 0.7).
    expect(waits).toEqual([275, 2200, 60_000, 700]);
  });

  test('gives up after maxAttempts and does not retry client errors; never leaks the key', async () => {
    const exhausted = client([() => json({}, 500), () => json({}, 502)], { maxAttempts: 2 });
    const error = await exhausted.instance.complete(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ChatCompletionError);
    expect(error).toMatchObject({ retryable: true, status: 502, attempts: 2 });
    const unauthorized = client([
      () => json({ error: { message: 'bad key secret-key' } }, 401),
      () => reply({ content: 'never' }),
    ]);
    const refused = await unauthorized.instance.complete(request).catch((e: unknown) => e);
    expect(refused).toMatchObject({ retryable: false, status: 401, attempts: 1 });
    expect((refused as Error).message).not.toContain('secret-key');
    expect(unauthorized.calls).toHaveLength(1);
  });

  test('an answer that the request exceeds the context is marked and never retried', async () => {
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
      const answer = () => new Response(body, { status });
      const { instance, calls } = client([answer, answer], { maxAttempts: 2 });
      const error = await instance.complete(request).catch((e: unknown) => e);
      expect(error, `${status} ${body}`).toMatchObject({
        contextOverflow: overflow,
        status,
        retryable: !overflow && status === 429,
        attempts: !overflow && status === 429 ? 2 : 1,
      });
      expect(calls).toHaveLength(!overflow && status === 429 ? 2 : 1);
    }
  });

  test('the caller abort stops the request and any backoff without further attempts', async () => {
    const controller = new AbortController();
    const { instance, calls } = client([() => json({}, 503), () => reply({ content: 'late' })], {
      retryBaseMs: 10_000,
    });
    const pending = instance.complete({ ...request, signal: controller.signal });
    setTimeout(() => controller.abort(new Error('turn-timeout')), 20);
    await expect(pending).rejects.toThrow('turn-timeout');
    expect(calls).toHaveLength(1);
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

  test('an abort while waiting for a hedge sends no second request and releases the first slot', async () => {
    const controller = new AbortController();
    const real = createModelGateway({
      maxConcurrent: 2,
      hedge: { quantile: 0.5, minSamples: 2 },
    });
    for (let i = 0; i < 2; i++)
      (await real.acquire()).release({ latencyMs: 20, overloaded: false });
    const gateway: ModelGateway = {
      ...real,
      hedgeAfterMs: () => {
        controller.abort('run-stopped');
        return 1;
      },
    };
    let calls = 0;
    const instance = createChatCompletionClient({
      endpoint: 'https://llm.example.test/v1',
      gateway,
      fetch: (_url, init) => {
        calls++;
        if (calls === 1)
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => setTimeout(() => reject(new Error('aborted')), 5),
              { once: true },
            );
          });
        return Promise.resolve(reply({ content: 'hedged' }));
      },
    });
    await expect(instance.complete({ ...request, signal: controller.signal })).rejects.toBe(
      'run-stopped',
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls).toBe(1);
    expect(real.snapshot().inFlight).toBe(0);
  });

  test('a per-request timeout is a retryable failure', async () => {
    const hang = (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason as Error)),
      );
    let calls = 0;
    const instance = createChatCompletionClient({
      endpoint: 'https://llm.example.test/v1',
      timeoutMs: 10,
      maxAttempts: 2,
      retryBaseMs: 1,
      fetch: (url, init) => {
        calls++;
        return hang(url, init);
      },
    });
    await expect(instance.complete(request)).rejects.toMatchObject({
      retryable: true,
      attempts: 2,
    });
    expect(calls).toBe(2);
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
