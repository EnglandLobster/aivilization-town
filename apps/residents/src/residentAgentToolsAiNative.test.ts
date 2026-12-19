import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import type { ChatCompletionClient, ChatMessage } from '@aivilization/llm';
import {
  HIGH_RISK_ACTION_CHECK_VERSION,
  NECESSARY_FACTS_VERSION,
  type HighRiskActionCheck,
  type NecessaryFactItem,
  type NecessaryFactsResult,
} from '@aivilization/memory';
import { benchConfig } from './benchDriver';
import { renderWake } from './brainInput/dossier';
import { dossierPrefix, dossierReference } from './brainInput/dossierPrompt';
import { attachBriefDeliveryMarks, layoutResidentBrief } from './brainInput/residentBrief';
import { HighRiskGate } from './highRiskGate';
import { spontaneousRecallBriefSlotOf } from './memory/associativeRecall';
import { measureRequest } from './requestMeasurement';
import { describeResidentDriver, resolveResidentDriver } from './residentDriver';
import { episodeOf, wentToSleep } from './memory/memoryLog';
import type { ResidentMemorySession } from './memory/memorySession';
import { projectWorkingMemory } from './memory/workingMemory';
import { roleLine, standingChanges, statusHeader } from './residentAgentBrief';
import {
  RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE,
  RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE,
  RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE,
  residentAgentStaticPrompt,
} from './residentAgentPrompt';
import {
  AI_NATIVE_RESIDENT_TOOLS,
  AI_NATIVE_TOOL_SET,
  executeResidentAgentTool,
  RESIDENT_TOOL_SET_ENV,
  residentAgentToolsFor,
  resolveResidentToolSet,
} from './residentAgentTools';
import { AI_NATIVE_LOCAL_TOOLS, AI_NATIVE_WORKER_TOOLS } from './residentAgentToolsAiNative';
import { runResidentAgentWake } from './residentAgentWake';
import type { TownConnection } from './townConnection';

const EXPECTED_TOOL_NAMES = [
  'query',
  'recall',
  'remember',
  'go',
  'live',
  'habit',
  'wait',
  'say',
  'pay',
  'trade',
  'propose',
  'respond',
  'business',
  'property',
  'bank',
  'gov',
] as const;

const FORBIDDEN_WORD_RE =
  /\b(?:handle|expectedRevision|offerRevision|look|do|town|org|read_guide)\b/iu;

const OFF_BRANCH_RE =
  /\b(?:renqing|custom-venue|patent|franchise|composite|public-debt|constitution|insolvency|bundle|carriage|demand|commons|collective)\b/iu;

const CONNECTION: TownConnection = {
  endpoint: 'http://127.0.0.1:1',
  token: 'test-token',
};

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

test('AI-Native static tool table matches 16-tool contract and zero forbidden tokens', () => {
  expect(AI_NATIVE_RESIDENT_TOOLS).toHaveLength(16);
  expect(AI_NATIVE_RESIDENT_TOOLS.map((tool) => tool.name)).toEqual([...EXPECTED_TOOL_NAMES]);
  expect(AI_NATIVE_LOCAL_TOOLS.size).toBe(3);
  expect(AI_NATIVE_WORKER_TOOLS.size).toBe(13);

  for (const tool of AI_NATIVE_RESIDENT_TOOLS) {
    const params = tool.parameters as {
      type: string;
      properties: Record<string, { enum?: readonly string[] }>;
      additionalProperties: boolean;
    };
    const propNames = Object.keys(params.properties);
    expect(params.type).toBe('object');
    expect(params.additionalProperties).toBe(false);
    expect(propNames.length, tool.name).toBeGreaterThanOrEqual(2);
    expect(propNames.length, tool.name).toBeLessThanOrEqual(7);

    // Only recall keeps offset/limit.
    if (tool.name === 'recall') {
      expect(propNames).toContain('offset');
      expect(propNames).toContain('limit');
    } else {
      expect(propNames, tool.name).not.toContain('offset');
      expect(propNames, tool.name).not.toContain('limit');
    }

    // Zero forbidden words or OFF-branch tokens across the whole serialized schema.
    const serialized = JSON.stringify(tool);
    expect(serialized, `${tool.name} forbidden word`).not.toMatch(FORBIDDEN_WORD_RE);
    expect(serialized, `${tool.name} off-branch token`).not.toMatch(OFF_BRANCH_RE);
  }

  // Coordinator §2.3 adjustments: migrate/naturalize in live.act; intertown_buy/sell in trade.act.
  const live = AI_NATIVE_RESIDENT_TOOLS.find((tool) => tool.name === 'live')!;
  const liveActs = (live.parameters as { properties: { act: { enum: readonly string[] } } })
    .properties.act.enum;
  expect(liveActs).toContain('migrate');
  expect(liveActs).toContain('naturalize');

  const trade = AI_NATIVE_RESIDENT_TOOLS.find((tool) => tool.name === 'trade')!;
  const tradeActs = (trade.parameters as { properties: { act: { enum: readonly string[] } } })
    .properties.act.enum;
  expect(tradeActs).toContain('intertown_buy');
  expect(tradeActs).toContain('intertown_sell');
});

