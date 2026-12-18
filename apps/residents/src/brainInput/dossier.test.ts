/**
 * dossier-v1 moats (owner-approved 2026-12-12, scripted evidence): every request of a small-model
 * wake fits its budget and stays well formed; the shared prefix is byte-identical for every resident
 * of a town; nothing of a wake carries into the next; the text residents read carries no control
 * vocabulary (versions, revision numbers, wake-reason codes).
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type {
  ChatAssistantMessage,
  ChatCompletionClient,
  ChatMessage,
  ChatTool,
} from '@aivilization/llm';
import { resolveResidentDriver, createResidentDriver } from '../residentDriver';
import {
  DEFAULT_DOSSIER_BUDGET,
  DOSSIER_ESTIMATE_MARGIN,
  dossierBudgetForPrefix,
  MEMORY_V2_RESIDENT_TOKENS,
  MEMORY_V2_SCENE_TOKENS,
  MEMORY_V2_TOTAL_TOKENS,
  RESIDENT_DOSSIER_VERSION_V2,
  partBudgets,
  renderDossier,
  renderDossierV2,
  renderWake,
} from './dossier';
import { estimateTokens } from './tokens';
import {
  createDossierResidentDriver,
  fitToBudget,
  requestTokens,
  softCompactToolResult,
} from './dossierDriver';
import {
  foldBatch,
  foldRequest,
  SMALL_TIER_MEMORY_BUDGET,
  type Episode,
  type WorkingMemory,
} from '../memory/workingMemory';
import {
  RESIDENT_DOSSIER_PROMPT_SHA256,
  RESIDENT_DOSSIER_PROMPT_VERSION,
  RESIDENT_DOSSIER_SYSTEM_PROMPT,
  RESIDENT_DOSSIER_TOOLS,
  RESIDENT_DOSSIER_SYSTEM_PROMPT_G2,
  RESIDENT_DOSSIER_PROMPT_VERSION_G2,
  RESIDENT_DOSSIER_TOOLS_G2,
  RESIDENT_DOSSIER_PROMPT_VERSION_G2_V2,
  RESIDENT_DOSSIER_SYSTEM_PROMPT_G2_V2,
  RESIDENT_DOSSIER_TOOLS_G2_V2,
  RESIDENT_DOSSIER_PROMPT_VERSION_G2_CHILD,
  RESIDENT_DOSSIER_PROMPT_VERSION_G2_CHILD_V2,
  RESIDENT_DOSSIER_PROMPT_VERSION_G2_INTENTIONS,
  RESIDENT_DOSSIER_PROMPT_VERSION_G2_INTENTIONS_TEMPERAMENT,
  RESIDENT_DOSSIER_PROMPT_VERSION_G2_TEMPERAMENT,
  dossierPrefix,
  dossierReference,
} from './dossierPrompt';
import { plainReference, wakeReasonText } from './plainText';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const REFERENCE =
  'TOWN REFERENCE (town-reference-v1; employmentRules 3, catalog open-capabilities-v103)\n\nSame for every resident; complete for each topic as of these revisions.\nPUBLIC JOBS [governance_employment] (employment rules revision 3, open-labor-v1): a recruitment cycle is 86400000 ms.\nOFFICES [governance_offices] (public-offices-v4): elected seats.';
const standing = (name: string) => ({
  version: 'resident-standing-v1',
  name,
  now: 'Day 2 · 09:00',
  day: 2,
  place: { id: 'tea', name: '茶馆' },
  residence: { id: 'home', name: '住宅' },
  body: { energy: 80, satiety: 70, health: 100 },
  balance: 120,
  job: null,
  roles: [],
  rolesTotal: 0,
  household: [],
  householdTotal: 0,
  educationScore: 50,
  inTownSince: 'founding',
  acquaintances: [],
  acquaintancesTotal: 0,
  provenance: 'world-fact',
});
const context = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  identity: { id, displayName: name, background: '', provenance: 'initial-background' },
  wakeReason: 'interrupt:in-person:speaker:r2:spk-0123',
  simulationTime: 120_600_000,
  revision: 1797,
  clock: { now: 'Day 2 · 09:30', nowMs: 120_600_000, dayLengthMs: 86_400_000 },
  budget: { maxCallsPerTurn: 40, usedCalls: 0 },
  standing: standing(name),
  memories: {
    items: [{ at: 120_000_000, kind: 'message', summary: 'r2 said to you: 周三还钱' }],
    total: 1,
  },
  personCards: [
    {
      id: 'r2',
      name: '王二',
      why: ['woke-you'],
      facts: [{ at: 'Day 2 · 09:00', kind: 'message', fact: 'r2 said to you: 周三还钱' }],
    },
  ],
  stakes: { version: 'stake-relations-v1', lines: [{ text: '你欠 王二（r2） 30 元：茶钱' }] },
  overheard: {
    version: 'overhearing-v1',
    items: [{ at: 120_500_000, text: '王二 对 张三 说：「明天涨价」' }],
    total: 1,
  },
  previousHandoff: '去茶馆找王二说清楚茶钱。',
  ...extra,
});

/** A provider whose every reply calls one tool until the script ends. */
function provider(replies: number) {
  const requests: { messages: ChatMessage[]; tools: readonly ChatTool[] }[] = [];
  let left = replies;
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: (request) => {
      requests.push({
        messages: structuredClone([...request.messages]),
        tools: request.tools ?? [],
      });
      const call = left-- > 0;
      const message: ChatAssistantMessage = call
        ? {
            role: 'assistant',
            content: null,
            toolCalls: [
              {
                id: `c${left}`,
                name: 'city_observe',
                arguments: `{"view":"market","offset":${left}}`,
              },
            ],
          }
        : { role: 'assistant', content: '交接：茶钱还没付。' };
      return Promise.resolve({
        model: 'm',
        message,
        finishReason: call ? 'tool_calls' : 'stop',
        usage: { promptTokens: 100, cachedPromptTokens: 0, completionTokens: 10 },
        attempts: 1,
      });
    },
  };
  return { client, requests };
}

function driver(client: ChatCompletionClient, budget = DEFAULT_DOSSIER_BUDGET) {
  const directory = mkdtempSync(join(tmpdir(), 'dossier-'));
  dirs.push(directory);
  return createDossierResidentDriver({
    connection: { endpoint: 'http://127.0.0.1:1', token: 't' },
    client,
    model: 'small',
    directory,
    budget,
    loadTownReference: () =>
      Promise.resolve({ version: 'town-reference-v1', digest: 'd', text: REFERENCE }),
    // Every call answers with a result far larger than a wake may keep.
    invoke: () =>
      Promise.resolve({
        ok: true,
        data: { rows: 'x'.repeat(30_000) },
        revision: 1,
        simulationTime: 1,
      }),
  });
}
const wake = (run: ReturnType<typeof driver>, ctx: Record<string, unknown>, turn: string) =>
  run.run({
    actorId: String((ctx.identity as { id: string }).id),
    turnId: turn,
    context: ctx,
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });

