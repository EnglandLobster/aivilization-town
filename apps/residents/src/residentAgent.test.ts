import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import {
  ChatCompletionError,
  createChatCompletionClient,
  type ChatAssistantMessage,
  type ChatCompletionClient,
  type ChatCompletionRequest,
  type ChatMessage,
} from '@aivilization/llm';
import { createOpenSocietyManifest, OpenSocietyRuntime } from '@aivilization/worker';
import { loadResidentCredentials } from './credentials';
import { residentCliContext } from './cliContext';
import {
  createResidentAgentDriver,
  loadResidentConversation,
  residentConversationPath,
  RESIDENT_AGENT_DRIVER_VERSION,
  type ResidentAgentDriverOptions,
  type TownReferenceText,
} from './residentAgent';
import {
  RESIDENT_AGENT_PROMPT_VERSION,
  RESIDENT_AGENT_SYSTEM_PROMPT,
  residentAgentUserMessage,
} from './residentAgentPrompt';
import { RESIDENT_AGENT_TOOLS } from './residentAgentTools';
import { startResidentServer } from './server';
import type { TownConnection } from './townConnection';

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const step of cleanup.reverse()) await step();
  cleanup.length = 0;
});
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'resident-agent-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const connection: TownConnection = {
  endpoint: 'http://127.0.0.1:1',
  token: 'resident-secret-token',
};
const context = (maxCallsPerTurn = 40, extra: Record<string, unknown> = {}) => ({
  identity: {
    id: 'r1',
    displayName: '市民1',
    background: '原始背景',
    provenance: 'initial-background',
  },
  wakeReason: 'free-activity',
  simulationTime: 1_000,
  revision: 1,
  budget: { maxCallsPerTurn, usedCalls: 0 },
  cognition: { items: [], total: 0 },
  memories: { items: [], total: 0 },
  ...extra,
});
let callCounter = 0;
const call = (name: string, args: unknown = {}) => ({
  id: `c${++callCounter}`,
  name,
  arguments: typeof args === 'string' ? args : JSON.stringify(args),
});
const say = (
  content: string | null,
  calls: ReturnType<typeof call>[] = [],
): ChatAssistantMessage => ({
  role: 'assistant',
  content,
  ...(calls.length ? { toolCalls: calls } : {}),
});
type Step = ChatAssistantMessage | Error | ((request: ChatCompletionRequest) => Promise<never>);
type Sent = { messages: ChatMessage[]; toolChoice: string | undefined; tools: unknown };
/** A provider that answers from a script and records what it was sent. */
function scripted(steps: Step[], promptTokens = 100) {
  const requests: Sent[] = [];
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: async (request) => {
      requests.push({
        messages: structuredClone([...request.messages]),
        toolChoice: request.toolChoice,
        tools: request.tools,
      });
      const step = steps.shift();
      if (step === undefined) throw new Error('script exhausted');
      if (step instanceof Error) throw step;
      if (typeof step === 'function') return step(request);
      return {
        model: 'fixture-model',
        message: step,
        finishReason: step.toolCalls ? 'tool_calls' : 'stop',
        usage: { promptTokens, cachedPromptTokens: 60, completionTokens: 10 },
        attempts: 1,
      };
    },
  };
  return { client, requests, steps };
}
const okResult = (data: unknown) => ({ ok: true, data, revision: 1, simulationTime: 1 });
/** The town's /invoke as a recorder. */
function town(answer: (request: OpenToolRequest) => unknown = () => okResult({ done: true })) {
  const runs: { request: OpenToolRequest; connection: TownConnection }[] = [];
  return {
    runs,
    invoke: (request: OpenToolRequest, used: TownConnection) => {
      runs.push({ request, connection: used });
      return Promise.resolve(answer(request));
    },
  };
}
function driverWith(
  steps: Step[],
  answer?: (request: OpenToolRequest) => unknown,
  extra: Partial<ResidentAgentDriverOptions> = {},
) {
  const directory = join(tempDir(), 'agent', 'r1');
  const provider = scripted(steps);
  const calls = town(answer);
  const driver = () =>
    createResidentAgentDriver({
      connection,
      client: provider.client,
      model: 'fixture-model',
      directory,
      invoke: calls.invoke,
      townReference: false,
      ...extra,
    });
  let turns = 0;
  const run = (
    signal = new AbortController().signal,
    maxCalls = 40,
    contextExtra: Record<string, unknown> = {},
  ) =>
    driver().run({
      actorId: 'r1',
      turnId: `turn-${++turns}`,
      context: context(maxCalls, contextExtra),
      signal,
      invoke: () => Promise.reject(new Error('the agent driver uses the town API, not invoke')),
    });
  const trace = (turn = 1) =>
    JSON.parse(readFileSync(join(directory, `turn-${turn}.json`), 'utf8')) as Record<
      string,
      unknown
    >;
  return { run, provider, calls, directory, trace };
}
const toolMessages = (messages: readonly ChatMessage[]) =>
  messages.filter((m): m is Extract<ChatMessage, { role: 'tool' }> => m.role === 'tool');