test('AI-Native system prompt is first-person and free of legacy vocabulary', () => {
  expect(RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE).toBe('resident-agent-prompt-v28-ainative');
  expect(RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE.startsWith('我生活在这个镇上')).toBe(true);
  expect(RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE).not.toMatch(FORBIDDEN_WORD_RE);
  expect(RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE).not.toContain('[handle]');
  expect(RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE).toContain('query({topic');
  expect(RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE).toContain('set_policy');
  expect(RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE).toContain('property({act');
  expect(RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE).toContain('habit(');
});

test('5 lifecycle stages share byte-identical tools and static prompt SHA-256', () => {
  // First wake, continuation, L1/L2 compaction, closing, sleep consolidation / migrant session.
  const stages = [
    { label: 'first-wake', memory: undefined, associative: false },
    { label: 'continuation', memory: 'resident-memory-v2' as const, associative: false },
    { label: 'compaction', memory: 'resident-memory-v2' as const, associative: true },
    { label: 'closing', memory: undefined, associative: true },
    { label: 'sleep-consolidation', memory: 'resident-memory-v2' as const, associative: false },
  ];
  const toolHashes = stages.map((stage) =>
    sha256(residentAgentToolsFor(AI_NATIVE_TOOL_SET, stage.memory, stage.associative)),
  );
  const promptDigests = stages.map(
    (stage) =>
      residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, stage.memory, stage.associative).sha256,
  );
  const expectedToolHash = sha256(AI_NATIVE_RESIDENT_TOOLS);
  expect(new Set(toolHashes)).toEqual(new Set([expectedToolHash]));
  expect(new Set(promptDigests)).toEqual(new Set([RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE]));
});

test('resolveResidentToolSet honors explicit flag and env var without altering legacy default', () => {
  expect(resolveResidentToolSet(undefined, {})).toBeUndefined();
  expect(resolveResidentToolSet('gen2', {})).toBe('gen2');
  expect(resolveResidentToolSet('ai-native', {})).toBe('ai-native');
  expect(resolveResidentToolSet(undefined, { [RESIDENT_TOOL_SET_ENV]: 'ai-native' })).toBe(
    'ai-native',
  );
  expect(resolveResidentToolSet('gen2', { [RESIDENT_TOOL_SET_ENV]: 'ai-native' })).toBe('gen2');
});