test('a long wake: the cold request fits its budget, later ones append, and a rewrite only past the cap', async () => {
  const budget = {
    ...DEFAULT_DOSSIER_BUDGET,
    coldTokens: 6_000,
    requestTokens: 12_000,
  };
  const p = provider(25);
  const result = await wake(driver(p.client, budget), context('r1', '李四'), 'turn-1');
  expect(result.status).toBe('completed');
  const sizes = p.requests.map(({ messages }) => requestTokens(messages));
  expect(sizes[0]).toBeLessThanOrEqual(budget.coldTokens * 0.95);
  let rewrites = 0;
  for (const [index, { messages }] of p.requests.entries()) {
    expect(sizes[index]).toBeLessThanOrEqual(budget.requestTokens * 0.95);
    expect(messages[1]!.content).toContain('【我是谁】');
    // Well formed: every call has its answer, every answer its call.
    const calls = messages.flatMap((m) => (m.role === 'assistant' ? (m.toolCalls ?? []) : []));
    const answers = messages.filter((m) => m.role === 'tool').map((m) => m.toolCallId);
    expect(answers).toEqual(calls.map((call) => call.id));
    // Append-only unless this request had to be rewritten to fit.
    const before = p.requests[index - 1]?.messages;
    if (
      before !== undefined &&
      JSON.stringify(messages.slice(0, before.length)) !== JSON.stringify(before)
    )
      rewrites++;
  }
  // A rewrite brings the wake down to the cold budget, so most requests append.
  expect(rewrites).toBeGreaterThan(0);
  expect(rewrites).toBeLessThan(p.requests.length / 3);
  // Past the soft/hard cap, earlier bulky tool results are softly compacted or elided first,
  // before any earliest whole steps are dropped.
  const final = p.requests.at(-1)!.messages;
  const last = final.filter((m) => m.role === 'tool');
  expect(
    /^\[earlier result removed/u.test(last[0]!.content ?? '') ||
      (last[0]!.content ?? '').includes('[已软压缩') ||
      (final[1]!.content ?? '').includes('从上下文移除'),
  ).toBe(true);
});

test('the shared prefix is byte-identical for every resident; nothing of a wake carries into the next', async () => {
  const p = provider(1);
  const run = driver(p.client);
  await wake(run, context('r1', '李四'), 'turn-1');
  await wake(run, context('r3', '赵六', { wakeReason: 'free-activity' }), 'turn-2');
  const [first, , second] = p.requests;
  expect(second!.messages[0]).toEqual(first!.messages[0]);
  expect(JSON.stringify(second!.tools)).toBe(JSON.stringify(first!.tools));
  expect(second!.messages[1]!.content).not.toEqual(first!.messages[1]!.content);
  // The second wake starts from its own dossier only.
  expect(second!.messages).toHaveLength(2);
});

test('what residents read carries no versions, revision numbers or wake-reason codes', () => {
  const plain = plainReference(REFERENCE);
  expect(plain).not.toMatch(/-v\d|revision|revisions/u);
  expect(plain).toContain('a recruitment cycle is 86400000 ms');
  const ctx = context('r1', '李四');
  const text = `${renderDossier(ctx, 3_600).text}\n${renderWake(ctx, 2_000).text}`;
  expect(text).not.toMatch(/-v\d|revision|simulationTime|interrupt:|spk-/u);
  expect(text).toContain('王二（r2）当面对你说了话');
  expect(text).toContain('你欠 王二（r2） 30 元');
  expect(text).toContain('明天涨价');
  expect(wakeReasonText('addressed-proposal:p-1', (id) => id)).toBe('有一份提议等你同意或拒绝');
});

test('the dossier tier is chosen by its prompt policy and refuses budgets without it', () => {
  const env = {
    AIVILIZATION_LLM_API_KEY: 'k',
    AIVILIZATION_RESIDENT_PROMPT_POLICY: 'dossier-v1',
    AIVILIZATION_RESIDENT_REQUEST_TOKENS: '12000',
  };
  const config = resolveResidentDriver({ model: 'small', endpoint: 'http://127.0.0.1:1/v1' }, env);
  expect(config).toMatchObject({
    promptPolicy: 'dossier-v1',
    dossierBudget: { requestTokens: 12_000, coldTokens: 8_000, reference: 'index' },
  });
  const directory = mkdtempSync(join(tmpdir(), 'dossier-policy-'));
  dirs.push(directory);
  expect(
    createResidentDriver(config, { connection: { endpoint: 'http://x', token: 't' }, directory })
      .id,
  ).toBe('agent:small');
  expect(() =>
    resolveResidentDriver(
      { model: 'm', endpoint: 'http://127.0.0.1:1/v1' },
      { AIVILIZATION_LLM_API_KEY: 'k', AIVILIZATION_RESIDENT_REQUEST_TOKENS: '12000' },
    ),
  ).toThrow(/need dossier-v1/u);
});

test('when removing results is not enough, the earliest whole steps go, with a note on the dossier', () => {
  const step = (n: number): ChatMessage[] => [
    {
      role: 'assistant',
      content: '想'.repeat(1_500),
      toolCalls: [{ id: `c${n}`, name: 'city_observe', arguments: '{}' }],
    },
    { role: 'tool', toolCallId: `c${n}`, content: 'ok' },
  ];
  const messages: ChatMessage[] = [
    { role: 'system', content: 'prefix' },
    { role: 'user', content: '【我是谁】' },
    ...[1, 2, 3, 4, 5].flatMap(step),
  ];
  // The budget fits the prefix, the dossier and one step (whatever the shared tools weigh today).
  const budget = requestTokens([messages[0]!, messages[1]!, ...step(5)]) + 200;
  fitToBudget(messages, budget);
  expect(requestTokens(messages)).toBeLessThanOrEqual(budget);
  expect(messages[1]!.content).toMatch(/较早的 \d 步已从上下文移除/u);
  const calls = messages.flatMap((m) => (m.role === 'assistant' ? (m.toolCalls ?? []) : []));
  expect(messages.filter((m) => m.role === 'tool').map((m) => m.toolCallId)).toEqual(
    calls.map((call) => call.id),
  );
  expect(calls.at(-1)!.id).toBe('c5');
});

test('the dossier prompt and tools are pinned to their version and snapshotted', async () => {
  expect({
    version: RESIDENT_DOSSIER_PROMPT_VERSION,
    sha256: RESIDENT_DOSSIER_PROMPT_SHA256,
  }).toEqual({
    version: 'resident-dossier-prompt-v3',
    sha256: '2f4c70392b1bc3b59a1a0b4c40854d5c488aedf5fc1edf454b09a9d805da5e4b',
  });
  await expect(RESIDENT_DOSSIER_SYSTEM_PROMPT).toMatchFileSnapshot(
    `./__snapshots__/${RESIDENT_DOSSIER_PROMPT_VERSION}.txt`,
  );
  await expect(`${JSON.stringify(RESIDENT_DOSSIER_TOOLS, null, 2)}\n`).toMatchFileSnapshot(
    `./__snapshots__/${RESIDENT_DOSSIER_PROMPT_VERSION}-tools.json`,
  );
});

test('a gen2 town: the dossier offers the generation-2 tools and runs look as affordances.look', async () => {
  // live-run-1 regression: a county-g2 resident on the dossier had only the gen1 functions, so no
  // app menu, agreement, pledge or shift was reachable.
  const requests: { system: string; tools: readonly string[]; last: string }[] = [];
  let calls = 0;
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: (request) => {
      requests.push({
        system: String(request.messages[0]?.content ?? ''),
        tools: (request.tools ?? []).map((tool) => tool.name),
        last: String(request.messages.at(-1)?.content ?? ''),
      });
      const call = calls++ === 0;
      return Promise.resolve({
        model: 'm',
        message: call
          ? {
              role: 'assistant',
              content: null,
              toolCalls: [{ id: 'c1', name: 'look', arguments: '{"app":"银行"}' }],
            }
          : { role: 'assistant', content: '交接：看了银行。' },
        finishReason: call ? 'tool_calls' : 'stop',
        usage: { promptTokens: 100, cachedPromptTokens: 0, completionTokens: 10 },
        attempts: 1,
      });
    },
  };
  const invoked: { name: string; arguments: unknown }[] = [];
  const directory = mkdtempSync(join(tmpdir(), 'dossier-g2-'));
  dirs.push(directory);
  const run = createDossierResidentDriver({
    connection: { endpoint: 'http://127.0.0.1:1', token: 't' },
    client,
    model: 'small',
    directory,
    loadTownReference: () =>
      Promise.resolve({ version: 'town-reference-v1', digest: 'd', text: REFERENCE }),
    invoke: (request) => {
      invoked.push({ name: request.name, arguments: request.arguments });
      return Promise.resolve({
        ok: true,
        data: { app: '银行', lines: [] },
        revision: 1,
        simulationTime: 1,
      });
    },
  });
  const result = await wake(run, context('r1', '李四', { toolSet: 'gen2' }), 'turn-g2');
  expect(result.status).toBe('completed');
  expect(requests[0]!.system).toBe(RESIDENT_DOSSIER_SYSTEM_PROMPT_G2);
  for (const name of ['look', 'do', 'propose', 'respond', 'habit', 'wait', 'town', 'read_guide'])
    expect(requests[0]!.tools).toContain(name);
  expect(requests[0]!.tools).not.toContain('city_observe');
  expect(invoked).toEqual([{ name: 'affordances.look', arguments: { app: '银行' } }]);
  // The guardrail is silent: tool results no longer count down steps or advertise a budget.
  expect(requests[1]!.last).not.toContain('本次醒来还剩');
  expect(requests[0]!.system).not.toMatch(/step limit/iu);
});

