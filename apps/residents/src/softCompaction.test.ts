/**
 * Unified continuing-conversation soft compaction (2026-12-16): one parameterised pipeline for
 * every model tier. Level 1 shortens older tool outputs in place at the soft watermark; level 2
 * folds earlier turns at `compactTokens`, keeps a near-verbatim tail of `tailTokens` and continues
 * the same conversation after the memory flush hook; level 3 keeps the hard-limit / overflow
 * fallback. Configured thresholds replace the old 8k/16k dossier caps; old `compactNext` archives
 * still open a new conversation, and the static system prompt + tools stay byte-identical.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type {
  ChatAssistantMessage,
  ChatCompletionClient,
  ChatCompletionRequest,
  ChatMessage,
} from '@aivilization/llm';
import { createResidentAgentDriver, loadResidentConversation } from './residentAgent';
import { saveResidentConversation } from './residentConversation';
import { RESIDENT_AGENT_SYSTEM_PROMPT } from './residentAgentPrompt';
import type { ResidentMemoryHook } from './memory/compactionHook';
import type { WorkingMemory } from './memory/workingMemory';
import { SOFT_COMPACTED_SUFFIX } from './softCompaction';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const directory = () => {
  const dir = mkdtempSync(join(tmpdir(), 'soft-compaction-'));
  dirs.push(dir);
  return join(dir, 'agent', 'r1');
};
type Sent = Omit<ChatCompletionRequest, 'signal'>;
type Step =
  | ChatAssistantMessage
  | Error
  | ((request: ChatCompletionRequest) => Promise<{
      model: string;
      message: ChatAssistantMessage;
      finishReason: 'stop' | 'tool_calls';
      usage: { promptTokens: number; cachedPromptTokens: number; completionTokens: number };
      attempts: number;
    }>);
function scripted(steps: Step[], promptTokens = 10) {
  const requests: Sent[] = [];
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: async (request) => {
      const { signal, ...sent } = request;
      void signal;
      requests.push(structuredClone(sent));
      const step = steps.shift();
      if (step === undefined) throw new Error('script exhausted');
      if (step instanceof Error) throw step;
      if (typeof step === 'function') return step(request);
      return {
        model: 'm',
        message: step,
        finishReason: step.toolCalls ? 'tool_calls' : 'stop',
        usage: { promptTokens, cachedPromptTokens: 0, completionTokens: 10 },
        attempts: 1,
      };
    },
  };
  return { client, requests };
}
let callCounter = 0;
const call = (name: string, args: unknown = {}) => ({
  id: `c${++callCounter}`,
  name,
  arguments: JSON.stringify(args),
});
const say = (
  content: string | null,
  calls: ReturnType<typeof call>[] = [],
): ChatAssistantMessage => ({
  role: 'assistant',
  content,
  ...(calls.length > 0 ? { toolCalls: calls } : {}),
});
const okResult = (data: unknown) => ({ ok: true, data, revision: 1, simulationTime: 1 });
const context = (extra: Record<string, unknown> = {}) => ({
  identity: {
    id: 'r1',
    displayName: '市民1',
    background: '原始背景',
    provenance: 'initial-background',
  },
  wakeReason: 'free-activity',
  simulationTime: 1_000,
  revision: 1,
  budget: { maxCallsPerTurn: 40, usedCalls: 0 },
  cognition: { items: [], total: 0 },
  memories: { items: [], total: 0 },
  ...extra,
});
const connection = { endpoint: 'http://127.0.0.1:1', token: 'soft-compaction-test-token' };
const wakeOf = (turnId: string, ctx: Record<string, unknown>) => ({
  actorId: 'r1',
  turnId,
  context: ctx,
  signal: new AbortController().signal,
  invoke: () => Promise.reject(new Error('unused')),
});
const toolMessagesOf = (messages: readonly ChatMessage[]) =>
  messages.filter((m): m is Extract<ChatMessage, { role: 'tool' }> => m.role === 'tool');

test('level 1: older bulky tool results are softly compacted in place at the configured watermark and char threshold; system/opening/newest step stay untouched and no extra town calls happen', async () => {
  const big = 'x'.repeat(400);
  const run = async (options: { softCompactTokens: number; toolSoftCompactChars: number }) => {
    const dir = directory();
    const provider = scripted(
      [
        say(null, [call('city_observe', { view: 'self' })]),
        say(null, [call('city_observe', { view: 'market' })]),
        say('done'),
      ],
      10,
    );
    let invocations = 0;
    const driver = createResidentAgentDriver({
      connection,
      client: provider.client,
      model: 'm',
      directory: dir,
      townReference: false,
      invoke: () => {
        invocations++;
        return Promise.resolve(okResult({ here: 'market', id: `record-${invocations}`, big }));
      },
      compactTokens: 10_000_000,
      hardLimitTokens: 11_000_000,
      contextWindowTokens: 12_000_000,
      ...options,
    });
    const result = await driver.run(wakeOf('turn-1', context()));
    return { dir, provider, invocations, result };
  };

  const compacted = await run({ softCompactTokens: 1, toolSoftCompactChars: 50 });
  expect(compacted.invocations).toBe(2);
  expect(compacted.result.usage).toMatchObject({ townCommands: 2 });
  const requests = compacted.provider.requests;
  expect(requests).toHaveLength(3);
  // The third request follows two completed steps: the first result is compacted, the newest
  // step's result is still verbatim, and the shared prefix is unchanged.
  const third = requests[2]!.messages;
  expect(third[0]).toEqual({ role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT });
  expect(third[1]).toEqual(requests[0]!.messages[1]);
  const tools = toolMessagesOf(third);
  expect(tools).toHaveLength(2);
  expect(tools[0]!.content).toContain('ok:true');
  expect(tools[0]!.content).toContain('here:market');
  expect(tools[0]!.content).toContain('id:record-1');
  expect(tools[0]!.content.endsWith(SOFT_COMPACTED_SUFFIX)).toBe(true);
  expect(tools[0]!.content).not.toContain(big);
  expect(tools[1]!.content).toContain(big);
  expect(tools[1]!.content.endsWith(SOFT_COMPACTED_SUFFIX)).toBe(false);
  // The compaction is saved with the conversation, so the next wake keeps it.
  const saved = loadResidentConversation(compacted.dir)!;
  const savedTools = toolMessagesOf(saved.messages);
  expect(savedTools[0]!.content.endsWith(SOFT_COMPACTED_SUFFIX)).toBe(true);
  expect(savedTools[1]!.content).not.toContain('[已软压缩');

  // Above the watermark nothing is rewritten.
  const underWatermark = await run({ softCompactTokens: 9_000_000, toolSoftCompactChars: 50 });
  const untouched = toolMessagesOf(underWatermark.provider.requests[2]!.messages);
  expect(untouched[0]!.content).toContain(big);
  expect(untouched[0]!.content.endsWith(SOFT_COMPACTED_SUFFIX)).toBe(false);
  // Below the configured char threshold nothing is compacted either.
  const underChars = await run({ softCompactTokens: 1, toolSoftCompactChars: 5_000 });
  expect(
    toolMessagesOf(underChars.provider.requests[2]!.messages)[0]!.content.endsWith(
      SOFT_COMPACTED_SUFFIX,
    ),
  ).toBe(false);
});

test('immediate compaction: an oversized tool result is compacted on arrival with its record references kept, without waiting for a watermark', async () => {
  const dir = directory();
  const provider = scripted([say(null, [call('city_observe', { view: 'self' })]), say('done')], 10);
  const driver = createResidentAgentDriver({
    connection,
    client: provider.client,
    model: 'm',
    directory: dir,
    townReference: false,
    invoke: () =>
      Promise.resolve(
        okResult({
          id: 'record-big',
          items: [{ ref: 'msg-big', blob: 'x'.repeat(30_000) }],
        }),
      ),
    // High thresholds: this is the arrival cap, not the level-1 watermark.
    compactTokens: 10_000_000,
    hardLimitTokens: 11_000_000,
    contextWindowTokens: 12_000_000,
  });
  await driver.run(wakeOf('turn-1', context()));
  const sent = toolMessagesOf(provider.requests[1]!.messages).at(-1)!.content;
  expect(sent).toContain('id:record-big');
  expect(sent).toContain('ref:msg-big');
  expect(sent).toContain('items:1项');
  expect(sent.endsWith(SOFT_COMPACTED_SUFFIX)).toBe(true);
  expect(sent.length).toBeLessThan(1_000);
  expect(sent).not.toContain('x'.repeat(100));
  expect(toolMessagesOf(loadResidentConversation(dir)!.messages)[0]!.content).toBe(sent);
});

test('level 2: compaction folds earlier turns, keeps the configured tailTokens nearly verbatim, reloads the context and continues the same conversation', async () => {
  const run = async (tailTokens: number) => {
    const dir = directory();
    const provider = scripted(
      [
        say(null, [call('city_observe', { view: 'self' })]),
        say(null, [call('city_observe', { view: 'market' })]),
        say('收尾。'),
        say(''), // the notebook-only step
        say('交接：继续。'), // the closing / memory flush
        say('下一步。'),
        say(''), // next wake's notebook-only step
        say('交接二。'),
      ],
      100,
    );
    const driver = createResidentAgentDriver({
      connection,
      client: provider.client,
      model: 'm',
      directory: dir,
      townReference: false,
      invoke: () => Promise.resolve(okResult({ here: 'market', id: 'rec', note: 'n'.repeat(100) })),
      compactTokens: 100,
      hardLimitTokens: 220,
      tailTokens,
      // Keep level 1 out of this test's way: the level-2 tail is what is measured.
      toolSoftCompactChars: 1_000_000,
    });
    const first = await driver.run(wakeOf('turn-1', context({ marker: 'town-ledger-now' })));
    const saved = loadResidentConversation(dir)!;
    const trace = JSON.parse(readFileSync(join(dir, 'turn-1.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    await driver.run(
      wakeOf('turn-2', context({ simulationTime: 2_000, marker: 'town-ledger-now' })),
    );
    return { dir, provider, first, saved, trace };
  };

  const small = await run(30);
  expect(small.first.summary).toBe('交接：继续。');
  expect(small.saved).toMatchObject({ id: 'conversation-turn-1', compactNext: false });
  expect(small.saved.messages).toHaveLength(3);
  expect(small.saved.messages[0]).toEqual({
    role: 'system',
    content: RESIDENT_AGENT_SYSTEM_PROMPT,
  });
  expect(String(small.saved.messages[1]?.content)).toContain(
    'EARLIER CONVERSATION COMPACTED IN PLACE',
  );
  expect(String(small.saved.messages[1]?.content)).toContain('town-ledger-now');
  expect(String(small.saved.messages[1]?.content)).toContain('YOUR HANDOFF BEFORE THIS COMPACTION');
  expect(small.saved.messages[2]).toEqual({ role: 'assistant', content: '收尾。' });
  expect(small.trace).toMatchObject({
    conversation: {
      id: 'conversation-turn-1',
      compactNext: false,
      compaction: { reason: 'threshold', tailTokens: 30, afterMessages: 3 },
    },
  });
  // The next wake continues the same conversation, appending a wake message to the compacted
  // prefix; system prompt and tools remain the shared static prefix.
  const next = small.provider.requests[5]!;
  expect(next.messages.slice(0, small.saved.messages.length)).toEqual(small.saved.messages);
  expect(next.messages.length).toBe(small.saved.messages.length + 1);
  expect(String(next.messages.at(-1)?.content)).toContain('WAKE: simulationTime 2000');
  expect(next.messages[0]).toEqual(small.provider.requests[0]!.messages[0]);
  expect(JSON.stringify(next.tools)).toBe(JSON.stringify(small.provider.requests[0]!.tools));

  // A larger tail keeps more recent turns nearly verbatim in the same conversation.
  const large = await run(5_000);
  expect(large.saved.messages.length).toBeGreaterThan(small.saved.messages.length);
  expect(large.saved.messages.some((m) => m.role === 'assistant' && m.content === '收尾。')).toBe(
    true,
  );
  expect(toolMessagesOf(large.saved.messages)).toHaveLength(2);
  expect(toolMessagesOf(large.saved.messages)[0]!.content).toContain('rec');
});

const emptyMemory = (): WorkingMemory => ({
  checkpoint: undefined,
  episodes: [],
  pending: [],
  nextSeq: 1,
  jots: [],
  nextJotSeq: 1,
  consolidation: undefined,
  consolidationAt: undefined,
});

test('resident-memory-v2 adapter: flush before compaction, reload disk memory after, and continue with the adapter opening', async () => {
  const dir = directory();
  const provider = scripted(
    [
      say('hello'),
      say(''), // notebook-only step
      say('FLUSH REPLY'), // the memory flush prompt's reply
      say('second'),
      say(''), // wake 2 notebook-only step
      say('second flush'),
    ],
    100,
  );
  let state = emptyMemory();
  const recordCalls: Parameters<ResidentMemoryHook['recordWake']>[0][] = [];
  const reloaded: WorkingMemory = {
    checkpoint: {
      type: 'checkpoint',
      through: 1,
      turnId: 'turn-1',
      at: 0,
      text: 'from-disk',
      unknownRefs: [],
      promptVersion: 'resident-memory-v2-test',
    },
    episodes: [],
    pending: [],
    nextSeq: 2,
    jots: [],
    nextJotSeq: 1,
    consolidation: undefined,
    consolidationAt: undefined,
  };
  const hook: ResidentMemoryHook = {
    policy: 'resident-memory-v2-test',
    load: () => state,
    newConversationOpening: () => 'INITIAL MEMORY',
    continuedWakeSuffix: (_state, reading) =>
      `CONT E${reading.seq} through ${reading.through ?? 'none'}`,
    compactionPrompt: () => 'FLUSH MEMORY',
    recordWake: (input) => {
      recordCalls.push(input);
      state = reloaded;
      return {
        trace: {
          policy: 'resident-memory-v2-test',
          episode: 1,
          checkpoint: { kept: true, unknownRefs: [] },
        },
        state: reloaded,
        episodeSeq: 1,
      };
    },
    compactionOpening: (current) => `RELOADED MEMORY ${current.checkpoint?.text ?? ''}`,
  };
  const driver = createResidentAgentDriver({
    connection,
    client: provider.client,
    model: 'm',
    directory: dir,
    townReference: false,
    invoke: () => Promise.resolve(okResult({ done: true })),
    compactTokens: 100,
    hardLimitTokens: 220,
    memoryHook: hook,
  });
  await driver.run(wakeOf('turn-1', context()));
  // The flush request asked the adapter's compaction prompt with no tools, after the notebook.
  expect(provider.requests[2]!.toolChoice).toBe('none');
  expect(String(provider.requests[2]!.messages.at(-1)?.content)).toBe('FLUSH MEMORY');
  expect(recordCalls).toHaveLength(1);
  expect(recordCalls[0]).toMatchObject({ closingText: 'FLUSH REPLY', startIndex: 0 });
  const saved = loadResidentConversation(dir)!;
  expect(saved.memoryThrough).toBe(1);
  const compactedOpening = String(saved.messages[1]?.content);
  expect(compactedOpening).toContain('RELOADED MEMORY from-disk');
  expect(compactedOpening).not.toContain('INITIAL MEMORY');
  // Life-centred six layers, shared prefix first: identity, long-term memory, relevant scene,
  // latest event, then the in-place compaction note; no role-play framing in the shared prompt.
  expect(RESIDENT_AGENT_SYSTEM_PROMPT).toMatch(/^You live in this town/u);
  expect(RESIDENT_AGENT_SYSTEM_PROMPT).not.toMatch(/simulated town|not an assistant|role-play/u);
  const order = [
    compactedOpening.indexOf('YOUR IDENTITY'),
    compactedOpening.indexOf('RELOADED MEMORY from-disk'),
    compactedOpening.indexOf('CURRENT AUTHENTICATED CONTEXT'),
    compactedOpening.indexOf('WHY YOU ARE AWAKE NOW'),
    compactedOpening.indexOf('EARLIER CONVERSATION COMPACTED IN PLACE'),
  ];
  expect(order.every((index) => index >= 0)).toBe(true);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  const trace = JSON.parse(readFileSync(join(dir, 'turn-1.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  expect(trace).toMatchObject({
    memory: { policy: 'resident-memory-v2-test', episode: 1, checkpoint: { kept: true } },
    conversation: { compaction: { reason: 'threshold' } },
  });

  await driver.run(wakeOf('turn-2', context({ simulationTime: 2_000 })));
  const wakeMessage = String(provider.requests[3]!.messages.at(-1)?.content);
  expect(wakeMessage).toContain('CONT E2 through 1');
});

test('historical compatibility: a saved conversation marked compactNext still opens a new conversation with reason compaction', async () => {
  const dir = directory();
  const provider = scripted([say('first'), say('second')]);
  const driver = createResidentAgentDriver({
    connection,
    client: provider.client,
    model: 'm',
    directory: dir,
    townReference: false,
    invoke: () => Promise.resolve(okResult({ done: true })),
  });
  await driver.run(wakeOf('turn-1', context()));
  const saved = loadResidentConversation(dir)!;
  saveResidentConversation(dir, { ...saved, compactNext: true });
  await driver.run(wakeOf('turn-2', context({ simulationTime: 2_000 })));
  expect(provider.requests[1]!.messages).toHaveLength(2);
  const trace = JSON.parse(readFileSync(join(dir, 'turn-2.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  expect(trace).toMatchObject({
    conversation: { id: 'conversation-turn-2', opened: 'compaction', startIndex: 0 },
  });
});

test('prefix cache: system prompt and tools are byte-identical across towns, residents and the memory setting', async () => {
  const reference = (town: string) => () =>
    Promise.resolve({
      version: 'town-reference-v1',
      digest: town,
      text: `TOWN REFERENCE (town-reference-v1)\n\nPLACES: ${town} square.`,
    });
  const firsts: { system: unknown; tools: string; user: string }[] = [];
  for (const [town, resident, memory] of [
    ['town-a', 'r1', false],
    ['town-b', 'r1', true],
    ['town-b', 'r9', false],
  ] as const) {
    const provider = scripted([say('好。')]);
    await createResidentAgentDriver({
      connection,
      client: provider.client,
      model: 'm',
      directory: directory(),
      invoke: () => Promise.resolve(okResult({ done: true })),
      loadTownReference: reference(town),
      ...(memory ? { memory: 'memory-continuity-v1' as const } : {}),
    }).run({ ...wakeOf('turn-1', context()), actorId: resident });
    const first = provider.requests[0]!;
    firsts.push({
      system: first.messages[0],
      tools: JSON.stringify(first.tools),
      user: String(first.messages[1]?.content),
    });
  }
  expect(new Set(firsts.map((item) => JSON.stringify(item.system))).size).toBe(1);
  expect(new Set(firsts.map((item) => item.tools)).size).toBe(1);
  expect(firsts.every((item) => item.system !== null)).toBe(true);
  for (const item of firsts) expect(item.user).toMatch(/^TOWN REFERENCE/u);
});