const toolErrors = (messages: readonly ChatMessage[]) =>
  toolMessages(messages).map(
    (m) => [m.toolCallId, (JSON.parse(m.content) as { error?: string }).error] as const,
  );
const last = (sent: Sent) => String(sent.messages.at(-1)?.content);
/** Every request begins with the exact serialized messages of the one before it. */
function prefixBreaks(requests: readonly Sent[]): number[] {
  const breaks: number[] = [];
  for (let i = 1; i < requests.length; i++) {
    const before = requests[i - 1]!.messages;
    const now = requests[i]!.messages.slice(0, before.length);
    if (JSON.stringify(now) !== JSON.stringify(before)) breaks.push(i);
  }
  return breaks;
}

test('a typed call runs as the resident through the town API; the compact result goes back; the final text is the handoff', async () => {
  const observe = call('city_observe', { view: 'self' });
  const t = driverWith([say('先看看自己', [observe]), say('我看过了自己的状态。')]);
  const result = await t.run();
  expect(result).toMatchObject({ status: 'completed', summary: '我看过了自己的状态。' });
  expect(result).not.toHaveProperty('sessionId');
  expect(result.usage).toEqual({
    completions: 2,
    promptTokens: 200,
    cachedPromptTokens: 120,
    completionTokens: 20,
    townCommands: 1,
  });
  // The capability and arguments reach the town; identity is the connection's credential.
  expect(t.calls.runs).toHaveLength(1);
  expect(t.calls.runs[0]!.connection).toBe(connection);
  expect(t.calls.runs[0]!.request).toMatchObject({
    name: 'world.observe',
    arguments: { view: 'self' },
  });
  expect(t.calls.runs[0]!.request.requestId).toMatch(/^[0-9a-f-]{36}$/);
  const [first, second] = t.provider.requests;
  // The opening: static system prompt, then identity + context, and the static tools.
  expect(first!.messages).toHaveLength(2);
  expect(first!.messages[0]).toEqual({ role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT });
  expect(first!.tools).toBe(RESIDENT_AGENT_TOOLS);
  const user = first!.messages[1]!.content;
  expect(user).toMatch(
    /^YOUR IDENTITY[^\n]*\n\{"id":"r1","displayName":"市民1","background":"原始背景"/,
  );
  expect(user).toContain('WHY YOU ARE AWAKE NOW: free-activity');
  expect(user).not.toContain(connection.token);
  // Compact JSON, not pretty-printed.
  expect(toolMessages(second!.messages)).toEqual([
    { role: 'tool', toolCallId: observe.id, content: JSON.stringify(okResult({ done: true })) },
  ]);
  const trace = t.trace();
  expect(trace).toMatchObject({
    driver: 'agent',
    driverVersion: RESIDENT_AGENT_DRIVER_VERSION,
    promptVersion: RESIDENT_AGENT_PROMPT_VERSION,
    model: 'fixture-model',
    endpointHost: 'llm.example.test',
    status: 'completed',
    end: 'reply',
    conversation: { id: 'conversation-turn-1', startIndex: 0, opened: 'first', kept: true },
  });
  expect(
    (trace.messages as { role: string; tool?: string }[]).find((m) => m.role === 'tool'),
  ).toMatchObject({ tool: 'city_observe', capability: 'world.observe', ok: true });
  expect(JSON.stringify(trace)).not.toContain(connection.token);
  expect(statSync(join(t.directory, 'turn-1.json')).mode & 0o777).toBe(0o600);
  for (const prefix of ['system-prompt-', 'tools-'])
    expect(readdirSync(join(t.directory, '..')).some((f) => f.startsWith(prefix))).toBe(true);
  // The conversation is kept, owner-only: exactly what the next request starts with.
  expect(statSync(residentConversationPath(t.directory)).mode & 0o777).toBe(0o600);
  expect(loadResidentConversation(t.directory)!.messages).toEqual([
    ...second!.messages,
    say('我看过了自己的状态。'),
  ]);
});

test('a successful schedule_wait ends the wake; its summary is the handoff, before any text in the same reply', async () => {
  const t = driverWith(
    [say(null, [call('schedule_wait', { until: 5000, summary: '等回信' }), call('memory_search')])],
    () => okResult({ status: 'waiting' }),
  );
  const result = await t.run();
  expect(result).toMatchObject({ status: 'completed', summary: '等回信' });
  // Nothing runs after the wait, and no further completion is requested.
  expect(t.calls.runs.map((r) => r.request.name)).toEqual(['schedule.wait']);
  expect(t.provider.requests).toHaveLength(1);
  expect(t.trace()).toMatchObject({ end: 'waiting' });
  // The unrun call is answered, so the conversation can continue.
  const kept = loadResidentConversation(t.directory)!.messages;
  expect(toolErrors(kept).at(-1)![1]).toBe('not-run-wake-ended');

  const withText = driverWith(
    [say('我去等邻居回信。', [call('schedule_wait', { until: 5000, summary: '等邻居回信' })])],
    () => okResult({ status: 'waiting' }),
  );
  expect((await withText.run()).summary).toBe('等邻居回信');
  // A refused wait does not end the wake.
  const refusedWait = driverWith(
    [say(null, [call('schedule_wait', { until: 1, summary: 'x' })]), say('没等成。')],
    () => ({ ok: false, error: 'wait-must-be-in-future' }),
  );
  expect(await refusedWait.run()).toMatchObject({ summary: '没等成。' });
  expect(refusedWait.provider.requests).toHaveLength(2);
});

test('budget exhaustion stops acting and asks once, without tools, for the handoff', async () => {
  const t = driverWith(
    [
      say(null, [call('city_observe', { view: 'self' }), call('memory_search')]),
      say('预算用完了，下次继续。'),
    ],
    () => ({ ok: false, error: 'turn-budget-exhausted' }),
  );
  const result = await t.run();
  expect(result).toMatchObject({ status: 'completed', summary: '预算用完了，下次继续。' });
  expect(t.calls.runs).toHaveLength(1);
  const closing = t.provider.requests[1]!;
  expect(closing.toolChoice).toBe('none');
  expect(toolErrors(closing.messages).map(([, error]) => error)).toEqual([
    'turn-budget-exhausted',
    'not-run-wake-ended',
  ]);
  expect(closing.messages.at(-1)).toMatchObject({ role: 'user' });
  expect(last(closing)).toContain('budget-exhausted');
  expect(t.trace()).toMatchObject({ end: 'budget-exhausted' });
});

test('steps are capped at the policy maxCallsPerTurn, then one closing completion', async () => {
  const t = driverWith([
    say(null, [call('read_guide')]),
    say(null, [call('read_guide')]),
    say(null, [call('read_guide')]), // closing: tool calls are answered as not run
  ]);
  const result = await t.run(undefined, 2);
  expect(t.provider.requests.map((r) => r.toolChoice)).toEqual([undefined, undefined, 'none']);
  expect(result).toMatchObject({ status: 'completed' });
  expect(t.trace()).toMatchObject({ end: 'step-limit' });
  expect(toolErrors(loadResidentConversation(t.directory)!.messages).at(-1)![1]).toBe(
    'not-run-wake-ended',
  );
});

test('parallel tool calls run sequentially in order and each gets its own result', async () => {
  const order: string[] = [];
  const calls = [
    call('city_observe', { view: 'self' }),
    call('memory_search'),
    call('messages_read', { id: 'm1' }),
  ];
  const t = driverWith([say(null, calls), say('完成')], (request) => {
    order.push(request.name);
    return okResult({ index: order.length });
  });
  await t.run();
  expect(order).toEqual(['world.observe', 'memory.search', 'messages.read']);
  const results = toolMessages(t.provider.requests[1]!.messages);
  expect(results.map((m) => m.toolCallId)).toEqual(calls.map((c) => c.id));
  expect(results.map((m) => (JSON.parse(m.content) as { data: unknown }).data)).toEqual([
    { index: 1 },
    { index: 2 },
    { index: 3 },
  ]);
});

test('a required list that may be empty can be left out, as the tool description and the town CLI allow', async () => {
  const t = driverWith([
    say(null, [call('cognition_update', { key: 'plan', kind: 'goal', statement: '先找份工。' })]),
    say('记下了。'),
  ]);
  expect((await t.run()).status).toBe('completed');
  expect(t.calls.runs.map((r) => r.request)).toMatchObject([
    {
      name: 'cognition.update',
      arguments: { key: 'plan', kind: 'goal', statement: '先找份工。', evidenceIds: [] },
    },
  ]);
});

test('unknown tools and bad arguments return readable errors; open_category returns schemas; call_tool runs one', async () => {
  const t = driverWith([
    say(null, [
      { id: 'bad-json', name: 'city_observe', arguments: '{"view": ' },
      { id: 'not-object', name: 'city_observe', arguments: '["self"]' },
      { id: 'unknown', name: 'bash', arguments: '{"command":"ls"}' },
      { id: 'missing', name: 'messages_send', arguments: '{"recipientId":"r2"}' },
      { id: 'extra', name: 'city_observe', arguments: '{"view":"self","actorId":"r2"}' },
      { id: 'call-unknown', name: 'call_tool', arguments: '{"name":"teleport","arguments":{}}' },
      { id: 'open', name: 'open_category', arguments: '{"name":"public"}' },
      {
        id: 'search',
        name: 'open_category',
        arguments: '{"name":"self","search":"yourself reminder"}',
      },
      { id: 'no-area', name: 'open_category', arguments: '{"name":"magic"}' },
      { id: 'call', name: 'call_tool', arguments: '{"name":"governance_offices","arguments":{}}' },
      { id: 'guide', name: 'read_guide', arguments: '{}' },
      { id: 'no-page', name: 'read_guide', arguments: '{"page":"nope.md"}' },
    ]),
    say('这些调用有的不对。'),
  ]);
  const result = await t.run();
  expect(result.status).toBe('completed');
  // Only the valid call_tool reached the town, as the capability it names.
  expect(t.calls.runs.map((r) => r.request)).toMatchObject([
    { name: 'governance.offices', arguments: {} },
  ]);
  const results = toolMessages(t.provider.requests[1]!.messages);
  const parsed = Object.fromEntries(
    results.map((m) => [m.toolCallId, JSON.parse(m.content) as Record<string, unknown>]),
  );
  expect(
    Object.fromEntries(Object.entries(parsed).map(([id, value]) => [id, value.error ?? 'ok'])),
  ).toEqual({
    'bad-json': 'invalid-tool-arguments-json',
    'not-object': 'tool-arguments-must-be-an-object',
    unknown: 'unknown-tool:bash',
    missing: 'missing-argument:content',
    extra: 'unknown-argument:actorId',
    'call-unknown': 'unknown-tool:teleport',
    open: 'ok',
    search: 'ok',
    'no-area': 'unknown-category',
    call: 'ok',
    guide: 'ok',
    'no-page': 'unknown-guide-page',
  });
  // An argument error carries the tool's schema, so the model can retry at once.
  expect(parsed.missing).toMatchObject({
    tool: 'messages_send',
    parameters: { required: ['recipientId', 'content'] },
  });
  // open_category: the area's tools with full function schemas, callable with call_tool.
  const tools = parsed.open!.tools as { name: string; parameters: { type: string } }[];
  expect(parsed.open).toMatchObject({ category: 'public', title: '公共事务与公职' });
  expect(tools.map((tool) => tool.name)).toContain('governance_offices');
  expect(tools.every((tool) => tool.parameters.type === 'object')).toBe(true);
  // search narrows an area; a tool already in the tool list is named without its schema.
  const found = parsed.search!.tools as { name: string; parameters?: object }[];
  expect(found.map((tool) => tool.name)).toEqual(['schedule_remind']);
  expect(found[0]!.parameters).toBeDefined();
  expect(parsed['no-area']!.categories).toContain('self');
  expect(String((parsed.guide as { text: string }).text)).toContain('name: town-resident');
  expect(t.trace()).toMatchObject({ usage: { townCommands: 1 } });
});

test('long tool output is capped in the conversation; the trace keeps all of it', async () => {
  const big = okResult({ text: 'x'.repeat(30_000) });
  const t = driverWith(
    [say(null, [call('files_read', { spaceId: 's', path: 'p' })]), say('读完')],
    () => big,
  );
  await t.run();
  const content = toolMessages(t.provider.requests[1]!.messages)[0]!.content;
  expect(content.length).toBeLessThan(24_200);
  expect(content).toContain('[output truncated:');
  const traced = (t.trace().messages as { role: string; output?: string }[]).find(
    (m) => m.role === 'tool',
  );
  expect(traced!.output).toBe(JSON.stringify(big));
});

test('a cut-off wake is dropped from the conversation; the next wake continues the last completed one and says so', async () => {
  const controller = new AbortController();
  const t = driverWith(
    [
      say('醒了，先休息。'),
      // Wake 2: one call reaches the town, then the provider fails.
      say('先发个消息', [call('messages_send', { recipientId: 'r2', content: '你好' })]),
      new Error('socket hang up'),
      // Wake 3: a call, then the wake is aborted (opportunity timeout).
      say(null, [call('city_observe', { view: 'self' }), call('memory_search')]),
      // Wake 4.
      say('知道了。'),
    ],
    (request) => {
      if (request.name === 'world.observe') controller.abort(new Error('opportunity-timeout'));
      return okResult({});
    },
  );
  expect(await t.run()).toMatchObject({ status: 'completed' });
  const afterFirst = loadResidentConversation(t.directory)!;
  const late = await t.run();
  expect(late).toMatchObject({ status: 'provider-error', summary: '先发个消息' });
  expect(late.usage).toMatchObject({ townCommands: 1 });
  expect(t.trace(2)).toMatchObject({
    end: 'provider-error',
    conversation: { kept: false, startIndex: 3 },
  });
  // Its partial messages are gone; the cut-off is recorded.
  const afterCut = loadResidentConversation(t.directory)!;
  expect(afterCut.messages).toEqual(afterFirst.messages);
  expect(afterCut.interrupted).toMatchObject({
    turnId: 'turn-2',
    end: 'provider-error',
    townCommands: 1,
    error: 'socket hang up',
  });

  const aborted = await t.run(controller.signal);
  expect(aborted.status).toBe('provider-error');
  expect(t.trace(3)).toMatchObject({ end: 'aborted', status: 'provider-error' });
  // After the abort nothing further ran.
  expect(t.calls.runs.map((r) => r.request.name)).toEqual(['messages.send', 'world.observe']);

  await t.run();
  const requests = t.provider.requests;
  // Wake 3 and wake 4 each start with exactly the conversation as wake 1 left it.
  for (const index of [3, 4]) {
    const sent = requests[index]!.messages;
    expect(sent.slice(0, afterFirst.messages.length)).toEqual(afterFirst.messages);
    expect(sent).toHaveLength(afterFirst.messages.length + 1);
  }
  expect(last(requests[3]!)).toContain(
    'NOTE: your previous wake (turn-2) was cut off (provider-error: socket hang up) after 1 tool calls',
  );
  expect(last(requests[4]!)).toContain(
    'NOTE: your previous wake (turn-3) was cut off (aborted: opportunity-timeout) after 1 tool calls',
  );
  expect(loadResidentConversation(t.directory)!.interrupted).toBeUndefined();
});

test('a runner stopped mid-wake is noticed at the next wake', async () => {
  const t = driverWith([say('第一次。'), say('第二次。')]);
  await t.run();
  // What a killed runner leaves: the marker written before its wake started.
  const file = residentConversationPath(t.directory);
  const saved = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  writeFileSync(file, JSON.stringify({ ...saved, inFlight: { turnId: 'turn-killed' } }));
  await t.run();
  expect(last(t.provider.requests[1]!)).toContain(
    'NOTE: your previous wake (turn-killed) was cut off (runner-stopped) after an unknown number of tool calls',
  );
  expect(prefixBreaks(t.provider.requests)).toEqual([]);
});

test("a runner stopped during a resident's very first wake is noticed too", async () => {
  // The file as it stands while the first wake's tool call is at the town.
  let midWake: string | undefined;
  const t = driverWith(
    [say(null, [call('city_observe', { view: 'self' })]), say('第一次。'), say('第二次。')],
    () => {
      midWake = readFileSync(residentConversationPath(t.directory), 'utf8');
      return okResult({ done: true });
    },
  );
  await t.run();
  expect(JSON.parse(midWake!)).toMatchObject({ inFlight: { turnId: 'turn-1' }, messages: [] });
  // What a runner killed at that moment leaves behind.
  writeFileSync(residentConversationPath(t.directory), midWake!);
  await t.run();
  const reopened = t.provider.requests[2]!;
  expect(reopened.messages).toHaveLength(2);
  expect(last(reopened)).toContain(
    'NOTE: your previous wake (turn-1) was cut off (runner-stopped) after an unknown number of tool calls',
  );
  expect(t.trace(2)).toMatchObject({ conversation: { opened: 'first' } });
  expect(loadResidentConversation(t.directory)).toMatchObject({ wakes: 1 });
  expect(loadResidentConversation(t.directory)!.inFlight).toBeUndefined();
});

test('compaction: past the threshold the resident writes a handoff and the next wake opens a new conversation', async () => {
  const t = driverWith(
    [
      say(null, [call('city_observe', { view: 'self' })]),
      say('看过了。'),
      say('交接：我在攒钱开面包店，等 r2 回信。'),
      say('新的一段。'),
    ],
    undefined,
    { compactTokens: 100 },
  );
  const first = await t.run();
  // The handoff completion: no tools, after the CONVERSATION FULL message.
  const handoffRequest = t.provider.requests[2]!;
  expect(handoffRequest.toolChoice).toBe('none');
  expect(last(handoffRequest)).toMatch(/^CONVERSATION FULL/);
  expect(first.summary).toBe('交接：我在攒钱开面包店，等 r2 回信。');
  expect(t.trace(1)).toMatchObject({ conversation: { compactNext: true, handoff: 'written' } });
  // The runtime puts the handoff in the next context's previousHandoff; the new conversation
  // opens with the full context, which carries it.
  await t.run(undefined, 40, { previousHandoff: first.summary, simulationTime: 2_000 });
  const opening = t.provider.requests[3]!;
  expect(prefixBreaks(t.provider.requests)).toEqual([3]);
  expect(opening.messages).toHaveLength(2);
  expect(opening.messages[0]).toEqual({ role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT });
  expect(opening.messages[1]!.content).toMatch(/^YOUR IDENTITY/);
  expect(opening.messages[1]!.content).toContain(
    '"previousHandoff":"交接：我在攒钱开面包店，等 r2 回信。"',
  );
  expect(t.trace(2)).toMatchObject({
    conversation: { id: 'conversation-turn-2', opened: 'compaction', startIndex: 0 },
  });
});

test('a wake that reaches the hard limit is closed at once and compacted before the next wake', async () => {
  const t = driverWith(
    [
      say(null, [call('city_observe', { view: 'self' })]),
      say(null, [call('memory_search')]), // closing: answered as not run
      say('新的一段。'),
    ],
    undefined,
    { compactTokens: 50, hardLimitTokens: 100 },
  );
  const result = await t.run();
  const closing = t.provider.requests[1]!;
  expect(closing.toolChoice).toBe('none');
  expect(last(closing)).toMatch(/^CONVERSATION FULL/);
  expect(t.calls.runs).toHaveLength(1);
  expect(result.status).toBe('completed');
  expect(t.trace(1)).toMatchObject({
    end: 'conversation-full',
    conversation: { compactNext: true },
  });
  await t.run();
  expect(t.provider.requests[2]!.messages).toHaveLength(2);
});

test('retries with backoff through the real client before the loop sees a failure', async () => {
  let requests = 0;
  const client = createChatCompletionClient({
    endpoint: 'http://127.0.0.1:9/v1',
    apiKey: 'provider-key',
    retryBaseMs: 1,
    maxAttempts: 3,
    fetch: () => {
      requests++;
      return Promise.resolve(
        requests < 3
          ? new Response('busy', { status: requests === 1 ? 429 : 502 })
          : Response.json({ choices: [{ finish_reason: 'stop', message: { content: '好的' } }] }),
      );
    },
  });
  const directory = join(tempDir(), 'agent', 'r1');
  const driver = createResidentAgentDriver({
    connection,
    client,
    model: 'm',
    directory,
    townReference: false,
  });
  const result = await driver.run({
    actorId: 'r1',
    turnId: 't',
    context: context(),
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });
  expect(result).toMatchObject({ status: 'completed', summary: '好的' });
  expect(requests).toBe(3);
  const trace = readFileSync(join(directory, 't.json'), 'utf8');
  expect(trace).toContain('"attempts": 3');
  expect(trace).not.toContain('provider-key');
});

/** A real town with its resident server; wakes go through the real `/invoke` and `/reference`. */
async function realTown(count = 2) {
  const root = tempDir();
  const manifest = createOpenSocietyManifest({ count });
  const runtime = new OpenSocietyRuntime(root, manifest);
  const ids = manifest.residents.map((r) => r.id);
  const credentials = loadResidentCredentials(root, ids);
  const server = await startResidentServer(runtime, credentials);
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await server.close();
    runtime.close();
  };
  cleanup.push(stop);
  const wake = async (
    actorId: string,
    client: ChatCompletionClient,
    extra: Partial<ResidentAgentDriverOptions> = {},
  ) => {
    const turn = runtime.beginTurn(actorId);
    const context = runtime.context(actorId);
    // A new driver instance per wake, as the runner creates one per opportunity.
    const result = await createResidentAgentDriver({
      connection: { endpoint: server.url, token: credentials.residents[actorId]! },
      client,
      model: 'fixture-model',
      directory: join(root, 'agent', actorId),
      ...extra,
    }).run({
      actorId,
      turnId: turn.id,
      context,
      signal: AbortSignal.timeout(20_000),
      invoke: () => Promise.reject(new Error('unused')),
    });
    const finished = runtime.finishTurn(actorId, {
      ...result,
      ...(result.status === 'provider-error' ? { requeue: true as const } : {}),
    });
    return { result, finished, turn, context };
  };
  return { root, runtime, ids: ids as [string, string], credentials, server, wake, stop };
}