test('the next brief truthfully says a wake was stopped by the repeat guardrail', () => {
  const wake = renderWake(
    {
      ...context('r1', '李四'),
      toolSet: 'gen2',
      previousWakeNote:
        '上次醒来因为连续 3 次用完全相同的参数调用「look」都失败，被护栏停下（loop-stopped）；最后一次错误：unknown-place。那不是正常收工。',
    },
    1000,
  );
  expect(wake.text).toContain('连续 3 次');
  expect(wake.text).toContain('look');
  expect(wake.text).toContain('loop-stopped');
});

test('a gen2 wake shows the whole place menu when the part has room, and each app count', () => {
  // Round 7: the wake used 200 of its 721 tokens while the menu showed 2 of 7 lines, and 249 wakes
  // began by looking at what the brief had cut.
  const menu = Array.from(
    { length: 7 },
    (_, index) => `[hk${index}aaaa] 在镇食堂买一份家常菜，今天 12 元一份，第 ${index} 项`,
  );
  const ctx = {
    ...context('r1', '李四'),
    toolSet: 'gen2',
    placeMenu: { lines: menu, total: 7 },
    appMenus: [
      { app: '市集', count: 12 },
      { app: '银行', count: 0 },
    ],
  };
  const wake = renderWake(ctx, 721);
  for (const line of menu) expect(wake.text).toContain(line);
  expect(wake.text).toContain('市集 12；银行 0');
  expect(wake.tokens).toBeLessThanOrEqual(721);
  const section = wake.sections.find((row) => row.title.startsWith('【此处可做】'));
  expect(section?.cutLines).toBe(0);
});

test('multi-day context stays flat: old unread DMs collapse, stake signposts show, fold batch stays bounded', () => {
  const dayMs = 86_400_000;
  const makeWake = (day: number, unreadCount: number) => {
    const now = day * dayMs + 8 * 3_600_000;
    const since = now - 3_600_000;
    const items = Array.from({ length: unreadCount }, (_, i) => ({
      id: `msg-${i}`,
      senderId: `ctv2-r${String((i % 20) + 10).padStart(3, '0')}`,
      // Only the newest 1 message arrived since last wake; all earlier ones were already shown.
      sentAt: i === unreadCount - 1 ? since + 60_000 : i * 3_600_000,
      preview: `第 ${i + 1} 条私信内容：问候一下近况，顺便聊聊生意和镇上的事。`,
      truncated: false,
    }));
    return renderWake(
      {
        ...context('r1', '李四'),
        toolSet: 'gen2',
        simulationTime: now,
        stakesFeed: { version: 'stakes-feed-v1', since, items: [], total: 0 },
        stakes: {
          lines: [
            {
              relation: 'governance-vote',
              text: '提案投票：「镇财政补贴」可在政务菜单投票（投不投由你定）',
            },
            {
              relation: 'firm-stock',
              text: '店里缺料：你的磨坊做大米缺料停产（缺：稻谷）',
            },
          ],
        },
        appMenus: [
          { app: '市集', count: 5 },
          { app: '政务', count: 3 },
        ],
        inbox: { items, total: items.length },
      },
      721,
    );
  };
  const day1 = makeWake(0, 1);
  const day5 = makeWake(4, 15);
  const day30 = makeWake(29, 80);
  // Day 30 wake stays nearly identical to Day 1 (within 40 tokens, never growing with total unread DMs).
  expect(Math.abs(day30.tokens - day1.tokens)).toBeLessThanOrEqual(40);
  expect(Math.abs(day30.tokens - day5.tokens)).toBeLessThanOrEqual(5);
  expect(day30.text).toContain('更早有 79 条已提示过的未读私信');
  // Roadsign highlights stake-touching open votes & firm stockouts.
  expect(day30.text).toContain('利害提醒：与你利害相关的投票 1 项');
  expect(day30.text).toContain('你名下店铺缺料/售空 1 项');

  // Memory fold batch stays bounded even if 20 pending episodes accumulated.
  const episodes = Array.from({ length: 20 }, (_, i) => ({
    type: 'episode' as const,
    seq: i + 1,
    turnId: `t-${i + 1}`,
    at: (i + 1) * 3_600_000,
    end: 'waiting',
    text: `第 ${i + 1} 次醒来交接：处理了买卖、聊天、看店和日常事务。`.repeat(4),
    acts: [`do handle=h${i}`],
    people: ['r2'],
    sources: [],
    tier: 'dossier' as const,
  }));
  const batch = foldBatch({ pending: episodes }, SMALL_TIER_MEMORY_BUDGET);
  expect(batch.length).toBeLessThanOrEqual(SMALL_TIER_MEMORY_BUDGET.foldEpisodes);
  const req = foldRequest(
    {
      checkpoint: undefined,
      episodes,
      pending: episodes,
      nextSeq: 21,
      jots: [],
      nextJotSeq: 1,
      consolidation: undefined,
      consolidationAt: undefined,
    },
    {
      checkpointChars: SMALL_TIER_MEMORY_BUDGET.checkpointChars,
      episodeTokens: SMALL_TIER_MEMORY_BUDGET.episodeTokens,
      batch,
    },
  );
  expect(estimateTokens(req)).toBeLessThan(2_200);
});

