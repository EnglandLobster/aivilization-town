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
import { dossierPrefix, dossierReference } from './brainInput/dossierPrompt';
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
import { formatWorkerReceiptV2, rewriteV1HintsToV2 } from './residentAgentReceipt';
import {
  AI_NATIVE_LOCAL_TOOLS,
  AI_NATIVE_RESIDENT_TOOLS,
  AI_NATIVE_RESIDENT_TOOLS_DEBUG,
  AI_NATIVE_TOOL_SET,
  AI_NATIVE_WORKER_TOOLS,
  executeResidentAgentTool,
  RESIDENT_TOOL_SET_ENV,
  residentAgentToolsFor,
  resolveResidentToolSet,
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
  const rt = new OpenSocietyRuntime(root, manifest, undefined, { toolSet: 'ai-native' });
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

    const variants = [
      residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, undefined, false, false, false),
      residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, 'resident-memory-v2', false, false, false),
      residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, 'resident-memory-v2', true, true, false),
      dossierPrefix(AI_NATIVE_TOOL_SET, undefined, 'resident-memory-v2', undefined, false),
    ];
    expect(new Set(variants.map((v) => v.sha256))).toEqual(
      new Set([RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE]),
    );
    expect(new Set(variants.map((v) => sha256(v.tools)))).toEqual(
      new Set([sha256(AI_NATIVE_RESIDENT_TOOLS)]),
    );
    expect(
      residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, 'resident-memory-v2', true, true, true).sha256,
    ).toBe(RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE_DEBUG);
    expect(residentAgentToolsFor(AI_NATIVE_TOOL_SET, undefined, false, false)).toHaveLength(26);
    expect(residentAgentToolsFor(AI_NATIVE_TOOL_SET, undefined, false, true)).toHaveLength(27);
    expect(dossierReference('TOWN REFERENCE', 'index', AI_NATIVE_TOOL_SET)).toBeUndefined();
  });

  test('resolveResidentToolSet, resolveResidentDriver, and benchConfig thread toolSet=ai-native', () => {
    expect(resolveResidentToolSet(undefined, {})).toBeUndefined();
    expect(resolveResidentToolSet('gen2', {})).toBe('gen2');
    expect(resolveResidentToolSet('ai-native', {})).toBe('ai-native');
    expect(resolveResidentToolSet(undefined, { [RESIDENT_TOOL_SET_ENV]: 'ai-native' })).toBe(
      'ai-native',
    );

    const fromFlag = resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://127.0.0.1:8000/v1', toolSet: 'ai-native' },
      { AIVILIZATION_LLM_API_KEY: 'test-key' },
    );
    expect(fromFlag.kind === 'agent' ? describeResidentDriver(fromFlag) : undefined).toMatchObject({
      toolSet: 'ai-native',
      promptVersion: RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE,
    });
    expect(benchConfig({ toolSet: 'ai-native' }, '/nonexistent-dir', {}).toolSet).toBe('ai-native');
    expect(() =>
      resolveResidentDriver(
        { model: 'qwen', endpoint: 'http://127.0.0.1:8000/v1', toolSet: 'bogus' },
        { AIVILIZATION_LLM_API_KEY: 'test-key' },
      ),
    ).toThrow(/ai-native/u);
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
      { toolSet: AI_NATIVE_TOOL_SET, memory },
    );
    expect(blankOut.ok).toBe(false);
    expect(blankOut.content).toContain('Error [missing-text]:');
    expect(called).toBe(false);

    for (const oldName of ['look', 'do', 'town', 'org', 'query', 'live', 'trade', 'gov']) {
      const out = await executeResidentAgentTool(
        { name: oldName, arguments: '{}' },
        CONNECTION,
        () => Promise.resolve({ ok: true }),
        { toolSet: AI_NATIVE_TOOL_SET },
      );
      expect(out.ok).toBe(false);
      expect(out.content).toContain(`Error [unknown-tool:${oldName}]:`);
    }
  });

  test('unwraps double-nested JSON and saves >=45% chars across query/mutation/error receipts', () => {
    const cases: { name: string; args: Record<string, unknown>; raw: Record<string, unknown> }[] = [
      {
        name: 'sleep_or_rest',
        args: { action: 'sleep', hours: 8 },
        raw: {
          ok: true,
          data: {
            ok: true,
            tool: 'live',
            data: {
              status: 'sleeping',
              hours: 8,
              wakeAt: 403_200_000,
              wakeAtText: '第 5 天 08:00',
            },
            effects: ['已开始休息，预计第 5 天 08:00 醒来。'],
          },
          revision: 412,
          simulationTime: 374_400_000,
        },
      },
      {
        name: 'eat_or_use',
        args: { item: '大米饭', quantity: 1 },
        raw: {
          ok: true,
          data: {
            ok: true,
            tool: 'live',
            data: { item: '大米饭', quantity: 1, satiety: 88 },
            effects: ['已吃下大米饭 1 份，饱腹 88。'],
          },
          revision: 413,
          simulationTime: 374_400_000,
        },
      },
      {
        name: 'go_to',
        args: { destination: 'county-clinic' },
        raw: {
          ok: true,
          data: {
            ok: true,
            tool: 'go',
            data: { placeId: 'county-clinic', placeName: '卫生院', arrivesAtText: '第 5 天 08:15' },
            effects: ['已动身前往卫生院，预计第 5 天 08:15 抵达。'],
          },
          revision: 414,
          simulationTime: 374_400_000,
        },
      },
      {
        name: 'query_table',
        args: { topic: 'market' },
        raw: {
          ok: true,
          data: {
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
          data: {
            ok: false,
            error: 'not-at-location',
            message: '当前不在中心集市',
            next: '先调用 go({to:"county-market"}) 再重试 trade({act:"buy", item:"offer-1", priceYuan:5.5})',
            candidates: [
              { id: 'county-market', name: '中心集市', kind: 'place', detail: '距 200 米' },
            ],
          },
          revision: 416,
          simulationTime: 374_400_000,
        },
      },
    ];

    let oldTotal = 0;
    let newTotal = 0;
    for (const c of cases) {
      oldTotal += JSON.stringify(c.raw).length;
      const formatted = formatWorkerReceiptV2(c.name, c.raw, c.args);
      newTotal += formatted.content.length;
      expect(formatted.content).not.toContain('"revision"');
      expect(formatted.content).not.toContain('"simulationTime"');
      expect(formatted.content).not.toContain('{"ok":');
    }
    expect(1 - newTotal / oldTotal).toBeGreaterThanOrEqual(0.45);

    const errRes = formatWorkerReceiptV2(cases[4]!.name, cases[4]!.raw, cases[4]!.args);
    expect(errRes.ok).toBe(false);
    expect(errRes.content).toContain('go_to(destination="county-market")');
    expect(errRes.content).toContain('market_buy(item_or_offer_id="offer-1", max_price_yuan=5.5)');
    expect(rewriteV1HintsToV2('请改用 gov({act:"elect", target:"mayor", value:"r1"})')).toContain(
      'civic_governance(action="vote_election", office="mayor", candidate_id="r1")',
    );

    const bigTable = formatWorkerReceiptV2(
      'query_table',
      {
        ok: true,
        data: {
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
            data: {
              ok: false,
              error: 'not-at-location',
              message: '不在集市',
              next: 'go({to:"county-market"})',
            },
          }),
        actorId: 'r1',
        signal: new AbortController().signal,
        softDeadlinePassed: undefined,
        now: () => 0,
        maxSteps: 12,
        compactTokens: 100_000,
        hardLimitTokens: 120_000,
        toolSet: AI_NATIVE_TOOL_SET,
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
    const aiRole = roleLine(role, true);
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
        toolSet: AI_NATIVE_TOOL_SET,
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
        context: { toolSet: AI_NATIVE_TOOL_SET, simulationTime: 1000, identity: { id: 'r1' } },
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
      { toolSet: AI_NATIVE_TOOL_SET },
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
      { toolSet: AI_NATIVE_TOOL_SET },
    );
    expect(goRes.ok).toBe(true);
    expect(goRes.capability).toBe('ai.go');

    const sleepRes = await executeResidentAgentTool(
      { name: 'sleep_or_rest', arguments: JSON.stringify({ action: 'sleep', hours: 1 }) },
      CONNECTION,
      invoke,
      { toolSet: AI_NATIVE_TOOL_SET },
    );
    expect(sleepRes.capability).toBe('ai.live');

    const eatRes = await executeResidentAgentTool(
      { name: 'eat_or_use', arguments: JSON.stringify({ item: '不存在的食物' }) },
      CONNECTION,
      invoke,
      { toolSet: AI_NATIVE_TOOL_SET },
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
      { toolSet: AI_NATIVE_TOOL_SET },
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
        { toolSet: AI_NATIVE_TOOL_SET },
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
        { toolSet: AI_NATIVE_TOOL_SET },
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
      { toolSet: AI_NATIVE_TOOL_SET },
    );
    expect(propRes.capability).toBe('ai.propose');

    const badVote = await executeResidentAgentTool(
      {
        name: 'civic_governance',
        arguments: JSON.stringify({ action: 'vote_election', office: 'mayor' }),
      },
      CONNECTION,
      invoke,
      { toolSet: AI_NATIVE_TOOL_SET },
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
      { toolSet: AI_NATIVE_TOOL_SET },
    );
    expect(caseRes.capability).toBe('ai.gov');
  });
});
