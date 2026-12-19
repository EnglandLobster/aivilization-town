import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import type { ChatCompletionClient, ChatMessage } from '@aivilization/llm';
import {
  HIGH_RISK_ACTION_CHECK_VERSION,
  NECESSARY_FACTS_VERSION,
  type HighRiskActionCheck,
} from '@aivilization/memory';
import { renderWake } from './brainInput/dossier';
import { HighRiskGate } from './highRiskGate';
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