test('in-place soft compaction trims bulky tool outputs without mutating the dossier or dropping steps', () => {
  const bigMenu = JSON.stringify({
    ok: true,
    data: {
      here: '镇食堂',
      app: '市集',
      menu: Array.from({ length: 25 }, (_, i) => `[h${i}abcd] 买 商品${i}，每份 10 元（架上 50）`),
    },
  });
  const compacted = softCompactToolResult(bigMenu);
  expect(compacted).toContain('ok:true');
  expect(compacted).toContain('here:镇食堂');
  expect(compacted).toContain('menu:25项');
  expect(compacted.length).toBeLessThan(bigMenu.length / 4);

  const messages: ChatMessage[] = [
    { role: 'system', content: 'prefix' },
    { role: 'user', content: '【我是谁】李四' },
    {
      role: 'assistant',
      content: '看看市集',
      toolCalls: [{ id: 'c1', name: 'look', arguments: '{"app":"市集"}' }],
    },
    { role: 'tool', toolCallId: 'c1', content: bigMenu },
    {
      role: 'assistant',
      content: '再看看组织',
      toolCalls: [{ id: 'c2', name: 'look', arguments: '{"app":"组织"}' }],
    },
    { role: 'tool', toolCallId: 'c2', content: bigMenu },
  ];
  const before = requestTokens(messages);
  const target = before - 100;
  fitToBudget(messages, target);
  expect(requestTokens(messages)).toBeLessThanOrEqual(target);
  // Dossier untouched (prefix cache preserved) and earlier step kept with soft digest.
  expect(messages[1]!.content).toBe('【我是谁】李四');
  expect(messages).toHaveLength(6);
  expect(messages[3]!.content).toContain('menu:25项');
  expect(messages[3]!.content).toContain('[已软压缩');
  // Newest step's tool output stays verbatim.
  expect(messages[5]!.content).toBe(bigMenu);
});

test('priority-based dossier trimming never cuts life-critical self or ward starvation lines', () => {
  const crowdedStakes = [
    ...Array.from({ length: 24 }, (_, i) => ({
      text: `约：ag-${i}「长期合作供货与店铺分润补充条款第 ${i} 号，按日结算并保留违约追偿权」已成约（王二答应了你，Day 2 · 08:00）`,
    })),
    {
      text: '家：你照看的孩子 刘小军（ctv2-r001），现在在 西街一号院（county-home-1） 饱腹 0，饿得直哭（孩子饿了，你在身边、家里有吃的或你有钱买，就由你喂；你不在身边或家里没吃的也没钱，就喂不上）',
      critical: true,
    },
  ];
  const bloated = context('ctv2-r045', '林德福', {
    standing: {
      ...standing('林德福'),
      body: { energy: 85, satiety: 0, health: 32 },
      roles: Array.from({ length: 5 }, (_, i) => ({
        kind: 'enterprise',
        title: `杂货铺第 ${i + 1} 号分店店主`,
        powers: ['定价', '进货', '雇人', '发工资', '记账'],
        entries: ['business', 'market', 'stocks'],
      })),
      rolesTotal: 5,
    },
    stakes: { version: 'stakes-v1', lines: crowdedStakes },
    memories: {
      items: Array.from({ length: 8 }, (_, i) => ({
        at: 120_000_000 - i * 60_000,
        kind: 'action',
        summary: `在集市盘点库存并和多位邻居寒暄讨论行情第 ${i} 次，记录详尽备忘。`,
      })),
      total: 8,
    },
  });

  // Tight budget that forces heavy trimming of normal lines (similar to r045 in lr12).
  const dossier = renderDossier(bloated, 900);
  expect(dossier.tokens).toBeLessThanOrEqual(900);
  expect(dossier.sections.some((s) => s.cutLines > 0)).toBe(true);
  // Both own critical starvation/health alert AND the crying child line MUST survive trimming.
  expect(dossier.text).toContain('饱腹 0');
  expect(dossier.text).toContain('危急：你自身');
  expect(dossier.text).toContain('刘小军（ctv2-r001）');
  expect(dossier.text).toContain('饿得直哭');

  // Urgent ward-starvation wake reason & pending interrupt summary must also render plainly and survive tight wake budget.
  const urgentWake = renderWake(
    context('ctv2-r045', '林德福', {
      wakeReason: 'interrupt:household-care:ward-starving:ctv2-r001:day-2',
      interrupts: {
        pending: [
          {
            type: 'household-care',
            urgency: 'immediate',
            summary:
              '危急：你照看的孩子（ctv2-r001）在 西街一号院（county-home-1） 饱腹仅 12、健康 100，再不喂食会饿死（你不在孩子身边，日常照料喂不上）。',
          },
        ],
      },
      placeMenu: {
        lines: Array.from(
          { length: 20 },
          (_, i) => `[h${i}abcd] 买 商品${i}，每份 10 元（架上 50）`,
        ),
        total: 20,
      },
    }),
    320,
  );
  expect(urgentWake.tokens).toBeLessThanOrEqual(320);
  expect(urgentWake.text).toContain('你照看的孩子');
  expect(urgentWake.text).toContain('ctv2-r001');
  expect(urgentWake.text).toContain('county-home-1');
});

test('boss signpost never drops firm-stockout alert under crowded 7-app wake budget (live-run-12)', () => {
  const crowdedWake = renderWake(
    context('ctv2-r069', '黄德福', {
      toolSet: 'gen2',
      stakes: {
        lines: [
          {
            relation: 'firm-stock',
            text: '店里缺料：你的 镇运输队 做 运输服务 缺料停产（缺：柴油；店里现金 53059.76 元，进不进货由你定）',
          },
          {
            relation: 'governance-vote',
            text: '提案投票：「提议罢免镇长」可在政务菜单投票（投不投由你定）',
          },
        ],
      },
      appMenus: [
        { app: '市集', count: 80 },
        { app: '银行', count: 6 },
        { app: '职场', count: 10 },
        { app: '政务', count: 55 },
        { app: '外地', count: 55 },
        { app: '组织', count: 18 },
        { app: '广场', count: 17 },
      ],
      placeMenu: {
        lines: Array.from(
          { length: 20 },
          (_, i) => `[h${i}abcd] 把你的联系方式给 居民${i}（ctv2-r${i}）：之后对方能私信你`,
        ),
        total: 20,
      },
      inbox: {
        items: Array.from({ length: 10 }, (_, i) => ({
          id: `m-${i}`,
          senderId: `r-${i}`,
          sentAt: 500_000_000 + i * 1_000,
          preview: `第 ${i} 条新私信内容，讨论镇上的买卖、选举和邻里情况。`,
          truncated: false,
        })),
        total: 10,
      },
    }),
    721,
  );
  expect(crowdedWake.text).toContain('利害提醒：');
  expect(crowdedWake.text).toContain('你名下店铺缺料/售空 1 项');
});

test('the previous handoff is shown bounded with memory and never sends the model to a note key', () => {
  const ctx = context('r1', '李四', {
    toolSet: 'gen2',
    previousHandoff: '去茶馆找王二说清楚茶钱。'.repeat(80),
  });
  const rendered = renderDossier(ctx, 900, ['【最近几次醒来】E1：我要去茶馆。']);
  expect(rendered.text).toContain('【上次醒来时你留给自己的交接】');
  expect(rendered.text).toContain('去茶馆找王二说清楚茶钱。');
  // A bounded preview; reading the handoff back must not cost a note call every wake.
  expect(rendered.text).not.toContain('交接已保存，展示到这里为止');
  expect(rendered.text).not.toContain('note {"key":"交接"}');
  expect(rendered.text).not.toContain('查全文');
  // The memory still has its own section; it no longer replaces the handoff slot.
  expect(rendered.text).toContain('我的记忆');
});