test('one conversation across wakes and a runner restart: every request starts with the previous one; a wake is small', async () => {
  const town = await realTown();
  const [a, b] = town.ids;
  const provider = scripted([
    // Wake 1: look, then reply.
    say(null, [call('city_observe', { view: 'self' })]),
    say('看过自己了。'),
    // Wake 2: nothing changed; just reply.
    say('没什么新鲜事。'),
    // Wake 3 (after a restart and a message from b): read it, reply.
    say(null, [call('messages_list')]),
    say('收到了 b 的消息。'),
  ]);
  await town.wake(a, provider.client);
  const opening = String(provider.requests[0]!.messages[1]!.content).length;
  expect(town.runtime.advanceTime(3_600_000, 'hour').ok).toBe(true);
  await town.wake(a, provider.client);
  const quiet = last(provider.requests[2]!);
  expect(quiet).toContain('NOTHING ELSE CHANGED IN YOUR CONTEXT');
  // A restart: the conversation is read back from its file by a new driver in a new process
  // state; b messages a meanwhile.
  const restartedFrom = readFileSync(residentConversationPath(join(town.root, 'agent', a)), 'utf8');
  town.runtime.beginTurn(b);
  const sent = town.runtime.invoke(b, {
    name: 'messages.send',
    arguments: { recipientId: a, content: '明天一起去市场吗？' },
    requestId: 'b-message-1',
  });
  expect(sent.ok).toBe(true);
  town.runtime.finishTurn(b, { summary: 'sent' });
  await town.wake(a, provider.client);
  const changed = last(provider.requests[3]!);
  expect(changed).toMatch(/\n\+ inbox\.items\[id=[^\]]+\] \{[^\n]*明天一起去市场吗？/);
  // Every request starts with the exact serialized messages of the one before it.
  expect(prefixBreaks(provider.requests)).toEqual([]);
  expect(
    JSON.stringify(provider.requests[3]!.messages).startsWith(
      JSON.stringify((JSON.parse(restartedFrom) as { messages: unknown[] }).messages).slice(0, -1),
    ),
  ).toBe(true);
  // The tools are the same static array every time.
  expect(new Set(provider.requests.map((r) => r.tools)).size).toBe(1);
  // An unchanged world's wake is a few lines, against the full opening message.
  expect(quiet.length).toBeLessThan(400);
  expect(opening).toBeGreaterThan(10 * quiet.length);
  console.log(
    JSON.stringify({
      openingUserMessageChars: opening,
      systemPromptChars: RESIDENT_AGENT_SYSTEM_PROMPT.length,
      toolsChars: JSON.stringify(RESIDENT_AGENT_TOOLS).length,
      tools: RESIDENT_AGENT_TOOLS.length,
      quietWakeChars: quiet.length,
      changedWakeChars: changed.length,
      requestChars: provider.requests.map((r) => JSON.stringify(r.messages).length),
    }),
  );
});