test('Line 2 <-> Line 3 dispatch routes 13 tools to ai.<name> and handles 3 locally', async () => {
  const seenCalls: { name: string; arguments: Record<string, unknown>; seenLines?: unknown }[] = [];
  const invoke = (req: {
    name: string;
    arguments: Record<string, unknown>;
    requestId: string;
    seenLines?: readonly string[];
  }) => {
    seenCalls.push({
      name: req.name,
      arguments: req.arguments,
      ...(req.seenLines === undefined ? {} : { seenLines: req.seenLines }),
    });
    return Promise.resolve({ ok: true, tool: req.name, data: { echoed: req.arguments } });
  };

  for (const toolName of AI_NATIVE_WORKER_TOOLS) {
    const payload =
      toolName === 'query' ? { topic: 'market', target: '大米' } : { marker: toolName };
    const outcome = await executeResidentAgentTool(
      { name: toolName, arguments: JSON.stringify(payload) },
      CONNECTION,
      invoke,
      { toolSet: AI_NATIVE_TOOL_SET },
    );
    expect(outcome.ok).toBe(true);
    expect(outcome.capability).toBe(`ai.${toolName}`);
    expect(JSON.parse(outcome.content)).toEqual({
      ok: true,
      tool: `ai.${toolName}`,
      data: { echoed: payload },
    });
  }
  expect(seenCalls).toHaveLength(13);
  expect(seenCalls.every((call) => call.seenLines === undefined)).toBe(true);

  // Local remember / recall
  const rememberedArgs: Record<string, unknown>[] = [];
  const recalledArgs: Record<string, unknown>[] = [];
  const memory: ResidentMemorySession = {
    policy: 'resident-memory-v2',
    turnId: 't1',
    snapshot: projectWorkingMemory([]),
    remember(args) {
      rememberedArgs.push({ ...args });
      return Promise.resolve({
        capability: 'memory.remember',
        ok: true,
        content: JSON.stringify({ ok: true }),
      });
    },
    recall(args) {
      recalledArgs.push({ ...args });
      return {
        capability: 'memory.recall',
        ok: true,
        content: JSON.stringify({ ok: true, items: [] }),
      };
    },
  };

  const callsBeforeLocal = seenCalls.length;
  await executeResidentAgentTool(
    { name: 'recall', arguments: JSON.stringify({ query: '大米', offset: 0, limit: 5 }) },
    CONNECTION,
    invoke,
    { toolSet: AI_NATIVE_TOOL_SET, memory },
  );
  await executeResidentAgentTool(
    {
      name: 'remember',
      arguments: JSON.stringify({
        text: '王婶的大米便宜',
        kind: 'guess',
        ref: 'J1',
      }),
    },
    CONNECTION,
    invoke,
    { toolSet: AI_NATIVE_TOOL_SET, memory },
  );
  await executeResidentAgentTool(
    {
      name: 'remember',
      arguments: JSON.stringify({
        text: '存够首付买房',
        kind: 'intention',
        ref: 'I1',
        horizon: 'medium',
        when: '明天 09:00',
      }),
    },
    CONNECTION,
    invoke,
    { toolSet: AI_NATIVE_TOOL_SET, memory },
  );
  expect(seenCalls).toHaveLength(callsBeforeLocal);
  expect(recalledArgs).toEqual([{ query: '大米', offset: 0, limit: 5 }]);
  expect(rememberedArgs).toEqual([
    { text: '王婶的大米便宜', stance: 'guess', supersedes: 'J1' },
    {
      intention: '存够首付买房',
      text: '存够首付买房',
      intentionId: 'I1',
      horizon: 'medium',
      cueTime: '明天 09:00',
    },
  ]);

  // Local wait -> schedule.wait
  const waitOut = await executeResidentAgentTool(
    { name: 'wait', arguments: JSON.stringify({ summary: '先歇着', until: '明天 07:00' }) },
    CONNECTION,
    invoke,
    { toolSet: AI_NATIVE_TOOL_SET },
  );
  expect(waitOut.ok).toBe(true);
  expect(waitOut.capability).toBe('schedule.wait');
  expect(seenCalls.at(-1)).toEqual({
    name: 'schedule.wait',
    arguments: { summary: '先歇着', untilTime: '明天 07:00' },
  });

  // Legacy tools are strictly rejected in AI-Native mode.
  for (const legacy of ['look', 'do', 'town', 'org', 'read_guide']) {
    const out = await executeResidentAgentTool(
      { name: legacy, arguments: '{}' },
      CONNECTION,
      invoke,
      { toolSet: AI_NATIVE_TOOL_SET },
    );
    expect(out.ok).toBe(false);
    expect((JSON.parse(out.content) as { error?: unknown }).error).toBe(`unknown-tool:${legacy}`);
  }
});