const toolsWeightOf = (prefix: { readonly tools: readonly ChatTool[] }) =>
  Math.max(
    estimateTokens(JSON.stringify(RESIDENT_DOSSIER_TOOLS)),
    estimateTokens(JSON.stringify(RESIDENT_DOSSIER_TOOLS_G2)),
    estimateTokens(JSON.stringify(prefix.tools)),
  );

const prefixEstimate = (
  prefix: { readonly system: string; readonly tools: readonly ChatTool[] },
  facts: string | undefined,
) =>
  toolsWeightOf(prefix) +
  4 +
  estimateTokens(prefix.system) +
  (facts === undefined ? 0 : estimateTokens(facts) + 1);

test('the gen2 shared prefix stays small enough that the cold budget leaves a real dossier and wake', () => {
  const prefix = dossierPrefix('gen2');
  // The provider prompt (system message + gen2 tools) is what every wake pays before facts.
  // lr30's gen2 town reference measured 707 estimated tokens; keep room for at least that.
  const prefixTokens = prefixEstimate(prefix, '地'.repeat(707));
  const parts = partBudgets(DEFAULT_DOSSIER_BUDGET, prefixTokens);
  expect(
    Math.floor(DEFAULT_DOSSIER_BUDGET.coldTokens * DOSSIER_ESTIMATE_MARGIN) - prefixTokens,
  ).toBeGreaterThan(0);
  expect(parts.dossier).toBeGreaterThan(0);
  expect(parts.wake).toBeGreaterThan(0);
});

test('resident-memory-v2 has its own stable gen2/child prefix and leaves the old gen2 prefix bytes unchanged', () => {
  const oldGen2 = dossierPrefix('gen2');
  expect(oldGen2.version).toBe(RESIDENT_DOSSIER_PROMPT_VERSION_G2);
  expect(oldGen2.system).toBe(RESIDENT_DOSSIER_SYSTEM_PROMPT_G2);
  expect(oldGen2.tools).toBe(RESIDENT_DOSSIER_TOOLS_G2);
  expect(oldGen2.system).toContain('Your handoff and your notebook carry over');
  expect(oldGen2.tools.map((tool) => tool.name)).toContain('note');

  const v2 = dossierPrefix('gen2', undefined, 'resident-memory-v2');
  expect(v2.version).toBe(RESIDENT_DOSSIER_PROMPT_VERSION_G2_V2);
  expect(v2.system).toBe(RESIDENT_DOSSIER_SYSTEM_PROMPT_G2_V2);
  expect(v2.tools).toBe(RESIDENT_DOSSIER_TOOLS_G2_V2);
  expect(v2.system).not.toContain('notebook');
  expect(v2.system).toContain('remember');
  expect(v2.system).toContain('recall');
  const names = v2.tools.map((tool) => tool.name);
  expect(names).toContain('remember');
  expect(names).toContain('recall');
  expect(names).not.toContain('note');
  // Same prefix for every v2 resident (cacheable), and it fits the cold budget.
  expect(dossierPrefix('gen2', undefined, 'resident-memory-v2').sha256).toBe(v2.sha256);
  const prefixTokens = prefixEstimate(v2, '地'.repeat(707));
  const effective = dossierBudgetForPrefix(DEFAULT_DOSSIER_BUDGET, prefixTokens);
  const parts = partBudgets(effective, prefixTokens);
  expect(Math.floor(effective.coldTokens * DOSSIER_ESTIMATE_MARGIN) - prefixTokens).toBeGreaterThan(
    0,
  );
  expect(parts.dossier).toBeGreaterThan(0);
  expect(parts.wake).toBeGreaterThan(0);
  expect(parts.dossier).toBe(DEFAULT_DOSSIER_BUDGET.dossierTokens);
  expect(parts.wake).toBe(DEFAULT_DOSSIER_BUDGET.wakeTokens);

  const childOld = dossierPrefix('gen2', 'light');
  expect(childOld.version).toBe(RESIDENT_DOSSIER_PROMPT_VERSION_G2_CHILD);
  expect(childOld.tools.map((tool) => tool.name)).toContain('note');
  const childV2 = dossierPrefix('gen2', 'light', 'resident-memory-v2');
  expect(childV2.version).toBe(RESIDENT_DOSSIER_PROMPT_VERSION_G2_CHILD_V2);
  expect(childV2.system).not.toContain('notebook');
  expect(childV2.tools.map((tool) => tool.name)).toEqual([
    'look',
    'do',
    'go',
    'say',
    'give',
    'habit',
    'remember',
    'recall',
    'wait',
  ]);
  // Gen1 is not changed by the v2 flag.
  expect(dossierPrefix(undefined, undefined, 'resident-memory-v2')).toEqual(
    dossierPrefix(undefined),
  );
});

test('resident-intentions-v1 / resident-temperament-v1 have versioned prefixes and keep the old one unchanged', () => {
  const base = dossierPrefix('gen2', undefined, 'resident-memory-v2');
  const intentions = dossierPrefix('gen2', undefined, 'resident-memory-v2', {
    intentions: true,
  });
  const temperament = dossierPrefix('gen2', undefined, 'resident-memory-v2', {
    temperament: true,
  });
  const both = dossierPrefix('gen2', undefined, 'resident-memory-v2', {
    intentions: true,
    temperament: true,
  });
  expect(intentions.version).toBe(RESIDENT_DOSSIER_PROMPT_VERSION_G2_INTENTIONS);
  expect(temperament.version).toBe(RESIDENT_DOSSIER_PROMPT_VERSION_G2_TEMPERAMENT);
  expect(both.version).toBe(RESIDENT_DOSSIER_PROMPT_VERSION_G2_INTENTIONS_TEMPERAMENT);
  expect(new Set([base.sha256, intentions.sha256, temperament.sha256, both.sha256]).size).toBe(4);
  // Tool names and count stay the same: only the remember schema gains optional fields.
  for (const extended of [intentions, temperament, both]) {
    expect(extended.tools.map((tool) => tool.name)).toEqual(base.tools.map((tool) => tool.name));
    expect(extended.tools).toHaveLength(base.tools.length);
  }
  const rememberIntentions = intentions.tools.find((tool) => tool.name === 'remember')!;
  const intentionProps = (rememberIntentions.parameters as { properties: Record<string, unknown> })
    .properties;
  expect(intentionProps).toHaveProperty('horizon');
  expect(intentionProps).toHaveProperty('cuePeople');
  expect(intentionProps).toHaveProperty('cuePlace');
  expect(intentionProps).toHaveProperty('cueOpportunity');
  expect(intentionProps).toHaveProperty('cueTime');
  expect(intentionProps).not.toHaveProperty('temperamentDimension');
  expect(intentions.system).toContain('four natural horizons');
  const rememberTemperament = temperament.tools.find((tool) => tool.name === 'remember')!;
  const temperamentProps = (
    rememberTemperament.parameters as { properties: Record<string, unknown> }
  ).properties;
  expect(temperamentProps).toHaveProperty('temperamentDimension');
  expect(temperamentProps).toHaveProperty('temperamentWording');
  expect(temperamentProps).not.toHaveProperty('horizon');
  expect(temperament.system).toContain('founding temperament');
  // The code path stays static per combination: same flags and mind give the same prefix.
  expect(
    dossierPrefix('gen2', undefined, 'resident-memory-v2', {
      intentions: true,
      temperament: true,
    }).sha256,
  ).toBe(both.sha256);
});

