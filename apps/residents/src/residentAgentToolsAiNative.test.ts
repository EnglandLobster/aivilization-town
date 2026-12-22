import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { ChatCompletionClient, ChatMessage } from '@aivilization/llm';
import {
  HIGH_RISK_ACTION_CHECK_VERSION,
  NECESSARY_FACTS_VERSION,
  type HighRiskActionCheck,
} from '@aivilization/memory';
import { createTownManifest, OpenSocietyRuntime } from '@aivilization/worker';
import { benchConfig } from './benchDriver';
import { renderWake } from './brainInput/dossier';
import { layoutResidentBrief } from './brainInput/residentBrief';
import { HighRiskGate } from './highRiskGate';
import { episodeOf, wentToSleep } from './memory/memoryLog';
import type { ResidentMemorySession } from './memory/memorySession';
import { projectWorkingMemory } from './memory/workingMemory';
import { roleLine, standingChanges, statusHeader } from './residentAgentBrief';
import {
  RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE,
  RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE_DEBUG,
  RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE,
  RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE_DEBUG,
  RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE,
  residentAgentStaticPrompt,
} from './residentAgentPrompt';
import { formatWorkerReceipt } from './residentAgentReceipt';
import {
  AI_NATIVE_LOCAL_TOOLS,
  AI_NATIVE_RESIDENT_TOOLS,
  AI_NATIVE_RESIDENT_TOOLS_DEBUG,
  AI_NATIVE_WORKER_TOOLS,
  executeResidentAgentTool,
  residentAgentToolsFor,
} from './residentAgentTools';
import { normalizeAiNativeArgs } from './residentAgentToolsAiNative';
import {
  AI_NATIVE_LOOP_HARD_STOP_TAG,
  AI_NATIVE_LOOP_REMINDER_TAG,
  runResidentAgentWake,
} from './residentAgentWake';
import { describeResidentDriver, resolveResidentDriver } from './residentDriver';
import { softCompactToolResult } from './softCompaction';
import type { TownConnection } from './townConnection';

const SNAKE_CASE_RE = /^[a-z][a-z0-9_]*$/u;
const CONNECTION: TownConnection = { endpoint: 'http://127.0.0.1:1', token: 'test-token' };
const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const rt of runtimes.splice(0)) rt.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function freshTown() {
  const root = mkdtempSync(join(tmpdir(), 'ainative-e2e-'));
  roots.push(root);
  const manifest = createTownManifest({ profile: 'county-g2', count: 150 });
  const rt = new OpenSocietyRuntime(root, manifest);
  runtimes.push(rt);
  return rt;
}

function assertStrictSchemaRecursive(node: unknown, path: string): void {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return;
  const schema = node as Record<string, unknown>;
  if (schema.type === 'object') {
    expect(
      schema.properties,
      `${path} must have explicit properties (no bare object)`,
    ).toBeDefined();
    expect(
      Object.keys(schema.properties as Record<string, unknown>).length,
      `${path}.properties must be non-empty`,
    ).toBeGreaterThan(0);
    expect(schema.additionalProperties, `${path} must set additionalProperties: false`).toBe(false);
    for (const [propName, propSchema] of Object.entries(
      schema.properties as Record<string, unknown>,
    )) {
      expect(propName, `${path}.${propName} must be snake_case`).toMatch(SNAKE_CASE_RE);
      assertStrictSchemaRecursive(propSchema, `${path}.${propName}`);
    }
  }
  if (schema.type === 'array') {
    expect(schema.items, `${path} array must define items schema`).toBeDefined();
    assertStrictSchemaRecursive(schema.items, `${path}[]`);
  }
}