test('brief and dossier isolate AI-Native residents from menu handles and town tree hints', () => {
  const role = {
    kind: 'office' as const,
    title: '镇长',
    powers: ['批地'],
    entries: ['governance', 'land', 'bank', 'enterprise'],
    sinceDay: 2,
  };
  const aiRoleLine = roleLine(role, true);
  expect(aiRoleLine).not.toContain('town ');
  expect(aiRoleLine).toContain('gov');
  expect(aiRoleLine).toContain('property');
  expect(aiRoleLine).toContain('bank');
  expect(aiRoleLine).toContain('business');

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
  const header = statusHeader({
    toolSet: 'ai-native',
    simulationTime: 1000,
    standing: baseStanding,
  });
  expect(header).toBeDefined();
  expect(header).not.toContain('town ');

  const changes = standingChanges(
    { standing: { ...baseStanding, roles: [], rolesTotal: 0 } },
    { toolSet: 'ai-native', standing: baseStanding },
  );
  expect(changes.join('\n')).not.toContain('town ');

  const wake = renderWake(
    {
      toolSet: 'ai-native',
      wakeReason: 'free-time',
      placeMenu: { lines: ['[h7x9k2] 买大米 5.8 元'], total: 1 },
      pendingRequests: {
        lines: ['[h8a1b2] 旧句柄待办', '[A12] 李四向你借 200 元'],
        total: 2,
      },
      appMenus: [{ app: '市集', count: 5 }],
      nearbyPeople: { items: [], total: 4 },
      inbox: { items: [{ id: 'm1', senderId: 'r2', preview: 'hi', truncated: true }] },
      stakes: {
        lines: [{ relation: 'governance-vote', text: '提案待投' }],
      },
    },
    1000,
  );
  expect(wake.text).not.toContain('【此处可做】');
  expect(wake.text).not.toMatch(/\[h[0-9a-z]{6,}\]/u);
  expect(wake.text).not.toMatch(/\b(?:look|do|town)\b/u);
  expect(wake.text).toContain('[A12] 李四向你借 200 元');
  expect(wake.text).toContain('query({topic:"people"})');
  expect(wake.text).toContain('query({topic:"messages"})');
  expect(wake.text).toContain('query({topic:"gov"})');
});

test('runResidentAgentWake in AI-Native mode skips seenLines and ends cleanly on wait', async () => {
  const seenInvokes: { name: string; seenLines?: unknown }[] = [];
  let turn = 0;
  const client: ChatCompletionClient = {
    url: 'http://127.0.0.1:1/v1/chat/completions',
    complete(req) {
      expect(sha256(req.tools)).toBe(sha256(AI_NATIVE_RESIDENT_TOOLS));
      turn++;
      if (turn === 1) {
        return Promise.resolve({
          model: 'test',
          finishReason: 'tool_calls',
          attempts: 1,
          message: {
            role: 'assistant',
            content: '',
            toolCalls: [
              { id: 'c1', name: 'query', arguments: JSON.stringify({ topic: 'market' }) },
            ],
          },
        });
      }
      return Promise.resolve({
        model: 'test',
        finishReason: 'tool_calls',
        attempts: 1,
        message: {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'c2', name: 'wait', arguments: JSON.stringify({ summary: '看完了' }) }],
        },
      });
    },
  };
  const messages: ChatMessage[] = [
    { role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE },
    { role: 'user', content: '[h7x9k2] 旧文本不应被采集' },
  ];
  const outcome = await runResidentAgentWake(
    {
      client,
      model: 'test',
      connection: CONNECTION,
      invoke: (req) => {
        seenInvokes.push({ name: req.name, seenLines: req.seenLines });
        return Promise.resolve({ ok: true, data: { rows: [] } });
      },
      actorId: 'r1',
      signal: new AbortController().signal,
      softDeadlinePassed: undefined,
      now: () => 0,
      maxSteps: 5,
      compactTokens: 100_000,
      hardLimitTokens: 120_000,
      toolSet: AI_NATIVE_TOOL_SET,
    },
    messages,
  );
  expect(outcome.end).toBe('waiting');
  expect(outcome.summary).toBe('看完了');
  expect(seenInvokes).toEqual([
    { name: 'ai.query', seenLines: undefined },
    { name: 'schedule.wait', seenLines: undefined },
  ]);
});