test('against the real authority: typed calls commit as the credential’s resident; failure before a call requeues', async () => {
  const town = await realTown();
  const [a, b] = town.ids;
  const until = town.runtime.state.world.clock.now + 3_600_000;
  const { finished } = await town.wake(
    a,
    scripted([
      say(null, [call('messages_send', { recipientId: b, content: 'hello from me' })]),
      say(null, [call('schedule_wait', { until, summary: `等${b}回信` })]),
    ]).client,
  );
  expect(finished).toMatchObject({ status: 'waiting', calls: 2, summary: `等${b}回信` });
  const message = Object.values(town.runtime.state.information.messages).find(
    (m) => m.content === 'hello from me',
  );
  expect(message).toMatchObject({ senderId: a, recipientId: b });
  const handedBack = await town.wake(
    b,
    scripted([new ChatCompletionError('HTTP 503', true, 503)]).client,
  );
  expect(handedBack.finished).toMatchObject({ status: 'provider-error', requeued: true, calls: 0 });
  // Live state is the state a replay of the journal builds.
  const live = JSON.stringify(town.runtime.state);
  await town.stop();
  const reopened = new OpenSocietyRuntime(town.root);
  cleanup.push(() => reopened.close());
  expect(JSON.stringify(reopened.state)).toBe(live);
});