describe('Coding-Agent-Native static schema & single-source-of-truth prompt', () => {
  test('100% snake_case tool names & params, 0 bare object schemas, strict additionalProperties: false at every level', () => {
    expect(AI_NATIVE_RESIDENT_TOOLS).toHaveLength(26);
    expect(AI_NATIVE_RESIDENT_TOOLS_DEBUG).toHaveLength(27);
    expect(AI_NATIVE_LOCAL_TOOLS.size).toBe(3);
    expect(AI_NATIVE_WORKER_TOOLS.size).toBe(23);

    for (const tool of AI_NATIVE_RESIDENT_TOOLS_DEBUG) {
      expect(tool.name, `tool name ${tool.name} must be snake_case`).toMatch(SNAKE_CASE_RE);
      assertStrictSchemaRecursive(tool.parameters, tool.name);
      const params = tool.parameters as {
        properties: Record<string, unknown>;
        required?: readonly string[];
      };
      for (const req of params.required ?? []) {
        expect(params.properties, `${tool.name}.required has ${req}`).toHaveProperty(req);
      }
    }

    const outwork = AI_NATIVE_RESIDENT_TOOLS.find((t) => t.name === 'outwork_trip')!;
    const outworkActs = (
      outwork.parameters as { properties: { action: { enum: readonly string[] } } }
    ).properties.action.enum;
    expect(outworkActs).toEqual(['depart', 'return', 'leave']);

    const remember = AI_NATIVE_RESIDENT_TOOLS.find((t) => t.name === 'remember_note')!;
    expect((remember.parameters as { required: string[] }).required).toEqual(['text']);

    const fulfill = AI_NATIVE_RESIDENT_TOOLS.find((t) => t.name === 'fulfill_order')!;
    expect((fulfill.parameters as { required: string[] }).required).toEqual(['action', 'order_id']);

    const gov = AI_NATIVE_RESIDENT_TOOLS.find((t) => t.name === 'civic_governance')!;
    const govActs = (gov.parameters as { properties: { action: { enum: readonly string[] } } })
      .properties.action.enum;
    expect(govActs).toContain('vote_election');
    expect(govActs).toContain('vote_bill');
  });

  test('system prompt has zero duplicate tool list, defines <system-reminder>, and shares one prefix across all stages', () => {
    expect(RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE).toBe('resident-agent-prompt-v29-ainative');
    expect(RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE_DEBUG).toBe(
      'resident-agent-prompt-v29-ainative+debug-feedback',
    );
    expect(RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE).toContain('<system-reminder>');
    expect(RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE).not.toContain('query({topic');
    expect(RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE).not.toContain('live({act');
    expect(RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE).toContain('wait_until');

    const variants = [residentAgentStaticPrompt(false), residentAgentStaticPrompt()];
    expect(new Set(variants.map((v) => v.sha256))).toEqual(
      new Set([RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE]),
    );
    expect(new Set(variants.map((v) => sha256(v.tools)))).toEqual(
      new Set([sha256(AI_NATIVE_RESIDENT_TOOLS)]),
    );
    expect(residentAgentStaticPrompt(true).sha256).toBe(
      RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE_DEBUG,
    );
    expect(residentAgentToolsFor(false)).toHaveLength(26);
    expect(residentAgentToolsFor(true)).toHaveLength(27);
  });

  test('resolveResidentDriver and describeResidentDriver use single prompt surface', () => {
    const fromFlag = resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://127.0.0.1:8000/v1' },
      { AIVILIZATION_LLM_API_KEY: 'test-key' },
    );
    expect(fromFlag.kind === 'agent' ? describeResidentDriver(fromFlag) : undefined).toMatchObject({
      promptVersion: RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE,
    });
    expect(benchConfig({}, '/nonexistent-dir', {}).promptPolicy).toBe('continuing-v1');
  });
});