test('HighRiskGate guards AI-Native pay/propose/business/property/bank and skips ai.query', async () => {
  const checked: string[] = [];
  const gate = new HighRiskGate((req): Promise<HighRiskActionCheck> => {
    checked.push(req.name);
    return Promise.resolve({
      version: HIGH_RISK_ACTION_CHECK_VERSION,
      action: {
        decisionType: '大额付款转账',
        capability: req.name,
        counterpartyIds: ['r2'],
      },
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
                line: '李四上月违约一次。',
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

  let forwarded = 0;
  const wrapped = gate.invokeFor(() => {
    forwarded++;
    return Promise.resolve({ ok: true });
  });

  // Read-only query bypasses HighRiskGate completely.
  await wrapped({ name: 'ai.query', arguments: { topic: 'market' }, requestId: 'q1' }, CONNECTION);
  expect(checked).toEqual([]);
  expect(forwarded).toBe(1);

  for (const cap of ['ai.pay', 'ai.propose', 'ai.business', 'ai.property', 'ai.bank']) {
    await wrapped({ name: cap, arguments: { to: 'r2' }, requestId: `r-${cap}` }, CONNECTION);
    const hold = gate.takeHold();
    expect(hold?.kind, cap).toBe('supplement');
    gate.beginBatch(); // reset per-call check state by simulating a fresh test turn below
    void hold;
  }
  expect(checked).toEqual(['ai.pay', 'ai.propose', 'ai.business', 'ai.property', 'ai.bank']);
  expect(forwarded).toBe(1);
});

test('memoryLog records AI-Native mutating acts and sleep detection', () => {
  const wake: ChatMessage[] = [
    {
      role: 'assistant',
      content: '',
      toolCalls: [
        { id: 'c1', name: 'query', arguments: JSON.stringify({ topic: 'market' }) },
        {
          id: 'c2',
          name: 'pay',
          arguments: JSON.stringify({ to: 'r2', amountYuan: 50 }),
        },
        { id: 'c3', name: 'live', arguments: JSON.stringify({ act: 'sleep' }) },
        { id: 'c4', name: 'wait', arguments: JSON.stringify({ summary: '睡了' }) },
      ],
    },
    { role: 'tool', toolCallId: 'c1', content: JSON.stringify({ ok: true, data: {} }) },
    { role: 'tool', toolCallId: 'c2', content: JSON.stringify({ ok: true, data: { id: 'p1' } }) },
    { role: 'tool', toolCallId: 'c3', content: JSON.stringify({ ok: true, data: {} }) },
    { role: 'tool', toolCallId: 'c4', content: JSON.stringify({ ok: true, data: {} }) },
  ];
  const episode = episodeOf({
    seq: 1,
    turnId: 't1',
    context: { toolSet: 'ai-native', simulationTime: 1000, identity: { id: 'r1' } },
    end: 'waiting',
    handoff: '睡了',
    wake,
    heldCalls: [],
    tier: 'continuing',
  });
  expect(episode.acts).toHaveLength(2);
  expect(episode.acts[0]).toContain('pay');
  expect(episode.acts[1]).toContain('live');
  expect(wentToSleep(wake)).toBe(true);
});

function sampleNecessaryItem(peerId: string, itemId: string, line: string): NecessaryFactItem {
  return {
    itemId,
    category: 'breach-remedy',
    line,
    originalRef: `credit:${itemId}`,
    originalRefs: [`credit:${itemId}`],
    details: {
      lookup: 'authorized-fact-detail',
      ref: `credit:${itemId}`,
      recordKind: 'obligation',
    },
    peerId,
    participantIds: ['r1', peerId],
    role: 'creditor',
    source: {
      channel: 'credit',
      recordKind: 'obligation',
      recordId: itemId,
      originalRef: `credit:${itemId}`,
    },
    occurredAt: 1,
    learnedAt: 1,
    counterpartyRelated: true,
  };
}

test('AI-Native + experience-graph share one unified four-column prefix across all entrypoints', () => {
  const variants = [
    residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, undefined, false, false),
    residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, 'resident-memory-v2', false, false),
    residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, 'resident-memory-v2', true, false),
    residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, 'resident-memory-v2', true, true),
    dossierPrefix(AI_NATIVE_TOOL_SET, undefined, 'resident-memory-v2', {
      intentions: true,
      temperament: true,
      associativeRecall: true,
    }),
    dossierPrefix(AI_NATIVE_TOOL_SET, 'light', 'resident-memory-v2'),
  ];
  expect(new Set(variants.map((v) => v.sha256))).toEqual(
    new Set([RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE]),
  );
  expect(new Set(variants.map((v) => sha256(v.tools)))).toEqual(
    new Set([sha256(AI_NATIVE_RESIDENT_TOOLS)]),
  );
  expect(dossierReference('TOWN REFERENCE', 'index', AI_NATIVE_TOOL_SET)).toBeUndefined();

  const system = variants[0]!.system;
  expect(system).toContain('【此刻有关的事实】');
  expect(system).toContain('【我】');
  expect(system).toContain('【脑子里闪过】');
  expect(system).toContain('【眼前的人和事】');
  expect(system).not.toMatch(FORBIDDEN_WORD_RE);
});

