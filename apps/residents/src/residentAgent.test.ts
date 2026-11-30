import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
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
import { createResidentAgentDriver, type ResidentAgentDriverOptions } from './residentAgent';
import {
  RESIDENT_AGENT_PROMPT_VERSION,
  RESIDENT_AGENT_SYSTEM_PROMPT,
  residentAgentUserMessage,
} from './residentAgentPrompt';
import type { CliOutput } from './residentCli';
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
const context = (maxCallsPerTurn = 40) => ({
  identity: {
    id: 'r1',
    displayName: '市民1',
    background: '原始背景',
    provenance: 'initial-background',
  },
  wakeReason: 'free-activity',
  simulationTime: 1_000,
  budget: { maxCallsPerTurn, usedCalls: 0 },
  cognition: { items: [], total: 0 },
  memories: { items: [], total: 0 },
});
let callCounter = 0;
const call = (command: unknown, name = 'town') => ({
  id: `c${++callCounter}`,
  name,
  arguments: typeof command === 'string' ? JSON.stringify({ command }) : JSON.stringify(command),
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
/** A provider that answers from a script and records what it was sent. */
function scripted(steps: Step[]) {
  const requests: { messages: ChatMessage[]; toolChoice: string | undefined }[] = [];
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: async (request) => {
      requests.push({
        messages: structuredClone([...request.messages]),
        toolChoice: request.toolChoice,
      });
      const step = steps.shift();
      if (step === undefined) throw new Error('script exhausted');
      if (step instanceof Error) throw step;
      if (typeof step === 'function') return step(request);
      return {
        model: 'fixture-model',
        message: step,
        finishReason: step.toolCalls ? 'tool_calls' : 'stop',
        usage: { promptTokens: 100, cachedPromptTokens: 60, completionTokens: 10 },
        attempts: 1,
      };
    },
  };
  return { client, requests };
}
/** A command runner that records argv and the connection it was given. */
function runner(answer: (argv: readonly string[]) => CliOutput = () => ok({ done: true })) {
  const runs: { argv: readonly string[]; connection: TownConnection }[] = [];
  return {
    runs,
    runCommand: (argv: readonly string[], used: TownConnection) => {
      runs.push({ argv, connection: used });
      return Promise.resolve(answer(argv));
    },
  };
}
const ok = (data: unknown): CliOutput => ({
  exitCode: 0,
  output: JSON.stringify({ ok: true, data, revision: 1, simulationTime: 1 }, null, 2),
});
const refused = (error: string): CliOutput => ({
  exitCode: 1,
  output: JSON.stringify({ ok: false, error }),
});
function driverWith(
  steps: Step[],
  answer?: (argv: readonly string[]) => CliOutput,
  extra: Pick<ResidentAgentDriverOptions, 'maxConversationChars' | 'loadTownReference'> = {},
) {
  const directory = join(tempDir(), 'agent', 'r1');
  const provider = scripted(steps);
  const commands = runner(answer);
  const driver = createResidentAgentDriver({
    connection,
    client: provider.client,
    model: 'fixture-model',
    directory,
    runCommand: commands.runCommand,
    ...extra,
  });
  const run = (signal = new AbortController().signal, maxCalls = 40) =>
    driver.run({
      actorId: 'r1',
      turnId: 'turn-1',
      context: context(maxCalls),
      signal,
      invoke: () => Promise.reject(new Error('the agent driver uses the CLI, not invoke')),
    });
  const trace = () =>
    JSON.parse(readFileSync(join(directory, 'turn-1.json'), 'utf8')) as Record<string, unknown>;
  return { driver, run, provider, commands, directory, trace };
}
const toolMessages = (messages: ChatMessage[]) =>
  messages.filter((m): m is Extract<ChatMessage, { role: 'tool' }> => m.role === 'tool');

test('a tool call runs the command as the resident, the result goes back, the final text is the handoff', async () => {
  const observe = call('city observe --view self');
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
  expect(t.commands.runs).toEqual([{ argv: ['city', 'observe', '--view', 'self'], connection }]);
  const [first, second] = t.provider.requests;
  // A fresh conversation: static system prompt, then identity + context, nothing else.
  expect(first!.messages).toHaveLength(2);
  expect(first!.messages[0]).toEqual({ role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT });
  const user = first!.messages[1]!.content!;
  expect(user).toMatch(
    /^YOUR IDENTITY[^\n]*\n\{"id":"r1","displayName":"市民1","background":"原始背景"/,
  );
  expect(user).toContain('WHY YOU ARE AWAKE NOW: free-activity');
  expect(user).not.toContain(connection.token);
  expect(toolMessages(second!.messages)).toEqual([
    { role: 'tool', toolCallId: observe.id, content: ok({ done: true }).output },
  ]);
  const trace = t.trace();
  expect(trace).toMatchObject({
    driver: 'agent',
    promptVersion: RESIDENT_AGENT_PROMPT_VERSION,
    model: 'fixture-model',
    endpointHost: 'llm.example.test',
    status: 'completed',
    end: 'reply',
  });
  expect(
    (trace.messages as { role: string; command?: string }[]).find((m) => m.role === 'tool'),
  ).toMatchObject({ command: 'town city observe --view self', exitCode: 0 });
  expect(JSON.stringify(trace)).not.toContain(connection.token);
  expect(statSync(join(t.directory, 'turn-1.json')).mode & 0o777).toBe(0o600);
  expect(readdirSync(join(t.directory, '..')).some((f) => f.startsWith('system-prompt-'))).toBe(
    true,
  );
});

test('a successful schedule wait ends the turn; its summary is the handoff, before any text in the same reply', async () => {
  const waitCall = call("town schedule wait --until 5000 --summary '等回信'");
  const t = driverWith([say(null, [waitCall, call('messages list')])], () =>
    ok({ status: 'waiting' }),
  );
  const result = await t.run();
  expect(result).toMatchObject({ status: 'completed', summary: '等回信' });
  // Nothing runs after the wait, and no further completion is requested.
  expect(t.commands.runs.map((r) => r.argv.slice(0, 2))).toEqual([['schedule', 'wait']]);
  expect(t.provider.requests).toHaveLength(1);
  expect(t.trace()).toMatchObject({ end: 'waiting' });

  const withText = driverWith(
    [say('我去等邻居回信。', [call("schedule wait --until 5000 --summary '等邻居回信'")])],
    () => ok({ status: 'waiting' }),
  );
  expect((await withText.run()).summary).toBe('等邻居回信');
  // A refused wait does not end the turn.
  const refusedWait = driverWith(
    [say(null, [call("schedule wait --until 1 --summary 'x'")]), say('没等成。')],
    () => refused('wait-must-be-in-future'),
  );
  expect(await refusedWait.run()).toMatchObject({ summary: '没等成。' });
  expect(refusedWait.provider.requests).toHaveLength(2);
});

test('budget exhaustion stops acting and asks once, without tools, for the handoff', async () => {
  const t = driverWith(
    [
      say(null, [call('city observe --view self'), call('memory search')]),
      say('预算用完了，下次继续。'),
    ],
    () => refused('turn-budget-exhausted'),
  );
  const result = await t.run();
  expect(result).toMatchObject({ status: 'completed', summary: '预算用完了，下次继续。' });
  expect(t.commands.runs).toHaveLength(1);
  const closing = t.provider.requests[1]!;
  expect(closing.toolChoice).toBe('none');
  expect(toolMessages(closing.messages).map((m) => JSON.parse(m.content) as unknown)).toEqual([
    { ok: false, error: 'turn-budget-exhausted' },
    { ok: false, error: 'not-run-opportunity-ended' },
  ]);
  expect(closing.messages.at(-1)).toMatchObject({ role: 'user' });
  expect(closing.messages.at(-1)!.content).toContain('budget-exhausted');
  expect(t.trace()).toMatchObject({ end: 'budget-exhausted' });
});

test('steps are capped at the policy maxCallsPerTurn, then one closing completion', async () => {
  const t = driverWith([
    say(null, [call('help')]),
    say(null, [call('help')]),
    say(null, [call('help')]), // closing: tool calls are ignored
  ]);
  const result = await t.run(undefined, 2);
  expect(t.provider.requests.map((r) => r.toolChoice)).toEqual([undefined, undefined, 'none']);
  expect(t.commands.runs).toHaveLength(2);
  expect(result).toMatchObject({ status: 'completed' });
  expect(t.trace()).toMatchObject({ end: 'step-limit' });
});

test('abort or timeout ends the turn as a provider error and runs nothing further', async () => {
  const controller = new AbortController();
  const t = driverWith(
    [say(null, [call('city observe --view self'), call('memory search')]), say('unused')],
    (argv) => {
      if (argv[0] === 'city') controller.abort(new Error('opportunity-timeout'));
      return ok({});
    },
  );
  const result = await t.run(controller.signal);
  expect(result.status).toBe('provider-error');
  expect(t.commands.runs).toHaveLength(1);
  expect(t.provider.requests).toHaveLength(1);
  expect(t.trace()).toMatchObject({ end: 'aborted', status: 'provider-error' });

  const timeout = AbortSignal.timeout(20);
  const hanging = driverWith([
    (request) =>
      new Promise<never>((_resolve, reject) =>
        request.signal!.addEventListener('abort', () => reject(request.signal!.reason as Error)),
      ),
  ]);
  expect(await hanging.run(timeout)).toMatchObject({ status: 'provider-error' });
  expect(hanging.trace()).toMatchObject({ end: 'aborted', usage: { townCommands: 0 } });
});

test('parallel tool calls run sequentially in order and each gets its own result', async () => {
  const order: string[] = [];
  const calls = [call('city observe --view self'), call('memory search'), call('messages list')];
  const t = driverWith([say(null, calls), say('完成')], (argv) => {
    order.push(argv.join(' '));
    return ok({ index: order.length });
  });
  await t.run();
  expect(order).toEqual(['city observe --view self', 'memory search', 'messages list']);
  const results = toolMessages(t.provider.requests[1]!.messages);
  expect(results.map((m) => m.toolCallId)).toEqual(calls.map((c) => c.id));
  expect(results.map((m) => (JSON.parse(m.content) as { data: unknown }).data)).toEqual([
    { index: 1 },
    { index: 2 },
    { index: 3 },
  ]);
});

test('malformed arguments, unknown tools and refused grammar go back to the model as tool errors', async () => {
  const t = driverWith([
    say(null, [
      { id: 'bad-json', name: 'town', arguments: '{"command": ' },
      { id: 'no-command', name: 'town', arguments: '{"cmd":"help"}' },
      { id: 'other-tool', name: 'bash', arguments: '{"command":"ls"}' },
      {
        id: 'pipe',
        name: 'town',
        arguments: JSON.stringify({ command: 'city observe --view self | cat' }),
      },
      {
        id: 'redirect',
        name: 'town',
        arguments: JSON.stringify({ command: 'town wiki > out.txt' }),
      },
      { id: 'chain', name: 'town', arguments: JSON.stringify({ command: 'help; rm -rf /' }) },
      {
        id: 'expand',
        name: 'town',
        arguments: JSON.stringify({ command: 'messages send --content "$HOME"' }),
      },
    ]),
    say('这些命令格式不对。'),
  ]);
  const result = await t.run();
  expect(result.status).toBe('completed');
  expect(t.commands.runs).toEqual([]);
  const errors = toolMessages(t.provider.requests[1]!.messages).map(
    (m) => [m.toolCallId, (JSON.parse(m.content) as { ok: boolean; error: string }).error] as const,
  );
  expect(errors).toEqual([
    ['bad-json', 'invalid-tool-arguments-json'],
    ['no-command', 'invalid-tool-arguments-expected-command-string'],
    ['other-tool', 'unknown-tool:bash'],
    ['pipe', 'shell-operators-not-supported'],
    ['redirect', 'shell-operators-not-supported'],
    ['chain', 'shell-operators-not-supported'],
    ['expand', 'shell-expansion-not-supported-use-single-quotes'],
  ]);
  expect(t.trace()).toMatchObject({ usage: { townCommands: 0 } });
});

test('under the character budget the oldest results are replaced by a stub; the newest stay', async () => {
  const big = (argv: readonly string[]) => ok({ text: `${argv.join(' ')}:${'x'.repeat(3000)}` });
  const t = driverWith(
    [
      say(null, [call('memory search --query a')]),
      say(null, [call('memory search --query b')]),
      say(null, [call('memory search --query c')]),
      say('读完了'),
    ],
    big,
    { maxConversationChars: RESIDENT_AGENT_SYSTEM_PROMPT.length + 2000 + 7000 },
  );
  await t.run();
  const last = toolMessages(t.provider.requests[3]!.messages);
  expect(JSON.parse(last[0]!.content)).toEqual({
    command: 'town memory search --query a',
    note: 'result elided to keep this conversation short; re-run to read',
  });
  expect(last[2]!.content).toContain('memory search --query c:');
  // The trace keeps the original output of elided results.
  const traced = (t.trace().messages as { role: string; output?: string }[]).filter(
    (m) => m.role === 'tool',
  );
  expect(traced[0]!.output).toContain('memory search --query a:xxx');
});

test('a long conversation rewrites its history rarely, so the prompt cache survives', async () => {
  const big = (argv: readonly string[]) => ok({ text: `${argv.join(' ')}:${'x'.repeat(3000)}` });
  const queries = 'abcdefghij'.split('');
  const t = driverWith(
    [...queries.map((q) => say(null, [call(`memory search --query ${q}`)])), say('读完了')],
    big,
    { maxConversationChars: RESIDENT_AGENT_SYSTEM_PROMPT.length + 2000 + 13000 },
  );
  await t.run();
  // A request whose earlier messages differ from what the previous request sent breaks the
  // provider's cached prefix. Trimming on every step past the budget broke it six times here.
  const requests = t.provider.requests;
  let rewrites = 0;
  for (let i = 1; i < requests.length; i++) {
    const before = requests[i - 1]!.messages;
    const now = requests[i]!.messages.slice(0, before.length);
    if (JSON.stringify(now) !== JSON.stringify(before)) rewrites++;
  }
  expect(rewrites).toBeGreaterThan(0);
  expect(rewrites).toBeLessThanOrEqual(2);
  // The newest results are always whole.
  expect(toolMessages(requests.at(-1)!.messages).at(-1)!.content).toContain('query j:');
});

test('provider failure before any command vs after commands: both are provider errors, counted apart', async () => {
  const before = driverWith([
    new ChatCompletionError('chat completion failed with HTTP 503', true, 503, 3),
  ]);
  const early = await before.run();
  expect(early.status).toBe('provider-error');
  expect(early.usage).toMatchObject({ townCommands: 0 });
  expect(before.trace()).toMatchObject({ end: 'provider-error' });
  expect(String(before.trace().error)).toContain('503');

  const after = driverWith([
    say('先发个消息', [call("messages send --recipient-id r2 --content '你好'")]),
    new Error('socket hang up'),
  ]);
  const late = await after.run();
  expect(late).toMatchObject({ status: 'provider-error', summary: '先发个消息' });
  expect(late.usage).toMatchObject({ townCommands: 1 });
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
  const driver = createResidentAgentDriver({ connection, client, model: 'm', directory });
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

test('against the real authority: commits carry the token identity; failure before a call requeues', async () => {
  const root = tempDir();
  const manifest = createOpenSocietyManifest({ count: 2 });
  const runtime = new OpenSocietyRuntime(root, manifest);
  cleanup.push(() => runtime.close());
  const ids = manifest.residents.map((r) => r.id);
  const credentials = loadResidentCredentials(root, ids);
  const server = await startResidentServer(runtime, credentials);
  cleanup.push(() => server.close());
  const [a, b] = ids as [string, string];
  const runAs = async (actorId: string, steps: Step[]) => {
    const turn = runtime.beginTurn(actorId);
    const driver = createResidentAgentDriver({
      connection: { endpoint: server.url, token: credentials.residents[actorId]! },
      client: scripted(steps).client,
      model: 'fixture-model',
      directory: join(root, 'agent', actorId),
    });
    const result = await driver.run({
      actorId,
      turnId: turn.id,
      context: runtime.context(actorId),
      signal: AbortSignal.timeout(20_000),
      invoke: () => Promise.reject(new Error('unused')),
    });
    return runtime.finishTurn(actorId, {
      ...result,
      ...(result.status === 'provider-error' ? { requeue: true as const } : {}),
    });
  };
  const until = runtime.state.world.clock.now + 3_600_000;
  const finished = await runAs(a, [
    say(null, [call(`messages send --recipient-id ${b} --content 'hello from me'`)]),
    say(null, [call(`town schedule wait --until ${until} --summary '等${b}回信'`)]),
  ]);
  expect(finished).toMatchObject({ status: 'waiting', calls: 2, summary: `等${b}回信` });
  const message = Object.values(runtime.state.information.messages).find(
    (m) => m.content === 'hello from me',
  );
  expect(message).toMatchObject({ senderId: a, recipientId: b });
  const handedBack = await runAs(b, [new ChatCompletionError('HTTP 503', true, 503)]);
  expect(handedBack).toMatchObject({ status: 'provider-error', requeued: true, calls: 0 });
});

test('the town reference leads the first user message, byte-identical for two residents at two times', async () => {
  const root = tempDir();
  const manifest = createOpenSocietyManifest({ count: 2 });
  const runtime = new OpenSocietyRuntime(root, manifest);
  cleanup.push(() => runtime.close());
  const ids = manifest.residents.map((r) => r.id);
  const credentials = loadResidentCredentials(root, ids);
  const server = await startResidentServer(runtime, credentials);
  cleanup.push(() => server.close());
  const firstUserMessage = async (actorId: string, townReference?: boolean) => {
    const provider = scripted([say('醒了一下，没有做什么。')]);
    const turn = runtime.beginTurn(actorId);
    const context = runtime.context(actorId);
    const directory = join(root, 'agent', actorId);
    const result = await createResidentAgentDriver({
      connection: { endpoint: server.url, token: credentials.residents[actorId]! },
      client: provider.client,
      model: 'fixture-model',
      directory,
      ...(townReference === undefined ? {} : { townReference }),
    }).run({
      actorId,
      turnId: turn.id,
      context,
      signal: AbortSignal.timeout(20_000),
      invoke: () => Promise.reject(new Error('unused')),
    });
    runtime.finishTurn(actorId, result);
    const trace = JSON.parse(readFileSync(join(directory, `${turn.id}.json`), 'utf8')) as {
      townReference: unknown;
      messages: Record<string, unknown>[];
    };
    return {
      sent: provider.requests[0]!.messages,
      user: residentAgentUserMessage(residentCliContext(context)),
      trace,
    };
  };
  const [a, b] = ids as [string, string];
  const reference = runtime.townReference();
  const early = await firstUserMessage(a);
  expect(runtime.advanceTime(3_600_000, 'reference-hour').ok).toBe(true);
  const later = await firstUserMessage(b);
  // The prefix up to the end of the reference is the same bytes for both, then each one's own.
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
      join(root, 'agent', `town-reference-${reference.digest.slice(0, 16)}.txt`),
      'utf8',
    ),
  ).toBe(reference.text);
  // Off: exactly the messages without it, and no read of the reference.
  const off = await firstUserMessage(a, false);
  expect(off.sent).toEqual([
    { role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT },
    { role: 'user', content: off.user },
  ]);
  expect(off.trace.townReference).toBe('off');
  // No token reaches the reference.
  for (const token of Object.values(credentials.residents))
    expect(reference.text).not.toContain(token);
});

test('an unreadable reference is left out and recorded; the opportunity still runs', async () => {
  const t = driverWith([say('今天先休息。')], undefined, {
    loadTownReference: () => Promise.reject(new Error('town-http-404')),
  });
  expect(await t.run()).toMatchObject({ status: 'completed', summary: '今天先休息。' });
  expect(t.provider.requests[0]!.messages[1]!.content).toMatch(/^YOUR IDENTITY/);
  expect(t.trace().townReference).toEqual({ error: 'town-http-404' });
});