describe('Coercion tolerance, validation & receipt compression (>=45%)', () => {
  test('coerces numeric/boolean strings, strips empty/null optionals, parses JSON-string arrays', () => {
    expect(
      normalizeAiNativeArgs('set_shop_policy', {
        firm_id: 'firm-1',
        auto_restock: 'true',
        prefer_local: 'false',
        cash_reserve_yuan: '500',
        place_id: '',
        commodity: 'null',
        skus: JSON.stringify([
          {
            commodity: '大米',
            retail_price_yuan: '6.5',
            target_shelf: '20',
            max_buy_price_yuan: 'undefined',
          },
        ]),
      }),
    ).toEqual({
      firm_id: 'firm-1',
      auto_restock: true,
      prefer_local: false,
      cash_reserve_yuan: 500,
      skus: [{ commodity: '大米', retail_price_yuan: 6.5, target_shelf: 20 }],
    });
  });

  test('rejects blank remember_note text and legacy tool names deterministically', async () => {
    let called = false;
    const memory: ResidentMemorySession = {
      policy: 'resident-memory-v2',
      turnId: 't1',
      snapshot: projectWorkingMemory([]),
      remember: () => {
        called = true;
        return Promise.resolve({ ok: true, content: '{}' });
      },
      recall: () => ({ ok: true, content: '{}' }),
    };
    const blankOut = await executeResidentAgentTool(
      { name: 'remember_note', arguments: JSON.stringify({ text: '   ' }) },
      CONNECTION,
      () => Promise.resolve({ ok: true }),
      { memory },
    );
    expect(blankOut.ok).toBe(false);
    expect(blankOut.content).toContain('Error [missing-required-parameter]:');
    expect(called).toBe(false);

    for (const oldName of ['look', 'do', 'town', 'org', 'query', 'live', 'trade', 'gov']) {
      const out = await executeResidentAgentTool(
        { name: oldName, arguments: '{}' },
        CONNECTION,
        () => Promise.resolve({ ok: true }),
        {},
      );
      expect(out.ok).toBe(false);
      expect(out.content).toContain(`Error [unknown-tool:${oldName}]:`);
    }
  });

  test('formats single-layer OpenToolResult cleanly and saves >=45% chars across query/mutation/error receipts', () => {
    const cases: { name: string; args: Record<string, unknown>; raw: Record<string, unknown> }[] = [
      {
        name: 'sleep_or_rest',
        args: { action: 'sleep', hours: 8 },
        raw: {
          ok: true,
          tool: 'live',
          data: {
            status: 'sleeping',
            hours: 8,
            wakeAt: 403_200_000,
            wakeAtText: '第 5 天 08:00',
          },
          effects: ['已开始休息，预计第 5 天 08:00 醒来。'],
          revision: 412,
          simulationTime: 374_400_000,
        },
      },
      {
        name: 'eat_or_use',
        args: { item: '大米饭', quantity: 1 },
        raw: {
          ok: true,
          tool: 'live',
          data: { item: '大米饭', quantity: 1, satiety: 88 },
          effects: ['已吃下大米饭 1 份，饱腹 88。'],
          revision: 413,
          simulationTime: 374_400_000,
        },
      },
      {
        name: 'go_to',
        args: { destination: 'county-clinic' },
        raw: {
          ok: true,
          tool: 'go',
          data: { placeId: 'county-clinic', placeName: '卫生院', arrivesAtText: '第 5 天 08:15' },
          effects: ['已动身前往卫生院，预计第 5 天 08:15 抵达。'],
          revision: 414,
          simulationTime: 374_400_000,
        },
      },
      {
        name: 'query_table',
        args: { topic: 'market' },
        raw: {
          ok: true,
          tool: 'query',
          data: {
            offers: Array.from({ length: 8 }, (_, i) => ({
              id: `offer-${i + 1}`,
              commodity: i % 2 === 0 ? '大米' : '小麦',
              unitPriceYuan: 5.5 + i * 0.2,
              quantity: 10 + i,
              placeName: '中心集市',
              sellerName: `商户${i + 1}`,
              emptyField: null,
            })),
          },
          revision: 415,
          simulationTime: 374_400_000,
        },
      },
      {
        name: 'market_buy',
        args: { item_or_offer_id: 'offer-1' },
        raw: {
          ok: false,
          error: 'not-at-location',
          message: '当前不在中心集市',
          next: '先调用 go_to(destination="county-market") 再重试 market_buy(item_or_offer_id="offer-1", max_price_yuan=5.5)',
          candidates: [
            { id: 'county-market', name: '中心集市', kind: 'place', detail: '距 200 米' },
          ],
          revision: 416,
          simulationTime: 374_400_000,
        },
      },
    ];

    let oldTotal = 0;
    let newTotal = 0;
    for (const c of cases) {
      oldTotal += JSON.stringify(c.raw).length;
      const formatted = formatWorkerReceipt(c.name, c.raw, c.args);
      newTotal += formatted.content.length;
      expect(formatted.content).not.toContain('"revision"');
      expect(formatted.content).not.toContain('"simulationTime"');
      expect(formatted.content).not.toContain('{"ok":');
    }
    expect(1 - newTotal / oldTotal).toBeGreaterThanOrEqual(0.45);

    const errRes = formatWorkerReceipt(cases[4]!.name, cases[4]!.raw, cases[4]!.args);
    expect(errRes.ok).toBe(false);
    expect(errRes.content).toContain(
      'Next: 先调用 go_to(destination="county-market") 再重试 market_buy(item_or_offer_id="offer-1", max_price_yuan=5.5)',
    );

    const bigTable = formatWorkerReceipt(
      'query_table',
      {
        ok: true,
        tool: 'query',
        data: {
          rows: Array.from({ length: 20 }, (_, i) => ({
            id: `row-${i}`,
            name: `商品名称很长很长的条目-${i}`,
            note: '用于测试软压缩保留尾注信息',
          })),
        },
      },
      { topic: 'market' },
    );
    expect(softCompactToolResult(bigTable.content, 120)).toContain(
      '<system>topic=market rows=20</system>',
    );
  });
});

