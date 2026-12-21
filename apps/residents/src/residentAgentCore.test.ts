/**
 * Focused core invariants for the single `ai-native` (26-tool) resident driver:
 * - Static prefix & 26-tool cache identity across wakes and residents;
 * - Conversation continuity and sticky session IDs across wakes and towns;
 * - Level-1 soft compaction preserves `<system>` metadata footers;
 * - Cut-off / overflow recovery keeps committed facts clean without duplicating calls;
 * - Split-L3 retry runs `ai.pay` exactly once across an interrupted request.
 */
import { mkdtempSync, rmSync } from 'node:fs';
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
  loadResidentConversation,
  residentConversationPath,
  residentStickySessionId,
} from './residentAgent';
import {
  RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE,
  RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE,
  RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE,
  residentAgentStaticPrompt,
} from './residentAgentPrompt';
import { AI_NATIVE_RESIDENT_TOOLS } from './residentAgentTools';
import { softCompactToolResult } from './softCompaction';
import type { TownConnection } from './townConnection';

const cleanupDirs: string[] = [];
afterEach(() => {
  for (const dir of cleanupDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

const CONNECTION: TownConnection = { endpoint: 'http://127.0.0.1:1', token: 'core-test-token' };

const baseContext = (time: number, extra: Record<string, unknown> = {}) => ({
  identity: {
    id: 'r1',
    displayName: '张三',
    background: '普通镇民',
    provenance: 'initial-background',
  },
  wakeReason: 'free-activity',
  simulationTime: time,
  revision: 1,
  budget: { maxCallsPerTurn: 40, usedCalls: 0 },
  standing: {
    version: 'resident-standing-v1',
    name: '张三',
    day: 1,
    now: '第 1 天 09:00',
    place: { id: 'square', name: '中心广场' },
    residence: { id: 'home-1', name: '一号院' },
    body: { energy: 85, satiety: 75, health: 100 },
    balance: '100 元',
    job: null,
    household: [],
    householdTotal: 0,
    acquaintances: [],
    acquaintancesTotal: 0,
    educationScore: 0,
    inTownSince: 'founding',
    roles: [],
    rolesTotal: 0,
  },
  ...extra,
});

function scripted(
  steps: (ChatAssistantMessage | Error)[],
  promptTokens: number | ((req: ChatCompletionRequest, idx: number) => number) = 100,
) {
  const requests: Omit<ChatCompletionRequest, 'signal'>[] = [];
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: (req) => {
      const { signal: _signal, ...rest } = req;
      requests.push(structuredClone(rest));
      const step = steps.shift();
      if (step === undefined) throw new Error('script exhausted');
      if (step instanceof Error) return Promise.reject(step);
      return Promise.resolve({
        model: 'test-model',
        message: step,
        finishReason: step.toolCalls?.length ? 'tool_calls' : 'stop',
        usage: {
          promptTokens:
            typeof promptTokens === 'function' ? promptTokens(req, requests.length) : promptTokens,
          cachedPromptTokens: 0,
          completionTokens: 10,
        },
        attempts: 1,
      });
    },
  };
  return { client, requests };
}

test('single ai-native static prefix & 26 tools stay byte-identical across memory settings', () => {
  const a = residentAgentStaticPrompt('ai-native', undefined, false, false, false);
  const b = residentAgentStaticPrompt('ai-native', 'resident-memory-v2', true, true, false);
  expect(a.version).toBe(RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE);
  expect(a.sha256).toBe(RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE);
  expect(b.sha256).toBe(a.sha256);
  expect(a.tools).toBe(AI_NATIVE_RESIDENT_TOOLS);
  expect(a.tools).toHaveLength(26);
});

test('continuing conversation preserves exact system prefix and messages across wakes', async () => {
  const dir = tempDir('core-cont-');
  const provider = scripted([
    {
      role: 'assistant',
      content: null,
      toolCalls: [
        { id: 'c1', name: 'query_table', arguments: JSON.stringify({ topic: 'market' }) },
      ],
    },
    { role: 'assistant', content: '看完了集市。' },
    { role: 'assistant', content: '继续观察。' },
  ]);
  const driver = createResidentAgentDriver({
    connection: CONNECTION,
    client: provider.client,
    model: 'test-model',
    directory: dir,
    debugFeedback: false,
    invoke: () =>
      Promise.resolve({
        ok: true,
        data: {
          ok: true,
          tool: 'query',
          data: { offers: [{ id: 'o1', commodity: '大米', unitPriceYuan: 5.5, quantity: 10 }] },
        },
        revision: 1,
        simulationTime: 1_000,
      }),
  });

  await driver.run({
    actorId: 'r1',
    turnId: 't1',
    context: baseContext(1_000),
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });
  await driver.run({
    actorId: 'r1',
    turnId: 't2',
    context: baseContext(2_000),
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });

  expect(provider.requests).toHaveLength(3);
  expect(provider.requests[0]!.messages[0]).toEqual({
    role: 'system',
    content: RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE,
  });
  expect(provider.requests[0]!.tools).toHaveLength(26);
  // Wake 2 appends onto the exact byte prefix of wake 1's last request.
  const wake1Prefix = provider.requests[1]!.messages;
  expect(provider.requests[2]!.messages.slice(0, wake1Prefix.length)).toEqual(wake1Prefix);
  const saved = loadResidentConversation(dir);
  expect(saved?.wakes).toBe(2);
});

test('residentStickySessionId stays stable across compaction reopen and distinct across towns', () => {
  const townA = tempDir('sticky-a-');
  const townB = tempDir('sticky-b-');
  const idA1 = residentStickySessionId(townA, 'r1');
  rmSync(residentConversationPath(townA), { force: true });
  const idA2 = residentStickySessionId(townA, 'r1');
  const idB = residentStickySessionId(townB, 'r1');
  expect(idA1).toBe(idA2);
  expect(idA1).not.toBe(idB);
});

test('softCompactToolResult keeps compact <system> footer metadata on long TSV query results', () => {
  const rows = Array.from({ length: 40 }, (_, i) => `offer-${i}\t大米\t${5 + i * 0.1}\t10`).join(
    '\n',
  );
  const table = `id\tcommodity\tprice\tqty\n${rows}\n<system>topic=market rows=40</system>`;
  const compacted = softCompactToolResult(table, 180);
  expect(compacted.length).toBeLessThan(table.length);
  expect(compacted).toContain('<system>topic=market rows=40</system>');
});

test('interrupted ai.pay retry does not double-execute transfer_pay', async () => {
  const dir = tempDir('core-pay-retry-');
  const calls: string[] = [];
  const payment = {
    id: 'p1',
    name: 'transfer_pay',
    arguments: JSON.stringify({ to_account: 'r2', amount_yuan: 10 }),
  };
  const provider = scripted([
    { role: 'assistant', content: null, toolCalls: [payment] },
    new Error('socket hang up'),
    { role: 'assistant', content: '已完成转账。' },
  ]);
  const driver = createResidentAgentDriver({
    connection: CONNECTION,
    client: provider.client,
    model: 'test-model',
    directory: dir,
    debugFeedback: false,
    invoke: (req) => {
      calls.push(req.name);
      return Promise.resolve({
        ok: true,
        data: { ok: true, tool: 'pay', data: { amountYuan: 10, to: 'r2' } },
        revision: 2,
        simulationTime: 1_000,
      });
    },
  });

  const first = await driver.run({
    actorId: 'r1',
    turnId: 't1',
    context: baseContext(1_000),
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });
  expect(first.status).toBe('provider-error');
  expect(calls).toEqual(['ai.pay']);

  const second = await driver.run({
    actorId: 'r1',
    turnId: 't2',
    context: baseContext(2_000),
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });
  expect(second.status).toBe('completed');
  expect(calls).toEqual(['ai.pay']);
  const toolMsgs = provider.requests[2]!.messages.filter(
    (m: ChatMessage): m is Extract<ChatMessage, { role: 'tool' }> => m.role === 'tool',
  );
  expect(toolMsgs).toHaveLength(1);
});
