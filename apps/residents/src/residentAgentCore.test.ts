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
import { createResidentAgentDriver, loadResidentConversation } from './residentAgent';
import { RESIDENT_AGENT_SYSTEM_PROMPT } from './residentAgentPrompt';
import { RESIDENT_TOOLS } from './residentAgentTools';
import { holdsAnswer } from './conversationRecords';
import { episodeOf, loadWorkingMemory } from './memory/memoryLog';
import { HighRiskGate } from './highRiskGate';
import { loopReminderTag, runResidentAgentWake } from './residentAgentWake';
import { softCompactToolResult } from './softCompaction';
import type { TownConnection } from './townConnection';
import { WakeBudget } from './wakeBudget';

const cleanupDirs: string[] = [];
afterEach(() => {
  for (const dir of cleanupDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

const CONNECTION: TownConnection = { request: () => Promise.reject(new Error('no town')) };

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
  const requests: Omit<ChatCompletionRequest, 'signal' | 'admission'>[] = [];
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: (req) => {
      const { signal: _signal, admission: _admission, ...rest } = req;
      void _signal;
      void _admission;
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
    { role: 'assistant', content: '没有要说的。' },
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

  // Words written beside no call reach nobody: each wake is told so once, and may still say them.
  expect(provider.requests).toHaveLength(5);
  expect(provider.requests[2]!.messages.at(-1)!.content).toContain('没有人听见');
  expect(provider.requests[0]!.messages[0]).toEqual({
    role: 'system',
    content: RESIDENT_AGENT_SYSTEM_PROMPT,
  });
  expect(provider.requests[0]!.tools).toHaveLength(RESIDENT_TOOLS.length);
  // Wake 2 appends onto the exact byte prefix of wake 1's last request.
  const wake1Prefix = provider.requests[2]!.messages;
  expect(provider.requests[3]!.messages.slice(0, wake1Prefix.length)).toEqual(wake1Prefix);
  const saved = loadResidentConversation(dir);
  expect(saved?.wakes).toBe(2);
});

test('softCompactToolResult keeps key=value IDs, amounts, and reminder footer on plain-text write receipts', () => {
  const receipt =
    '订单已成交：在集市向王五购入大米 10 份，本次交易已写入账本并完成货款划转与库存登记，相关凭证号和金额信息如下，供后续核对与引用。 ' +
    'order_id=ord-789 enterprise_id=ent-12 amount_yuan=55.5 status=completed ' +
    '详细信息略去若干填充字样以确保超过默认软压缩字符阈值。'.repeat(3) +
    '\n<system-reminder>已记录到账本</system-reminder>';
  const compacted = softCompactToolResult(receipt, 180);
  expect(compacted.length).toBeLessThan(receipt.length);
  expect(compacted).toContain('order_id=ord-789');
  expect(compacted).toContain('enterprise_id=ent-12');
  expect(compacted).toContain('amount_yuan=55.5');
  expect(compacted).toContain('<system-reminder>已记录到账本</system-reminder>');
});

test('holdsAnswer takes receipts and tables, not refusals, calls that never ran or results cut short', () => {
  expect(holdsAnswer('status=completed order_id=ord-1 amount_yuan=12')).toBe(true);
  expect(holdsAnswer('order_id\tcommodity\norder-1\t大米\norder-2\t面粉')).toBe(true);
  expect(holdsAnswer('Error [insufficient-funds]: 余额不足')).toBe(false);
  expect(holdsAnswer('<system-reminder>没有执行。</system-reminder>')).toBe(false);
  expect(holdsAnswer('status=completed\n（没有显示全）')).toBe(false);
  expect(holdsAnswer('')).toBe(false);
});

test('episodeOf extracts result IDs from plain-text receipts (snake_case and camelCase)', () => {
  const wake: ChatMessage[] = [
    {
      role: 'assistant',
      content: null,
      toolCalls: [
        {
          id: 'c1',
          name: 'market_buy',
          arguments: JSON.stringify({ item_or_offer_id: 'offer-1', quantity: 2 }),
        },
        {
          id: 'c2',
          name: 'propose_agreement',
          arguments: JSON.stringify({ to_person: 'r2', template: 'lend', amount_yuan: 50 }),
        },
        {
          id: 'c3',
          name: 'transfer_pay',
          arguments: JSON.stringify({ to_account: 'r2', amount_yuan: 10 }),
        },
      ],
    },
    { role: 'tool', toolCallId: 'c1', content: '购买成功 id=order-abc123 amount_yuan=11' },
    { role: 'tool', toolCallId: 'c2', content: '已发起约定 agreementId=agr-99 status=pending' },
    {
      role: 'tool',
      toolCallId: 'c3',
      content: '<system-reminder>没有执行。</system-reminder>',
    },
  ];
  const ep = episodeOf({
    seq: 1,
    turnId: 't1',
    context: { simulationTime: 1000, identity: { id: 'r1' } },
    end: 'reply',
    handoff: '买了米并提了借款约定',
    wake,
    heldCalls: [
      { message: 1, toolCallId: 'c1', source: 'tool:r1:req-1' },
      { message: 2, toolCallId: 'c2', source: 'tool:r1:req-2' },
    ],
    tier: 'continuing',
  });
  expect(ep.acts).toHaveLength(2);
  expect(ep.acts[0]).toContain('id=order-abc123');
  expect(ep.acts[1]).toContain('agr-99');
  expect(ep.sources).toEqual(['tool:r1:req-1', 'tool:r1:req-2']);
});

test('loop breaker reports actual attempt count, warns on mixed-tool errors, and avoids JSON NOT_RUN', async () => {
  const names = ['market_buy', 'go_to', 'work_shift', 'eat_or_use', 'talk', 'transfer_pay'];
  let step = 0;
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: () => {
      const idx = step++;
      if (idx < 6) {
        return Promise.resolve({
          model: 'test-model',
          message: {
            role: 'assistant',
            content: null,
            toolCalls: [{ id: `m-${idx}`, name: names[idx]!, arguments: '{}' }],
          },
          finishReason: 'tool_calls',
          usage: { promptTokens: 10, cachedPromptTokens: 0, completionTokens: 5 },
          attempts: 1,
        });
      }
      return Promise.resolve({
        model: 'test-model',
        message: { role: 'assistant', content: '交接。' },
        finishReason: 'stop',
        usage: { promptTokens: 10, cachedPromptTokens: 0, completionTokens: 5 },
        attempts: 1,
      });
    },
  };
  const messages: ChatMessage[] = [{ role: 'user', content: '开始' }];
  const outcome = await runResidentAgentWake(
    {
      client,
      model: 'test-model',
      connection: CONNECTION,
      actorId: 'r1',
      invoke: () =>
        Promise.resolve({ ok: false, error: 'bad-state', revision: 1, simulationTime: 1 }),
      signal: new AbortController().signal,
      now: () => 0,
      maxSteps: 10,
      limits: () => ({ compactTokens: 1_000_000, hardLimitTokens: 1_000_000 }),
    },
    messages,
  );
  expect(outcome.end).toBe('loop-stopped');
  const toolMsgs = messages
    .filter((m): m is Extract<ChatMessage, { role: 'tool' }> => m.role === 'tool')
    .map((m) => m.content ?? '');
  expect(toolMsgs[2]).toContain(loopReminderTag(3, true));
  expect(toolMsgs[3]).toContain(loopReminderTag(4, true));
  const userMsgs = messages.filter((m) => m.role === 'user');
  const closingUser = userMsgs[userMsgs.length - 1]?.content ?? '';
  expect(closingUser).toContain('连续 6 次工具调用都失败了');

  // Output-limit cut reply returns plain-text <system-reminder>, never JSON.
  let cutStep = 0;
  const cutClient: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: () =>
      Promise.resolve({
        model: 'test-model',
        message:
          cutStep++ === 0
            ? {
                role: 'assistant',
                content: null,
                toolCalls: [{ id: 'cut-1', name: 'query_table', arguments: '{}' }],
              }
            : { role: 'assistant', content: '结束。' },
        finishReason: cutStep === 1 ? 'length' : 'stop',
        usage: { promptTokens: 10, cachedPromptTokens: 0, completionTokens: 5 },
        attempts: 1,
      }),
  };
  const cutMsgs: ChatMessage[] = [{ role: 'user', content: '开始' }];
  await runResidentAgentWake(
    {
      client: cutClient,
      model: 'test-model',
      connection: CONNECTION,
      actorId: 'r1',
      invoke: () => Promise.resolve({ ok: true, data: {}, revision: 1, simulationTime: 1 }),
      signal: new AbortController().signal,
      now: () => 0,
      maxSteps: 5,
      limits: () => ({ compactTokens: 1_000_000, hardLimitTokens: 1_000_000 }),
    },
    cutMsgs,
  );
  const cutTool = cutMsgs.find((m) => m.role === 'tool')?.content ?? '';
  expect(cutTool).toContain('<system-reminder>没有执行：');
  expect(cutTool.trimStart().startsWith('{')).toBe(false);

  // HighRiskGate returns plain text, never JSON envelope.
  const gate = new HighRiskGate(() =>
    Promise.resolve({
      version: 'high-risk-action-check-v1',
      action: { decisionType: '大额付款转账', capability: 'transfer_pay', counterpartyIds: ['r2'] },
      counterparties: [
        {
          counterpartyId: 'r2',
          name: '王五',
          facts: {
            version: 'necessary-facts-v1',
            viewerId: 'r1',
            decisionType: '大额付款转账',
            counterpartyId: 'r2',
            commitSequence: 1,
            simTime: 1,
            items: [
              {
                itemId: 'i1',
                category: 'breach-remedy',
                line: '王五上次逾期。',
                originalRef: 'credit:i1',
                originalRefs: ['credit:i1'],
                details: {
                  lookup: 'authorized-fact-detail',
                  ref: 'credit:i1',
                  recordKind: 'obligation',
                },
                peerId: 'r2',
                participantIds: ['r1', 'r2'],
                role: 'creditor',
                source: {
                  channel: 'credit',
                  recordKind: 'obligation',
                  recordId: 'i1',
                  originalRef: 'credit:i1',
                },
                occurredAt: 1,
                learnedAt: 1,
                counterpartyRelated: true,
              },
            ],
          },
        },
      ],
    }),
  );
  gate.beginBatch();
  await gate.invokeFor(() => Promise.resolve({ ok: true }))(
    { name: 'transfer_pay', arguments: { to_account: 'r2', amount_yuan: 500 }, requestId: 'p1' },
    CONNECTION,
  );
  const hold = gate.takeHold()!;
  const settled = gate.settle(hold, 0);
  expect(settled.content.startsWith('Error [necessary-facts]:')).toBe(true);
  expect(settled.content.trimStart().startsWith('{')).toBe(false);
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
    { role: 'assistant', content: '没有要说的。' },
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
  expect(calls).toEqual(['transfer_pay']);

  const second = await driver.run({
    actorId: 'r1',
    turnId: 't2',
    context: baseContext(2_000),
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });
  expect(second.status).toBe('completed');
  expect(calls).toEqual(['transfer_pay']);
  const toolMsgs = provider.requests[2]!.messages.filter(
    (m: ChatMessage): m is Extract<ChatMessage, { role: 'tool' }> => m.role === 'tool',
  );
  expect(toolMsgs).toHaveLength(1);
});