test('a memory-v2 gen2 prefix with every extension still lands the configured dossier and wake shares', () => {
  const prefix = dossierPrefix('gen2', undefined, 'resident-memory-v2', {
    intentions: true,
    temperament: true,
    associativeRecall: true,
  });
  // A full-style town reference (places, tax and rarer operations) is paid before the dossier.
  const reference = [
    'TOWN REFERENCE (town-reference-v1)',
    'PLACES:',
    ...Array.from({ length: 80 }, (_, index) => `county-place-${index} place-${index} 10`),
    '',
    `TAX: county tax rules ${'rate '.repeat(60)}`,
  ].join('\n');
  const facts = dossierReference(reference, 'index', 'gen2');
  const prefixTokens = prefixEstimate(prefix, facts);
  const effective = dossierBudgetForPrefix(DEFAULT_DOSSIER_BUDGET, prefixTokens);
  const parts = partBudgets(effective, prefixTokens);
  expect(parts.dossier).toBe(DEFAULT_DOSSIER_BUDGET.dossierTokens);
  expect(parts.wake).toBe(DEFAULT_DOSSIER_BUDGET.wakeTokens);
});

test('a section never collapses to only “另有 N 条” because its first line is longer than its share', () => {
  const longIdentity = '你叫李四。'.repeat(120);
  const rendered = renderDossier(
    context('r1', '李四', {
      standing: { ...standing('李四'), name: longIdentity },
    }),
    700,
  );
  expect(rendered.text).toContain('【我是谁】');
  expect(rendered.text).toMatch(/【我是谁】\n你叫/u);
  expect(rendered.text).not.toContain('【我是谁】\n（另有');
});

test('a legacy ordinary note under the exact self key still shows as the self page', () => {
  const ctx = context('r1', '李四', {
    cognition: { items: [{ key: 'self', kind: 'note', statement: '李四，种地的。' }] },
  });
  delete (ctx as Record<string, unknown>).notebook;
  const rendered = renderDossier(ctx, 2_000);
  expect(rendered.text).toContain('自述页（self）：李四，种地的。');
  expect(rendered.text).not.toContain('自述页：还没写');
});

test('actionable menu lines keep their own budget and duplicate explanations collapse', () => {
  const duplicateNote = '（说明）这里卖水，今天有货。';
  const ctx = context('r1', '李四', {
    toolSet: 'gen2',
    placeMenu: {
      lines: ['[h123abc] 买 水，每份 3 元（例 quantity=1 份）', duplicateNote, duplicateNote],
      total: 2,
    },
  });
  const rendered = renderWake(ctx, 260);
  expect(rendered.text).toContain('[h123abc] 买 水');
  expect(rendered.text.split(duplicateNote).length - 1).toBeLessThanOrEqual(1);
});

const v2Episode = (seq: number, text: string, people: readonly string[] = []): Episode => ({
  type: 'episode',
  seq,
  turnId: `t-${seq}`,
  at: 100_000_000 + seq * 1_000,
  atLabel: `Day 2 · 09:${String(seq).padStart(2, '0')}`,
  end: 'reply',
  text,
  acts: [],
  people,
  sources: [],
  tier: 'dossier',
});

const v2Memory = (text: string, episodes: readonly Episode[]): WorkingMemory => ({
  checkpoint: {
    type: 'checkpoint',
    through: episodes.at(-1)?.seq ?? 0,
    turnId: 'checkpoint',
    at: 100_000_000,
    text,
    unknownRefs: [],
    promptVersion: 'test',
  },
  episodes,
  pending: [],
  nextSeq: (episodes.at(-1)?.seq ?? 0) + 1,
  jots: [],
  nextJotSeq: 1,
  consolidation: undefined,
  consolidationAt: undefined,
});

const v2Context = (extra: Record<string, unknown> = {}) =>
  context('ctv2-r010', '徐桂英', {
    toolSet: 'gen2',
    notebook: { selfPage: { statement: '我是徐桂英，9 岁，住在南巷五号院。' } },
    clock: { now: 'Day 2 · 09:30', nowMs: 120_600_000, dayLengthMs: 86_400_000 },
    simulationTime: 120_600_000,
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
    standing: {
      ...standing('徐桂英'),
      place: { id: 'county-teahouse', name: '茶馆' },
      household: [{ id: 'r2', name: '王二', relation: '邻居' }],
      acquaintances: [],
    },
    action: { travel: { toLocationId: 'county-teahouse', toLocationName: '茶馆' } },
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
    stakes: {
      version: 'stake-relations-v1',
      lines: [{ text: '你答应 王二（r2） 还 30 元，Day 2 · 18:00 到期（义务 o1）' }],
    },
    ...extra,
  });

test('resident-memory-v2 renders town facts, then bounded resident and scenario memory without old sections', () => {
  const memory = v2Memory(
    [
      '## 在做的事和打算',
      '- 把茶钱还清。[E41]',
      '## 欠账与说好的事',
      '- 我答应约高雪梅（ctv2-r018）一起玩，待兑现。[E41]',
      '- Day 2 · 09:00 前交房租。[E2]',
      '## 对人的看法',
      '- 王二（r2）：嘴上凶，其实讲理。[E1]',
      '## 摸清的门道',
      '- 茶馆（county-teahouse）：下午茶便宜，三杯 2 元。[E1]',
      '## 经过',
      '- 流水不该出现。',
    ].join('\n'),
    [
      v2Episode(1, 'Day 2 · 08:00 醒来。在茶馆和王二（r2）聊了茶钱。', ['r2']),
      v2Episode(2, 'Day 2 · 09:00 醒来。房东催房租。'),
      v2Episode(
        41,
        'Day 3 17:30 结束。回复了高雪梅（ctv2-r018）的消息，约晚点一起玩。等：孙永强回复。',
        ['ctv2-r018'],
      ),
    ],
  );
  const ctx = v2Context();
  const rendered = renderDossierV2(ctx, 2_600, { memory, todayJots: ['今天要还茶钱。'] });
  const text = rendered.text;
  expect(text).toContain('【我是谁】');
  expect(text).toContain('【此刻】');
  expect(text).toContain('【我的利害账】');
  expect(text).toContain('【我】');
  expect(text).toContain('【上次停在】');
  expect(text).toContain('去茶馆找王二说清楚茶钱。（没做完的下次接着来，相关的时候会提醒你）');
  expect(text).not.toContain('另外把工钱算清。');
  expect(text).toContain('【今天记下的】');
  expect(text).toContain('今天要还茶钱。');
  expect(text).toContain('【见到某人】');
  expect(text).toContain('王二（r2）');
  expect(text).toContain('看：王二（r2）：嘴上凶，其实讲理。');
  expect(text).toContain('镇上：邻居；能私信；见过3次');
  expect(text).toContain('【有约要履行】');
  expect(text).toContain('你答应 王二（r2） 还 30 元，Day 2 · 18:00 到期');
  expect(text).toContain('约见Day 2 · 14:00，王二发起，在茶馆：谈茶钱');
  expect(text).toContain('提醒到点：下午去茶馆');
  expect(text).toContain('心事：我答应约高雪梅（ctv2-r018）一起玩，待兑现');
  expect(text).toContain('当初说：「回复了高雪梅');
  expect(text).not.toContain('Day 3 17:30 结束。');
  expect(text).toContain('【到了某地】');
  expect(text).toContain('茶馆（county-teahouse）：下午茶便宜，三杯 2 元。');
  expect(text).toContain('上次来这里：');
  expect(text).toContain('【心事到点】');
  expect(text).toContain('心事到点：Day 2 · 09:00 前交房租。');
  // Old notebook / raw history / prompts to write pages are gone.
  expect(text).not.toContain('【我的笔记本】');
  expect(text).not.toContain('【上次醒来时你留给自己的交接】');
  expect(text).not.toContain('【近来经历】');
  expect(text).not.toContain('你没写过他的页');
  expect(text).not.toContain('【我整理过的记忆】');
  // Fixed scenario order: people, commitments, place, time-due worries.
  expect(text.indexOf('【见到某人】')).toBeLessThan(text.indexOf('【有约要履行】'));
  expect(text.indexOf('【有约要履行】')).toBeLessThan(text.indexOf('【到了某地】'));
  expect(text.indexOf('【到了某地】')).toBeLessThan(text.indexOf('【心事到点】'));
  // The old renderer stays as it was for towns without the switch.
  const old = renderDossier(ctx, 2_600);
  expect(old.text).toContain('【上次醒来时你留给自己的交接】');
  expect(old.text).not.toContain('【见到某人】');
});