test('the town reference leads a conversation’s first message, byte-identical for two residents at two times', async () => {
  const town = await realTown();
  const [a, b] = town.ids;
  const firstMessages = async (actorId: string, townReference?: boolean) => {
    const provider = scripted([say('醒了一下，没有做什么。')]);
    const { turn, context } = await town.wake(
      actorId,
      provider.client,
      townReference === undefined ? {} : { townReference },
    );
    const trace = JSON.parse(
      readFileSync(join(town.root, 'agent', actorId, `${turn.id}.json`), 'utf8'),
    ) as { townReference: unknown; messages: Record<string, unknown>[] };
    return {
      sent: provider.requests[0]!.messages,
      user: residentAgentUserMessage(residentCliContext(context)),
      trace,
    };
  };
  const reference = town.runtime.townReference();
  const early = await firstMessages(a);
  expect(town.runtime.advanceTime(3_600_000, 'reference-hour').ok).toBe(true);
  const later = await firstMessages(b);
  for (const run of [early, later]) {
    expect(run.sent).toHaveLength(2);
    expect(run.sent[0]).toEqual({ role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT });
    expect(run.sent[1]!.content).toBe(`${reference.text}\n\n${run.user}`);
    // The trace keeps the digest; the text is stored once beside the system prompt.
    expect(run.trace.townReference).toMatchObject({ digest: reference.digest });
    expect(run.trace.messages[1]).toEqual({
      role: 'user',
      townReference: reference.digest,
      content: run.user,
    });
  }
  expect(early.user).not.toBe(later.user);
  expect(
    readFileSync(
      join(town.root, 'agent', `town-reference-${reference.digest.slice(0, 16)}.txt`),
      'utf8',
    ),
  ).toBe(reference.text);
  // Off: a new conversation of exactly the messages without it.
  const off = await firstMessages(a, false);
  expect(off.sent).toEqual([
    { role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT },
    { role: 'user', content: off.user },
  ]);
  expect(off.trace.townReference).toBe('off');
  for (const token of Object.values(town.credentials.residents))
    expect(reference.text).not.toContain(token);
});

