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
  type ChatCompletionResult,
  type ChatMessage,
} from '@aivilization/llm';
import {
  createOpenSocietyManifest,
  OpenSocietyRuntime,
  toolCallRecordSource,
} from '@aivilization/worker';
import { stableJson } from '@aivilization/worker';
import { loadResidentCredentials } from './credentials';
import { residentCliContext } from './cliContext';
import {
  createResidentAgentDriver,
  loadResidentConversation,
  residentConversationPath,
  residentStickySessionId,
  RESIDENT_AGENT_DRIVER_VERSION,
  type ResidentAgentDriverOptions,
  type TownReferenceText,
} from './residentAgent';
import { createDossierResidentDriver } from './brainInput/dossierDriver';
import { AI_NATIVE_TOOL_SET } from './residentAgentToolsAiNative';
import { completedPrefix } from './residentConversation';
import {
  RESIDENT_AGENT_PROMPT_SHA256,
  RESIDENT_AGENT_PROMPT_VERSION,
  RESIDENT_AGENT_SYSTEM_PROMPT,
  RESIDENT_AGENT_SYSTEM_PROMPT_G2,
  residentAgentStaticPrompt,
  residentAgentUserMessage,
} from './residentAgentPrompt';
import { RESIDENT_AGENT_TOOLS } from './residentAgentTools';
import { runResidentAgentWake } from './residentAgentWake';
import { startResidentServer } from './server';
import type { TownConnection } from './townConnection';
import { WakeBudget } from './wakeBudget';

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
type Step =
  | ChatAssistantMessage
  | Error
  | ((request: ChatCompletionRequest) => Promise<ChatCompletionResult>);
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
    budget?: WakeBudget,
  ) =>
    driver().run({
      actorId: 'r1',
      turnId: `turn-${++turns}`,
      context: context(maxCalls, contextExtra),
      signal,
      ...(budget === undefined ? {} : { budget }),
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

test('a generation-2 wake traces its own static prompt and stores that prompt and tools beside the trace', async () => {
  const t = driverWith([say('看过了。')]);
  const result = await t.run(new AbortController().signal, 40, { toolSet: 'gen2' });
  expect(result).toMatchObject({ status: 'completed', summary: '看过了。' });
  const expected = residentAgentStaticPrompt('gen2');
  expect(t.provider.requests[0]!.messages[0]).toEqual({
    role: 'system',
    content: RESIDENT_AGENT_SYSTEM_PROMPT_G2,
  });
  expect(t.trace()).toMatchObject({
    promptVersion: expected.version,
    promptSha256: expected.sha256,
  });
  expect(expected.sha256).not.toBe(RESIDENT_AGENT_PROMPT_SHA256);
  expect((t.trace().messages as { role: string; promptVersion?: string }[])[0]).toMatchObject({
    role: 'system',
    promptVersion: expected.version,
  });
  const agentRoot = join(t.directory, '..');
  expect(
    readFileSync(join(agentRoot, `system-prompt-${expected.sha256.slice(0, 16)}.txt`), 'utf8'),
  ).toBe(RESIDENT_AGENT_SYSTEM_PROMPT_G2);
  expect(
    JSON.parse(readFileSync(join(agentRoot, `tools-${expected.sha256.slice(0, 16)}.json`), 'utf8')),
  ).toEqual(expected.tools);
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

test('a town call-cap refusal stops acting and asks once, with the shared tools, for the handoff', async () => {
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
  expect(closing.toolChoice).toBeUndefined();
  expect(JSON.stringify(closing.tools)).toBe(JSON.stringify(t.provider.requests[0]!.tools));
  expect(toolErrors(closing.messages).map(([, error]) => error)).toEqual([
    'turn-budget-exhausted',
    'not-run-wake-ended',
  ]);
  expect(closing.messages.at(-1)).toMatchObject({ role: 'user' });
  expect(last(closing)).toContain('WAKE ENDED (step-limit)');
  expect(t.trace()).toMatchObject({ end: 'step-limit' });
});

test('a reply with several calls hits the shared guardrail, then asks for the handoff at once', async () => {
  const t = driverWith(
    [
      say(null, [call('city_observe', { view: 'self' }), call('city_observe', { view: 'self' })]),
      say('预算用完了，先交接。'),
    ],
    () => okResult({ done: true }),
  );
  const result = await t.run(undefined, 2);
  expect(result).toMatchObject({ status: 'completed', summary: '预算用完了，先交接。' });
  expect(t.calls.runs).toHaveLength(2);
  expect(t.provider.requests.map((request) => request.toolChoice)).toEqual([undefined, undefined]);
  expect(JSON.stringify(t.provider.requests[1]!.tools)).toBe(
    JSON.stringify(t.provider.requests[0]!.tools),
  );
  expect(t.trace()).toMatchObject({ end: 'step-limit' });
});

test('steps are capped at the policy maxCallsPerTurn, then one closing completion', async () => {
  const t = driverWith([
    say(null, [call('read_guide')]),
    say(null, [call('read_guide')]),
    say(null, [call('read_guide')]), // closing: tool calls are answered as not run
  ]);
  const result = await t.run(undefined, 2);
  expect(t.provider.requests.map((r) => r.toolChoice)).toEqual([undefined, undefined, undefined]);
  expect(JSON.stringify(t.provider.requests[2]!.tools)).toBe(
    JSON.stringify(t.provider.requests[0]!.tools),
  );
  expect(result).toMatchObject({ status: 'completed' });
  expect(t.trace()).toMatchObject({ end: 'step-limit' });
  expect(toolErrors(loadResidentConversation(t.directory)!.messages).at(-1)![1]).toBe(
    'not-run-wake-ended',
  );
});

test('a tool call in the WAKE ENDED closing reply is ignored and its text is the handoff', async () => {
  const t = driverWith([
    say(null, [call('city_observe', { view: 'self' })]),
    say('交接：先停在这里，不执行别的动作。', [call('city_observe', { view: 'self' })]),
  ]);
  const result = await t.run(undefined, 1);
  expect(result).toMatchObject({
    status: 'completed',
    summary: '交接：先停在这里，不执行别的动作。',
  });
  expect(t.calls.runs).toHaveLength(1);
  const closing = t.provider.requests[1]!;
  expect(closing.toolChoice).toBeUndefined();
  expect(JSON.stringify(closing.tools)).toBe(JSON.stringify(t.provider.requests[0]!.tools));
  expect(last(closing)).toContain('WAKE ENDED (step-limit)');
  expect(last(closing)).toMatch(/do not call any tools/iu);
  expect(toolErrors(loadResidentConversation(t.directory)!.messages).at(-1)![1]).toBe(
    'not-run-wake-ended',
  );
});

test('a tool call in the notebook-only step does not run and the closing step still keeps the shared tools', async () => {
  const t = driverWith(
    [
      say(null, [call('city_observe', { view: 'self' })]),
      say(null, [call('city_observe', { view: 'self' })]), // notebook-only: must not run
      say('交接：先停在这里。'),
    ],
    () => okResult({ done: true }),
    { compactTokens: 50, hardLimitTokens: 100 },
  );
  const result = await t.run();
  expect(result).toMatchObject({ status: 'completed', summary: '交接：先停在这里。' });
  expect(t.calls.runs).toHaveLength(1);
  for (const request of t.provider.requests) {
    expect(request.toolChoice).toBeUndefined();
    expect(JSON.stringify(request.tools)).toBe(JSON.stringify(t.provider.requests[0]!.tools));
  }
  expect(last(t.provider.requests[1]!)).toMatch(/^CONVERSATION CLOSING/);
  expect(last(t.provider.requests[1]!)).toMatch(/do not call any other tools/iu);
  expect(last(t.provider.requests[2]!)).toMatch(/^CONVERSATION FULL/);
  expect(last(t.provider.requests[2]!)).toMatch(/do not call any tools/iu);
  expect(toolErrors(t.provider.requests[2]!.messages).map(([, error]) => error)).toContain(
    'not-run-notebook-only-step',
  );
});

test('a tool call in the CONVERSATION FULL closing reply is ignored and its text is the handoff', async () => {
  const t = driverWith(
    [
      say(null, [call('city_observe', { view: 'self' })]),
      say(''), // notebook-only step
      say('交接：这次对话到此为止。', [call('city_observe', { view: 'self' })]),
    ],
    () => okResult({ done: true }),
    { compactTokens: 50, hardLimitTokens: 100 },
  );
  const result = await t.run();
  expect(result).toMatchObject({ status: 'completed', summary: '交接：这次对话到此为止。' });
  expect(t.calls.runs).toHaveLength(1);
  const closing = t.provider.requests[2]!;
  expect(closing.toolChoice).toBeUndefined();
  expect(JSON.stringify(closing.tools)).toBe(JSON.stringify(t.provider.requests[0]!.tools));
  expect(last(closing)).toMatch(/^CONVERSATION FULL/);
  expect(last(closing)).toMatch(/do not call any tools/iu);
});

test('identical failing calls in a row stop the wake by the loop guardrail and ask for the handoff', async () => {
  const same = call('city_observe', { view: 'self' });
  const t = driverWith(
    [
      say(null, [same]),
      say(null, [same]),
      say(null, [same]),
      say('交接：这个调用连着失败，先停下。'),
    ],
    () => ({ ok: false, error: 'not-here' }),
  );
  const result = await t.run();
  expect(result).toMatchObject({
    status: 'completed',
    summary: '交接：这个调用连着失败，先停下。',
    loopStopped: { tool: 'city_observe', attempts: 3, error: 'not-here' },
  });
  expect(t.calls.runs).toHaveLength(3);
  expect(t.provider.requests).toHaveLength(4);
  expect(t.provider.requests.map((request) => request.toolChoice)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  expect(JSON.stringify(t.provider.requests[3]!.tools)).toBe(
    JSON.stringify(t.provider.requests[0]!.tools),
  );
  expect(last(t.provider.requests[3]!)).toContain('WAKE ENDED (loop-stopped)');
  expect(t.trace()).toMatchObject({ end: 'loop-stopped' });
});

test('the loop guardrail requires identical failing calls in a row, not just three failures', async () => {
  const t = driverWith(
    [
      say(null, [call('city_observe', { view: 'self' })]),
      say(null, [call('city_observe', { view: 'market' })]),
      say(null, [call('city_observe', { view: 'self' })]),
      say('三次都失败，但不是同一个调用。'),
    ],
    () => ({ ok: false, error: 'not-here' }),
  );
  const result = await t.run();
  expect(result).toMatchObject({ status: 'completed', summary: '三次都失败，但不是同一个调用。' });
  expect(result).not.toHaveProperty('loopStopped');
  expect(t.calls.runs).toHaveLength(3);
  expect(t.trace()).toMatchObject({ end: 'reply' });
});

test('a successful call or changed arguments resets the repeated-failure streak', async () => {
  const same = call('city_observe', { view: 'self' });
  const t = driverWith(
    [
      say(null, [same]),
      say(null, [same]),
      say(null, [call('city_observe', { view: 'self' })]),
      say('停一下。'),
    ],
    (request) =>
      request.requestId === t.calls.runs.at(-1)?.request.requestId && t.calls.runs.length === 3
        ? okResult({ done: true })
        : { ok: false, error: 'not-here' },
  );
  const result = await t.run();
  expect(result).toMatchObject({ status: 'completed', summary: '停一下。' });
  expect(result).not.toHaveProperty('loopStopped');
  expect(t.calls.runs).toHaveLength(3);
  expect(t.trace()).toMatchObject({ end: 'reply' });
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

test('unknown tools and bad arguments return readable errors; town lists, shows usage and runs', async () => {
  const t = driverWith([
    say(null, [
      { id: 'bad-json', name: 'city_observe', arguments: '{"view": ' },
      { id: 'not-object', name: 'city_observe', arguments: '["self"]' },
      { id: 'unknown', name: 'bash', arguments: '{"command":"ls"}' },
      { id: 'missing', name: 'messages_send', arguments: '{"recipientId":"r2"}' },
      { id: 'extra', name: 'city_observe', arguments: '{"view":"self","actorId":"r2"}' },
      { id: 'town-unknown', name: 'town', arguments: '{"command":"teleport","args":{}}' },
      { id: 'open', name: 'town', arguments: '{"command":"governance"}' },
      {
        id: 'search',
        name: 'town',
        arguments: '{"command":"arrange","search":"yourself reminder"}',
      },
      { id: 'usage', name: 'town', arguments: '{"command":"governance vote"}' },
      { id: 'refused', name: 'town', arguments: '{"command":"governance vote","args":{"id":"p"}}' },
      { id: 'call', name: 'town', arguments: '{"command":"governance_offices","args":{}}' },
      { id: 'guide', name: 'read_guide', arguments: '{}' },
      { id: 'no-page', name: 'read_guide', arguments: '{"page":"nope.md"}' },
    ]),
    say('这些调用有的不对。'),
  ]);
  const result = await t.run();
  expect(result.status).toBe('completed');
  // Only the valid run reached the town, as the capability it names.
  // (a miss reads the town's mechanism names once, for the nearest names; it runs nothing).
  expect(
    t.calls.runs.map((r) => r.request).filter((request) => request.name !== 'feature.invoke'),
  ).toMatchObject([{ name: 'governance.offices', arguments: {} }]);
  const results = Object.fromEntries(
    toolMessages(t.provider.requests[1]!.messages).map((m) => [m.toolCallId, m.content]),
  );
  const json = (id: string) => JSON.parse(results[id]!) as Record<string, unknown>;
  expect(
    Object.fromEntries(
      ['bad-json', 'not-object', 'unknown', 'missing', 'extra', 'call', 'guide', 'no-page'].map(
        (id) => [id, json(id).error ?? 'ok'],
      ),
    ),
  ).toEqual({
    'bad-json': 'invalid-tool-arguments-json',
    'not-object': 'tool-arguments-must-be-an-object',
    unknown: 'unknown-tool:bash',
    missing: 'missing-argument:content',
    extra: 'unknown-argument:actorId',
    call: 'ok',
    guide: 'ok',
    'no-page': 'unknown-guide-page',
  });
  // A direct function's argument error carries its schema, so the model can retry at once.
  expect(json('missing')).toMatchObject({
    tool: 'messages_send',
    parameters: { required: ['recipientId', 'content'] },
  });
  // town answers in plain text: what was not found, a group's operations, a search, a usage.
  expect(results['town-unknown']).toMatch(
    /^town: no area, group or operation named 'teleport'\. Nearest: /u,
  );
  expect(results.open).toContain('\n  vote(id, expectedRevision: int');
  expect(results.search).toMatch(
    /^search "yourself reminder" under arrange: 1 operation\n {2}schedule remind\(/u,
  );
  expect(results.usage).toMatch(/^usage: town \{"command": "governance vote", "args": \{…\}\}/u);
  expect(results.refused).toContain('error: missing-argument:expectedRevision');
  expect(results.refused).toContain('next: expectedRevision');
  expect(results.refused).toContain(results.usage);
  expect(String((json('guide') as { text: string }).text)).toContain('name: town-resident');
  expect(t.trace()).toMatchObject({ usage: { townCommands: 1 } });
});

test('long tool output is immediately soft-compacted in the conversation; the trace keeps all of it', async () => {
  const big = okResult({ text: 'x'.repeat(30_000) });
  const t = driverWith(
    [say(null, [call('files_read', { spaceId: 's', path: 'p' })]), say('读完')],
    () => big,
  );
  await t.run();
  const content = toolMessages(t.provider.requests[1]!.messages)[0]!.content;
  expect(content.length).toBeLessThan(1_000);
  expect(content).toContain('ok:true');
  expect(content).toContain('已软压缩');
  const traced = (t.trace().messages as { role: string; output?: string }[]).find(
    (m) => m.role === 'tool',
  );
  expect(traced!.output).toBe(JSON.stringify(big));
});

test('a cut-off wake keeps its opening and completed steps; the next wake continues from them and says so', async () => {
  const controller = new AbortController();
  const send = call('messages_send', { recipientId: 'r2', content: '你好' });
  const observe = call('city_observe', { view: 'self' });
  const search = call('memory_search');
  const t = driverWith(
    [
      say('醒了，先休息。'),
      // Wake 2: one call reaches the town, then the provider fails.
      say('先发个消息', [send]),
      new Error('socket hang up'),
      // Wake 3: a call, then the wake is aborted (opportunity timeout) before the next one runs.
      say(null, [observe, search]),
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
  const late = await t.run(undefined, 40, { simulationTime: 2_000, self: { balance: 5 } });
  expect(late).toMatchObject({
    status: 'provider-error',
    summary: '先发个消息',
    lastModelText: '先发个消息',
  });
  expect(late.abortReason).toContain('socket hang up');
  expect(late.usage).toMatchObject({ townCommands: 1 });
  expect(t.trace(2)).toMatchObject({
    end: 'provider-error',
    conversation: { kept: true, droppedMessages: 0, startIndex: 3 },
  });
  // The wake message, the call and its result stay: exactly the cut-off wake's last request.
  const afterCut = loadResidentConversation(t.directory)!;
  const failedRequest = t.provider.requests[2]!.messages;
  expect(afterCut.messages).toEqual(failedRequest);
  expect(afterCut.messages.slice(0, afterFirst.messages.length)).toEqual(afterFirst.messages);
  expect(toolMessages(afterCut.messages).map((m) => m.toolCallId)).toEqual([send.id]);
  expect(afterCut).toMatchObject({
    wakes: 2,
    interrupted: {
      turnId: 'turn-2',
      end: 'provider-error',
      townCommands: 1,
      error: 'socket hang up',
      keptSteps: 1,
    },
  });
  expect(afterCut.inFlight).toBeUndefined();
  // The cut-off wake was given this context; the next diff is taken against it.
  expect(afterCut.lastContext).toMatchObject({ self: { balance: 5 } });

  const aborted = await t.run(controller.signal, 40, {
    simulationTime: 3_000,
    self: { balance: 6 },
  });
  expect(aborted.status).toBe('provider-error');
  expect(t.trace(3)).toMatchObject({
    end: 'aborted',
    status: 'provider-error',
    conversation: { kept: true, droppedMessages: 0 },
  });
  // After the abort nothing further ran; the call not run is answered so the step is complete.
  expect(t.calls.runs.map((r) => r.request.name)).toEqual(['messages.send', 'world.observe']);
  const afterAbort = loadResidentConversation(t.directory)!.messages;
  expect(toolErrors(afterAbort).slice(-2)).toEqual([
    [observe.id, undefined],
    [search.id, 'not-run-wake-ended'],
  ]);

  await t.run(undefined, 40, { simulationTime: 4_000, self: { balance: 6 } });
  const requests = t.provider.requests;
  // Every request starts with the kept messages of the one before it.
  expect(prefixBreaks(requests)).toEqual([]);
  expect(last(requests[3]!)).toContain(
    'NOTE: your previous wake (turn-2) was cut off (provider-error: socket hang up) after 1 tool calls that reached the town. What it did up to its last completed step is above',
  );
  expect(last(requests[3]!)).toContain('= self.balance 6');
  expect(last(requests[4]!)).toContain(
    'NOTE: your previous wake (turn-3) was cut off (aborted: opportunity-timeout) after 1 tool calls',
  );
  // The balance was 6 in the cut-off wake's context already.
  expect(last(requests[4]!)).not.toContain('self.balance');
  expect(loadResidentConversation(t.directory)!.interrupted).toBeUndefined();
  expect(loadResidentConversation(t.directory)!.wakes).toBe(4);
});

test('a cut-off before the first completion leaves the conversation as it was', async () => {
  const t = driverWith([say('醒了。'), new Error('socket hang up'), say('又醒了。')]);
  await t.run();
  const before = loadResidentConversation(t.directory)!;
  expect(await t.run()).toMatchObject({
    status: 'provider-error',
    summary: '(no handoff: provider-error after 0 tool calls)',
  });
  expect(t.trace(2)).toMatchObject({
    conversation: { kept: false, droppedMessages: 1, startIndex: 3 },
  });
  const after = loadResidentConversation(t.directory)!;
  expect(after.messages).toEqual(before.messages);
  expect(after.lastContext).toEqual(before.lastContext);
  expect(after.interrupted).not.toHaveProperty('keptSteps');
  await t.run();
  expect(last(t.provider.requests[2]!)).toContain(
    "after 0 tool calls that reached the town. What it said and saw is not in this conversation; only the town's records show what took effect.",
  );
  expect(t.provider.requests[2]!.messages).toHaveLength(before.messages.length + 1);
});

test('a first wake cut off after a step opens the conversation with what it did', async () => {
  const observe = call('city_observe', { view: 'self' });
  const t = driverWith([say(null, [observe]), new Error('fetch failed'), say('继续。')]);
  expect((await t.run()).status).toBe('provider-error');
  const kept = loadResidentConversation(t.directory)!;
  expect(kept.messages).toEqual(t.provider.requests[1]!.messages);
  expect(kept.messages[0]).toEqual({ role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT });
  expect(kept).toMatchObject({ id: 'conversation-turn-1', wakes: 1, compactNext: false });
  expect(t.trace(1)).toMatchObject({
    conversation: { opened: 'first', startIndex: 0, kept: true, droppedMessages: 0 },
  });
  await t.run();
  expect(t.trace(2)).toMatchObject({
    conversation: { id: 'conversation-turn-1', opened: null, startIndex: 4 },
  });
  expect(prefixBreaks(t.provider.requests)).toEqual([]);
});

test('an unfinished closing is dropped; the completed step before it stays', async () => {
  const t = driverWith([
    say(null, [call('read_guide')]),
    new Error('socket hang up'), // the closing completion after the step limit
    say('好。'),
  ]);
  expect((await t.run(undefined, 1)).status).toBe('provider-error');
  const closingRequest = t.provider.requests[1]!.messages;
  expect(String(closingRequest.at(-1)?.content)).toContain('WAKE ENDED (step-limit)');
  const kept = loadResidentConversation(t.directory)!.messages;
  expect(kept).toEqual(closingRequest.slice(0, -1));
  expect(t.trace(1)).toMatchObject({ conversation: { kept: true, droppedMessages: 1 } });
  await t.run();
  expect(t.provider.requests[2]!.messages.slice(0, kept.length)).toEqual(kept);
});

test('a kept cut-off wake at the hard limit opens a new conversation next', async () => {
  const t = driverWith(
    [
      say(null, [call('city_observe', { view: 'self' })]),
      say(''), // the notebook-only step
      new Error('socket hang up'),
      say('新的。'),
    ],
    undefined,
    { compactTokens: 50, hardLimitTokens: 100 },
  );
  expect((await t.run()).status).toBe('provider-error');
  expect(String(t.provider.requests[2]!.messages.at(-1)?.content)).toMatch(/^CONVERSATION FULL/);
  expect(loadResidentConversation(t.directory)).toMatchObject({ compactNext: true, wakes: 1 });
  await t.run();
  expect(t.trace(2)).toMatchObject({ conversation: { opened: 'compaction', startIndex: 0 } });
});

test('a wake refused for what was sent closes its conversation; a refusal about access keeps it', async () => {
  const refusal = (status: number) =>
    new ChatCompletionError(`chat completion failed with HTTP ${status}`, false, status);
  const step = say(null, [call('city_observe', { view: 'self' })]);
  // HTTP 400 after a step: the saved conversation is what the provider refused, so continuing
  // it would be refused in every later wake.
  const t = driverWith([step, refusal(400), say('新的。')]);
  const closed = await t.run();
  // Not the runner's to stop on: the refusal is this resident's, and a new conversation may pass.
  expect(closed.rejected).toBeUndefined();
  expect(closed.requestRejected).toEqual({
    error: 'chat completion failed with HTTP 400',
    freshConversation: false,
  });
  expect(loadResidentConversation(t.directory)).toMatchObject({
    compactNext: true,
    interrupted: { keptSteps: 1 },
  });
  await t.run();
  expect(t.trace(2)).toMatchObject({ conversation: { opened: 'compaction', startIndex: 0 } });
  // Refused before any step of a continuing conversation: the same.
  const u = driverWith([say('好。'), refusal(400), say('新的。')]);
  await u.run();
  expect((await u.run()).requestRejected).toMatchObject({ freshConversation: false });
  expect(loadResidentConversation(u.directory)).toMatchObject({ compactNext: true, wakes: 1 });
  await u.run();
  expect(u.trace(3)).toMatchObject({ conversation: { opened: 'compaction', startIndex: 0 } });
  // A wrong key says nothing about the conversation: it is continued once the key is right.
  const k = driverWith([step, refusal(401), say('继续。')]);
  const denied = await k.run();
  expect(denied.rejected).toContain('HTTP 401');
  expect(denied.requestRejected).toBeUndefined();
  expect(loadResidentConversation(k.directory)).toMatchObject({ compactNext: false });
  await k.run();
  expect(k.trace(2)).toMatchObject({ conversation: { opened: null } });
});

test('an abort after a successful schedule_wait cuts nothing off: the wake ended by waiting', async () => {
  const controller = new AbortController();
  const t = driverWith(
    [say(null, [call('schedule_wait', { until: 5000, summary: '等回信' }), call('memory_search')])],
    () => {
      controller.abort(new Error('opportunity-timeout'));
      return okResult({ status: 'waiting' });
    },
  );
  expect(await t.run(controller.signal)).toMatchObject({ status: 'completed', summary: '等回信' });
  expect(t.trace()).toMatchObject({ end: 'waiting', conversation: { kept: true } });
  const saved = loadResidentConversation(t.directory)!;
  expect(saved.interrupted).toBeUndefined();
  expect(toolErrors(saved.messages).at(-1)![1]).toBe('not-run-wake-ended');
});

test('every completed step is saved, so a runner killed mid-wake keeps the steps before it', async () => {
  let midWake: string | undefined;
  const first = call('city_observe', { view: 'self' });
  const second = call('memory_search');
  const t = driverWith(
    [say(null, [first]), say(null, [second]), say('完成。'), say('下一次。')],
    (request) => {
      // The file as it stands while the second step's call is at the town.
      if (request.name === 'memory.search')
        midWake = readFileSync(residentConversationPath(t.directory), 'utf8');
      return okResult({ done: true });
    },
  );
  await t.run();
  const atKill = JSON.parse(midWake!) as ReturnType<typeof loadResidentConversation> & object;
  expect(atKill).toMatchObject({ inFlight: { turnId: 'turn-1', keptSteps: 1 }, wakes: 1 });
  expect(atKill.messages).toEqual(t.provider.requests[1]!.messages);
  // What a runner killed at that moment leaves behind.
  writeFileSync(residentConversationPath(t.directory), midWake!);
  await t.run();
  const next = t.provider.requests[3]!;
  expect(next.messages.slice(0, atKill.messages.length)).toEqual(atKill.messages);
  expect(next.messages).toHaveLength(atKill.messages.length + 1);
  expect(last(next)).toContain(
    'NOTE: your previous wake (turn-1) was cut off (runner-stopped) after an unknown number of tool calls that reached the town. What it did up to its last completed step is above',
  );
  expect(t.trace(2)).toMatchObject({ conversation: { opened: null, startIndex: 4 } });
});

test('a conversation is kept only if every tool call in it has its answer', () => {
  const asked = call('memory_search');
  const messages: ChatMessage[] = [
    { role: 'system', content: 's' },
    { role: 'user', content: 'u' },
    say(null, [asked]),
  ];
  expect(completedPrefix(messages, 3)).toBeUndefined();
  messages.push({ role: 'tool', toolCallId: asked.id, content: '{}' });
  expect(completedPrefix(messages, 4)).toEqual(messages);
  expect(completedPrefix(messages, 2)).toEqual(messages.slice(0, 2));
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

test('unified compaction: past the threshold the conversation is compacted in place and continues with the handoff and recent tail', async () => {
  const t = driverWith(
    [
      say(null, [call('city_observe', { view: 'self' })]),
      say('看过了。'),
      say(''), // the notebook-only step
      say('交接：我在攒钱开面包店，等 r2 回信。', [call('city_observe', { view: 'market' })]),
      say('新的一段。'),
      say(''), // next wake's notebook-only step
      say('交接二。'),
    ],
    undefined,
    { compactTokens: 100 },
  );
  const first = await t.run();
  // The closing completion: same tools, after the soft-compaction notice.
  const closingRequest = t.provider.requests[3]!;
  expect(closingRequest.toolChoice).toBeUndefined();
  expect(JSON.stringify(closingRequest.tools)).toBe(JSON.stringify(t.provider.requests[0]!.tools));
  expect(last(closingRequest)).toMatch(/^CONVERSATION COMPACTING/);
  expect(last(closingRequest)).toMatch(/do not call any tools/iu);
  expect(t.calls.runs).toHaveLength(1);
  expect(first.summary).toBe('交接：我在攒钱开面包店，等 r2 回信。');
  expect(t.trace(1)).toMatchObject({
    end: 'reply',
    conversation: {
      id: 'conversation-turn-1',
      compactNext: false,
      handoff: 'written',
      compaction: { reason: 'threshold' },
    },
  });
  const saved = loadResidentConversation(t.directory)!;
  expect(saved).toMatchObject({ id: 'conversation-turn-1', compactNext: false });
  expect(saved.messages[0]).toEqual({ role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT });
  expect(saved.messages[1]!.content).toContain('EARLIER CONVERSATION COMPACTED IN PLACE');
  expect(saved.messages[1]!.content).toContain('交接：我在攒钱开面包店，等 r2 回信。');
  // Earlier turns are folded; the recent turns stay nearly verbatim in the same conversation.
  expect(saved.messages.some((m) => m.role === 'assistant' && m.content === '看过了。')).toBe(true);
  await t.run(undefined, 40, { previousHandoff: first.summary, simulationTime: 2_000 });
  const opening = t.provider.requests[4]!;
  expect(opening.messages[0]).toEqual({ role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT });
  expect(opening.messages.slice(0, saved.messages.length)).toEqual(saved.messages);
  expect(opening.messages.length).toBe(saved.messages.length + 1);
  expect(last(opening)).toContain('WAKE: simulationTime 2000');
  expect(t.trace(2)).toMatchObject({
    conversation: { id: 'conversation-turn-1', opened: null, startIndex: saved.messages.length },
  });
});

test('a wake that reaches the hard limit is closed at once and compacted in place before the next wake', async () => {
  const t = driverWith(
    [
      say(null, [call('city_observe', { view: 'self' })]),
      say(''), // the notebook-only step
      say(null, [call('memory_search')]), // closing: answered as not run
      say('新的一段。'),
      say(''), // next wake's notebook-only step
      say('交接。'),
    ],
    undefined,
    { compactTokens: 50, hardLimitTokens: 100 },
  );
  const result = await t.run();
  const closing = t.provider.requests[2]!;
  expect(closing.toolChoice).toBeUndefined();
  expect(JSON.stringify(closing.tools)).toBe(JSON.stringify(t.provider.requests[0]!.tools));
  expect(last(closing)).toMatch(/^CONVERSATION FULL/);
  expect(t.calls.runs).toHaveLength(1);
  expect(result.status).toBe('completed');
  expect(t.trace(1)).toMatchObject({
    end: 'conversation-full',
    conversation: {
      id: 'conversation-turn-1',
      compactNext: false,
      compaction: { reason: 'hard-limit' },
    },
  });
  await t.run();
  const next = t.provider.requests[3]!;
  // The same conversation continues from the compacted opening and tail, not a new one.
  expect(next.messages[0]).toEqual({ role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT });
  expect(next.messages.length).toBeGreaterThan(2);
  expect(String(next.messages[1]?.content)).toContain('EARLIER CONVERSATION COMPACTED IN PLACE');
  expect(t.trace(2)).toMatchObject({
    conversation: { id: 'conversation-turn-1', opened: null },
  });
});

const cutReply = (message: ChatAssistantMessage) => () =>
  Promise.resolve({ model: 'fixture-model', message, finishReason: 'length', attempts: 1 });

test('a reply cut at the output limit runs none of its calls; each is answered so the model can resend', async () => {
  const cutCalls = [call('city_observe', { view: 'self' }), call('memory_search', '{"query":"面')];
  const t = driverWith([
    cutReply(say(null, cutCalls)),
    say(null, [call('city_observe', { view: 'self' })]),
    say('好了。'),
  ]);
  expect(await t.run()).toMatchObject({ status: 'completed', summary: '好了。' });
  // Only the resent call reached the town.
  expect(t.calls.runs.map((r) => r.request.name)).toEqual(['world.observe']);
  const resent = t.provider.requests[1]!;
  expect(toolErrors(resent.messages)).toEqual(
    cutCalls.map((c) => [c.id, 'not-run-reply-cut-at-output-limit'] as const),
  );
  expect(last(resent)).toContain('Send the calls again, shorter');
  // The cut arguments are not sent back: a server that parses them would refuse the conversation.
  expect(
    resent.messages.find((m) => m.role === 'assistant')!.toolCalls!.map((c) => c.arguments),
  ).toEqual([cutCalls[0]!.arguments, '{}']);
  expect(t.trace()).toMatchObject({
    end: 'reply',
    steps: [{ finishReason: 'length', toolCalls: 2 }, {}, {}],
  });
  // It is a step: with a step limit of one the wake closes after it.
  const limited = driverWith([
    cutReply(say(null, [call('city_observe', { view: 'self' })])),
    say('交接。'),
  ]);
  expect(await limited.run(undefined, 1)).toMatchObject({ status: 'completed' });
  expect(limited.calls.runs).toHaveLength(0);
  expect(limited.trace()).toMatchObject({ end: 'step-limit' });
});

const overflowError = () =>
  new ChatCompletionError(
    "chat completion failed with HTTP 400: This model's maximum context length is 131072 tokens.",
    false,
    400,
    1,
    true,
  );

test('a conversation too large before the first step is replaced in the same wake, not refused', async () => {
  const t = driverWith([
    say('第一次。'),
    overflowError(),
    say(null, [call('city_observe', { view: 'self' })]),
    say('重新开始。'),
    say('继续。'),
  ]);
  await t.run();
  const result = await t.run(undefined, 40, {
    previousHandoff: '第一次。',
    simulationTime: 2_000,
  });
  expect(result).toMatchObject({ status: 'completed', summary: '重新开始。' });
  expect(result.rejected).toBeUndefined();
  // The failed request was the saved conversation plus the wake message; the next opens anew
  // from the full context, which carries the last handoff, and says why.
  const [failed, reopened] = [t.provider.requests[1]!, t.provider.requests[2]!];
  expect(failed.messages).toHaveLength(4);
  expect(reopened.messages).toHaveLength(2);
  expect(reopened.messages[0]).toEqual({ role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT });
  expect(last(reopened)).toContain('"previousHandoff":"第一次。"');
  expect(last(reopened)).toContain(
    'NOTE: your conversation had grown larger than the model can read, so this wake opens a new one',
  );
  expect(t.calls.runs).toHaveLength(1);
  expect(t.trace(2)).toMatchObject({
    status: 'completed',
    end: 'reply',
    conversation: {
      id: 'conversation-turn-2',
      opened: 'context-overflow',
      startIndex: 0,
      overflowed: { id: 'conversation-turn-1', error: overflowError().message },
    },
  });
  expect(loadResidentConversation(t.directory)).toMatchObject({
    id: 'conversation-turn-2',
    wakes: 1,
    compactNext: false,
  });
  // The new conversation continues at the next wake.
  await t.run(undefined, 40, { simulationTime: 3_000 });
  expect(t.trace(3)).toMatchObject({ conversation: { id: 'conversation-turn-2', opened: null } });
});

test('a conversation too large after a step keeps the step and opens anew at the next wake', async () => {
  const observe = call('city_observe', { view: 'self' });
  const t = driverWith([
    say('第一次。'),
    say('看看自己', [observe]),
    overflowError(),
    say('新的。'),
  ]);
  await t.run();
  const result = await t.run(undefined, 40, {
    previousHandoff: '我在攒钱。',
    simulationTime: 2_000,
  });
  // Not a refusal and not a failure: the call reached the town and the wake keeps it.
  expect(result).toMatchObject({ status: 'completed', summary: '我在攒钱。\n\n看看自己' });
  expect(result.rejected).toBeUndefined();
  expect(t.trace(2)).toMatchObject({
    status: 'completed',
    end: 'context-overflow',
    conversation: { kept: true, droppedMessages: 0, compactNext: true },
  });
  const saved = loadResidentConversation(t.directory)!;
  expect(saved.messages).toEqual(t.provider.requests[2]!.messages);
  expect(saved).toMatchObject({
    compactNext: true,
    interrupted: { turnId: 'turn-2', end: 'context-overflow', townCommands: 1, keptSteps: 1 },
  });
  await t.run(undefined, 40, { previousHandoff: result.summary, simulationTime: 3_000 });
  const opening = t.provider.requests[3]!;
  expect(opening.messages).toHaveLength(2);
  expect(last(opening)).toContain(
    'NOTE: your previous wake (turn-2) ended after 1 tool calls that reached the town, when the conversation grew larger than the model can read',
  );
  expect(t.trace(3)).toMatchObject({ conversation: { opened: 'compaction', startIndex: 0 } });
});

test("a new conversation's opening too large for the provider is refused: no retry can shed it", async () => {
  let requests = 0;
  const client = createChatCompletionClient({
    endpoint: 'http://127.0.0.1:9/v1',
    retryBaseMs: 1,
    fetch: () => {
      requests++;
      return Promise.resolve(new Response('', { status: 413 }));
    },
  });
  const directory = join(tempDir(), 'agent', 'r1');
  const result = await createResidentAgentDriver({
    connection,
    client,
    model: 'm',
    directory,
    townReference: false,
  }).run({
    actorId: 'r1',
    turnId: 't',
    context: context(),
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });
  expect(requests).toBe(1);
  expect(result).toMatchObject({ status: 'provider-error' });
  // The resident's own: a new conversation's opening the provider cannot take.
  expect(result.rejected).toBeUndefined();
  expect(result.requestRejected).toMatchObject({ freshConversation: true });
  expect(result.requestRejected?.error).toContain('HTTP 413');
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

test('a refused request is reported as rejected; a transient failure is not; one session ID per conversation', async () => {
  const sessions: (string | null)[] = [];
  let status = 401;
  let shouldRetry: string | undefined;
  const client = createChatCompletionClient({
    endpoint: 'http://127.0.0.1:9/v1',
    apiKey: 'provider-key',
    retryBaseMs: 1,
    maxAttempts: 2,
    sessionHeader: 'x-session',
    fetch: (_url, init) => {
      sessions.push(new Headers(init?.headers).get('x-session'));
      return Promise.resolve(
        status === 200
          ? Response.json({ choices: [{ finish_reason: 'stop', message: { content: '好的' } }] })
          : new Response('{"error":"no such key"}', {
              status,
              ...(shouldRetry === undefined ? {} : { headers: { 'x-should-retry': shouldRetry } }),
            }),
      );
    },
  });
  const run = (directory: string, turnId: string) =>
    createResidentAgentDriver({
      connection,
      client,
      model: 'm',
      directory,
      townReference: false,
    }).run({
      actorId: 'r1',
      turnId,
      context: context(),
      signal: new AbortController().signal,
      invoke: () => Promise.reject(new Error('unused')),
    });
  const directory = join(tempDir(), 'agent', 'r1');
  const refused = await run(directory, 't1');
  expect(refused).toMatchObject({ status: 'provider-error' });
  expect(refused.rejected).toContain('HTTP 401');
  expect(refused.rejected).not.toContain('provider-key');
  status = 503;
  const busy = await run(directory, 't2');
  expect(busy).toMatchObject({ status: 'provider-error' });
  expect(busy.rejected).toBeUndefined();
  // A server error that says not to retry is not retried, and is still not a refusal.
  shouldRetry = 'false';
  const down = await run(directory, 't2b');
  expect(down).toMatchObject({ status: 'provider-error' });
  expect(down.rejected).toBeUndefined();
  shouldRetry = undefined;
  status = 200;
  await run(directory, 't3');
  await run(directory, 't4');
  await run(join(tempDir(), 'agent', 'r1'), 't3');
  // 1 refused, 2 attempts while busy, 1 not retried, then two wakes of one conversation and one of
  // another town.
  expect(sessions).toHaveLength(7);
  expect(sessions.every((id) => /^[0-9a-f]{32}$/.test(id ?? ''))).toBe(true);
  expect(sessions[4]).toBe(sessions[5]);
  expect(sessions[6]).not.toBe(sessions[4]);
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
  const live = stableJson(town.runtime.state);
  await town.stop();
  const reopened = new OpenSocietyRuntime(town.root);
  cleanup.push(() => reopened.close());
  expect(stableJson(reopened.state)).toBe(live);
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
      user: residentAgentUserMessage(residentCliContext(context, 'function')),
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

const think = (
  content: string | null,
  calls: ReturnType<typeof call>[],
  reasoningContent: string,
): ChatAssistantMessage => ({ ...say(content, calls), reasoningContent });
const reasoned = (messages: readonly ChatMessage[]) =>
  messages.flatMap((m) =>
    m.role === 'assistant' && m.reasoningContent !== undefined ? [m.reasoningContent] : [],
  );
const twoWakes = () => [
  think(null, [call('city_observe', { view: 'self' })], '想一想'),
  think('看过了。', [], '总结'),
  think(null, [call('memory_search')], '再想'),
  think('好。', [], '结束'),
];

test('reasoning text of finished wakes is kept by default, byte for byte', async () => {
  const t = driverWith(twoWakes());
  await t.run();
  const saved = loadResidentConversation(t.directory)!.messages;
  expect(saved).toEqual([...t.provider.requests[1]!.messages, twoWakes()[1]!]);
  expect(reasoned(saved)).toEqual(['想一想', '总结']);
  await t.run();
  expect(prefixBreaks(t.provider.requests)).toEqual([]);
  expect(t.trace(2)).toMatchObject({ conversation: { reasoningAcrossWakes: 'keep' } });
});

test('with reasoning dropped across wakes, a wake still sends its own reasoning; the saved conversation has none', async () => {
  const t = driverWith(twoWakes(), undefined, { reasoningAcrossWakes: 'drop' });
  await t.run();
  // Within the wake the provider gets the reasoning back.
  expect(reasoned(t.provider.requests[1]!.messages)).toEqual(['想一想']);
  const afterFirst = loadResidentConversation(t.directory)!.messages;
  expect(reasoned(afterFirst)).toEqual([]);
  expect(afterFirst.filter((m) => m.role === 'assistant')).toHaveLength(2);
  await t.run();
  const [, , nextWake, withinNext] = t.provider.requests;
  expect(nextWake!.messages.slice(0, afterFirst.length)).toEqual(afterFirst);
  expect(reasoned(withinNext!.messages)).toEqual(['再想']);
  expect(reasoned(loadResidentConversation(t.directory)!.messages)).toEqual([]);
  // The cost for the provider cache: the next wake's first request departs from the previous
  // request at the previous wake's first reply, which is sent again without its reasoning.
  expect(prefixBreaks(t.provider.requests)).toEqual([2]);
  const firstReply = t.provider.requests[1]!.messages.findIndex((m) => m.role === 'assistant');
  expect(nextWake!.messages.slice(0, firstReply)).toEqual(
    t.provider.requests[1]!.messages.slice(0, firstReply),
  );
  expect(t.trace(2)).toMatchObject({ conversation: { reasoningAcrossWakes: 'drop' } });

  // A cut-off wake's kept steps are saved without it too.
  const cut = driverWith(
    [think(null, [call('city_observe', { view: 'self' })], '想'), new Error('socket hang up')],
    undefined,
    { reasoningAcrossWakes: 'drop' },
  );
  await cut.run();
  const kept = loadResidentConversation(cut.directory)!.messages;
  expect(kept.filter((m) => m.role === 'assistant')).toHaveLength(1);
  expect(reasoned(kept)).toEqual([]);
});

test('a wake’s diff leaves out records of calls whose results the conversation holds; what happened meanwhile still arrives', async () => {
  const town = await realTown();
  const [a, b] = town.ids;
  const provider = scripted([
    say(null, [
      call('travel_go', { targetLocationId: 'restaurant', reason: 'curiosity' }),
      call('messages_send', { recipientId: b, content: '我去餐馆了' }),
    ]),
    say('出门了。'),
    say('知道了。'),
  ]);
  await town.wake(a, provider.client);
  const results = toolMessages(provider.requests[1]!.messages).map(
    (m) =>
      JSON.parse(m.content) as { ok: boolean; data: { events?: { id: string }[]; id?: string } },
  );
  expect(results.map((r) => r.ok)).toEqual([true, true]);
  const own = new Set([...results[0]!.data.events!.map((e) => e.id), results[1]!.data.id!]);
  // b replies while a is not acting.
  town.runtime.beginTurn(b);
  const reply = town.runtime.invoke(b, {
    name: 'messages.send',
    arguments: { recipientId: a, content: '好的，回头见' },
    requestId: 'b-reply',
  });
  expect(reply.ok).toBe(true);
  town.runtime.finishTurn(b, { summary: 'sent' });
  expect(town.runtime.advanceTime(3_600_000, 'hour').ok).toBe(true);
  const { context } = await town.wake(a, provider.client);

  type Item = { id: string; sourceIds: string[] };
  const given = residentCliContext(context, 'function') as unknown as {
    memories: { items: Item[] };
  };
  const ownItems = given.memories.items.filter((item) => own.has(item.sourceIds[0]!));
  const otherItems = given.memories.items.filter((item) => !own.has(item.sourceIds[0]!));
  expect(ownItems.length).toBeGreaterThan(1);
  const replyId = (reply.data as { id: string }).id;
  const replyItem = otherItems.find((item) => item.sourceIds[0] === replyId);
  expect(replyItem).toBeDefined();
  const wake = last(provider.requests[2]!);
  for (const item of ownItems) expect(wake).not.toContain(item.id);
  expect(wake).toContain(`+ memories.items[id=${replyItem!.id}]`);
  expect(wake).toContain(
    `NOT REPEATED: ${ownItems.length} new memories records of your own tool calls whose results are above in this conversation.`,
  );
  // The resident is last given the whole context, own records included.
  expect(loadResidentConversation(join(town.root, 'agent', a))!.lastContext).toEqual(given);
  expect(prefixBreaks(provider.requests)).toEqual([]);
});

test('records of other own calls leave the next diff by the request IDs the driver made; unknown, cut and plan-step records stay', async () => {
  const note = call('cognition_update', {
    key: 'self',
    kind: 'self',
    statement: '我是面包师',
    evidenceIds: [],
  });
  const stock = call('stocks_create', {});
  const search = call('memory_search', {});
  const t = driverWith(
    [say(null, [note, stock, search]), say('记下了。'), say('知道了。')],
    (request) => {
      // The town may or may not have committed it: its record is not held.
      if (request.name === 'stocks.create') throw new Error('fetch failed');
      // Cut at the conversation's size cap: not held either.
      if (request.name === 'memory.search') return okResult({ items: 'x'.repeat(30_000) });
      return okResult({ key: 'self', revision: 1 });
    },
  );
  await t.run();
  const source = (name: string) =>
    toolCallRecordSource(
      'r1',
      t.calls.runs.find((r) => r.request.name === name)!.request.requestId,
    );
  const saved = loadResidentConversation(t.directory)!;
  expect(saved.heldCalls).toEqual([
    { message: 3, toolCallId: note.id, source: source('cognition.update') },
  ]);
  const record = (id: string, sourceId: string) => ({
    id,
    at: 1_000,
    kind: 'action',
    sourceIds: [sourceId],
    summary: id,
  });
  const items = [
    record('e-note', source('cognition.update')),
    record('e-stock', source('stocks.create')),
    record('e-search', source('memory.search')),
    // A plan step runs after the wake under a request the runtime makes.
    record('e-plan', toolCallRecordSource('r1', 'plan-step-request')),
  ];
  await t.run(undefined, 40, { memories: { items, total: 4 } });
  const wake = last(t.provider.requests[2]!);
  expect(wake).not.toContain('e-note');
  for (const id of ['e-stock', 'e-search', 'e-plan'])
    expect(wake).toContain(`+ memories.items[id=${id}]`);
  expect(wake).toContain('NOT REPEATED: 1 new memories records');
  const after = loadResidentConversation(t.directory)!;
  // The full context is kept; the held calls carry over to the next wake.
  expect(after.lastContext).toMatchObject({ memories: { items, total: 4 } });
  expect(after.heldCalls).toEqual(saved.heldCalls);
});

test('held calls survive a kept cut-off and in-place compaction of the continuing conversation', async () => {
  const note = call('cognition_update', {
    key: 'g',
    kind: 'goal',
    statement: '开店',
    evidenceIds: [],
  });
  const t = driverWith(
    [
      say(null, [note]),
      new Error('socket hang up'),
      // Wake 2: continues the kept steps; past the threshold, compaction in place.
      say('继续。'),
      say(''), // the notebook-only step
      say('交接：开店。'),
      // Wake 3: the same conversation continues.
      say('新的一段。'),
      say(''), // its notebook-only step
      say('交接二。'),
    ],
    () => okResult({ key: 'g', revision: 1 }),
    { compactTokens: 100 },
  );
  expect(await t.run()).toMatchObject({ status: 'provider-error' });
  const cut = loadResidentConversation(t.directory)!;
  expect(cut.interrupted).toMatchObject({ keptSteps: 1 });
  expect(cut.heldCalls).toEqual([
    {
      message: 3,
      toolCallId: note.id,
      source: toolCallRecordSource('r1', t.calls.runs[0]!.request.requestId),
    },
  ]);
  await t.run();
  const compacting = loadResidentConversation(t.directory)!;
  expect(compacting).toMatchObject({ id: 'conversation-turn-1', compactNext: false });
  expect(compacting.heldCalls).toEqual(cut.heldCalls);
  expect(t.trace(2)).toMatchObject({
    conversation: {
      id: 'conversation-turn-1',
      opened: null,
      compaction: { reason: 'threshold' },
    },
  });
  await t.run();
  expect(t.trace(3)).toMatchObject({
    conversation: { id: 'conversation-turn-1', opened: null },
  });
  expect(loadResidentConversation(t.directory)!.heldCalls).toEqual(cut.heldCalls);
});

test('against the real authority: the record of an own call is sourced as the driver derives it', async () => {
  const town = await realTown();
  const [a] = town.ids;
  const provider = scripted([
    say(null, [
      call('cognition_update', {
        key: 'self',
        kind: 'self',
        statement: '我想开面包店',
        evidenceIds: [],
      }),
    ]),
    say('记下了。'),
    say('知道了。'),
  ]);
  await town.wake(a, provider.client);
  const held = loadResidentConversation(join(town.root, 'agent', a))!.heldCalls!;
  expect(held).toHaveLength(1);
  expect(town.runtime.advanceTime(3_600_000, 'hour').ok).toBe(true);
  const { context } = await town.wake(a, provider.client);
  type Item = { id: string; sourceIds: string[] };
  const given = residentCliContext(context, 'function') as unknown as {
    memories: { items: Item[] };
  };
  const own = given.memories.items.find((item) => item.sourceIds[0] === held[0]!.source);
  expect(own).toBeDefined();
  const wake = last(provider.requests[2]!);
  expect(wake).not.toContain(own!.id);
  expect(wake).toContain('NOT REPEATED: 1 new memories records');
});

test('a step that ends past the soft deadline closes the wake with a handoff; the wake is completed', async () => {
  let clock = 1_000_000;
  const observe = call('city_observe', { view: 'self' });
  const search = call('memory_search');
  const t = driverWith(
    [
      say(null, [observe]),
      say(null, [search]),
      say(null, [call('memory_search')]), // closing: answered as not run
      say('接着来。'),
    ],
    () => {
      // Each call takes a simulated minute of wall clock.
      clock += 60_000;
      return okResult({});
    },
    { now: () => clock },
  );
  // 80% of 125 s: the soft deadline falls at 1,100,000 on this clock.
  const budget = new WakeBudget({ timeoutMs: 125_000, wakeClass: 'scheduled', now: () => clock });
  const result = await t.run(undefined, 40, {}, budget);
  budget.close();
  expect(result.status).toBe('completed');
  // The first step ends before the deadline, the second after it: one closing completion.
  expect(t.provider.requests.map((r) => r.toolChoice)).toEqual([undefined, undefined, undefined]);
  expect(JSON.stringify(t.provider.requests[2]!.tools)).toBe(
    JSON.stringify(t.provider.requests[0]!.tools),
  );
  expect(t.calls.runs).toHaveLength(2);
  expect(last(t.provider.requests[2]!)).toMatch(
    /^WAKE ENDED \(time-limit\): this wake has used most of its time/,
  );
  expect(t.trace()).toMatchObject({
    status: 'completed',
    end: 'time-limit',
    elapsedMs: 120_000,
    softDeadlineAt: new Date(1_100_000).toISOString(),
    conversation: { kept: true },
  });
  const saved = loadResidentConversation(t.directory)!;
  expect(saved.interrupted).toBeUndefined();
  expect(toolErrors(saved.messages).at(-1)![1]).toBe('not-run-wake-ended');
  // The next wake continues the conversation with no cut-off note.
  await t.run(undefined, 40, { simulationTime: 2_000 });
  const next = t.provider.requests[3]!;
  expect(next.messages.slice(0, saved.messages.length)).toEqual(saved.messages);
  expect(last(next)).not.toContain('NOTE:');
  // Without a deadline, or before it, nothing closes early.
  const free = driverWith([say(null, [observe]), say('好。')], undefined, { now: () => 5 });
  const roomy = new WakeBudget({ timeoutMs: 180_000, wakeClass: 'scheduled', now: () => 5 });
  await free.run(undefined, 40, {}, roomy);
  roomy.close();
  expect(free.trace()).toMatchObject({ end: 'reply' });
});

test.each([
  ['torn mid-write', '{"version":"resident-conversation-v1","id":"conversation-turn-1","mess'],
  ['not a conversation', '{"version":"resident-conversation-v1","id":7,"messages":"x"}'],
  ['empty', ''],
])(
  'a damaged conversation file (%s) is moved aside and the wake opens a new conversation',
  async (_name, damaged) => {
    const t = driverWith([say('第一次。'), say('重新开始。')]);
    await t.run();
    writeFileSync(residentConversationPath(t.directory), damaged);
    const result = await t.run(undefined, 40, {
      previousHandoff: '第一次。',
      simulationTime: 2_000,
    });
    expect(result).toMatchObject({ status: 'completed', summary: '重新开始。' });
    // A new conversation: system prompt and the opening, with a note on why.
    const opening = t.provider.requests[1]!;
    expect(opening.messages).toHaveLength(2);
    expect(last(opening)).toContain('NOTE: your saved conversation could not be read');
    const quarantined = readdirSync(t.directory).filter((f) =>
      f.startsWith('conversation.json.corrupt.'),
    );
    expect(quarantined).toHaveLength(1);
    expect(readFileSync(join(t.directory, quarantined[0]!), 'utf8')).toBe(damaged);
    expect(t.trace(2)).toMatchObject({
      status: 'completed',
      conversation: {
        opened: 'unreadable',
        startIndex: 0,
        quarantined: { path: join(t.directory, quarantined[0]!) },
      },
    });
    // The new conversation is saved whole and continued at the next wake.
    expect(loadResidentConversation(t.directory)).toMatchObject({ id: 'conversation-turn-2' });
  },
);

test('a step that cannot be saved (a full disk) is thrown, not reported as a provider failure', async () => {
  const observe = call('city_observe', { view: 'self' });
  const provider = scripted([say(null, [observe]), say('完成。')]);
  const full = Object.assign(new Error('ENOSPC: no space left on device, write'), {
    code: 'ENOSPC',
  });
  const wake = runResidentAgentWake(
    {
      client: provider.client,
      model: 'fixture-model',
      connection,
      invoke: town().invoke,
      actorId: 'r1',
      signal: new AbortController().signal,
      softDeadlinePassed: undefined,
      now: Date.now,
      maxSteps: 40,
      compactTokens: 160_000,
      hardLimitTokens: 220_000,
      onStep: () => {
        throw full;
      },
    },
    [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'wake' },
    ],
  );
  await expect(wake).rejects.toBe(full);
  // A program error in the caller is thrown the same way.
  const bug = new TypeError('cannot read properties of undefined');
  await expect(
    runResidentAgentWake(
      {
        client: scripted([say(null, [call('city_observe', { view: 'self' })])]).client,
        model: 'fixture-model',
        connection,
        invoke: town().invoke,
        actorId: 'r1',
        signal: new AbortController().signal,
        softDeadlinePassed: undefined,
        now: Date.now,
        maxSteps: 40,
        compactTokens: 160_000,
        hardLimitTokens: 220_000,
        onStep: () => {
          throw bug;
        },
      },
      [{ role: 'user', content: 'wake' }],
    ),
  ).rejects.toBe(bug);
});

test.each([
  [400, 'request', true],
  [422, 'request', true],
  [401, 'access', false],
  [402, 'access', false],
  [403, 'access', false],
  [404, 'access', false],
  [429, undefined, false],
] as const)(
  'HTTP %i refusing a new conversation is a refusal of %s',
  async (status, kind, closes) => {
    const t = driverWith([
      new ChatCompletionError(`chat completion failed with HTTP ${status}`, false, status),
    ]);
    const result = await t.run();
    expect(result.status).toBe('provider-error');
    expect(result.rejected !== undefined).toBe(kind === 'access');
    expect(result.requestRejected).toEqual(
      kind === 'request'
        ? { error: `chat completion failed with HTTP ${status}`, freshConversation: true }
        : undefined,
    );
    expect(t.trace()).toMatchObject({ conversation: { compactNext: closes } });
  },
);

test('a handoff that fails at the threshold keeps the earlier one: a wait without a summary erases nothing', async () => {
  const t = driverWith(
    [
      say(null, [call('schedule_wait', { until: 5000, summary: '' })]),
      new Error('socket hang up'), // the handoff completion
    ],
    undefined,
    { compactTokens: 50 },
  );
  const result = await t.run(undefined, 40, { previousHandoff: '我在攒钱开面包店。' });
  expect(result).toMatchObject({ status: 'completed', summary: '我在攒钱开面包店。' });
  expect(t.trace()).toMatchObject({
    end: 'waiting',
    conversation: { compactNext: true, handoff: 'failed' },
  });
  // With text of its own the wake adds it after the earlier handoff, as after an overflow.
  const u = driverWith(
    [
      say('今天去看了店面。', [call('schedule_wait', { until: 5000, summary: '' })]),
      new Error('socket hang up'),
    ],
    undefined,
    { compactTokens: 50 },
  );
  expect((await u.run(undefined, 40, { previousHandoff: '我在攒钱开面包店。' })).summary).toBe(
    '我在攒钱开面包店。\n\n今天去看了店面。',
  );
  // An empty reply below the threshold leaves the earlier handoff too.
  const v = driverWith([say('')]);
  expect((await v.run(undefined, 40, { previousHandoff: '等 r2 回信。' })).summary).toBe(
    '等 r2 回信。',
  );
  // A failure before any step does as well, rather than a placeholder.
  const w = driverWith([new Error('socket hang up')]);
  expect(await w.run(undefined, 40, { previousHandoff: '等 r2 回信。' })).toMatchObject({
    status: 'provider-error',
    summary: '等 r2 回信。',
  });
});

test('tool results count toward the size at once: a step with a large result reaches the hard limit at that step', async () => {
  const big = 'x'.repeat(6_000); // about 2,000 tokens at three characters each
  const t = driverWith(
    [
      say(null, [call('city_observe', { view: 'self' })]),
      say(''), // the notebook-only step
      say('交接。'), // the closing completion
    ],
    () => okResult({ text: big }),
    { compactTokens: 1_000, hardLimitTokens: 1_500 },
  );
  // The provider reports 100 prompt tokens: without the step's result the wake would go on.
  const result = await t.run();
  const closing = t.provider.requests[2]!;
  expect(closing.toolChoice).toBeUndefined();
  expect(JSON.stringify(closing.tools)).toBe(JSON.stringify(t.provider.requests[0]!.tools));
  expect(last(closing)).toMatch(/^CONVERSATION FULL/);
  expect(result).toMatchObject({ status: 'completed', summary: '交接。' });
  expect(t.trace()).toMatchObject({
    end: 'conversation-full',
    conversation: { compactNext: false, compaction: { reason: 'hard-limit' } },
  });
});

test('an identical read-only call returns an unchanged summary instead of repeating the page', async () => {
  const observe = call('city_observe', { view: 'self' });
  const t = driverWith(
    [
      say(null, [observe]),
      say(null, [call('city_observe', { view: 'self' })]),
      say(null, [call('city_observe', { view: 'self' })]),
      say('看完了。'),
    ],
    () => {
      const version = t.calls.runs.length === 3 ? 2 : 1;
      return okResult({ panel: '状态', version });
    },
  );
  const result = await t.run();
  expect(result).toMatchObject({ status: 'completed', summary: '看完了。' });
  // Still runs and counts each call; only the delivered page is condensed when unchanged.
  expect(t.calls.runs).toHaveLength(3);
  const results = toolMessages(t.provider.requests[3]!.messages).map(
    (m) => JSON.parse(m.content) as Record<string, unknown>,
  );
  expect((results[0]!.data as { version?: number }).version).toBe(1);
  expect(results[1]).toMatchObject({
    ok: true,
    unchanged: true,
    sameAsEarlierInWake: true,
    note: '跟你这次醒来前面看到的一样，没有变化。',
  });
  expect(String(results[1]!.summary)).toContain('状态');
  expect(results[1]).not.toHaveProperty('data');
  expect(results[2]).not.toHaveProperty('unchanged');
  expect((results[2]!.data as { version?: number }).version).toBe(2);
});

test('near the step guardrail the wake states the fact and asks for the handoff with wait', async () => {
  const observe = call('city_observe', { view: 'self' });
  const t = driverWith(
    [
      say(null, [observe]),
      say(null, [call('city_observe', { view: 'self' })]),
      say(null, [call('city_observe', { view: 'self' })]),
      say(null, [call('city_observe', { view: 'self' })]),
      say(null, [call('city_observe', { view: 'self' })]),
      say(null, [call('schedule_wait', { until: 5000, summary: '下次再说' })]),
    ],
    (request) =>
      request.name === 'schedule.wait' ? okResult({ status: 'waiting' }) : okResult({ value: 1 }),
  );
  const result = await t.run(undefined, 6);
  expect(result).toMatchObject({ status: 'completed', summary: '下次再说' });
  expect(t.provider.requests).toHaveLength(6);
  const beforeNotice = t.provider.requests[4]!.messages.map((m) => String(m.content ?? ''));
  expect(beforeNotice.some((content) => content.includes('STEP GUARDRAIL NOTICE'))).toBe(false);
  const sent = t.provider.requests[5]!.messages.filter((message) => message.role === 'user').map(
    (message) => String(message.content),
  );
  const notice = sent.find((content) => content.includes('STEP GUARDRAIL NOTICE'));
  expect(notice).toBeDefined();
  expect(notice).toContain('不是预算');
  expect(notice).toContain('第 5 步');
  expect(notice).toContain('再走 1 步');
  expect(notice).toContain('schedule_wait');
  expect(t.trace()).toMatchObject({ end: 'waiting' });
});

test('model switch: a compatible standard chat history and shared memory continue, provider-private reasoning is stripped, and one model-switch trace event is recorded', async () => {
  const directory = join(tempDir(), 'agent', 'r1');
  const firstProvider = scripted([
    { role: 'assistant', content: '第一段。', reasoningContent: 'model-a-private-reasoning' },
  ]);
  const first = await createResidentAgentDriver({
    connection,
    client: firstProvider.client,
    model: 'model-a',
    directory,
    townReference: false,
    memory: 'memory-continuity-v1',
  }).run({
    actorId: 'r1',
    turnId: 'turn-1',
    context: context(),
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });
  expect(first.summary).toBe('第一段。');
  const savedA = loadResidentConversation(directory)!;
  expect(savedA).toMatchObject({ id: 'conversation-turn-1', model: 'model-a', wakes: 1 });
  expect(
    savedA.messages.some(
      (message) =>
        message.role === 'assistant' && message.reasoningContent === 'model-a-private-reasoning',
    ),
  ).toBe(true);

  const secondProvider = scripted([say('第二段。'), say('第三段。')]);
  const runOnB = (turnId: string, simulationTime: number, previousHandoff?: string) =>
    createResidentAgentDriver({
      connection,
      client: secondProvider.client,
      model: 'model-b',
      directory,
      townReference: false,
      memory: 'memory-continuity-v1',
    }).run({
      actorId: 'r1',
      turnId,
      context: context(40, {
        simulationTime,
        ...(previousHandoff === undefined ? {} : { previousHandoff }),
      }),
      signal: new AbortController().signal,
      invoke: () => Promise.reject(new Error('unused')),
    });
  const second = await runOnB('turn-2', 2_000, first.summary);
  const continuedRequest = secondProvider.requests[0]!;
  expect(continuedRequest.messages[0]).toEqual({
    role: 'system',
    content: RESIDENT_AGENT_SYSTEM_PROMPT,
  });
  expect(
    continuedRequest.messages.some(
      (message) => message.role === 'assistant' && message.content === '第一段。',
    ),
  ).toBe(true);
  expect(
    continuedRequest.messages.some(
      (message) => message.role === 'assistant' && message.reasoningContent !== undefined,
    ),
  ).toBe(false);
  expect(String(continuedRequest.messages.at(-1)?.content)).toContain('MEMORY: this wake is E2.');
  const savedB = loadResidentConversation(directory)!;
  expect(savedB).toMatchObject({ id: 'conversation-turn-1', model: 'model-b', wakes: 2 });
  expect(
    savedB.messages.some(
      (message) => message.role === 'assistant' && message.content === '第一段。',
    ),
  ).toBe(true);
  const trace2 = JSON.parse(readFileSync(join(directory, 'turn-2.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  expect(trace2).toMatchObject({
    model: 'model-b',
    conversation: {
      id: 'conversation-turn-1',
      opened: null,
      modelSwitch: {
        event: 'model-switch',
        from: 'model-a',
        to: 'model-b',
        action: 'continued',
        strippedProviderPrivateFields: true,
      },
    },
    memory: { through: 1 },
  });
  const trace1 = JSON.parse(readFileSync(join(directory, 'turn-1.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  expect((trace1.conversation as Record<string, unknown>).modelSwitch).toBeUndefined();

  await runOnB('turn-3', 3_000, second.summary);
  const trace3 = JSON.parse(readFileSync(join(directory, 'turn-3.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  expect((trace3.conversation as Record<string, unknown>).modelSwitch).toBeUndefined();
});

test('model switch window shrink: the old conversation is handed off into persistent memory and a new conversation opens with it', async () => {
  const directory = join(tempDir(), 'agent', 'r1');
  const firstProvider = scripted([say('第一次的交接：我要去市场进货。')], 900);
  const first = await createResidentAgentDriver({
    connection,
    client: firstProvider.client,
    model: 'large-model',
    directory,
    townReference: false,
    memory: 'memory-continuity-v1',
    compactTokens: 100_000,
    hardLimitTokens: 110_000,
    contextWindowTokens: 120_000,
  }).run({
    actorId: 'r1',
    turnId: 'turn-1',
    context: context(),
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });
  expect(first.summary).toBe('第一次的交接：我要去市场进货。');
  expect(loadResidentConversation(directory)!.sizeTokens).toBeGreaterThanOrEqual(900);

  const secondProvider = scripted([say('新窗口继续。')]);
  const second = await createResidentAgentDriver({
    connection,
    client: secondProvider.client,
    model: 'small-model',
    directory,
    townReference: false,
    memory: 'memory-continuity-v1',
    compactTokens: 800,
    hardLimitTokens: 900,
    contextWindowTokens: 1_000,
  }).run({
    actorId: 'r1',
    turnId: 'turn-2',
    context: context(40, {
      simulationTime: 2_000,
      previousHandoff: first.summary,
    }),
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });
  expect(second).toMatchObject({ status: 'completed', summary: '新窗口继续。' });
  const opening = secondProvider.requests[0]!;
  expect(opening.messages).toHaveLength(2);
  const openingText = String(opening.messages[1]?.content);
  expect(openingText).toContain(
    'NOTE: your previous conversation was opened with another model and is larger than the new model',
  );
  expect(openingText).toContain('第一次的交接：我要去市场进货。');
  expect(openingText).toContain('MEMORY: this wake is E2.');
  const saved = loadResidentConversation(directory)!;
  expect(saved).toMatchObject({
    id: 'conversation-turn-2',
    model: 'small-model',
    wakes: 1,
    compactNext: false,
  });
  const trace = JSON.parse(readFileSync(join(directory, 'turn-2.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  expect(trace).toMatchObject({
    conversation: {
      id: 'conversation-turn-2',
      opened: 'model-changed',
      startIndex: 0,
      modelSwitch: {
        event: 'model-switch',
        from: 'large-model',
        to: 'small-model',
        action: 'reopened',
        reason: 'window-shrink',
        persistentMemoryReloaded: true,
      },
    },
  });
});

test('model switch protocol mismatch: a non-standard saved message format resets safely with the handoff preserved', async () => {
  const directory = join(tempDir(), 'agent', 'r1');
  const firstProvider = scripted([say('旧模型交接。')]);
  await createResidentAgentDriver({
    connection,
    client: firstProvider.client,
    model: 'model-a',
    directory,
    townReference: false,
  }).run({
    actorId: 'r1',
    turnId: 'turn-1',
    context: context(),
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });
  const saved = loadResidentConversation(directory)!;
  writeFileSync(
    residentConversationPath(directory),
    JSON.stringify({
      ...saved,
      messages: [...saved.messages, { role: 'developer', content: 'provider-specific-message' }],
    }),
  );
  const secondProvider = scripted([say('重新开场。')]);
  const result = await createResidentAgentDriver({
    connection,
    client: secondProvider.client,
    model: 'model-b',
    directory,
    townReference: false,
  }).run({
    actorId: 'r1',
    turnId: 'turn-2',
    context: context(40, { simulationTime: 2_000, previousHandoff: '旧模型交接。' }),
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });
  expect(result).toMatchObject({ status: 'completed', summary: '重新开场。' });
  const opening = secondProvider.requests[0]!;
  expect(opening.messages).toHaveLength(2);
  expect(String(opening.messages[1]?.content)).toContain(
    'NOTE: your previous conversation was opened with another model and is not in the standard cross-model chat format',
  );
  expect(String(opening.messages[1]?.content)).toContain('"previousHandoff":"旧模型交接。"');
  const trace = JSON.parse(readFileSync(join(directory, 'turn-2.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  expect(trace).toMatchObject({
    conversation: {
      id: 'conversation-turn-2',
      opened: 'model-changed',
      modelSwitch: {
        event: 'model-switch',
        from: 'model-a',
        to: 'model-b',
        action: 'reopened',
        reason: 'protocol-incompatible',
      },
    },
  });
});

test('sessionScope resident yields readable town-isolated sticky sessionId across wakes and compactions/reopens', async () => {
  const root = tempDir();
  const townA = join(root, 'chengguan', 'agent', 'r001');
  const townB = join(root, 'hewan', 'agent', 'r001');
  const townSameName = join(root, 'other', 'chengguan', 'agent', 'r001');
  const idA = residentStickySessionId(townA, 'r001');
  const idB = residentStickySessionId(townB, 'r001');
  const idSame = residentStickySessionId(townSameName, 'r001');
  expect(idA).toMatch(/^resident-chengguan-[0-9a-f]{6}-r001$/);
  expect(idB).toMatch(/^resident-hewan-[0-9a-f]{6}-r001$/);
  expect(idSame).toMatch(/^resident-chengguan-[0-9a-f]{6}-r001$/);
  expect(new Set([idA, idB, idSame]).size).toBe(3);
  expect(residentStickySessionId(`${townA}/`, 'r001')).toBe(idA);

  const sessions: (string | undefined)[] = [];
  const modelClient = createChatCompletionClient({
    endpoint: 'http://127.0.0.1:9/v1',
    apiKey: 'k',
    sessionHeader: 'x-session',
    fetch: (_url, init) => {
      sessions.push(new Headers(init?.headers).get('x-session') ?? undefined);
      return Promise.resolve(
        Response.json({
          choices: [{ finish_reason: 'stop', message: { content: '好' } }],
        }),
      );
    },
  });
  const runTurn = (directory: string, turnId: string, model = 'model-a') =>
    createResidentAgentDriver({
      connection,
      client: modelClient,
      model,
      directory,
      townReference: false,
      sessionScope: 'resident',
    }).run({
      actorId: 'r001',
      turnId,
      context: context(40, { simulationTime: 1000 }),
      signal: new AbortController().signal,
      invoke: () => Promise.reject(new Error('unused')),
    });
  await runTurn(townA, 't1');
  await runTurn(townA, 't2');
  // Reopen via conversation file removal (simulates post-compaction / recovery reopen).
  rmSync(residentConversationPath(townA), { force: true });
  await runTurn(townA, 't3');
  // Same actorId in another town gets a distinct sticky sessionId.
  await runTurn(townB, 't1');
  // Dossier driver honors sessionScope too.
  await createDossierResidentDriver({
    connection,
    client: modelClient,
    model: 'model-a',
    directory: townA,
    sessionScope: 'resident',
    loadTownReference: () => Promise.reject(new Error('skip')),
  }).run({
    actorId: 'r001',
    turnId: 't4',
    context: context(40, { simulationTime: 2000 }),
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });
  expect(sessions).toEqual([idA, idA, idA, idB, idA]);
});

test('multi-tool batch in one assistant message runs sequentially, handles wait/maxCalls/duplicates/cut cleanly', async () => {
  const toolCall = (name: string, args: unknown, id: string) => ({
    id,
    name,
    arguments: JSON.stringify(args),
  });
  // 1) Parallel queries + batched actions ending in wait run in exact order.
  const executed: string[] = [];
  const invoke = (req: OpenToolRequest) => {
    executed.push(`${req.name}:${JSON.stringify(req.arguments)}`);
    return Promise.resolve({
      ok: true,
      data: { seen: req.name },
      revision: 1,
      simulationTime: 100,
    });
  };
  const batch1 = scripted([
    say('一次办完', [
      toolCall('query_table', { topic: 'market' }, 'q1'),
      toolCall('query_table', { topic: 'jobs' }, 'q2'),
      toolCall(
        'manage_habit',
        { action: 'set', kind: 'sleep', at_time: '22:00', until_time: '06:00' },
        'h1',
      ),
      toolCall('transfer_pay', { to_account: 'r2', amount_yuan: 10 }, 'p1'),
      toolCall('transfer_pay', { to_account: 'r2', amount_yuan: 10 }, 'p2'),
      toolCall('wait_until', { summary: '忙完睡觉' }, 'w1'),
      toolCall('query_table', { topic: 'gov' }, 'q_after_wait'),
    ]),
  ]);
  const messages1: ChatMessage[] = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'wake' },
  ];
  const outcome1 = await runResidentAgentWake(
    {
      client: batch1.client,
      model: 'm',
      connection,
      invoke,
      actorId: 'r1',
      signal: new AbortController().signal,
      softDeadlinePassed: undefined,
      now: () => 100,
      maxSteps: 10,
      maxCalls: 10,
      compactTokens: 100_000,
      hardLimitTokens: 200_000,
      toolSet: AI_NATIVE_TOOL_SET,
    },
    messages1,
  );
  expect(outcome1.end).toBe('waiting');
  expect(outcome1.summary).toBe('忙完睡觉');
  // Duplicate transfer_pay (p2) did not re-execute; q_after_wait did not execute after wait_until.
  expect(executed).toEqual([
    'ai.query:{"topic":"market"}',
    'ai.query:{"topic":"jobs"}',
    'ai.habit:{"action":"set","kind":"sleep","at":"22:00","until":"06:00"}',
    'ai.pay:{"to":"r2","amountYuan":10}',
    'schedule.wait:{"summary":"忙完睡觉","untilTime":"1 天后"}',
  ]);
  const toolReplies1 = toolMessages(messages1);
  expect(toolReplies1.map((m) => m.toolCallId)).toEqual([
    'q1',
    'q2',
    'h1',
    'p1',
    'p2',
    'w1',
    'q_after_wait',
  ]);
  expect(toolReplies1[4]!.content).toContain('刚才已经办过');
  expect(JSON.parse(toolReplies1[6]!.content)).toMatchObject({ error: 'not-run-wake-ended' });

  // 2) Identical read-only queries in one batch collapse the second reply to unchanged.
  const batch2 = scripted([
    say(null, [
      toolCall('query_table', { topic: 'market' }, 'r1'),
      toolCall('query_table', { topic: 'market' }, 'r2'),
    ]),
    say('好了'),
  ]);
  const messages2: ChatMessage[] = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'wake' },
  ];
  await runResidentAgentWake(
    {
      client: batch2.client,
      model: 'm',
      connection,
      invoke: () =>
        Promise.resolve({ ok: true, data: { items: ['flour'] }, revision: 1, simulationTime: 100 }),
      actorId: 'r1',
      signal: new AbortController().signal,
      softDeadlinePassed: undefined,
      now: () => 100,
      maxSteps: 10,
      maxCalls: 10,
      compactTokens: 100_000,
      hardLimitTokens: 200_000,
      toolSet: AI_NATIVE_TOOL_SET,
    },
    messages2,
  );
  const toolReplies2 = toolMessages(messages2);
  expect(toolReplies2).toHaveLength(2);
  expect(toolReplies2[1]!.content).toContain('<system-reminder>');
  expect(toolReplies2[1]!.content).toContain('没有变化');

  // 3) maxCalls hit mid-batch answers remaining calls with not-run-wake-ended and closes wake.
  let count3 = 0;
  const batch3 = scripted([
    say(null, [
      toolCall('query_table', { topic: 'market' }, 'c1'),
      toolCall('query_table', { topic: 'jobs' }, 'c2'),
      toolCall('query_table', { topic: 'bank' }, 'c3'),
    ]),
    say('交接'),
  ]);
  const messages3: ChatMessage[] = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'wake' },
  ];
  const outcome3 = await runResidentAgentWake(
    {
      client: batch3.client,
      model: 'm',
      connection,
      invoke: () => {
        count3++;
        return Promise.resolve({ ok: true, data: {}, revision: 1, simulationTime: 100 });
      },
      actorId: 'r1',
      signal: new AbortController().signal,
      softDeadlinePassed: undefined,
      now: () => 100,
      maxSteps: 10,
      maxCalls: 1,
      compactTokens: 100_000,
      hardLimitTokens: 200_000,
      toolSet: AI_NATIVE_TOOL_SET,
    },
    messages3,
  );
  expect(outcome3.end).toBe('step-limit');
  expect(count3).toBe(1);
  const toolReplies3 = toolMessages(messages3);
  expect(toolReplies3.map((m) => m.toolCallId)).toEqual(['c1', 'c2', 'c3']);
  expect(JSON.parse(toolReplies3[1]!.content)).toMatchObject({ error: 'not-run-wake-ended' });
  expect(JSON.parse(toolReplies3[2]!.content)).toMatchObject({ error: 'not-run-wake-ended' });

  // 4) Output-limit cut reply executes none of its tool calls and answers all cleanly.
  let count4 = 0;
  const cutClient: ChatCompletionClient = {
    url: 'http://127.0.0.1:9/v1/chat/completions',
    complete: (() => {
      let step = 0;
      return () => {
        step++;
        return Promise.resolve({
          model: 'm',
          attempts: 1,
          finishReason: step === 1 ? 'length' : 'stop',
          message:
            step === 1
              ? say(null, [
                  toolCall('query_table', { topic: 'market' }, 'cut1'),
                  toolCall('query_table', { topic: 'jobs' }, 'cut2'),
                ])
              : say('重试完毕'),
        });
      };
    })(),
  };
  const messages4: ChatMessage[] = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'wake' },
  ];
  await runResidentAgentWake(
    {
      client: cutClient,
      model: 'm',
      connection,
      invoke: () => {
        count4++;
        return Promise.resolve({ ok: true, data: {}, revision: 1, simulationTime: 100 });
      },
      actorId: 'r1',
      signal: new AbortController().signal,
      softDeadlinePassed: undefined,
      now: () => 100,
      maxSteps: 10,
      maxCalls: 10,
      compactTokens: 100_000,
      hardLimitTokens: 200_000,
      toolSet: AI_NATIVE_TOOL_SET,
    },
    messages4,
  );
  expect(count4).toBe(0);
  const toolReplies4 = toolMessages(messages4);
  expect(toolReplies4.map((m) => m.toolCallId)).toEqual(['cut1', 'cut2']);
  expect(JSON.parse(toolReplies4[0]!.content)).toMatchObject({
    error: 'not-run-reply-cut-at-output-limit',
  });
  expect(JSON.parse(toolReplies4[1]!.content)).toMatchObject({
    error: 'not-run-reply-cut-at-output-limit',
  });
});

test('per-backend compaction thresholds adapt dynamically across local 48K/64K, cloud 256K/300K, and mid-wake fallback', async () => {
  const localTier = {
    compactTokens: 48_000,
    hardLimitTokens: 64_000,
    contextWindowTokens: 131_072,
  };
  const cloudTier = {
    compactTokens: 256_000,
    hardLimitTokens: 300_000,
    contextWindowTokens: 1_048_576,
  };
  const backendCompaction = {
    'aliyun-tokenplan-qwen4': cloudTier,
    'opencode-hy4-flash': cloudTier,
    'minimax-m31-flash': cloudTier,
    '8259cl-split': localTier,
    'i9-gpu0': localTier,
  };
  const readTrace = (dir: string, turnId: string) =>
    JSON.parse(readFileSync(join(dir, `${turnId}.json`), 'utf8')) as {
      conversation: Record<string, unknown>;
      steps: Record<string, unknown>[];
    };
  const withBackend = (
    message: ChatAssistantMessage,
    promptTokens: number,
    backend?: string,
  ): (() => Promise<ChatCompletionResult>) => {
    return () =>
      Promise.resolve({
        model: 'served-model',
        ...(backend === undefined ? {} : { backend }),
        message,
        finishReason: message.toolCalls ? 'tool_calls' : 'stop',
        usage: { promptTokens, cachedPromptTokens: 0, completionTokens: 0 },
        attempts: 1,
      });
  };
  const makeDriver = (
    dir: string,
    client: ChatCompletionClient,
    extra: Partial<ResidentAgentDriverOptions> = {},
  ) =>
    createResidentAgentDriver({
      connection,
      client,
      model: 'mixed-gateway',
      directory: dir,
      townReference: false,
      toolSet: AI_NATIVE_TOOL_SET,
      debugFeedback: false,
      compactTokens: localTier.compactTokens,
      hardLimitTokens: localTier.hardLimitTokens,
      contextWindowTokens: localTier.contextWindowTokens,
      backendCompaction,
      invoke: () =>
        Promise.resolve({ ok: true, data: { ok: true }, revision: 1, simulationTime: 1000 }),
      now: () => 1_000,
      ...extra,
    });

  const noopInvoke = () =>
    Promise.resolve({ ok: true, data: {}, revision: 1, simulationTime: 1000 });
  const runTurn = (
    driver: ReturnType<typeof createResidentAgentDriver>,
    turnId: string,
    simulationTime: number,
    revision: number,
  ) =>
    driver.run({
      actorId: 'r1',
      turnId,
      context: context(40, { simulationTime, revision }),
      signal: new AbortController().signal,
      invoke: noopInvoke,
    });

  // 1) Local backend 8259cl-split triggers L2 compaction at >= 48000 and persists lastBackend.
  const localDir = tempDir();
  const localClient = scripted([
    withBackend(say('本地答复'), 48_000, '8259cl-split'),
    withBackend(say('本地压缩交接'), 48_000, '8259cl-split'),
  ]);
  const localDriver = makeDriver(localDir, localClient.client);
  await runTurn(localDriver, 'turn-local-1', 1_000, 1);
  const localTrace = readTrace(localDir, 'turn-local-1');
  expect(localTrace.conversation).toMatchObject({
    lastBackend: '8259cl-split',
    compactTokens: 48_000,
    hardLimitTokens: 64_000,
    contextWindowTokens: 131_072,
    compaction: { reason: 'threshold' },
  });
  expect(localTrace.steps[0]?.backend).toBe('8259cl-split');
  expect(loadResidentConversation(localDir)?.lastBackend).toBe('8259cl-split');

  // 2) Cloud backend aliyun-tokenplan-qwen4 continues cleanly at 60K and 150K, compacts at 256K.
  const cloudDir = tempDir();
  const cloudClient = scripted([
    withBackend(say('云端60K'), 60_000, 'aliyun-tokenplan-qwen4'),
    withBackend(say('云端150K'), 150_000, 'aliyun-tokenplan-qwen4'),
    withBackend(say('云端256K'), 256_000, 'aliyun-tokenplan-qwen4'),
    withBackend(say('云端压缩交接'), 256_000, 'aliyun-tokenplan-qwen4'),
  ]);
  const cloudDriver = makeDriver(cloudDir, cloudClient.client);

  await runTurn(cloudDriver, 'turn-cloud-1', 1_000, 1);
  const cloudTrace1 = readTrace(cloudDir, 'turn-cloud-1');
  expect(cloudTrace1.conversation).toMatchObject({
    lastBackend: 'aliyun-tokenplan-qwen4',
    compactTokens: 256_000,
    hardLimitTokens: 300_000,
    contextWindowTokens: 1_048_576,
    kept: true,
    compactNext: false,
  });
  expect(cloudTrace1.conversation).not.toHaveProperty('compaction');
  expect(loadResidentConversation(cloudDir)).toMatchObject({
    lastBackend: 'aliyun-tokenplan-qwen4',
    sizeTokens: 60_000,
    compactNext: false,
  });

  await runTurn(cloudDriver, 'turn-cloud-2', 2_000, 2);
  const cloudTrace2 = readTrace(cloudDir, 'turn-cloud-2');
  expect(cloudTrace2.conversation).toMatchObject({
    opened: null,
    kept: true,
    lastBackend: 'aliyun-tokenplan-qwen4',
    compactTokens: 256_000,
    hardLimitTokens: 300_000,
    contextWindowTokens: 1_048_576,
    compactNext: false,
  });
  expect(cloudTrace2.conversation).not.toHaveProperty('compaction');
  expect(loadResidentConversation(cloudDir)).toMatchObject({
    lastBackend: 'aliyun-tokenplan-qwen4',
    sizeTokens: 150_000,
    compactNext: false,
  });

  await runTurn(cloudDriver, 'turn-cloud-3', 3_000, 3);
  const cloudTrace3 = readTrace(cloudDir, 'turn-cloud-3');
  expect(cloudTrace3.conversation).toMatchObject({
    opened: null,
    lastBackend: 'aliyun-tokenplan-qwen4',
    compactTokens: 256_000,
    hardLimitTokens: 300_000,
    contextWindowTokens: 1_048_576,
    compaction: { reason: 'threshold' },
  });

  // 3) High-water cloud conversation (90K) routed to 8259cl-split mid-wake compacts immediately at hard limit.
  const switchDir = tempDir();
  const switchClient = scripted([
    withBackend(say('云端90K'), 90_000, 'aliyun-tokenplan-qwen4'),
    withBackend(say(null, [call('query', { topic: 'market' })]), 90_000, '8259cl-split'),
    withBackend(say('本地硬上限交接'), 90_000, '8259cl-split'),
  ]);
  const switchDriver = makeDriver(switchDir, switchClient.client);
  await runTurn(switchDriver, 'turn-switch-1', 1_000, 1);
  expect(loadResidentConversation(switchDir)).toMatchObject({
    lastBackend: 'aliyun-tokenplan-qwen4',
    sizeTokens: 90_000,
    compactNext: false,
  });

  await runTurn(switchDriver, 'turn-switch-2', 2_000, 2);
  const switchTrace2 = readTrace(switchDir, 'turn-switch-2');
  expect(switchTrace2.conversation).toMatchObject({
    opened: null,
    lastBackend: '8259cl-split',
    compactTokens: 48_000,
    hardLimitTokens: 64_000,
    contextWindowTokens: 131_072,
    compaction: { reason: 'hard-limit' },
  });
  expect(switchTrace2.steps[0]?.backend).toBe('8259cl-split');
  expect(loadResidentConversation(switchDir)?.lastBackend).toBe('8259cl-split');

  // 4) Without backend header or backendCompaction, lastBackend/backend fields stay omitted.
  const plainDir = tempDir();
  const plainClient = scripted([withBackend(say('无头答复'), 100, undefined)]);
  const plainDriver = createResidentAgentDriver({
    connection,
    client: plainClient.client,
    model: 'plain-model',
    directory: plainDir,
    townReference: false,
    now: () => 1_000,
  });
  await runTurn(plainDriver, 'turn-plain-1', 1_000, 1);
  const plainTrace = readTrace(plainDir, 'turn-plain-1');
  expect(plainTrace.conversation).not.toHaveProperty('lastBackend');
  expect(plainTrace.steps[0]).not.toHaveProperty('backend');
  expect(loadResidentConversation(plainDir)).not.toHaveProperty('lastBackend');
});