test('four-column brief under AI-Native uses zero legacy words, wires spontaneous slot, and honors delivery marks', async () => {
  const role = {
    kind: 'office' as const,
    title: '镇长',
    powers: ['批地'],
    entries: ['governance', 'land'],
    sinceDay: 2,
  };
  const standing = {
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
    acquaintances: [
      { id: 'r2', name: '李四', relation: '邻里' },
      { id: 'r3', name: '王五', relation: '邻里' },
    ],
    acquaintancesTotal: 2,
    educationScore: 10,
    inTownSince: 'founding',
    roles: [role],
    rolesTotal: 1,
  };
  const itemR2 = sampleNecessaryItem('r2', 'f-r2', '李四欠我 200 元已逾期。');
  const overflowItems = Array.from({ length: 16 }, (_, idx) =>
    sampleNecessaryItem(
      'r3',
      `f-r3-${idx}`,
      `王五关联的历史欠条第 ${idx} 笔需要核对明细内容。`.repeat(6),
    ),
  );
  const necessary: NecessaryFactsResult = {
    version: NECESSARY_FACTS_VERSION,
    viewerId: 'r1',
    decisionType: '普通醒来',
    commitSequence: 10,
    simTime: 1000,
    items: [itemR2, ...overflowItems],
  };
  const flashSlot = spontaneousRecallBriefSlotOf({
    slice: {
      version: 'associative-recall-v1',
      mode: 'spontaneous',
    } as never,
    plan: {
      depth: 'L2',
      suppressionReason: 'none',
      variant: 'facts',
      entryId: 'E12',
      evidenceId: 'ev-12',
    } as never,
    shown: '去年下雪那天在北桥口见过李四。（第 12 天，E12）',
    trace: {},
  });
  expect(flashSlot).toBeDefined();
  const activeFlashSlot = flashSlot!;

  const baseContext = {
    toolSet: 'ai-native',
    simulationTime: 1000,
    wakeReason: 'free-time',
    standing,
    placeMenu: { lines: ['[h7x9k2] 买大米 5.8 元'], total: 3 },
    pendingRequests: {
      lines: ['[h8a1b2] 旧句柄待办', '[A12] 李四向你借 200 元'],
      total: 4,
    },
    nearbyPeople: { items: [], total: 4 },
    inbox: {
      items: [{ id: 'm1', senderId: 'r2', preview: '很长的私信'.repeat(40), truncated: true }],
    },
    appMenus: [{ app: '市集', count: 5 }],
  };

  // Spontaneous OFF: no flash column.
  const briefOff = layoutResidentBrief({
    context: baseContext,
    mode: 'opening',
    necessary,
    limitTokens: 900,
  });
  expect(briefOff.text).not.toContain('【脑子里闪过】');
  expect(briefOff.text).not.toMatch(FORBIDDEN_WORD_RE);
  expect(briefOff.text).not.toMatch(/\[h[0-9a-z]{6,}\]/u);
  expect(briefOff.text).toContain('query({topic:"agreements", scope:"open"})');
  expect(briefOff.text).toContain('query({topic:"messages", scope:"mine"})');
  expect(briefOff.necessaryOverflow).toBeGreaterThan(0);

  // Spontaneous ON (non-overflowing wake): flash column appears before scene column.
  const briefOn = layoutResidentBrief({
    context: baseContext,
    mode: 'opening',
    necessary: { ...necessary, items: [itemR2] },
    spontaneousRecall: activeFlashSlot,
    limitTokens: 2_400,
  });
  const flashIndex = briefOn.text.indexOf('【脑子里闪过】');
  const sceneIndex = briefOn.text.indexOf('【眼前的人和事】');
  expect(flashIndex).toBeGreaterThan(-1);
  expect(sceneIndex).toBeGreaterThan(flashIndex);
  expect(briefOn.text).not.toMatch(FORBIDDEN_WORD_RE);

  // Emergency wake suppresses flash column even when slot is provided.
  const briefUrgent = layoutResidentBrief({
    context: { ...baseContext, wakeReason: 'interrupt:illness:1' },
    mode: 'wake',
    necessary,
    spontaneousRecall: activeFlashSlot,
  });
  expect(briefUrgent.text).not.toContain('【脑子里闪过】');

  // Spontaneous explicitly disabled in context suppresses flash column.
  const briefDisabled = layoutResidentBrief({
    context: { ...baseContext, associativeRecall: { spontaneousRecall: false } },
    mode: 'wake',
    necessary,
    spontaneousRecall: activeFlashSlot,
  });
  expect(briefDisabled.text).not.toContain('【脑子里闪过】');

  // Delivery marks exempt fully rendered counterparty r2, hold overflowing counterparty r3.
  const userMessage: ChatMessage = { role: 'user', content: briefOff.text };
  attachBriefDeliveryMarks(userMessage, briefOff);
  const gate = new HighRiskGate((req): Promise<HighRiskActionCheck> => {
    const peerId = String(req.arguments.to);
    const items = peerId === 'r2' ? [itemR2] : overflowItems;
    return Promise.resolve({
      version: HIGH_RISK_ACTION_CHECK_VERSION,
      action: {
        decisionType: '大额付款转账',
        capability: req.name,
        counterpartyIds: [peerId],
      },
      counterparties: [
        {
          counterpartyId: peerId,
          name: peerId === 'r2' ? '李四' : '王五',
          facts: {
            version: NECESSARY_FACTS_VERSION,
            viewerId: 'r1',
            decisionType: '大额付款转账',
            counterpartyId: peerId,
            commitSequence: 10,
            simTime: 1000,
            items,
          },
        },
      ],
    });
  });
  gate.observeRequest([
    { role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE },
    userMessage,
  ]);
  gate.beginBatch();
  const forwarded: string[] = [];
  const wrapped = gate.invokeFor((req) => {
    forwarded.push(String(req.arguments.to));
    return Promise.resolve({ ok: true });
  });
  await wrapped({ name: 'ai.pay', arguments: { to: 'r2' }, requestId: 'p-r2' }, CONNECTION);
  expect(gate.takeHold()).toBeUndefined();
  expect(forwarded).toEqual(['r2']);

  await wrapped({ name: 'ai.pay', arguments: { to: 'r3' }, requestId: 'p-r3' }, CONNECTION);
  expect(gate.takeHold()?.kind).toBe('supplement');
  expect(forwarded).toEqual(['r2']);

  // requestMeasurement accurately classifies all four columns.
  const measured = measureRequest({
    model: 'test-model',
    briefingIndex: 1,
    index: 1,
    requestClass: 'first',
    sent: [
      { role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE },
      { role: 'user', content: briefOn.text },
    ],
    offered: AI_NATIVE_RESIDENT_TOOLS,
    ok: true,
    elapsedMs: 10,
  });
  expect(measured.columns.facts.tokens).toBeGreaterThan(0);
  expect(measured.columns.self.tokens).toBeGreaterThan(0);
  expect(measured.columns.spontaneous.tokens).toBeGreaterThan(0);
  expect(measured.columns.scene.tokens).toBeGreaterThan(0);
  expect(measured.briefingTokens).toBe(
    measured.columns.facts.tokens +
      measured.columns.self.tokens +
      measured.columns.spontaneous.tokens +
      measured.columns.scene.tokens,
  );
  expect(measured.toolCount).toBe(16);
});