describe('Kimi-style loop breaker, brief isolation, HighRiskGate & memoryLog', () => {
  test('injects <system-reminder> at 3 consecutive failures and hard-stops at 6', async () => {
    let turn = 0;
    const client: ChatCompletionClient = {
      url: 'http://127.0.0.1:1/v1/chat/completions',
      complete() {
        turn++;
        return Promise.resolve({
          model: 'test',
          finishReason: turn <= 6 ? 'tool_calls' : 'stop',
          attempts: 1,
          message:
            turn <= 6
              ? {
                  role: 'assistant',
                  content: '',
                  toolCalls: [
                    {
                      id: `c-${turn}`,
                      name: 'market_buy',
                      arguments: JSON.stringify({ item_or_offer_id: `offer-${turn}` }),
                    },
                  ],
                }
              : { role: 'assistant', content: '停手等待' },
        });
      },
    };
    const messages: ChatMessage[] = [
      { role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE },
      { role: 'user', content: '开始' },
    ];
    const outcome = await runResidentAgentWake(
      {
        client,
        model: 'test',
        connection: CONNECTION,
        invoke: () =>
          Promise.resolve({
            ok: false,
            error: 'not-at-location',
            message: '不在集市',
            next: 'go({to:"county-market"})',
          }),
        actorId: 'r1',
        signal: new AbortController().signal,
        softDeadlinePassed: undefined,
        now: () => 0,
        maxSteps: 12,
        compactTokens: 100_000,
        hardLimitTokens: 120_000,
      },
      messages,
    );
    expect(outcome.end).toBe('loop-stopped');
    expect(outcome.loopStop?.attempts).toBe(6);

    const toolMessages = messages.filter((m) => m.role === 'tool').map((m) => m.content ?? '');
    expect(toolMessages[0]).not.toContain(AI_NATIVE_LOOP_REMINDER_TAG);
    expect(toolMessages[1]).not.toContain(AI_NATIVE_LOOP_REMINDER_TAG);
    expect(toolMessages[2]).toContain(AI_NATIVE_LOOP_REMINDER_TAG);
    expect(toolMessages[5]).toContain(AI_NATIVE_LOOP_HARD_STOP_TAG);
  });

  test('brief/dossier emit snake_case routes, wrap batchCue in <system-reminder>, and isolate legacy handles', () => {
    const role = {
      kind: 'office' as const,
      title: '镇长',
      powers: ['批地'],
      entries: ['governance', 'land', 'bank', 'enterprise'],
      sinceDay: 2,
    };
    const aiRole = roleLine(role);
    expect(aiRole).toContain('civic_governance');
    expect(aiRole).toContain('manage_property');
    expect(aiRole).toContain('bank_account');
    expect(aiRole).toContain('manage_enterprise');
    expect(aiRole).not.toContain('town ');

    const baseStanding = {
      version: 'resident-standing-v1',
      name: '张三',
      day: 3,
      now: '第 3 天 09:00',
      place: { id: 'square', name: '中心广场' },
      residence: { id: 'home-1', name: '一号院' },
      body: { energy: 80, satiety: 70, health: 95 },
      balance: '1000 元',
      job: null,
      household: [],
      householdTotal: 0,
      acquaintances: [],
      acquaintancesTotal: 0,
      educationScore: 10,
      inTownSince: 'founding',
      roles: [role],
      rolesTotal: 1,
    };
    expect(
      statusHeader({ toolSet: 'ai-native', simulationTime: 1000, standing: baseStanding }),
    ).not.toContain('town ');
    expect(
      standingChanges(
        { standing: { ...baseStanding, roles: [], rolesTotal: 0 } },
        { toolSet: 'ai-native', standing: baseStanding },
      ).join('\n'),
    ).not.toContain('town ');

    const wake = renderWake(
      {
        toolSet: 'ai-native',
        wakeReason: 'free-time',
        placeMenu: { lines: ['[h7x9k2] 买大米 5.8 元'], total: 1 },
        pendingRequests: { lines: ['[h8a1b2] 旧句柄待办', '[A12] 李四向你借 200 元'], total: 2 },
        appMenus: [{ app: '市集', count: 5 }],
        nearbyPeople: { items: [], total: 4 },
        inbox: { items: [{ id: 'm1', senderId: 'r2', preview: 'hi', truncated: true }] },
        stakes: { lines: [{ relation: 'governance-vote', text: '提案待投' }] },
      },
      1000,
    );
    expect(wake.text).not.toMatch(/\[h[0-9a-z]{6,}\]/u);
    expect(wake.text).toContain('[A12] 李四向你借 200 元');

    const brief = layoutResidentBrief({
      context: {
        simulationTime: 1000,
        wakeReason: 'free-time',
        placeMenu: { lines: ['[h7x9k2] 买大米'], total: 3 },
        pendingRequests: { lines: ['[A12] 借钱'], total: 3 },
        inbox: { items: [{ id: 'm1', senderId: 'r2', preview: 'hi', truncated: true }] },
      },
      mode: 'opening',
      batchCue: true,
    });
    expect(brief.text).toContain('query_table(topic="agreements", scope="open")');
    expect(brief.text).toContain('<system-reminder>');
  });

  test('HighRiskGate skips ai.query and guards mutating money/agreement capabilities; memoryLog tracks sleep & acts', async () => {
    const checked: string[] = [];
    const gate = new HighRiskGate((req): Promise<HighRiskActionCheck> => {
      checked.push(req.name);
      return Promise.resolve({
        version: HIGH_RISK_ACTION_CHECK_VERSION,
        action: { decisionType: '大额付款转账', capability: req.name, counterpartyIds: ['r2'] },
        counterparties: [
          {
            counterpartyId: 'r2',
            name: '李四',
            facts: {
              version: NECESSARY_FACTS_VERSION,
              viewerId: 'r1',
              decisionType: '大额付款转账',
              counterpartyId: 'r2',
              commitSequence: 1,
              simTime: 1000,
              items: [
                {
                  itemId: 'f1',
                  category: 'breach-remedy',
                  line: '李四逾期一次。',
                  originalRef: 'credit:f1',
                  originalRefs: ['credit:f1'],
                  details: {
                    lookup: 'authorized-fact-detail',
                    ref: 'credit:f1',
                    recordKind: 'obligation',
                  },
                  peerId: 'r2',
                  participantIds: ['r1', 'r2'],
                  role: 'creditor',
                  source: {
                    channel: 'credit',
                    recordKind: 'obligation',
                    recordId: 'f1',
                    originalRef: 'credit:f1',
                  },
                  occurredAt: 1,
                  learnedAt: 1,
                  counterpartyRelated: true,
                },
              ],
            },
          },
        ],
      });
    });
    gate.observeRequest([]);
    gate.beginBatch();
    const wrapped = gate.invokeFor(() => Promise.resolve({ ok: true }));
    await wrapped(
      { name: 'ai.query', arguments: { topic: 'market' }, requestId: 'q1' },
      CONNECTION,
    );
    expect(checked).toEqual([]);
    await wrapped({ name: 'ai.pay', arguments: { to: 'r2' }, requestId: 'p1' }, CONNECTION);
    expect(checked).toEqual(['ai.pay']);
    expect(gate.takeHold()?.kind).toBe('supplement');

    const wake: ChatMessage[] = [
      {
        role: 'assistant',
        content: '',
        toolCalls: [
          { id: 'c1', name: 'sleep_or_rest', arguments: JSON.stringify({ action: 'sleep' }) },
          {
            id: 'c2',
            name: 'transfer_pay',
            arguments: JSON.stringify({ to_account: 'r2', amount_yuan: 10 }),
          },
        ],
      },
      { role: 'tool', toolCallId: 'c1', content: '已开始休息，预计第 2 天 07:00 醒来。' },
      { role: 'tool', toolCallId: 'c2', content: '转账成功：10 元。' },
    ];
    expect(wentToSleep(wake)).toBe(true);
    expect(
      episodeOf({
        seq: 1,
        turnId: 't1',
        context: { simulationTime: 1000, identity: { id: 'r1' } },
        end: 'waiting',
        handoff: '睡了',
        wake,
        heldCalls: [],
        tier: 'continuing',
      }).acts,
    ).toHaveLength(2);
  });
});