test('resident-memory-v2 keeps resident <=150, scene <=300, memory <=450 tokens and notices cut lines', () => {
  const promises = Array.from(
    { length: 12 },
    (_, index) =>
      `- 我答应帮第${index + 1}位邻居去镇口办事，顺便看看今天集市上的米价和油盐价钱怎么样，回来再商量。[E41]`,
  );
  const memory = v2Memory(
    [
      '## 在做的事和打算',
      '- 好多事情。[E41]',
      '## 欠账与说好的事',
      ...promises,
      '## 对人的看法',
      `- 王二（r2）：${'嘴上凶其实讲理，'.repeat(12)}[E1]`,
      '## 摸清的门道',
      `- 茶馆（county-teahouse）：下午茶便宜，${'三杯两元，'.repeat(12)}[E1]`,
    ].join('\n'),
    [
      v2Episode(1, `Day 2 · 08:00 醒来。和王二（r2）聊了茶钱。${'说了很多很多话。'.repeat(8)}`, [
        'r2',
      ]),
      v2Episode(2, `Day 2 · 09:00 醒来。房东催房租。${'又说了很多。'.repeat(8)}`),
      v2Episode(
        41,
        `Day 3 17:30 结束。回复了高雪梅（ctv2-r018）的消息，约晚点一起玩。${'细节。'.repeat(8)}`,
      ),
    ],
  );
  const cards = ['r2', 'r3', 'r4'].map((id, index) => ({
    id,
    name: `邻居${index + 1}`,
    why: ['here'],
    page: {
      key: `person-${id}`,
      text: `这个人${'挺有意思的，'.repeat(18)}`,
      truncated: false,
      revision: 1,
    },
    facts: [
      {
        at: 'Day 2 · 09:00',
        kind: 'message',
        fact: `邻居${index + 1}给你发了消息：${'约你去喝茶。'.repeat(4)}`,
      },
    ],
    met: { count: 9, lastAt: 'Day 2 · 09:00', lastPlace: '茶馆' },
    reach: 'message',
  }));
  const ctx = v2Context({
    notebook: {
      selfPage: {
        statement: `我是徐桂英，9岁。${'我喜欢住在这个院子里，和邻居们打招呼。'.repeat(25)}`,
      },
    },
    previousHandoff: `Day 2 · 09:30。${'去茶馆找王二说清楚茶钱。'.repeat(10)}还有别的话。`,
    personCards: cards,
  });
  const rendered = renderDossierV2(ctx, 2_600, {
    memory,
    todayJots: [
      '今天记下第一句。',
      '今天记下第二句。',
      '今天记下第三句。',
      '第四条不该出现。',
      '第五条也不该出现。',
    ],
  });
  const text = rendered.text;
  expect(rendered.tokens).toBeLessThanOrEqual(2_600);
  expect(text).toContain('今天记下第一句。');
  expect(text).toContain('今天记下第三句。');
  expect(text).not.toContain('第四条不该出现。');
  expect(text).not.toContain('第五条也不该出现。');
  expect(text).toMatch(/另有 \d+ 条，用 recall 查/);
  const headings = [
    '【我】',
    '【上次停在】',
    '【今天记下的】',
    '【见到某人】',
    '【有约要履行】',
    '【到了某地】',
    '【心事到点】',
  ];
  const positions = headings
    .map((heading) => text.indexOf(`\n\n${heading}`))
    .filter((position) => position >= 0);
  expect(positions.length).toBeGreaterThan(0);
  const memoryStart = Math.min(...positions);
  const sceneStartCandidates = ['【见到某人】', '【有约要履行】', '【到了某地】', '【心事到点】']
    .map((heading) => text.indexOf(`\n\n${heading}`))
    .filter((position) => position >= 0);
  const sceneStart =
    sceneStartCandidates.length === 0 ? text.length : Math.min(...sceneStartCandidates);
  const memoryText = text.slice(memoryStart).replace(/^\n+/u, '');
  const residentText = text.slice(memoryStart, sceneStart).replace(/^\n+|\n+$/gu, '');
  const sceneText = sceneStart === text.length ? '' : text.slice(sceneStart).replace(/^\n+/u, '');
  expect(estimateTokens(memoryText)).toBeLessThanOrEqual(MEMORY_V2_TOTAL_TOKENS);
  expect(estimateTokens(residentText)).toBeLessThanOrEqual(MEMORY_V2_RESIDENT_TOKENS);
  expect(estimateTokens(sceneText)).toBeLessThanOrEqual(MEMORY_V2_SCENE_TOKENS);
  // The self page is cut at 120 characters.
  expect(text).not.toContain('我喜欢住在这个院子里，和邻居们打招呼。'.repeat(25));
});

test('the dossier driver uses resident-memory-v2 and records its version in the trace', async () => {
  const p = provider(0);
  const directory = mkdtempSync(join(tmpdir(), 'dossier-v2-'));
  dirs.push(directory);
  const run = createDossierResidentDriver({
    connection: { endpoint: 'http://127.0.0.1:1', token: 'secret-xyz' },
    client: p.client,
    model: 'small',
    directory,
    budget: DEFAULT_DOSSIER_BUDGET,
    memory: 'resident-memory-v2',
    loadTownReference: () =>
      Promise.resolve({ version: 'town-reference-v1', digest: 'd', text: REFERENCE }),
    invoke: () => Promise.resolve({ ok: true, data: {}, revision: 1, simulationTime: 1 }),
  });
  const ctx = v2Context({
    memoryVersion: 'resident-memory-v2',
    personCards: [
      {
        id: 'r2',
        name: '王二',
        why: ['here'],
        facts: [],
        met: { count: 1, lastAt: 'Day 2 · 09:00' },
        reach: 'message',
      },
    ],
  });
  const result = await wake(run, ctx, 'turn-v2');
  expect(result.status).toBe('completed');
  const user = p.requests[0]!.messages[1]!.content ?? '';
  expect(user).toContain('【我是谁】');
  expect(user).toContain('【我】');
  expect(user).not.toContain('【我的笔记本】');
  const trace = JSON.parse(readFileSync(join(directory, 'turn-v2.json'), 'utf8')) as {
    dossierVersion?: string;
  };
  expect(trace.dossierVersion).toBe(RESIDENT_DOSSIER_VERSION_V2);
  expect((trace as { promptVersion?: string }).promptVersion).toBe(
    RESIDENT_DOSSIER_PROMPT_VERSION_G2_V2,
  );
  const tools = p.requests[0]!.tools.map((tool) => tool.name);
  expect(tools).toContain('remember');
  expect(tools).toContain('recall');
  expect(tools).not.toContain('note');
});