test('resolveResidentDriver, describeResidentDriver, and benchConfig thread toolSet=ai-native', () => {
  const fromFlag = resolveResidentDriver(
    { model: 'qwen', endpoint: 'http://127.0.0.1:8000/v1', toolSet: 'ai-native' },
    { AIVILIZATION_LLM_API_KEY: 'test-key' },
  );
  expect(fromFlag.kind).toBe('agent');
  if (fromFlag.kind === 'agent') {
    expect(fromFlag.toolSet).toBe('ai-native');
    const described = describeResidentDriver(fromFlag);
    expect(described).toMatchObject({
      toolSet: 'ai-native',
      promptVersion: RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE,
    });
  }

  const fromEnv = resolveResidentDriver(
    { model: 'qwen', endpoint: 'http://127.0.0.1:8000/v1' },
    {
      AIVILIZATION_LLM_API_KEY: 'test-key',
      [RESIDENT_TOOL_SET_ENV]: 'ai-native',
    },
  );
  expect(fromEnv.kind === 'agent' ? fromEnv.toolSet : undefined).toBe('ai-native');

  expect(() =>
    resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://127.0.0.1:8000/v1', toolSet: 'bogus' },
      { AIVILIZATION_LLM_API_KEY: 'test-key' },
    ),
  ).toThrow(/ai-native/u);

  const cfg = benchConfig({ toolSet: 'ai-native' }, '/nonexistent-dir', {});
  expect(cfg.toolSet).toBe('ai-native');
});

