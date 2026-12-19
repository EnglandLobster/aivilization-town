import { ChatCompletionError, chatCompletionRequestBody } from '@aivilization/llm';
import { softCompactToolResult } from './softCompaction';
import { measureRequest, type RequestMeasurement } from './requestMeasurement';
/**
 * Unified continuing-conversation soft compaction (2026-12-16): one parameterised pipeline for
 * every model tier. Level 1 shortens older tool outputs in place at the soft watermark; level 2
 * folds earlier turns at `compactTokens`, keeps a near-verbatim tail of `tailTokens` and continues
 * the same conversation after the memory flush hook; level 3 keeps the hard-limit / overflow
 * fallback. Configured thresholds replace the old 8k/16k dossier caps; old `compactNext` archives
 * still open a new conversation, and the static system prompt + tools stay byte-identical.
 */
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type {
  ChatAssistantMessage,
  ChatCompletionClient,
  ChatCompletionRequest,
  ChatMessage,
} from '@aivilization/llm';
import {
  createResidentAgentDriver,
  DEFAULT_SOFT_COMPACT_LOW_RATIO,
  defaultSoftCompactLowTokens,
  loadResidentConversation,
} from './residentAgent';
import { saveResidentConversation } from './residentConversation';
import {
  RESIDENT_AGENT_SYSTEM_PROMPT,
  RESIDENT_AGENT_SYSTEM_PROMPT_G2,
} from './residentAgentPrompt';
import type { ResidentMemoryHook } from './memory/compactionHook';
import type { Episode, Jot, WorkingMemory } from './memory/workingMemory';
import { estimateRequestTokens, SOFT_COMPACTED_SUFFIX } from './softCompaction';
import { estimateTokens } from './brainInput/tokens';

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
function scripted(
  steps: Step[],
  promptTokens: number | ((request: ChatCompletionRequest, index: number) => number) = 10,
) {
  const requests: Sent[] = [];
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: async (request) => {
      const { signal, ...sent } = request;
      void signal;
      requests.push(structuredClone(sent));
      const index = requests.length;
      const step = steps.shift();
      if (step === undefined) throw new Error('script exhausted');
      if (step instanceof Error) throw step;
      if (typeof step === 'function') return step(request);
      return {
        model: 'm',
        message: step,
        finishReason: step.toolCalls ? 'tool_calls' : 'stop',
        usage: {
          promptTokens:
            typeof promptTokens === 'function' ? promptTokens(request, index) : promptTokens,
          cachedPromptTokens: 0,
          completionTokens: 10,
        },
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
/** Indices of requests that do not begin with the previous request's exact message bytes. */
function prefixBreaks(requests: readonly Sent[]): number[] {
  const breaks: number[] = [];
  for (let i = 1; i < requests.length; i++) {
    const before = requests[i - 1]!.messages;
    const now = requests[i]!.messages.slice(0, before.length);
    if (JSON.stringify(now) !== JSON.stringify(before)) breaks.push(i);
  }
  return breaks;
}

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

test('level 1 hysteresis: below the soft watermark requests only append; crossing it batch-compacts once down to the low watermark, and the next requests and wake keep the exact byte prefix', async () => {
  const probe = scripted([say('probe')]);
  const probeDir = directory();
  await createResidentAgentDriver({
    connection,
    client: probe.client,
    model: 'm',
    directory: probeDir,
    townReference: false,
    compactTokens: 10_000_000,
    hardLimitTokens: 11_000_000,
    contextWindowTokens: 12_000_000,
  }).run(wakeOf('turn-probe', context()));
  const first = probe.requests[0]!;
  const baseTokens = estimateRequestTokens(first.messages, first.tools);
  const big = 'x'.repeat(20_000);
  const sample = JSON.stringify(okResult({ here: 'market', id: 'record-1', big }));
  const resultCost = 4 + estimateTokens(sample);
  const softCompactTokens = baseTokens + 5 * resultCost;
  const lowWatermark = Math.max(1, Math.floor(softCompactTokens * DEFAULT_SOFT_COMPACT_LOW_RATIO));

  const dir = directory();
  const steps: Step[] = [
    ...Array.from({ length: 5 }, () => say(null, [call('city_observe', { view: 'self' })])),
    say('完成。'),
    say(null, [call('city_observe', { view: 'self' })]),
    say('第二段。'),
  ];
  const provider = scripted(steps, 10);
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
    softCompactTokens,
  });
  await driver.run(wakeOf('turn-1', context()));
  await driver.run(wakeOf('turn-2', context({ simulationTime: 2_000 })));

  const requests = provider.requests;
  const compactedCount = (messages: readonly ChatMessage[]) =>
    toolMessagesOf(messages).filter((m) => m.content.endsWith(SOFT_COMPACTED_SUFFIX)).length;
  const trigger = requests.findIndex((request) => compactedCount(request.messages) > 0);
  expect(trigger).toBeGreaterThan(0);
  // One batch at the watermark, not one old result per request: at the trigger request more
  // than one old result is shortened and the request estimate is back at the low watermark.
  expect(compactedCount(requests[trigger]!.messages)).toBeGreaterThan(1);
  expect(
    estimateRequestTokens(requests[trigger]!.messages, requests[trigger]!.tools),
  ).toBeLessThanOrEqual(lowWatermark);
  // Before the trigger every request is an append-only extension (no break); the single batch
  // trigger is the only break in the whole run, including the next wake. No further step or
  // wake rewrites an earlier message.
  expect(prefixBreaks(requests)).toEqual([trigger]);
  const saved = loadResidentConversation(dir)!;
  const lastRequest = requests.at(-1)!.messages;
  expect(saved.messages.slice(0, lastRequest.length)).toEqual(lastRequest);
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
  // The flush request asked the adapter's compaction prompt with the same tools, after the notebook.
  expect(provider.requests[2]!.toolChoice).toBeUndefined();
  expect(JSON.stringify(provider.requests[2]!.tools)).toBe(
    JSON.stringify(provider.requests[0]!.tools),
  );
  expect(String(provider.requests[2]!.messages.at(-1)?.content)).toMatch(
    /^FLUSH MEMORY\n\nReply with text only; do not call any tools\.$/u,
  );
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

test('prefix byte stability across wakes: dynamic wake facts and reference changes are appended only in the trailing user message', async () => {
  const dir = directory();
  const referenceText = (tax: number) =>
    `TOWN REFERENCE (town-reference-v1)\nTAX ${tax}%\nPLACES: market.`;
  const texts = [referenceText(1), referenceText(2), referenceText(2)];
  let reads = 0;
  const provider = scripted(
    [
      say(null, [call('city_observe', { view: 'self' })]),
      say('第一段。'),
      say('第二段。'),
      say('第三段。'),
    ],
    10,
  );
  const driver = createResidentAgentDriver({
    connection,
    client: provider.client,
    model: 'm',
    directory: dir,
    invoke: () => Promise.resolve(okResult({ here: 'market', id: 'rec', fine: true })),
    loadTownReference: () => {
      const text = texts[Math.min(reads++, texts.length - 1)]!;
      return Promise.resolve({
        version: 'town-reference-v1',
        digest: `digest-${text}`,
        text,
      });
    },
    compactTokens: 10_000_000,
    hardLimitTokens: 11_000_000,
    contextWindowTokens: 12_000_000,
    softCompactTokens: 9_000_000,
  });
  await driver.run(wakeOf('turn-1', context({ self: { balance: 1 } })));
  await driver.run(wakeOf('turn-2', context({ simulationTime: 2_000, self: { balance: 2 } })));
  await driver.run(wakeOf('turn-3', context({ simulationTime: 3_000, self: { balance: 2 } })));
  const requests = provider.requests;
  expect(prefixBreaks(requests)).toEqual([]);
  // Every request after the first begins with the previous request's exact serialized bytes.
  for (let i = 1; i < requests.length; i++)
    expect(JSON.stringify(requests[i]!.messages.slice(0, requests[i - 1]!.messages.length))).toBe(
      JSON.stringify(requests[i - 1]!.messages),
    );
  // The second wake's dynamic facts (changed balance, changed reference lines) appear only in
  // its trailing user message; no earlier message was touched to insert them.
  const wake2 = requests.find((request) =>
    String(request.messages.at(-1)?.content).includes('simulationTime 2000'),
  )!;
  const beforeWake2 = wake2.messages.slice(0, -1);
  expect(JSON.stringify(beforeWake2)).not.toContain('self.balance 2');
  expect(JSON.stringify(beforeWake2)).not.toContain('TAX 2%');
  const wake2Text = String(wake2.messages.at(-1)?.content);
  expect(wake2Text).toContain('self.balance 2');
  expect(wake2Text).toContain('- TAX 1%\n+ TAX 2%');
  // The static system prompt and tools stay byte-identical from the first request to the last.
  expect(JSON.stringify(requests.at(-1)!.messages[0])).toBe(
    JSON.stringify(requests[0]!.messages[0]),
  );
  expect(JSON.stringify(requests.at(-1)!.tools)).toBe(JSON.stringify(requests[0]!.tools));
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

test('level 1 edge: uncompactable content above the soft watermark with no compactable tool results rewrites nothing and keeps the exact prefix', async () => {
  const dir = directory();
  const provider = scripted(
    [
      say(null, [call('city_observe', { view: 'self' })]),
      say(null, [call('city_observe', { view: 'market' })]),
      say('done'),
    ],
    10,
  );
  const driver = createResidentAgentDriver({
    connection,
    client: provider.client,
    model: 'm',
    directory: dir,
    townReference: false,
    invoke: () => Promise.resolve(okResult({ here: 'market', id: 'record-1', fine: true })),
    compactTokens: 10_000_000,
    hardLimitTokens: 11_000_000,
    contextWindowTokens: 12_000_000,
    softCompactTokens: 1,
    softCompactLowTokens: 1,
    toolSoftCompactChars: 10_000,
  });
  await driver.run(wakeOf('turn-1', context({ huge: 'x'.repeat(4_000) })));
  expect(prefixBreaks(provider.requests)).toEqual([]);
  for (const request of provider.requests) {
    for (const tool of toolMessagesOf(request.messages))
      expect(tool.content.endsWith(SOFT_COMPACTED_SUFFIX)).toBe(false);
  }
  const trace = JSON.parse(readFileSync(join(dir, 'turn-1.json'), 'utf8')) as {
    conversation?: { softCompactedToolResults?: number };
  };
  expect(trace.conversation?.softCompactedToolResults).toBeUndefined();
});

test('level 1 debounce: when the uncompactable floor stays above the soft watermark, a newly produced result is not rewritten on every following step', async () => {
  const baseContext = context({ huge: 'x'.repeat(12_000) });
  const probe = scripted([say('probe')]);
  const probeDir = directory();
  await createResidentAgentDriver({
    connection,
    client: probe.client,
    model: 'm',
    directory: probeDir,
    townReference: false,
    compactTokens: 10_000_000,
    hardLimitTokens: 11_000_000,
    contextWindowTokens: 12_000_000,
  }).run(wakeOf('turn-probe', baseContext));
  const first = probe.requests[0]!;
  const baseTokens = estimateRequestTokens(first.messages, first.tools);
  const big = 'x'.repeat(2_000);
  const sampleContent = JSON.stringify(okResult({ here: 'market', id: 'record-1', big }));
  const resultCost = 4 + estimateTokens(sampleContent);
  // The floor (base context) is above the soft watermark, and one result is smaller than the
  // headroom (soft - low) while two results exceed it.
  const softCompactTokens = Math.min(baseTokens - 1, Math.floor(resultCost * 3));
  expect(softCompactTokens).toBeGreaterThan(0);

  const dir = directory();
  const provider = scripted(
    [
      say(null, [call('city_observe', { view: 'self' })]),
      say(null, [call('city_observe', { view: 'self' })]),
      say(null, [call('city_observe', { view: 'self' })]),
      say(null, [call('city_observe', { view: 'self' })]),
      say('完成。'),
      say(null, [call('city_observe', { view: 'market' })]),
      say('第二次完成。'),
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
    softCompactTokens,
    toolSoftCompactChars: 100,
  });
  await driver.run(wakeOf('turn-1', baseContext));

  const breaks = prefixBreaks(provider.requests);
  expect(breaks.length).toBeGreaterThan(0);
  // A batch never follows another on the very next request: the newly produced single result
  // waits for one headroom of growth instead of being rewritten every step.
  for (let i = 1; i < breaks.length; i++) expect(breaks[i]! - breaks[i - 1]!).toBeGreaterThan(1);
  const saved = loadResidentConversation(dir)!;
  expect(saved.softCompactNextTokens).toBeGreaterThan(softCompactTokens);
  // A later compaction pass still shortens more than one old result in the same batch.
  const compactedInRequests = provider.requests.map(
    (request) =>
      toolMessagesOf(request.messages).filter((m) => m.content.endsWith(SOFT_COMPACTED_SUFFIX))
        .length,
  );
  expect(Math.max(...compactedInRequests)).toBeGreaterThan(1);

  // The debounce is persisted with the conversation: the next wake starts above the old soft
  // watermark but below its new trigger, so a newly produced result is not rewritten again.
  const requestCountBeforeWake2 = provider.requests.length;
  await driver.run(wakeOf('turn-2', { ...baseContext, simulationTime: 2_000 }));
  expect(prefixBreaks(provider.requests)).toEqual(breaks);
  const trace2 = JSON.parse(readFileSync(join(dir, 'turn-2.json'), 'utf8')) as {
    conversation?: { softCompactedToolResults?: number };
  };
  expect(trace2.conversation?.softCompactedToolResults).toBeUndefined();
  expect(provider.requests.length).toBeGreaterThan(requestCountBeforeWake2);
});

const gen2Standing = () => ({
  version: 'resident-standing-v1',
  name: '徐桂英',
  now: 'Day 2 · 09:30',
  day: 2,
  place: { id: 'county-teahouse', name: '茶馆' },
  residence: { id: 'county-home-5', name: '南巷五号院' },
  body: { energy: 80, satiety: 70, health: 100 },
  balance: 120,
  job: null,
  roles: [],
  rolesTotal: 0,
  household: [{ id: 'r2', name: '王二', relation: '邻居' }],
  householdTotal: 1,
  educationScore: 50,
  inTownSince: 'founding',
  acquaintances: [],
  acquaintancesTotal: 0,
  provenance: 'world-fact',
});

const gen2Context = (extra: Record<string, unknown> = {}) => ({
  identity: {
    id: 'ctv2-r010',
    displayName: '徐桂英',
    background: '南巷长大。',
    provenance: 'initial-background',
  },
  toolSet: 'gen2',
  wakeReason: 'free-activity',
  simulationTime: 120_600_000,
  revision: 12,
  clock: { now: 'Day 2 · 09:30', nowMs: 120_600_000, dayLengthMs: 86_400_000 },
  budget: { maxCallsPerTurn: 40, usedCalls: 0 },
  standing: gen2Standing(),
  cognition: { items: [], total: 0 },
  memories: { items: [], total: 0 },
  perception: {
    attention: {
      items: [
        { text: '身体：饱腹 70，精力 80，健康 100', critical: true },
        { text: '茶馆里有人提到明天涨价。' },
      ],
      total: 2,
    },
  },
  notebook: { selfPage: { statement: '我是徐桂英，9 岁，住在南巷五号院。' } },
  previousHandoff: 'Day 2 · 09:30。去茶馆找王二说清楚茶钱。另外把工钱算清。',
  personCards: [
    {
      id: 'r2',
      name: '王二',
      why: ['here'],
      facts: [{ at: 'Day 2 · 09:00', kind: 'message', fact: '王二给你发了消息：周三还钱' }],
      met: { count: 3, lastAt: 'Day 2 · 09:00', lastPlace: '茶馆' },
      reach: 'message',
    },
  ],
  stakes: {
    version: 'stake-relations-v1',
    lines: [{ text: '你答应 王二（r2） 还 30 元，Day 2 · 18:00 到期（义务 o1）' }],
  },
  appointments: {
    items: [
      {
        id: 'a1',
        kind: 'meet',
        organizer: '王二',
        placeId: '茶馆',
        startAt: 136_800_000,
        start: 'Day 2 · 14:00',
        note: '谈茶钱',
        replies: [],
      },
    ],
  },
  reminders: [
    { id: 'rm1', ownerId: 'ctv2-r010', at: 120_500_000, text: '下午去茶馆', done: false },
  ],
  placeMenu: {
    lines: [
      '[hbuytea1] 买 茶，每份 3 元（例 quantity=1 份）',
      '[hwork001] 去 茶馆柜台 打工 2 小时',
      '这里的茶今天很便宜，可以多买一点。',
    ],
    total: 3,
  },
  pendingRequests: {
    lines: [
      '[A82] 刘大勇（ctv2-r061）提议「申请宅基地 parcel-grant-west-3，宅基地分配费 500 元」：第 5 天 06:45前答复（答应/拒绝/还价） 答应 do [hkviziz]，拒绝 do [heuqqqq]',
    ],
    total: 1,
  },
  inbox: {
    items: [{ id: 'msg-1', senderId: 'r2', preview: '周三还钱，别忘了。', sentAt: 120_500_000 }],
    total: 1,
  },
  overheard: {
    version: 'overhearing-v1',
    items: [{ at: 120_500_000, text: '王二 对 张三 说：「明天涨价」' }],
    total: 1,
  },
  ...extra,
});

const gen2Episode = (seq: number, text: string, people: readonly string[] = []): Episode => ({
  type: 'episode',
  seq,
  turnId: `t-${seq}`,
  at: 120_000_000 + seq * 1_000,
  atLabel: `Day 2 · 09:${String(seq).padStart(2, '0')}`,
  end: 'reply',
  text,
  acts: [],
  people,
  sources: [],
  tier: 'continuing',
});

const gen2Memory = (): WorkingMemory => ({
  checkpoint: {
    type: 'checkpoint',
    through: 2,
    turnId: 'checkpoint',
    at: 120_300_000,
    text: [
      '## 在做的事和打算',
      '- 把茶钱还清。[E41]',
      '## 欠账与说好的事',
      '- Day 2 · 09:00 前交房租。[E2]',
      '## 对人的看法',
      '- 王二（r2）：嘴上凶，其实讲理。[E1]',
      '## 摸清的门道',
      '- 茶馆（county-teahouse）：下午茶便宜，三杯 2 元。[E1]',
    ].join('\n'),
    unknownRefs: [],
    promptVersion: 'test',
  },
  episodes: [
    gen2Episode(1, 'Day 2 · 08:00 醒来。在茶馆和王二（r2）聊了茶钱。', ['r2']),
    gen2Episode(2, 'Day 2 · 09:00 醒来。房东催房租。'),
    gen2Episode(29, 'Day 2 · 09:20 醒来。去茶馆找王二。', ['r2']),
  ],
  pending: [],
  nextSeq: 30,
  jots: [
    {
      type: 'jot',
      seq: 1,
      turnId: 't-29',
      at: 120_500_000,
      atLabel: 'Day 2 · 09:15',
      text: '今天要还茶钱，别忘了。',
      when: '今天',
      weight: 3,
      provenance: 'witnessed',
      nature: 'promise',
      people: ['r2'],
    } satisfies Jot,
  ],
  nextJotSeq: 2,
  consolidation: {
    type: 'consolidation',
    turnId: 'sleep-1',
    at: 86_400_000,
    atLabel: 'Day 2 · 00:00',
    through: 2,
    throughJot: 0,
    raw: '',
    requestSha256: 'sha',
    model: 'm',
    promptVersion: 'test',
    unknownRefs: [],
    accepted: true,
    blocks: {
      self: '我是徐桂英，9 岁，住在南巷五号院，想把茶钱还清。',
      people: [{ id: 'r2', name: '王二', text: '嘴上凶，其实讲理。', provenance: 'witnessed' }],
      doors: ['茶馆（county-teahouse）：下午茶便宜，三杯 2 元。'],
      worries: [
        'Day 2 · 09:00 前交房租。',
        'Day 2 · 18:00 前交茶钱。',
        '我答应 王二（r2） 还 30 元，待兑现。',
      ],
    },
  },
  consolidationAt: 86_400_000,
});

function gen2MemoryHook(initial: WorkingMemory) {
  let state = initial;
  const recordCalls: Parameters<ResidentMemoryHook['recordWake']>[0][] = [];
  const hook: ResidentMemoryHook = {
    policy: 'resident-memory-v2',
    load: () => state,
    newConversationOpening: () => {
      throw new Error('gen2 must not call the legacy memory opening');
    },
    continuedWakeSuffix: () => {
      throw new Error('gen2 must not call the legacy memory wake suffix');
    },
    compactionPrompt: () => 'FLUSH MEMORY',
    recordWake: (input) => {
      recordCalls.push(input);
      const episodeSeq = state.nextSeq;
      state = { ...state, nextSeq: episodeSeq + 1 };
      return {
        trace: {
          policy: 'resident-memory-v2',
          episode: episodeSeq,
          checkpoint: { kept: true, unknownRefs: [] },
        },
        state,
        episodeSeq,
      };
    },
    compactionOpening: () => {
      throw new Error('gen2 must not call the legacy memory compaction opening');
    },
  };
  return { hook, recordCalls };
}

test('gen2 continuing-v1: opening and later wake are bounded Chinese briefs with handles, not the town reference or raw JSON', async () => {
  const dir = directory();
  const referenceText = `TOWN REFERENCE (town-reference-v1)\n${'PLACES: 茶馆 county-teahouse. RECIPES: 茶.\n'.repeat(400)}`;
  const provider = scripted([say('第一段交接。'), say('第二段交接。')], 50);
  const { hook } = gen2MemoryHook(gen2Memory());
  const driver = createResidentAgentDriver({
    connection,
    client: provider.client,
    model: 'm',
    directory: dir,
    memoryHook: hook,
    loadTownReference: () =>
      Promise.resolve({
        version: 'town-reference-v1',
        digest: 'gen2-ref-digest',
        text: referenceText,
      }),
    invoke: () => Promise.resolve(okResult({ done: true })),
    compactTokens: 10_000_000,
    hardLimitTokens: 11_000_000,
    contextWindowTokens: 12_000_000,
  });
  const first = await driver.run(wakeOf('turn-1', gen2Context()));
  expect(first.status).toBe('completed');
  await driver.run(
    wakeOf(
      'turn-2',
      gen2Context({
        simulationTime: 121_000_000,
        clock: { now: 'Day 2 · 09:50', nowMs: 121_000_000, dayLengthMs: 86_400_000 },
      }),
    ),
  );

  const firstRequest = provider.requests[0]!;
  expect(firstRequest.messages[0]).toEqual({
    role: 'system',
    content: RESIDENT_AGENT_SYSTEM_PROMPT_G2,
  });
  expect(firstRequest.messages).toHaveLength(2);
  const opening = String(firstRequest.messages[1]?.content);
  expect(opening).not.toContain('TOWN REFERENCE');
  expect(opening).not.toContain('CURRENT AUTHENTICATED CONTEXT');
  expect(opening).not.toContain('WHAT CHANGED IN YOUR CONTEXT');
  expect(opening).not.toContain('"identity"');
  expect(opening.length).toBeLessThanOrEqual(6_000);
  expect(estimateTokens(opening)).toBeLessThanOrEqual(3_600);
  // Clean bounded Chinese brief: identity, perception, stakes, memory scenario blocks, wake
  // reason and menu/pending decision handles.
  expect(opening).toContain('【我是谁】');
  expect(opening).toContain('徐桂英');
  expect(opening).toContain('【此刻感知】');
  expect(opening).toContain('【我的利害账】');
  expect(opening).toContain('【我】');
  expect(opening).toContain('【上次停在】');
  expect(opening).toContain('【今天记下的】');
  expect(opening).toContain('今天要还茶钱，别忘了。');
  expect(opening).toContain('【见到某人】');
  expect(opening).toContain('王二（r2）');
  expect(opening).toContain('【有约要履行】');
  expect(opening).toContain('【到了某地】');
  expect(opening).toContain('【心事到点】');
  expect(opening).toContain('【想起旧事】');
  expect(opening).toContain('【为什么醒】');
  expect(opening).toContain('【记忆】本次醒来是 E30');
  expect(opening).toContain('[hbuytea1]');
  expect(opening).toContain('[A82]');
  expect(opening).toContain('[hkviziz]');
  expect(opening).toContain('[heuqqqq]');
  expect(opening).toContain('周三还钱，别忘了。');
  expect(opening).toContain('【未读私信】');

  const secondRequest = provider.requests[1]!;
  expect(secondRequest.messages.slice(0, 3)).toEqual([
    firstRequest.messages[0]!,
    firstRequest.messages[1]!,
    { role: 'assistant', content: '第一段交接。' },
  ]);
  const wake = String(secondRequest.messages.at(-1)?.content);
  expect(secondRequest.messages).toHaveLength(4);
  expect(wake).not.toContain('TOWN REFERENCE');
  expect(wake).not.toContain('CURRENT AUTHENTICATED CONTEXT');
  expect(wake).not.toContain('WAKE: simulationTime');
  expect(wake).not.toContain('WHAT CHANGED IN YOUR CONTEXT');
  expect(wake).not.toContain('"identity"');
  expect(wake.length).toBeLessThanOrEqual(4_000);
  expect(estimateTokens(wake)).toBeLessThanOrEqual(3_000);
  // Compact bounded Chinese update: status, wake, perception, menu handles, memory scenario blocks.
  expect(wake).toContain('【此刻的你】');
  expect(wake).toContain('【为什么醒】');
  expect(wake).toContain('[hbuytea1]');
  expect(wake).toContain('[A82]');
  expect(wake).toContain('[hkviziz]');
  expect(wake).toContain('【此刻感知】');
  expect(wake).toContain('【我】');
  expect(wake).toContain('【上次停在】');
  expect(wake).toContain('【今天记下的】');
  expect(wake).toContain('【见到某人】');
  expect(wake).toContain('【心事到点】');
  expect(wake).toContain('【记忆】本次醒来是 E31');
  const trace = JSON.parse(readFileSync(join(dir, 'turn-1.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  expect(JSON.stringify(trace.messages)).not.toContain('TOWN REFERENCE');
  expect(JSON.stringify(trace.messages)).not.toContain('CURRENT AUTHENTICATED CONTEXT');
});

test('gen2 continuing-v1 level 2: compaction opens with the slim gen2 brief and afterTokens stays far below the soft watermark', async () => {
  const dir = directory();
  const steps: Step[] = [
    ...Array.from({ length: 5 }, (_, index) =>
      say(null, [call('look', { object: 'good', limit: index + 1 })]),
    ),
    say('收尾。'),
    say('交接：继续。'),
  ];
  // The provider reports a prompt above the threshold while the messages stay small; this
  // exercises threshold compaction with a realistic 8k–10k token tail.
  const provider = scripted(steps, 50_000);
  const { hook, recordCalls } = gen2MemoryHook(gen2Memory());
  let lookCalls = 0;
  const driver = createResidentAgentDriver({
    connection,
    client: provider.client,
    model: 'm',
    directory: dir,
    townReference: false,
    memoryHook: hook,
    invoke: () => {
      lookCalls++;
      return Promise.resolve(
        okResult({
          id: `rec-${lookCalls}`,
          note: '茶馆里的见闻。'.repeat(350),
        }),
      );
    },
    compactTokens: 48_000,
    hardLimitTokens: 64_000,
    contextWindowTokens: 64_000,
    softCompactTokens: 36_000,
    softCompactLowTokens: 18_000,
    tailTokens: 10_000,
    toolSoftCompactChars: 1_000_000,
  });
  const result = await driver.run(wakeOf('turn-1', gen2Context()));
  expect(result.status).toBe('completed');
  expect(lookCalls).toBe(5);
  expect(recordCalls).toHaveLength(1);

  const saved = loadResidentConversation(dir)!;
  const trace = JSON.parse(readFileSync(join(dir, 'turn-1.json'), 'utf8')) as {
    conversation: {
      compaction?: {
        reason?: string;
        tailTokens?: number;
        afterTokens?: number;
        afterMessages?: number;
        tailMessages?: number;
      };
    };
  };
  const compaction = trace.conversation.compaction!;
  expect(compaction.reason).toBe('threshold');
  expect(compaction.tailTokens).toBe(10_000);
  // The compacted opening is the slim gen2 brief (no reference, no raw JSON), plus the
  // in-place note and refreshed memory; the tail stays within tailTokens.
  const opening = String(saved.messages[1]?.content);
  expect(saved.messages[0]).toEqual({ role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT_G2 });
  expect(opening).toContain('【我是谁】');
  expect(opening).toContain('【记忆】记忆已从磁盘刷新');
  expect(opening).toContain('[hbuytea1]');
  expect(opening).toContain('[A82]');
  expect(opening).toContain('EARLIER CONVERSATION COMPACTED IN PLACE');
  expect(opening).not.toContain('TOWN REFERENCE');
  expect(opening).not.toContain('CURRENT AUTHENTICATED CONTEXT');
  expect(opening).not.toContain('INITIAL MEMORY');
  expect(opening.length).toBeLessThanOrEqual(6_000);
  // After level-2 compaction the refreshed opening plus the 10k-token tail sits around
  // 16k tokens, far below the 36k soft watermark (measured 15.6k in this fixture).
  expect(compaction.afterTokens!).toBeLessThan(36_000);
  expect(compaction.afterTokens!).toBeGreaterThan(12_000);
  expect(compaction.afterTokens!).toBeLessThan(24_000);
  expect(compaction.afterMessages).toBeGreaterThan(3);
  expect(toolMessagesOf(saved.messages).length).toBeGreaterThan(1);
});

for (const variant of [
  {
    name: 'softCompactTokens=0 disables level 1',
    softOf: () => 0,
    mode: 'off',
  },
  {
    name: 'softCompactTokens=compactTokens keeps level 1 off until level 2',
    softOf: (compact: number) => compact,
    mode: 'hard-limit-only',
  },
] as const) {
  test(`strict append-only before level 2 (${variant.name}): multi-step tool calls stay byte-identical until level 2 resets`, async () => {
    const probe = scripted([say('probe')]);
    await createResidentAgentDriver({
      connection,
      client: probe.client,
      model: 'm',
      directory: directory(),
      townReference: false,
      compactTokens: 10_000_000,
      hardLimitTokens: 11_000_000,
      contextWindowTokens: 12_000_000,
    }).run(wakeOf('turn-probe', context()));
    const first = probe.requests[0]!;
    const baseTokens = estimateRequestTokens(first.messages, first.tools);
    const big = 'x'.repeat(2_000);
    const sample = JSON.stringify(okResult({ here: 'market', id: 'record-1', big }));
    const resultCost = 4 + estimateTokens(sample);
    const compactTokens = baseTokens + 4 * resultCost;
    const hardLimitTokens = baseTokens + 8 * resultCost;
    const contextWindowTokens = hardLimitTokens + 10_000;
    const softCompactTokens = variant.softOf(compactTokens);
    const expectedLow = defaultSoftCompactLowTokens(softCompactTokens);

    const dir = directory();
    const provider = scripted(
      [
        // Wake 1: two tool steps and a reply, still below the level-2 threshold.
        say(null, [call('city_observe', { view: 'self' })]),
        say(null, [call('city_observe', { view: 'market' })]),
        say('第一段完成。'),
        // Wake 2: two more tool steps cross compactTokens; level 2 runs at the wake boundary.
        say(null, [call('city_observe', { view: 'self' })]),
        say(null, [call('city_observe', { view: 'market' })]),
        say('第二段完成。'),
        say(''), // wake 2's notebook-only step before the closing prompt
        say('交接。'), // wake 2's level-2 closing reply
        // Wake 3 opens from the compacted conversation.
        say('压缩后继续。'),
      ],
      (request) => estimateRequestTokens(request.messages, request.tools),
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
      compactTokens,
      hardLimitTokens,
      contextWindowTokens,
      softCompactTokens,
      tailTokens: 100,
      toolSoftCompactChars: 50,
    });
    await driver.run(wakeOf('turn-1', context()));
    const trace1 = JSON.parse(readFileSync(join(dir, 'turn-1.json'), 'utf8')) as {
      conversation: {
        softCompactTokens?: number;
        softCompactLowTokens?: number;
        softCompactL1?: string;
        compaction?: unknown;
        softCompactedToolResults?: number;
      };
    };
    expect(trace1.conversation).toMatchObject({
      softCompactTokens,
      softCompactLowTokens: expectedLow,
      softCompactL1: variant.mode,
    });
    expect(trace1.conversation.compaction).toBeUndefined();
    expect(trace1.conversation.softCompactedToolResults).toBeUndefined();

    await driver.run(wakeOf('turn-2', context({ simulationTime: 2_000 })));
    const trace2 = JSON.parse(readFileSync(join(dir, 'turn-2.json'), 'utf8')) as {
      conversation: {
        softCompactTokens?: number;
        softCompactLowTokens?: number;
        softCompactL1?: string;
        compaction?: { reason?: string };
        softCompactedToolResults?: number;
      };
    };
    expect(trace2.conversation).toMatchObject({
      softCompactTokens,
      softCompactLowTokens: expectedLow,
      softCompactL1: variant.mode,
      compaction: { reason: 'threshold' },
    });
    expect(trace2.conversation.softCompactedToolResults).toBeUndefined();

    await driver.run(wakeOf('turn-3', context({ simulationTime: 3_000 })));
    const requests = provider.requests;
    expect(requests).toHaveLength(9);
    // Requests 0..7 are wake 1, wake 2, wake 2's notebook-only step and its level-2 closing
    // request: strictly append-only, no in-place tool-result rewrite, exact byte prefix across
    // every step and wake.
    for (let i = 0; i < 8; i++)
      for (const tool of toolMessagesOf(requests[i]!.messages))
        expect(tool.content.endsWith(SOFT_COMPACTED_SUFFIX)).toBe(false);
    expect(prefixBreaks(requests.slice(0, 8))).toEqual([]);
    // The next wake's first request begins from the level-2 compacted opening (the expected
    // prefix reset at the compaction boundary).
    expect(String(requests[8]!.messages[1]?.content)).toContain(
      'EARLIER CONVERSATION COMPACTED IN PLACE',
    );
    expect(prefixBreaks(requests)).toEqual([8]);
  });

  test(`hard-limit guardrail still works as emergency (${variant.name})`, async () => {
    const probe = scripted([say('probe')]);
    await createResidentAgentDriver({
      connection,
      client: probe.client,
      model: 'm',
      directory: directory(),
      townReference: false,
      compactTokens: 10_000_000,
      hardLimitTokens: 11_000_000,
      contextWindowTokens: 12_000_000,
    }).run(wakeOf('turn-probe', context()));
    const first = probe.requests[0]!;
    const baseTokens = estimateRequestTokens(first.messages, first.tools);
    const big = 'x'.repeat(2_000);
    const sample = JSON.stringify(okResult({ here: 'market', id: 'record-1', big }));
    const resultCost = 4 + estimateTokens(sample);
    const compactTokens = baseTokens + 2 * resultCost;
    const hardLimitTokens = baseTokens + Math.floor(2.5 * resultCost);
    const contextWindowTokens = hardLimitTokens + 10_000;
    const softCompactTokens = variant.softOf(compactTokens);
    const expectedLow = defaultSoftCompactLowTokens(softCompactTokens);

    const dir = directory();
    const provider = scripted(
      [
        say(null, [call('city_observe', { view: 'self' })]),
        say(null, [call('city_observe', { view: 'self' })]),
        say(null, [call('city_observe', { view: 'self' })]),
        say(''), // notebook-only step
        say('交接。'), // closing reply at the hard limit
      ],
      (request) => estimateRequestTokens(request.messages, request.tools),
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
      compactTokens,
      hardLimitTokens,
      contextWindowTokens,
      softCompactTokens,
      toolSoftCompactChars: 50,
    });
    const result = await driver.run(wakeOf('turn-1', context({ marker: 'hard-limit-emergency' })));
    expect(result.status).toBe('completed');
    const trace = JSON.parse(readFileSync(join(dir, 'turn-1.json'), 'utf8')) as {
      conversation: {
        softCompactTokens?: number;
        softCompactLowTokens?: number;
        softCompactL1?: string;
        softCompactedToolResults?: number;
        compaction?: { reason?: string };
      };
    };
    expect(trace.conversation).toMatchObject({
      softCompactTokens,
      softCompactLowTokens: expectedLow,
      softCompactL1: variant.mode,
      compaction: { reason: 'hard-limit' },
    });
    expect(trace.conversation.softCompactedToolResults ?? 0).toBeGreaterThan(0);
    const closing = provider.requests.at(-1)!;
    expect(closing.toolChoice).toBeUndefined();
    expect(JSON.stringify(closing.tools)).toBe(JSON.stringify(provider.requests[0]!.tools));
    expect(String(closing.messages.at(-1)?.content)).toMatch(/^CONVERSATION FULL/u);
    const closingTools = toolMessagesOf(closing.messages);
    expect(closingTools.some((tool) => tool.content.endsWith(SOFT_COMPACTED_SUFFIX))).toBe(true);
    expect(closingTools.at(-1)!.content.endsWith(SOFT_COMPACTED_SUFFIX)).toBe(false);
  });
}

test('split L1 keeps outcome, target, cause and lookup on old receipts', () => {
  const result = softCompactToolResult(
    JSON.stringify({
      ok: false,
      data: {
        result: {
          target: 'shop',
          result: 'refused',
          reason: 'closed',
          lookupBasis: { recordId: 'r42' },
        },
        noise: 'x'.repeat(900),
      },
    }),
    260,
    { preserveOutcomeFields: true, preserveReferences: true },
  );
  for (const part of ['refused', 'shop', 'closed', 'r42', SOFT_COMPACTED_SUFFIX])
    expect(result).toContain(part);
  expect(result).not.toContain('xxx');
});

const splitWake = (base: Record<string, unknown>) => ({
  ...base,
  memoryVersion: 'resident-memory-v2',
  associativeRecall: {
    version: 'resident-associative-recall-v1',
    experienceGraph: true,
    spontaneousRecall: false,
    scene: { at: base.simulationTime },
  },
});
const splitOptions = {
  connection,
  model: 'm',
  townReference: false,
  memory: 'resident-memory-v2',
  softCompactTokens: 0,
  loadMemoryShadowProjection: async () => {
    throw new Error('offline fixture');
  },
} as const;
const measurements = (dir: string, id: string) =>
  (
    JSON.parse(readFileSync(join(dir, id + '.json'), 'utf8')) as {
      requestMeasurements: RequestMeasurement[];
    }
  ).requestMeasurements;

test('split L3 retries only the unfinished request and keeps one transfer in the same session', async () => {
  const dir = directory();
  const payment = call('give', { to: 'r2', amount: '10 元' });
  const provider = scripted([
    say('前一醒'),
    say(null, [payment]),
    new ChatCompletionError('context overflow', false, 400, 1, true),
    say('转好了'),
    say('下一醒'),
  ]);
  const commands: string[] = [];
  const driver = createResidentAgentDriver({
    ...splitOptions,
    client: provider.client,
    directory: dir,
    invoke: async (req) => {
      commands.push(req.name);
      return okResult({ id: 'receipt-123', paid: 10 });
    },
  });
  for (const id of ['t1', 't2', 't3'])
    expect((await driver.run(wakeOf(id, splitWake(gen2Context())))).status).toBe('completed');
  expect(commands).toEqual(['payments.transfer']);
  expect(provider.requests).toHaveLength(5);
  const retry = provider.requests[3]!;
  expect(retry.messages.length).toBeLessThan(provider.requests[2]!.messages.length);
  expect(toolMessagesOf(retry.messages)).toMatchObject([{ toolCallId: payment.id }]);
  expect(retry.messages[1]?.content).toContain('茶馆');
  expect(retry.messages[1]?.content).not.toContain('另外把工钱算清');
  const rows = ['t1', 't2', 't3'].flatMap((id) => measurements(dir, id));
  expect(rows.map((row) => row.class)).toEqual([
    'first',
    'continuation',
    'continuation',
    'compaction-rebuild',
    'compaction-rebuild',
  ]);
  expect(rows[2]).toMatchObject({
    contextOverflow: true,
    actualPromptTokens: null,
    errorTokens: null,
  });
  expect(new Set(rows.map((row) => row.sharedPrefixSha256)).size).toBe(1);
  expect(new Set(provider.requests.map((r) => r.sessionId)).size).toBe(1);
  for (const [i, request] of provider.requests.entries()) {
    const body = chatCompletionRequestBody(request);
    expect(body.tool_choice).toBe('auto');
    expect(body.tools).toEqual(chatCompletionRequestBody(provider.requests[0]!).tools);
    expect(rows[i]?.serializedChars).toBe(JSON.stringify(body).length);
  }
});

async function checkThreshold(base: Record<string, unknown>, dir: string) {
  const provider = scripted([say('第一醒'), say('第二醒'), say('第三醒')], (_, index) =>
    index === 2 ? 50000 : 100,
  );
  const driver = createResidentAgentDriver({
    ...splitOptions,
    client: provider.client,
    directory: dir,
    compactTokens: 48000,
  });
  for (const id of ['turn-1', 'turn-2', 'turn-3'])
    expect(
      (await driver.run({ ...wakeOf(id, splitWake(base)), actorId: 'ctv2-r010' })).status,
    ).toBe('completed');
  expect(provider.requests).toHaveLength(3);
  const rows = ['turn-1', 'turn-2', 'turn-3'].flatMap((id) => measurements(dir, id));
  expect(rows.map((row) => row.class)).toEqual(['first', 'continuation', 'compaction-rebuild']);
  expect(new Set(rows.map((r) => r.sharedPrefixSha256)).size).toBe(1);
  for (const row of rows) {
    expect(row.dynamicChars).toBeGreaterThan(0);
    expect(row.errorTokens).toBe(row.actualPromptTokens! - row.estimatedTokens);
  }
  expect(provider.requests[2]?.messages.some((m) => m.content === '第二醒')).toBe(true);
  return provider.requests;
}
test('split L2 keeps the current body and place, skips the closing completion and continues with the same prefix', async () => {
  const dir = directory();
  const requests = await checkThreshold(gen2Context(), dir);
  for (const index of [0, 2]) {
    const brief = requests[index]?.messages[1]?.content;
    expect(brief).toContain('茶馆');
    expect(brief).toContain('健康 100');
  }
  const episodes = readFileSync(join(dir, 'memory.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { type: string; turnId: string })
    .filter((event) => event.type === 'episode');
  expect(episodes.map((e) => e.turnId)).toEqual(['turn-1', 'turn-2', 'turn-3']);
});

const snapshots = process.env.RESIDENT_COMPACTION_SNAPSHOTS;
test.skipIf(!snapshots)(
  'split offline compaction against read-only resident archives',
  async () => {
    for (const town of ['lr38-14d', 'lr39-full']) {
      const actor = join(snapshots!, town, 'agent', 'ctv2-r010');
      const base = JSON.parse(readFileSync(join(actor, 'conversation.json'), 'utf8')) as {
        lastContext: Record<string, unknown>;
      };
      const dir = directory();
      mkdirSync(dir, { recursive: true });
      copyFileSync(join(actor, 'memory.jsonl'), join(dir, 'memory.jsonl'));
      chmodSync(join(dir, 'memory.jsonl'), 0o600);
      await checkThreshold(base.lastContext, dir);
      console.log(
        JSON.stringify({
          town,
          requestMeasurements: ['turn-1', 'turn-2', 'turn-3'].flatMap((id) =>
            measurements(dir, id),
          ),
        }),
      );
    }
  },
);

test('request measurement separates the four columns at their boundaries even on a closing step', () => {
  const sections = [
    '【此刻有关的事实】\n身体状态\n\n',
    '【我】\n身份\n\n',
    '【脑子里闪过】\n往事\n\n',
    '【眼前的人和事】\n现场',
  ];
  const sent: ChatMessage[] = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: sections.join('') },
    { role: 'user', content: '结束' },
  ];
  const row = measureRequest({
    sent,
    offered: [],
    model: 'fixture',
    briefingIndex: 1,
    index: 1,
    requestClass: 'continuation',
    ok: true,
    elapsedMs: 0,
  });
  expect(Object.values(row.columns)).toEqual(
    sections.map((text) => ({ chars: text.length, tokens: estimateTokens(text) })),
  );
  expect(row.dynamicChars).toBe(sections.join('').length);
  expect(row.actualPromptTokens).toBeNull();
});