describe('End-to-end execution against real @aivilization/worker county-g2 runtime', () => {
  test('executes snake_case tools end-to-end and returns compact plain-text / TSV receipts', async () => {
    const rt = freshTown();
    const allIds = Object.keys(rt.state.world.agents).sort();
    let foundActorId: string | undefined;
    for (const id of allIds) {
      try {
        rt.beginTurn(id);
        foundActorId = id;
        break;
      } catch {
        // Skip infant/non-wakeable bodies in county-g2 founding population.
      }
    }
    expect(foundActorId).toBeDefined();
    const actorId = foundActorId!;
    const otherId = allIds.find((id) => id !== actorId)!;

    const invoke = (req: { name: string; arguments: Record<string, unknown>; requestId: string }) =>
      Promise.resolve(rt.invoke(actorId, req));

    const qMarket = await executeResidentAgentTool(
      { name: 'query_table', arguments: JSON.stringify({ topic: 'market' }) },
      CONNECTION,
      invoke,
      {},
    );
    expect(qMarket.ok).toBe(true);
    expect(qMarket.content).toContain('<system>topic=market');
    expect(qMarket.content).not.toContain('"revision"');

    const placeIds = Object.keys(rt.state.world.locations).sort();
    const dest =
      placeIds.find((p) => p !== rt.state.world.agents[actorId]?.locationId) ?? placeIds[0]!;
    const goRes = await executeResidentAgentTool(
      { name: 'go_to', arguments: JSON.stringify({ destination: dest }) },
      CONNECTION,
      invoke,
      {},
    );
    expect(goRes.ok).toBe(true);
    expect(goRes.capability).toBe('ai.go');

    const sleepRes = await executeResidentAgentTool(
      { name: 'sleep_or_rest', arguments: JSON.stringify({ action: 'sleep', hours: 1 }) },
      CONNECTION,
      invoke,
      {},
    );
    expect(sleepRes.capability).toBe('ai.live');

    const eatRes = await executeResidentAgentTool(
      { name: 'eat_or_use', arguments: JSON.stringify({ item: '不存在的食物' }) },
      CONNECTION,
      invoke,
      {},
    );
    expect(eatRes.ok).toBe(false);
    expect(eatRes.content).toContain('Error [');

    const foundRes = await executeResidentAgentTool(
      {
        name: 'manage_enterprise',
        arguments: JSON.stringify({
          action: 'found',
          firm_name: '测试杂货铺',
          place_id: placeIds[0]!,
          industry_tag: 'retail',
        }),
      },
      CONNECTION,
      invoke,
      {},
    );
    expect(foundRes.capability).toBe('ai.business');

    const myFirm = Object.values(rt.state.world.enterprises).find(
      (e) => e.ownerAgentId === actorId,
    );
    if (myFirm !== undefined) {
      const flatPolicy = await executeResidentAgentTool(
        {
          name: 'set_shop_policy',
          arguments: JSON.stringify({
            firm_id: myFirm.enterpriseId,
            auto_restock: true,
            prefer_local: true,
            cash_reserve_yuan: 200,
            commodity: '大米',
            retail_price_yuan: 6.5,
            target_shelf: 10,
            target_stock: 20,
            max_buy_price_yuan: 5.5,
          }),
        },
        CONNECTION,
        invoke,
        {},
      );
      expect(flatPolicy.capability).toBe('ai.business');

      const arrPolicy = await executeResidentAgentTool(
        {
          name: 'set_shop_policy',
          arguments: JSON.stringify({
            firm_id: myFirm.enterpriseId,
            skus: [{ commodity: '大米', retail_price_yuan: 6.8, target_shelf: 12 }],
          }),
        },
        CONNECTION,
        invoke,
        {},
      );
      expect(arrPolicy.capability).toBe('ai.business');
    }

    const propRes = await executeResidentAgentTool(
      {
        name: 'propose_agreement',
        arguments: JSON.stringify({
          to_person: otherId,
          template: 'loan',
          text: '借100元三天后还105元',
          amount_yuan: 100,
          repay_yuan: 105,
          due_time: '3 天后',
        }),
      },
      CONNECTION,
      invoke,
      {},
    );
    expect(propRes.capability).toBe('ai.propose');

    const badVote = await executeResidentAgentTool(
      {
        name: 'civic_governance',
        arguments: JSON.stringify({ action: 'vote_election', office: 'mayor' }),
      },
      CONNECTION,
      invoke,
      {},
    );
    expect(badVote.ok).toBe(false);
    expect(badVote.content).toContain('Error [candidate-required]:');

    const caseRes = await executeResidentAgentTool(
      {
        name: 'court_case',
        arguments: JSON.stringify({
          action: 'rule_case',
          target_id: 'case-missing',
          text: '驳回',
          remedies: [{ kind: 'dismiss' }],
        }),
      },
      CONNECTION,
      invoke,
      {},
    );
    expect(caseRes.capability).toBe('ai.gov');
  });
});