test('remember normalizes horizon aliases and defaults omitted horizon on new intention without changing tool schema SHA-256', async () => {
  const expectedToolHash = '8b8992fd51b93e2f6b57e3982a258ce60f2f0bc377f6fca472c15bc6a6efc275';
  expect(sha256(AI_NATIVE_RESIDENT_TOOLS)).toBe(expectedToolHash);

  const captured: Record<string, unknown>[] = [];
  const memory = {
    remember: (args: Record<string, unknown>) => {
      captured.push(args);
      return Promise.resolve({ ok: true, content: JSON.stringify({ ok: true }) });
    },
    recall: () => Promise.resolve({ ok: true, content: JSON.stringify({ ok: true }) }),
  } as unknown as ResidentMemorySession;
  const invoke = () => Promise.resolve({ ok: true });

  // Real lr42/lr43 payload: kind="intention" with omitted horizon defaults to "short".
  await executeResidentAgentTool(
    {
      name: 'remember',
      arguments: JSON.stringify({
        kind: 'intention',
        about: '郭振华',
        text: '打算天亮后回北巷六号院看看。',
      }),
    },
    CONNECTION,
    invoke,
    { toolSet: AI_NATIVE_TOOL_SET, memory },
  );
  // Natural aliases map deterministically to the closed enum.
  for (const [raw, expected] of [
    ['short_term', 'short'],
    ['short-term', 'short'],
    ['today', 'short'],
    ['daily', 'short'],
    ['mid_term', 'medium'],
    ['mid-term', 'medium'],
    ['long_term', 'long'],
    ['long-term', 'long'],
    ['当下', 'now'],
    ['短期', 'short'],
    ['中期', 'medium'],
    ['长期', 'long'],
  ] as const) {
    await executeResidentAgentTool(
      {
        name: 'remember',
        arguments: JSON.stringify({ kind: 'intention', text: `test-${raw}`, horizon: raw }),
      },
      CONNECTION,
      invoke,
      { toolSet: AI_NATIVE_TOOL_SET, memory },
    );
    expect(captured.at(-1)?.horizon).toBe(expected);
  }
  expect(captured[0]?.horizon).toBe('short');

  // Updating an existing intention (ref set) leaves omitted horizon undefined so prior horizon persists.
  await executeResidentAgentTool(
    {
      name: 'remember',
      arguments: JSON.stringify({ kind: 'intention', ref: 'I1', status: 'achieved' }),
    },
    CONNECTION,
    invoke,
    { toolSet: AI_NATIVE_TOOL_SET, memory },
  );
  expect(captured.at(-1)?.horizon).toBeUndefined();
});