test('resident-memory-v2 renders the four consolidation blocks, hides faded episodes and shortens dormant person cards', () => {
  const day = 86_400_000;
  const now = 100 * day;
  const accepted = {
    type: 'consolidation' as const,
    turnId: 'c1',
    at: now - day,
    through: 1,
    throughJot: 0,
    raw: '',
    requestSha256: 'sha',
    model: 'm',
    promptVersion: 'p',
    unknownRefs: [],
    accepted: true as const,
    blocks: {
      self: '我是徐桂英，最近在攒钱还王二的茶钱，想把日子过稳。',
      people: [
        {
          id: 'r2',
          name: '王二',
          text: '王二靠得住，借过我钱。他在茶馆做事，平时话很多。',
        },
      ],
      doors: ['茶馆（county-teahouse）：下午茶便宜，三杯 2 元。'],
      worries: ['答应王二明天还茶钱｜线索：见到王二。'],
    },
  };
  const light: Episode = {
    ...v2Episode(1, 'Day 1 · 08:00 醒来。走路上班经过茶馆，很普通。', ['r2']),
    at: 1_000,
    weight: 1,
  };
  const memory: WorkingMemory = {
    checkpoint: undefined,
    episodes: [light],
    pending: [],
    nextSeq: 2,
    jots: [],
    nextJotSeq: 1,
    consolidation: accepted,
    consolidationAt: accepted.at,
  };
  const ctx = v2Context({
    simulationTime: now,
    clock: { now: 'Day 100 · 09:00', nowMs: now, dayLengthMs: day },
    personCards: [
      {
        id: 'r2',
        name: '王二',
        why: ['here'],
        facts: [],
        met: { count: 1, lastAt: 1_000, lastPlace: '茶馆' },
        reach: 'message',
      },
    ],
    notebook: { selfPage: { statement: '旧自述页不应该优先。' } },
    previousHandoff: '',
    stakes: { version: 'stake-relations-v1', lines: [] },
    appointments: { items: [] },
    reminders: [],
  });
  const text = renderDossierV2(ctx, 2_600, { memory }).text;
  // Self comes from the consolidation; old notebook statement is not read when a self block exists.
  expect(text).toContain('我是徐桂英，最近在攒钱还王二的茶钱');
  expect(text).not.toContain('旧自述页不应该优先');
  // Person card view comes from the consolidation; after 30 simulated days without contact only
  // the first sentence remains.
  expect(text).toContain('王二靠得住，借过我钱。');
  expect(text).not.toContain('他在茶馆做事');
  // Worries and doors feed the scene sections.
  expect(text).toContain('心事：答应王二明天还茶钱');
  expect(text).toContain('茶馆（county-teahouse）：下午茶便宜，三杯 2 元。');
  // The light episode is 100 days old and not cited by the blocks: faded from automatic context.
  expect(text).not.toContain('走路上班经过茶馆');
});

test('resident-memory-v2 reads the four consolidated blocks, hides faded experiences and trims 30-day-dormant person cards', () => {
  const day = 86_400_000;
  const now = 31 * day;
  const oldAboutWang = {
    ...v2Episode(1, 'Day 1 · 08:00 醒来。第一次认识王二，在茶馆喝过茶。', ['r2']),
    at: 0,
  };
  const oldAtTea = {
    ...v2Episode(2, 'Day 1 · 09:00 醒来。今天在茶馆读了很多旧书。'),
    at: 0,
  };
  const recentAtTea = {
    ...v2Episode(3, 'Day 31 · 09:00 醒来。今天在茶馆买了新茶。'),
    at: now - 1_000,
  };
  const memory: WorkingMemory = {
    ...v2Memory('', [oldAboutWang, oldAtTea, recentAtTea]),
    consolidation: {
      type: 'consolidation',
      turnId: 'c1',
      at: now - 10_000,
      through: 3,
      throughJot: 0,
      raw: '',
      requestSha256: 'sha',
      model: 'small',
      promptVersion: 'p',
      unknownRefs: [],
      accepted: true,
      blocks: {
        self: '我是徐桂英，想把茶钱还清。',
        people: [
          {
            id: 'r2',
            name: '王二',
            text: '王二靠得住，借过我钱。他后来搬去了外地。',
          },
        ],
        doors: ['茶馆（county-teahouse）：下午茶便宜。[E3]'],
        worries: ['答应王二明天还钱｜线索：见到王二。[E3]'],
      },
    },
    consolidationAt: now - 10_000,
  };
  const ctx = v2Context({
    simulationTime: now,
    clock: { now: 'Day 31 · 09:30', nowMs: now, dayLengthMs: day },
    notebook: { selfPage: { statement: '旧的笔记本自述。' } },
    previousHandoff: '上次停在：去茶馆。',
    personCards: [
      {
        id: 'r2',
        name: '王二',
        why: ['here'],
        facts: [{ at: 0, kind: 'message', fact: '很久以前给你发过消息。' }],
        met: { count: 1, lastAt: 0, lastPlace: '茶馆' },
        reach: 'message',
      },
    ],
    standing: {
      ...standing('徐桂英'),
      place: { id: 'county-teahouse', name: '茶馆' },
      household: [{ id: 'r2', name: '王二', relation: '邻居' }],
      acquaintances: [],
    },
    stakes: { version: 'stake-relations-v1', lines: [] },
    appointments: { items: [] },
    reminders: [],
  });
  const text = renderDossierV2(ctx, 2_600, { memory }).text;
  // Four consolidated blocks: self replaces the notebook self; blocks feed scenes.
  expect(text).toContain('【我】\n我是徐桂英，想把茶钱还清。');
  expect(text).not.toContain('旧的笔记本自述');
  expect(text).toContain('心事：答应王二明天还钱');
  expect(text).toContain('茶馆（county-teahouse）：下午茶便宜');
  // 30 simulated days with no contact: only the first sentence of the person card is shown.
  expect(text).toContain('王二靠得住，借过我钱。');
  expect(text).not.toContain('他后来搬去了外地');
  // Faded light experience is not used for "上次来这里"; the recent one is.
  expect(text).toContain('上次来这里：');
  expect(text).not.toContain('读了旧书');
  expect(text).toContain('买了新茶');
  // The old checkpoint-free memory fields stay untouched for old towns.
  expect(renderDossier(v2Context(), 2_600).text).toContain('【上次醒来时你留给自己的交接】');
});