describe('Item 158 Track R2 strict schema, enum reachability & Worker hint invariants', () => {
  test('rejects unknown parameters, invalid enum values, missing vote choice, and missing ruling remedies', async () => {
    let invoked = 0;
    const invoke = () => {
      invoked++;
      return Promise.resolve({ ok: true, data: {} });
    };

    const badParam = await executeResidentAgentTool(
      { name: 'market_buy', arguments: JSON.stringify({ item_or_offer_id: '大米', price: 5 }) },
      CONNECTION,
      invoke,
    );
    expect(badParam.ok).toBe(false);
    expect(badParam.content).toContain('unknown-parameter');
    expect(badParam.content).toContain('max_price_yuan');

    const badEnum = await executeResidentAgentTool(
      { name: 'sleep_or_rest', arguments: JSON.stringify({ action: 'eat' }) },
      CONNECTION,
      invoke,
    );
    expect(badEnum.ok).toBe(false);
    expect(badEnum.content).toContain('invalid-enum-value');

    const badVoteBill = await executeResidentAgentTool(
      {
        name: 'civic_governance',
        arguments: JSON.stringify({ action: 'vote_bill', bill_or_target_id: 'P1' }),
      },
      CONNECTION,
      invoke,
    );
    expect(badVoteBill.ok).toBe(false);
    expect(badVoteBill.content).toContain('choice-required');

    const badRule = await executeResidentAgentTool(
      {
        name: 'court_case',
        arguments: JSON.stringify({ action: 'rule_case', target_id: 'case-1', text: '理由' }),
      },
      CONNECTION,
      invoke,
    );
    expect(badRule.ok).toBe(false);
    expect(badRule.content).toContain('remedies-required');

    expect(invoked).toBe(0);
  });

  test('propose_agreement templates are all reachable on a real county-g2 town', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'r2-templates-'));
    const runtime = new OpenSocietyRuntime(
      dir,
      createTownManifest({ profile: 'county-g2', count: 40, seed: 'r2-templates' }),
    );
    try {
      const adults = Object.keys(runtime.state.world.agents)
        .filter((id) => {
          try {
            runtime.beginTurn(id);
            runtime.finishTurn(id, { summary: 'probe' });
            return true;
          } catch {
            return false;
          }
        })
        .sort();
      const alice = adults[0]!;
      const bob = adults[1]!;
      const placeId = Object.keys(runtime.state.world.locations).sort()[0]!;
      const callAs = async (actor: string, tool: string, args: Record<string, unknown>) => {
        runtime.beginTurn(actor);
        try {
          return await executeResidentAgentTool(
            { name: tool, arguments: JSON.stringify(args) },
            { endpoint: 'in-process://test', token: actor },
            (req) =>
              Promise.resolve(
                runtime.invoke(actor, { ...req, requestId: req.requestId || `t-${Math.random()}` }),
              ),
          );
        } finally {
          runtime.finishTurn(actor, { summary: 'test' });
        }
      };

      const cases: readonly Record<string, unknown>[] = [
        { template: 'loan', text: '借钱', amount_yuan: 50, repay_yuan: 52, due_time: '3 天后' },
        { template: 'iou', text: '欠条', amount_yuan: 30, due_time: '3 天后' },
        { template: 'sale', text: '买卖', commodity: '大米', quantity: 1, price_yuan: 6 },
        {
          template: 'credit-sale',
          text: '赊账',
          commodity: '大米',
          quantity: 1,
          price_yuan: 6,
          due_time: '3 天后',
        },
        {
          template: 'supply-demand',
          text: '供货',
          commodity: '大米',
          quantity: 1,
          price_yuan: 6,
          due_time: '3 天后',
        },
        { template: 'hire', text: '雇人', task: '看店', daily_wage_yuan: 50, due_time: '3 天后' },
        {
          template: 'shift',
          text: '排班',
          occupation: '店员',
          place_id: placeId,
          leave_at: '08:00',
          work_until: '16:00',
        },
        {
          template: 'employ',
          text: '长期雇工',
          occupation: '磨坊工',
          place_id: placeId,
          leave_at: '08:00',
          work_until: '16:00',
          daily_wage_yuan: 120,
          pay_every_days: 7,
          until_time: '30 天后',
        },
        {
          template: 'apply-job',
          text: '应聘',
          occupation: '磨坊工',
          place_id: placeId,
          leave_at: '08:00',
          work_until: '16:00',
          daily_wage_yuan: 120,
          pay_every_days: 7,
          until_time: '30 天后',
        },
        {
          template: 'pay-every',
          text: '定期付',
          amount_yuan: 20,
          pay_every_days: 7,
          start_time: '2 天后',
          until_time: '30 天后',
        },
        {
          template: 'pay-every-times',
          text: '分期付',
          amount_yuan: 20,
          pay_every_days: 7,
          start_time: '2 天后',
          count: 3,
        },
        { template: 'meet', text: '约见', plan: '广场见面', at_time: '2 天后' },
        { template: 'promise', text: '承诺', what: '还书', due_time: '3 天后' },
        {
          template: 'secured-loan',
          text: '押货借',
          amount_yuan: 50,
          repay_yuan: 55,
          due_time: '5 天后',
          collateral_item: '大米',
          collateral_quantity: 5,
        },
      ];
      for (const payload of cases) {
        const res = await callAs(alice, 'propose_agreement', { to_person: bob, ...payload });
        expect(res.content, `template=${String(payload.template)}`).not.toContain(
          'template-values-missing',
        );
        expect(res.content, `template=${String(payload.template)}`).not.toContain(
          'unknown-template',
        );
      }

      // Opening Day-0 shelves must exist on the 40-resident town too!
      const firmsWithPolicies = Object.values(runtime.state.world.enterprises).filter(
        (e) => e.operatingPolicy !== undefined && Object.keys(e.operatingPolicy.skus).length > 0,
      );
      expect(firmsWithPolicies.length).toBeGreaterThan(0);

      // Query views emit 100% snake_case keys (no camelCase field names).
      const marketView = await callAs(alice, 'query_table', { topic: 'market' });
      expect(marketView.ok).toBe(true);
      expect(marketView.content).not.toMatch(
        /\b(enterpriseId|placeId|unitPriceYuan|openSlots|wageOfferYuan)\b/u,
      );
    } finally {
      runtime.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('Worker tool hints only reference valid tool names and valid schema properties', async () => {
    const fsMod = await import('node:fs');
    const pathMod = await import('node:path');
    const urlMod = await import('node:url');
    const here = pathMod.dirname(urlMod.fileURLToPath(import.meta.url));
    const root = pathMod.resolve(here, '../../worker/src/openSociety');
    const toolSchemas = new Map<string, Set<string>>();
    for (const tool of residentAgentToolsFor(true)) {
      const props = (tool.parameters as { properties?: Record<string, unknown> }).properties ?? {};
      toolSchemas.set(tool.name, new Set(Object.keys(props)));
    }
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fsMod.readdirSync(dir)) {
        const full = join(dir, entry);
        const st = fsMod.statSync(full);
        if (st.isDirectory()) walk(full);
        else if (full.endsWith('.ts') && !full.endsWith('.test.ts')) files.push(full);
      }
    };
    walk(root);
    const callRe = /\b([a-z]+_[a-z_]+)\(([^()\n]{1,260})\)/gu;
    const argRe = /(?:^|,|\s)([a-zA-Z_][a-zA-Z0-9_]*)\s*=/gu;
    const violations: string[] = [];
    for (const file of files) {
      const lines = fsMod.readFileSync(file, 'utf8').split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (!line.includes('`') && !line.includes("'") && !line.includes('"')) continue;
        let m: RegExpExecArray | null;
        callRe.lastIndex = 0;
        while ((m = callRe.exec(line)) !== null) {
          const toolName = m[1]!;
          const validArgs = toolSchemas.get(toolName);
          if (validArgs === undefined) continue;
          const argStr = m[2]!;
          let a: RegExpExecArray | null;
          argRe.lastIndex = 0;
          while ((a = argRe.exec(argStr)) !== null) {
            const argName = a[1]!;
            if (!validArgs.has(argName)) {
              violations.push(
                `${file.replace(root, 'openSociety')}:${i + 1} ${toolName}(${argName}=...)`,
              );
            }
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