test('a reference that changes mid-conversation arrives as changed lines; the prefix is never rebuilt', async () => {
  const texts = ['TOWN REFERENCE (v)\ntax 1%\nplaces: a', 'TOWN REFERENCE (v)\ntax 2%\nplaces: a'];
  let reads = 0;
  const loadTownReference = (): Promise<TownReferenceText> => {
    const text = texts[Math.min(reads++, 1)]!;
    return Promise.resolve({ version: 'v', digest: `d${text.length}-${text.slice(-12)}`, text });
  };
  const t = driverWith([say('一'), say('二'), say('三')], undefined, {
    townReference: true,
    loadTownReference,
  });
  await t.run();
  await t.run();
  await t.run();
  const [first, second, third] = t.provider.requests;
  expect(String(first!.messages[1]!.content).startsWith(texts[0]!)).toBe(true);
  expect(last(second!)).toContain(
    'TOWN REFERENCE CHANGED ("-" line no longer holds, "+" new line):\n- tax 1%\n+ tax 2%',
  );
  expect(last(third!)).not.toContain('TOWN REFERENCE CHANGED');
  expect(prefixBreaks(t.provider.requests)).toEqual([]);
});

test('an unreadable reference is left out and recorded; the wake still runs', async () => {
  const t = driverWith([say('今天先休息。')], undefined, {
    townReference: true,
    loadTownReference: () => Promise.reject(new Error('town-http-404')),
  });
  expect(await t.run()).toMatchObject({ status: 'completed', summary: '今天先休息。' });
  expect(t.provider.requests[0]!.messages[1]!.content).toMatch(/^YOUR IDENTITY/);
  expect(t.trace().townReference).toEqual({ error: 'town-http-404' });
});