test('a sitting the clock overtakes goes on in the same conversation: a late answer does nothing, a payment is not made twice, one episode is kept', async () => {
  const dir = tempDir('core-goes-on-');
  const pay = (id: string): ChatAssistantMessage => ({
    role: 'assistant',
    content: null,
    toolCalls: [
      {
        id,
        name: 'transfer_pay',
        arguments: JSON.stringify({ to_account: 'r2', amount_yuan: 10 }),
      },
    ],
  });
  const wait: ChatAssistantMessage = {
    role: 'assistant',
    content: null,
    toolCalls: [
      {
        id: 'w1',
        name: 'wait_until',
        arguments: JSON.stringify({ summary: '付过了', until_time: '12:00' }),
      },
    ],
  };
  const provider = scripted([pay('p0'), pay('p1'), pay('p2'), pay('p3'), wait]);
  const calls: string[] = [];
  const driver = createResidentAgentDriver({
    connection: CONNECTION,
    client: provider.client,
    model: 'test-model',
    directory: dir,
    debugFeedback: false,
    invoke: ({ name }) => {
      calls.push(name);
      return Promise.resolve({
        ok: true,
        data: { ok: true, tool: name, data: null },
        revision: 2,
        simulationTime: 1_000,
      });
    },
  });
  /** One wake; `inTime`: whether each answer comes while the clock still stands. */
  const wake = (turn: number, inTime: readonly boolean[], isLong: boolean) => {
    let asked = 0;
    const budget = new WakeBudget({
      timeoutMs: 10_000,
      wakeClass: 'scheduled',
      clock: { standsStill: () => inTime[asked++] ?? true, waits: () => {} },
    });
    budget.isLong = () => isLong;
    return driver
      .run({
        actorId: 'r1',
        turnId: `t${turn}`,
        context: baseContext(turn * 300_000),
        signal: budget.signal,
        budget,
        invoke: () => Promise.reject(new Error('unused')),
      })
      .finally(() => budget.close());
  };
  const messages = () => loadResidentConversation(dir)!.messages;
  const episodes = () => loadWorkingMemory(dir).episodes;

  // The very first answer comes too late: nothing was done, nothing is kept.
  expect(await wake(1, [false], false)).toMatchObject({ status: 'completed', goesOn: 'unheard' });
  expect([calls, messages(), episodes()]).toEqual([[], [], []]);
  // The payment is made, and the wake is long: what follows is for the next instant.
  expect(await wake(2, [], true)).toMatchObject({ goesOn: 'heard' });
  expect([calls, episodes()]).toEqual([['transfer_pay'], []]);
  // There, a late answer again; then the same payment once more, and the end.
  const kept = messages();
  expect(await wake(3, [false], false)).toMatchObject({ goesOn: 'unheard' });
  expect(messages()).toEqual(kept);
  const last = await wake(4, [], false);
  expect([last.goesOn, last.summary]).toEqual([undefined, '付过了']);
  expect(calls).toEqual(['transfer_pay', 'wait_until']);
  expect(provider.requests[3]!.messages.slice(0, kept.length)).toEqual(kept);
  // What they did over it all is one memory.
  expect(episodes()).toHaveLength(1);
  expect(episodes()[0]!.acts.filter((act) => act.includes('transfer_pay')).length).toBeGreaterThan(
    0,
  );
  expect(loadResidentConversation(dir)!.sittingFrom).toBeUndefined();
});
