/**
 * What a resident's model is offered and what it gets back: the tool contract, how arguments are
 * read, the receipts, and the wake loop's guards. What each town tool does is tested in the worker
 * (`aiNative/townTools.test.ts`).
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { ChatCompletionClient, ChatMessage } from '@aivilization/llm';
import {
  HIGH_RISK_ACTION_CHECK_VERSION,
  NECESSARY_FACTS_VERSION,
  type HighRiskActionCheck,
} from '@aivilization/memory';
import {
  createTownManifest,
  legalCapacityOf,
  OpenSocietyRuntime,
  readToolArguments,
  TOOL_ACTIONS,
  type ActionArguments,
  townLifeFeatures,
  TOWN_TOOLS,
  type ToolPropertySchema,
} from '@aivilization/worker';
import { HighRiskGate } from './highRiskGate';
import { episodeOf, wentToSleep } from './memory/memoryLog';
import { RESIDENT_AGENT_PROMPT_SHA256, RESIDENT_AGENT_SYSTEM_PROMPT } from './residentAgentPrompt';
import { formatTownReceipt } from './residentAgentReceipt';
import {
  executeResidentAgentTool,
  RESIDENT_TOOLS,
  RESIDENT_TOOLS_WITH_FEEDBACK,
} from './residentAgentTools';
import { LOOP_HARD_STOP_TAG, LOOP_REMINDER_TAG, runResidentAgentWake } from './residentAgentWake';
import { softCompactToolResult } from './softCompaction';
import type { TownConnection } from './townConnection';

const SNAKE_CASE = /^[a-z][a-z0-9_]*$/u;
const CONNECTION: TownConnection = { request: () => Promise.reject(new Error('no town')) };
const never = () => Promise.reject(new Error('must not reach the town'));
const call = (
  name: string,
  args: unknown,
  invoke: Parameters<typeof executeResidentAgentTool>[2],
) =>
  executeResidentAgentTool(
    { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) },
    CONNECTION,
    invoke,
  );

describe('the contract', () => {
  test('every level is named, typed and closed, and it all stays short enough to read', () => {
    // The table is read at every wake: a longer word in it has to replace another.
    expect(JSON.stringify(TOWN_TOOLS).length).toBeLessThanOrEqual(30_100);
    const check = (schema: ToolPropertySchema, path: string) => {
      if (schema.type !== 'array') return;
      if (schema.items.type !== 'object') return check(schema.items, `${path}[]`);
      expect(schema.items.additionalProperties).toBe(false);
      for (const [name, inner] of Object.entries(schema.items.properties)) {
        expect(name).toMatch(SNAKE_CASE);
        check(inner, `${path}[].${name}`);
      }
    };
    for (const { name, parameters } of RESIDENT_TOOLS_WITH_FEEDBACK) {
      expect(name).toMatch(SNAKE_CASE);
      expect(parameters.additionalProperties).toBe(false);
      for (const required of parameters.required)
        expect(parameters.properties).toHaveProperty(required);
      for (const [key, schema] of Object.entries(parameters.properties)) {
        expect(key).toMatch(SNAKE_CASE);
        check(schema, `${name}.${key}`);
      }
    }
  });

  test('nothing is asked for that the town can tell from what was said', () => {
    // What a record settles by itself, and what a resident has or runs just one of.
    const settledBy: Readonly<Record<string, readonly string[]>> = {
      candidate_id: ['office'],
      item_or_offer_id: ['to_person', 'place_id', 'max_price_yuan'],
      offer_id: ['commodity', 'place_id', 'quantity'],
      order_id: ['to_person', 'commodity', 'quantity'],
      ref_id: ['template', 'amount_yuan'],
      permit_id: ['parcel_id'],
      pledge_id: ['property_id', 'to_person'],
      post_id: ['board_id'],
      record_id: ['review_of'],
      recipe_id: ['materials', 'method', 'recipe_name'],
      loan_offer_id: ['amount_yuan', 'bank_id'],
      term_id: ['amount_yuan', 'bank_id'],
      employee_id: ['firm_id', 'occupation_name'],
    };
    const oneOfTheirOwn = ['as_enterprise_id', 'their_enterprise_id', 'bank_id', 'fuel'];
    for (const { name, parameters } of TOWN_TOOLS) {
      const actions = Object.entries(TOOL_ACTIONS[name]?.actions ?? { '': {} });
      for (const [action, { required = [] }] of actions as [string, ActionArguments][]) {
        const asked: readonly string[] = [...parameters.required, ...required];
        const known = asked.flatMap((key) => settledBy[key] ?? []);
        for (const key of [...known, ...oneOfTheirOwn])
          expect(asked, `${name}(${action}) asks for ${key}`).not.toContain(key);
      }
    }
  });

  test('each action of each tool says which arguments it uses, and none is left over', () => {
    for (const { name, parameters } of TOWN_TOOLS) {
      const properties: Readonly<Record<string, ToolPropertySchema>> = parameters.properties;
      const table = TOOL_ACTIONS[name];
      const by: string = table?.by ?? 'action';
      const selector = properties[by];
      if (table === undefined) {
        expect(selector, `${name} has actions, so it needs a table`).toBeUndefined();
        continue;
      }
      expect(Object.keys(table.actions).sort()).toEqual(
        [...(selector?.type === 'string' ? (selector.enum ?? []) : [])].sort(),
      );
      const used = new Set<string>([by, ...parameters.required]);
      for (const { required = [], optional = [] } of Object.values(
        table.actions as Readonly<Record<string, ActionArguments>>,
      ))
        for (const key of [...required, ...optional]) {
          expect(properties, `${name}.${key}`).toHaveProperty(key);
          used.add(key);
        }
      expect(Object.keys(properties).filter((key) => !used.has(key))).toEqual([]);
    }
  });

  test('the system prompt and the tools are one fixed prefix', () => {
    expect(RESIDENT_AGENT_PROMPT_SHA256).toBe(
      createHash('sha256')
        .update(JSON.stringify({ system: RESIDENT_AGENT_SYSTEM_PROMPT, tools: RESIDENT_TOOLS }))
        .digest('hex'),
    );
    expect(RESIDENT_AGENT_SYSTEM_PROMPT).toContain('<system-reminder>');
  });
});

describe('reading arguments', () => {
  const read = (name: string, args: Record<string, unknown>) =>
    readToolArguments(RESIDENT_TOOLS.find((tool) => tool.name === name)!, args);

  test('a slip of serialization is absorbed', () => {
    expect(
      read('set_shop_policy', {
        firm_id: 'firm-1',
        auto_restock: 'true',
        cash_reserve_yuan: '500',
        service_name: '',
        skus: JSON.stringify([
          { commodity: '大米', retail_price_yuan: '6.5', max_buy_price_yuan: null },
        ]),
      }),
    ).toEqual({
      ok: true,
      args: {
        firm_id: 'firm-1',
        auto_restock: true,
        cash_reserve_yuan: 500,
        skus: [{ commodity: '大米', retail_price_yuan: 6.5 }],
      },
    });
  });

  test.each([
    ['market_buy', { item_or_offer_id: '大米', price: 5 }, 'unknown-argument', 'max_price_yuan'],
    ['market_buy', {}, 'missing-argument', 'item_or_offer_id'],
    ['market_buy', { item_or_offer_id: '大米', max_price_yuan: 1.234 }, 'invalid-argument', '1.23'],
    ['sleep_or_rest', { action: 'eat' }, 'invalid-argument', 'play'],
    ['sleep_or_rest', { action: 'sleep', hours: 14 }, 'invalid-argument', '12'],
    ['cook_or_craft', { action: 'make' }, 'missing-argument', 'recipe_id'],
    ['transfer_pay', { to_account: 'a', amount_yuan: -1 }, 'invalid-argument', '0'],
    ['market_buy', { item_or_offer_id: '大米', quantity: 0 }, 'invalid-argument', '大于 0'],
    ['court_case', { action: 'rule', case_id: 'C1', text: '理由' }, 'missing-argument', 'remedies'],
    ['go_to', { destination: 'a', mode: 'fly' }, 'invalid-argument', 'ebike'],
    [
      'fulfill_order',
      { action: 'deliver', order_id: 'o1', refund_yuan: 3 },
      'argument-not-used-here',
      'refund_yuan',
    ],
  ] as const)('%s %j is refused as %s and names %s', (name, args, error, named) => {
    const result = read(name, args);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.err.error).toBe(error);
    expect(`${result.err.message}${result.err.next}`).toContain(named);
  });

  test('what no tool can run never reaches the town, and says what to do', async () => {
    const unknown = await call('look', {}, never);
    expect(unknown.content).toContain('Error [unknown-tool]:');
    expect(unknown.content).toContain('query_table');
    const cut = await call('go_to', '{"destination": "coun', never);
    expect(cut.content).toContain('Error [malformed-arguments]:');
  });
});

describe('receipts', () => {
  test('an act is told in its own words, a refusal with its next step', () => {
    const done = formatTownReceipt(
      'go_to',
      { ok: true, data: { place_id: 'county-clinic' }, effects: ['已动身前往卫生院'], revision: 4 },
      { destination: 'county-clinic' },
    );
    expect(done).toMatchObject({ ok: true });
    expect(done.content).toMatch(/^已动身前往卫生院/u);
    expect(done.content).not.toContain('revision');
    const refused = formatTownReceipt(
      'market_buy',
      {
        ok: false,
        error: 'not-at-location',
        message: '你不在中心集市。',
        next: '先调用 go_to(destination="county-market")。',
        candidates: [{ id: 'county-market', name: '中心集市', kind: 'place', detail: '200 米' }],
      },
      { item_or_offer_id: 'offer-1' },
    );
    expect(refused.ok).toBe(false);
    expect(refused.content.split('\n').slice(0, 2)).toEqual([
      'Error [not-at-location]: 你不在中心集市。',
      'Next: 先调用 go_to(destination="county-market")。',
    ]);
    expect(refused.content).toContain('county-market: 中心集市 · 200 米');
  });

  test('a table is TSV with its size at the end, which survives being shortened', () => {
    const rows = Array.from({ length: 20 }, (_, index) => ({
      offer_id: `offer-${index}`,
      commodity: `名字很长很长的商品-${index}`,
      unit_price_yuan: 5 + index,
    }));
    const { content } = formatTownReceipt(
      'query_table',
      { ok: true, data: { topic: 'market', rows } },
      { topic: 'market' },
    );
    expect(content).toContain('offer_id\tcommodity\tunit_price_yuan');
    expect(content).toContain('offer-0\t名字很长很长的商品-0\t5');
    const short = softCompactToolResult(content, 200);
    expect(short.length).toBeLessThan(content.length / 2);
    expect(short).toContain('<system>topic=market rows=20');
  });
});

describe('a wake', () => {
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
      { role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT },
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
            next: 'go_to(destination="county-market")',
          }),
        actorId: 'r1',
        signal: new AbortController().signal,
        softDeadlinePassed: undefined,
        now: () => 0,
        maxSteps: 12,
        limits: () => ({ compactTokens: 100_000, hardLimitTokens: 120_000 }),
      },
      messages,
    );
    expect(outcome.end).toBe('loop-stopped');
    expect(outcome.loopStop?.attempts).toBe(6);

    const toolMessages = messages.filter((m) => m.role === 'tool').map((m) => m.content ?? '');
    expect(toolMessages[0]).not.toContain(LOOP_REMINDER_TAG);
    expect(toolMessages[1]).not.toContain(LOOP_REMINDER_TAG);
    expect(toolMessages[2]).toContain(LOOP_REMINDER_TAG);
    expect(toolMessages[5]).toContain(LOOP_HARD_STOP_TAG);
  });

  test('HighRiskGate asks before money and agreements, never before a table; the memory log keeps sleep and acts', async () => {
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
      { name: 'query_table', arguments: { topic: 'market' }, requestId: 'q1' },
      CONNECTION,
    );
    expect(checked).toEqual([]);
    await wrapped(
      { name: 'transfer_pay', arguments: { to_account: 'r2' }, requestId: 'p1' },
      CONNECTION,
    );
    expect(checked).toEqual(['transfer_pay']);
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

test('every agreement template can be proposed as its schema says', async () => {
  const root = mkdtempSync(join(tmpdir(), 'templates-'));
  const runtime = new OpenSocietyRuntime(
    root,
    createTownManifest({
      count: 40,
      seed: 'templates',
      ...townLifeFeatures(),
    }),
  );
  try {
    // Two shopkeepers, so that each can hire the other at their own shop.
    const [mine, theirs] = Object.values(runtime.state.world.enterprises).filter(
      (firm) =>
        firm.placeId !== undefined &&
        firm.status === 'active' &&
        legalCapacityOf(runtime.state, firm.ownerAgentId) === 'full',
    );
    const alice = String(mine!.ownerAgentId);
    const bob = String(theirs!.ownerAgentId);
    const placeId = mine!.placeId!;
    Object.assign(runtime.state.world.agents[bob]!, {
      locationId: runtime.state.world.agents[alice]!.locationId,
    });
    const cases: readonly Record<string, unknown>[] = [
      { template: 'loan', text: '借钱', amount_yuan: 50, repay_yuan: 52, due_time: '3 天后' },
      { template: 'payment', text: '欠条', amount_yuan: 30, due_time: '3 天后' },
      {
        template: 'payment',
        text: '定期付',
        amount_yuan: 20,
        every_days: 7,
        due_time: '2 天后',
        until_time: '30 天后',
      },
      { template: 'sale', text: '买卖', commodity: '大米', quantity: 1, unit_price_yuan: 6 },
      {
        template: 'sale',
        text: '赊账',
        commodity: '大米',
        quantity: 1,
        unit_price_yuan: 6,
        due_time: '3 天后',
      },
      {
        template: 'supply',
        text: '供货',
        my_side: 'provide',
        commodity: '大米',
        quantity: 1,
        unit_price_yuan: 6,
        due_time: '3 天后',
        every_days: 2,
        times: 4,
      },
      {
        template: 'paid_task',
        text: '雇人',
        my_side: 'pay',
        task: '看店',
        amount_yuan: 50,
        due_time: '3 天后',
        place_id: placeId,
      },
      { template: 'meet', text: '约见', task: '广场见面', due_time: '2 天后' },
      { template: 'promise', text: '承诺', task: '还书', due_time: '3 天后' },
      {
        template: 'loan',
        text: '押货借',
        amount_yuan: 50,
        repay_yuan: 55,
        due_time: '5 天后',
        collateral: '大米',
        collateral_quantity: 5,
      },
    ];
    const { template } = RESIDENT_TOOLS.find((tool) => tool.name === 'propose_agreement')!
      .parameters.properties;
    // Public certificate offerings have no counterparty; they list a series at once (or ask managing partners).
    const publicCases: readonly Record<string, unknown>[] = [
      {
        template: 'bond',
        text: '发债借料',
        quantity: 4,
        amount_yuan: 50,
        repay_yuan: 55,
        due_time: '5 天后',
      },
      { template: 'share', text: '放股凑本钱', quantity: 2, share_percent: 5, amount_yuan: 50 },
      {
        template: 'policy',
        text: '保蔬菜货损',
        quantity: 2,
        amount_yuan: 5,
        payout_yuan: 50,
        cover_for: 'goods',
        until_time: '10 天后',
        deposit_yuan: 20,
      },
    ];
    // Asked of one person by who may (`verifyLoops`).
    const elsewhere = ['rent', 'end', 'joint', 'marriage', 'child', 'divorce'];
    expect(
      [
        ...new Set([
          ...cases.map((one) => String(one.template)),
          ...publicCases.map((one) => String(one.template)),
          ...elsewhere,
        ]),
      ].sort(),
    ).toEqual([...(template as { readonly enum: readonly string[] }).enum].sort());
    const seriesBefore = new Set(Object.keys(runtime.state.agreements!.certificates?.series ?? {}));
    for (const one of publicCases) {
      runtime.beginTurn(alice);
      const outcome = await call('propose_agreement', one, (request) =>
        Promise.resolve(runtime.invoke(alice, request)),
      );
      expect(outcome.ok, `${JSON.stringify(one)}: ${outcome.content}`).toBe(true);
      const open = runtime.state.agreements!.openAgreements.at(-1);
      const issued = Object.keys(runtime.state.agreements!.certificates?.series ?? {}).some(
        (id) => !seriesBefore.has(id),
      );
      expect(
        open !== undefined || issued,
        `public case neither listed nor offered: ${outcome.content}`,
      ).toBe(true);
      if (open !== undefined)
        await call('respond_agreement', { ref_id: open, answer: 'withdraw' }, (request) =>
          Promise.resolve(runtime.invoke(alice, request)),
        );
      runtime.finishTurn(alice, { summary: 'certificate offered' });
    }
    const offers = [
      ...cases.map((one) => ({ name: 'propose_agreement', args: { to_person: bob, ...one } })),
      // A job is offered from either side by the same tool.
      {
        name: 'job_employment',
        args: { action: 'hire', employee_id: bob, daily_wage_yuan: 120 },
      },
      {
        name: 'job_employment',
        args: { action: 'apply', firm_id: theirs!.enterpriseId, daily_wage_yuan: 120 },
      },
    ];
    for (const { name, args } of offers) {
      runtime.beginTurn(alice);
      const outcome = await call(name, args, (request) =>
        Promise.resolve(runtime.invoke(alice, request)),
      );
      expect(outcome.ok, `${JSON.stringify(args)}: ${outcome.content}`).toBe(true);
      const open = runtime.state.agreements!.openAgreements.at(-1)!;
      await call('respond_agreement', { ref_id: open, answer: 'withdraw' }, (request) =>
        Promise.resolve(runtime.invoke(alice, request)),
      );
      runtime.finishTurn(alice, { summary: 'proposed and withdrawn' });
    }
  } finally {
    runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
});
