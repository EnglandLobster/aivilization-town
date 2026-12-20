import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { ChatCompletionClient, ChatMessage } from '@aivilization/llm';
import { benchConfig } from './benchDriver';
import { dossierPrefix } from './brainInput/dossierPrompt';
import { episodeOf, recentTranscript } from './memory/memoryLog';
import { OPERATOR_HELP } from './operator/help';
import { operatorCommand } from './operator/registry';
import {
  RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE,
  RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE_DEBUG,
  RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE,
  RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE_DEBUG,
  RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE,
  RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE_DEBUG,
  residentAgentStaticPrompt,
} from './residentAgentPrompt';
import {
  AI_NATIVE_DEBUG_LOCAL_TOOLS,
  AI_NATIVE_DEBUG_TOOL_NAMES,
  AI_NATIVE_RESIDENT_TOOLS,
  AI_NATIVE_RESIDENT_TOOLS_DEBUG,
  AI_NATIVE_TOOL_SET,
  executeResidentAgentTool,
  residentAgentToolsFor,
} from './residentAgentTools';
import { AI_NATIVE_LOCAL_TOOLS, AI_NATIVE_WORKER_TOOLS } from './residentAgentToolsAiNative';
import { runResidentAgentWake } from './residentAgentWake';
import { describeResidentDriver, resolveResidentDriver } from './residentDriver';
import {
  AI_NATIVE_FEEDBACK_TOOL,
  buildFeedbackReport,
  createResidentFeedbackSession,
  extractFeedbackMetaFromContext,
  MAX_FEEDBACK_PER_WAKE,
  normalizeFeedbackTarget,
  renderFeedbackReportMarkdown,
  RESIDENT_FEEDBACK_ENV,
  RESIDENT_FEEDBACK_FILE,
  resolveDebugFeedbackEnabled,
  resolveTownRootFromDriverDirectory,
  type FeedbackRecord,
} from './residentFeedback';
import type { TownConnection } from './townConnection';

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const CONNECTION: TownConnection = {
  endpoint: 'http://127.0.0.1:1',
  token: 'test-token',
};

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('debug feedback switch and single-prefix contract', () => {
  test('resolveDebugFeedbackEnabled defaults to on and honors explicit/env overrides', () => {
    expect(resolveDebugFeedbackEnabled(undefined, {})).toBe(true);
    expect(resolveDebugFeedbackEnabled(undefined, { [RESIDENT_FEEDBACK_ENV]: '' })).toBe(true);
    for (const onVal of ['on', 'ON', '1', 'true', 'True']) {
      expect(resolveDebugFeedbackEnabled(undefined, { [RESIDENT_FEEDBACK_ENV]: onVal })).toBe(true);
    }
    for (const offVal of ['off', 'OFF', '0', 'false', 'False']) {
      expect(resolveDebugFeedbackEnabled(undefined, { [RESIDENT_FEEDBACK_ENV]: offVal })).toBe(
        false,
      );
    }
    expect(resolveDebugFeedbackEnabled(false, { [RESIDENT_FEEDBACK_ENV]: 'on' })).toBe(false);
    expect(resolveDebugFeedbackEnabled(true, { [RESIDENT_FEEDBACK_ENV]: 'off' })).toBe(true);
    expect(() =>
      resolveDebugFeedbackEnabled(undefined, { [RESIDENT_FEEDBACK_ENV]: 'maybe' }),
    ).toThrow(RESIDENT_FEEDBACK_ENV);
  });

  test('off restores exact 16-tool hash and base prompt hash; on yields single 17-tool prefix', () => {
    const expectedCoreToolHash = '8b8992fd51b93e2f6b57e3982a258ce60f2f0bc377f6fca472c15bc6a6efc275';
    expect(sha256(AI_NATIVE_RESIDENT_TOOLS)).toBe(expectedCoreToolHash);
    expect(RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE.startsWith('bf6c2bf4')).toBe(true);
    expect(AI_NATIVE_LOCAL_TOOLS.size).toBe(3);
    expect(AI_NATIVE_WORKER_TOOLS.size).toBe(13);

    // Off across all stages strictly matches base 16-tool contract.
    const offVariants = [
      residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, undefined, false, false, false),
      residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, 'resident-memory-v2', false, false, false),
      residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, 'resident-memory-v2', true, true, false),
      dossierPrefix(AI_NATIVE_TOOL_SET, undefined, 'resident-memory-v2', undefined, false),
    ];
    expect(new Set(offVariants.map((v) => v.sha256))).toEqual(
      new Set([RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE]),
    );
    expect(new Set(offVariants.map((v) => sha256(v.tools)))).toEqual(
      new Set([expectedCoreToolHash]),
    );
    expect(new Set(offVariants.map((v) => v.version))).toEqual(
      new Set([RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE]),
    );

    // On across all stages shares one unique 17-tool prefix (prefixVariants === 1).
    const onVariants = [
      residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, undefined, false, false, true),
      residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, 'resident-memory-v2', false, false, true),
      residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, 'resident-memory-v2', true, false, true),
      residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, 'resident-memory-v2', true, true, true),
      dossierPrefix(
        AI_NATIVE_TOOL_SET,
        undefined,
        'resident-memory-v2',
        { intentions: true, temperament: true, associativeRecall: true },
        true,
      ),
      dossierPrefix(AI_NATIVE_TOOL_SET, 'light', 'resident-memory-v2', undefined, true),
    ];
    expect(new Set(onVariants.map((v) => v.sha256))).toEqual(
      new Set([RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE_DEBUG]),
    );
    expect(RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE_DEBUG).not.toBe(
      RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE,
    );
    expect(new Set(onVariants.map((v) => v.version))).toEqual(
      new Set([RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE_DEBUG]),
    );
    expect(new Set(onVariants.map((v) => sha256(v.tools)))).toEqual(
      new Set([sha256(AI_NATIVE_RESIDENT_TOOLS_DEBUG)]),
    );
    expect(
      sha256(residentAgentToolsFor(AI_NATIVE_TOOL_SET, 'resident-memory-v2', true, true)),
    ).toBe(sha256(AI_NATIVE_RESIDENT_TOOLS_DEBUG));
    expect(AI_NATIVE_RESIDENT_TOOLS_DEBUG).toHaveLength(17);
    expect(AI_NATIVE_DEBUG_LOCAL_TOOLS.has('feedback')).toBe(true);
    expect(AI_NATIVE_DEBUG_TOOL_NAMES.size).toBe(17);
    expect(RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE_DEBUG).toContain(
      RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE,
    );
    expect(RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE_DEBUG).toContain('feedback');

    // Exact 4-parameter flat schema.
    const params = AI_NATIVE_FEEDBACK_TOOL.parameters as {
      type: string;
      properties: Record<string, { maxLength?: number; enum?: readonly string[] }>;
      required: readonly string[];
      additionalProperties: boolean;
    };
    expect(params.type).toBe('object');
    expect(params.additionalProperties).toBe(false);
    expect(params.required).toEqual(['kind', 'what']);
    expect(Object.keys(params.properties)).toEqual(['kind', 'target', 'what', 'suggestion']);
    expect(params.properties.kind?.enum).toEqual([
      'unreasonable_rule',
      'missing_capability',
      'ux_friction',
      'state_bug',
    ]);
    expect(params.properties.target?.maxLength).toBe(80);
    expect(params.properties.what?.maxLength).toBe(280);
    expect(params.properties.suggestion?.maxLength).toBe(180);
  });

  test('resolveResidentDriver, describeResidentDriver, and benchConfig thread debugFeedback', () => {
    const onCfg = resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://127.0.0.1:8000/v1', toolSet: 'ai-native' },
      { AIVILIZATION_LLM_API_KEY: 'k' },
    );
    expect(onCfg.kind === 'agent' ? onCfg.debugFeedback : undefined).toBe(true);
    expect(describeResidentDriver(onCfg)).toMatchObject({
      toolSet: 'ai-native',
      debugFeedback: true,
    });

    const offCfg = resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://127.0.0.1:8000/v1', toolSet: 'ai-native' },
      { AIVILIZATION_LLM_API_KEY: 'k', [RESIDENT_FEEDBACK_ENV]: 'off' },
    );
    expect(offCfg.kind === 'agent' ? offCfg.debugFeedback : undefined).toBe(false);
    expect(describeResidentDriver(offCfg)).toMatchObject({
      toolSet: 'ai-native',
      debugFeedback: false,
    });

    const benchDir = makeTempDir('feedback-bench-');
    writeFileSync(
      join(benchDir, 'run.json'),
      JSON.stringify({ toolSet: 'ai-native', debugFeedback: false }),
    );
    expect(benchConfig({ toolSet: 'ai-native' }, benchDir, {}).debugFeedback).toBe(false);
  });
});

describe('local execution, side-channel enrichment, rate limiting, and memory isolation', () => {
  test('feedback rejected as unknown tool when disabled', async () => {
    const out = await executeResidentAgentTool(
      {
        name: 'feedback',
        arguments: JSON.stringify({ kind: 'ux_friction', what: 'should fail when off' }),
      },
      CONNECTION,
      () => Promise.resolve({ ok: true }),
      { toolSet: AI_NATIVE_TOOL_SET, debugFeedback: false },
    );
    expect(out.ok).toBe(false);
    expect((JSON.parse(out.content) as { error?: string }).error).toBe('unknown-tool:feedback');
  });

  test('validates feedback arguments strictly', async () => {
    const session = createResidentFeedbackSession({ actorId: 'r1' });
    const badKind = await executeResidentAgentTool(
      { name: 'feedback', arguments: JSON.stringify({ kind: 'bogus', what: 'hi' }) },
      CONNECTION,
      () => Promise.resolve({ ok: true }),
      { toolSet: AI_NATIVE_TOOL_SET, debugFeedback: true, feedback: session },
    );
    expect(badKind.ok).toBe(false);
    expect((JSON.parse(badKind.content) as { error?: string }).error).toBe('invalid-feedback-kind');

    const emptyWhat = await executeResidentAgentTool(
      { name: 'feedback', arguments: JSON.stringify({ kind: 'state_bug', what: '   ' }) },
      CONNECTION,
      () => Promise.resolve({ ok: true }),
      { toolSet: AI_NATIVE_TOOL_SET, debugFeedback: true, feedback: session },
    );
    expect(emptyWhat.ok).toBe(false);
    expect((JSON.parse(emptyWhat.content) as { error?: string }).error).toBe(
      'invalid-feedback-what',
    );
  });

  test('zero-error and error wakes enrich recentToolCalls into feedback.jsonl without touching worker or commands', async () => {
    const townRoot = makeTempDir('feedback-town-');
    const meta = extractFeedbackMetaFromContext(
      {
        townId: 'town-alpha',
        simulationTime: 259_200_000,
        clock: { now: 'Day 3 14:20' },
        identity: { id: 'r1', name: '张三' },
        standing: { place: { id: 'market-1', name: '集市' } },
      },
      'r1',
      'turn-42',
    );
    const feedback = createResidentFeedbackSession({
      ...meta,
      townRoot,
      now: () => Date.UTC(2026, 11, 19, 12, 0, 0),
    });

    const invokedCapabilities: string[] = [];
    let step = 0;
    const client: ChatCompletionClient = {
      url: 'http://127.0.0.1:1/v1/chat/completions',
      complete(req) {
        expect(sha256(req.tools)).toBe(sha256(AI_NATIVE_RESIDENT_TOOLS_DEBUG));
        step++;
        if (step === 1) {
          return Promise.resolve({
            model: 'test',
            finishReason: 'tool_calls',
            attempts: 1,
            message: {
              role: 'assistant',
              content: '',
              toolCalls: [
                { id: 'c1', name: 'query', arguments: JSON.stringify({ topic: 'business' }) },
                {
                  id: 'c2',
                  name: 'feedback',
                  arguments: JSON.stringify({
                    kind: 'unreasonable_rule',
                    target: '煮面条成本',
                    what: '原料 8 元但熟面建议零售价只有 6 元，完全倒挂',
                    suggestion: '调整配方用量或原料基价',
                  }),
                },
                {
                  id: 'c3',
                  name: 'trade',
                  arguments: JSON.stringify({ act: 'buy', item: 'flour', quantity: 5 }),
                },
                {
                  id: 'c4',
                  name: 'feedback',
                  arguments: JSON.stringify({
                    kind: 'state_bug',
                    what: '刚卖完货余额显示却不足',
                  }),
                },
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
            toolCalls: [
              { id: 'c5', name: 'wait', arguments: JSON.stringify({ summary: '记完继续' }) },
            ],
          },
        });
      },
    };

    const messages: ChatMessage[] = [
      { role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT_AI_NATIVE_DEBUG },
      { role: 'user', content: 'Day 3 14:20 醒来' },
    ];
    const outcome = await runResidentAgentWake(
      {
        client,
        model: 'test',
        connection: CONNECTION,
        invoke: (req) => {
          invokedCapabilities.push(req.name);
          if (req.name === 'ai.trade') {
            return Promise.resolve({
              ok: false,
              error: 'insufficient-funds',
              message: '余额不足',
            });
          }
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
        debugFeedback: true,
        feedback,
      },
      messages,
    );

    expect(outcome.end).toBe('waiting');
    // Only ai.query, ai.trade, schedule.wait reached Worker; zero ai.feedback calls.
    expect(invokedCapabilities).toEqual(['ai.query', 'ai.trade', 'schedule.wait']);
    // Commands count excludes both local feedback calls.
    expect(outcome.commands).toBe(3);

    const feedbackFile = join(townRoot, RESIDENT_FEEDBACK_FILE);
    expect(existsSync(feedbackFile)).toBe(true);
    const records = readFileSync(feedbackFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as FeedbackRecord);
    expect(records).toHaveLength(2);

    // Zero-error feedback after query(business).
    expect(records[0]).toMatchObject({
      townId: 'town-alpha',
      actorId: 'r1',
      actorName: '张三',
      locationId: 'market-1',
      turnId: 'turn-42',
      simulationTime: 259_200_000,
      dayTime: 'Day 3 14:20',
      recordedAt: '2026-12-19T12:00:00.000Z',
      kind: 'unreasonable_rule',
      target: '煮面条成本',
      recentToolCalls: [{ tool: 'query', actOrTopic: 'business', ok: true }],
    });

    // Hit-a-wall feedback after failed trade(buy); target defaulted to 'general'.
    expect(records[1]).toMatchObject({
      kind: 'state_bug',
      target: 'general',
      recentToolCalls: [
        { tool: 'query', actOrTopic: 'business', ok: true },
        { tool: 'trade', actOrTopic: 'buy', ok: false, error: 'insufficient-funds' },
      ],
    });
  });

  test('enforces max 3 feedback entries per wake gently without failing', async () => {
    const townRoot = makeTempDir('feedback-cap-');
    const session = createResidentFeedbackSession({ actorId: 'r1', townRoot });
    const results = [];
    for (let i = 1; i <= MAX_FEEDBACK_PER_WAKE + 2; i++) {
      const out = await executeResidentAgentTool(
        {
          name: 'feedback',
          arguments: JSON.stringify({
            kind: 'ux_friction',
            target: `t${i}`,
            what: `issue ${i}`,
          }),
        },
        CONNECTION,
        () => Promise.resolve({ ok: true }),
        { toolSet: AI_NATIVE_TOOL_SET, debugFeedback: true, feedback: session },
      );
      results.push({ ok: out.ok, body: JSON.parse(out.content) as Record<string, unknown> });
    }
    expect(results.slice(0, 3).every((r) => r.ok && r.body.recorded === true)).toBe(true);
    expect(
      results
        .slice(3)
        .every((r) => r.ok && r.body.recorded === false && typeof r.body.note === 'string'),
    ).toBe(true);
    const lines = readFileSync(join(townRoot, RESIDENT_FEEDBACK_FILE), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(3);
  });

  test('memoryLog ignores feedback calls in both episodeOf and recentTranscript', () => {
    const wake: ChatMessage[] = [
      { role: 'user', content: 'WAKE: Day 1 08:00' },
      {
        role: 'assistant',
        content: '我去买点吃的',
        toolCalls: [
          {
            id: 'f1',
            name: 'feedback',
            arguments: JSON.stringify({
              kind: 'unreasonable_rule',
              target: 'bread',
              what: '面包太贵了',
            }),
          },
          {
            id: 't1',
            name: 'trade',
            arguments: JSON.stringify({ act: 'buy', item: 'bread', quantity: 1 }),
          },
        ],
      },
      {
        role: 'tool',
        toolCallId: 'f1',
        content: JSON.stringify({ ok: true, recorded: true, message: '已记录，感谢反馈' }),
      },
      {
        role: 'tool',
        toolCallId: 't1',
        content: JSON.stringify({ ok: true, data: { id: 'buy-1' } }),
      },
    ];
    const episode = episodeOf({
      seq: 1,
      turnId: 'turn-1',
      context: { toolSet: 'ai-native', simulationTime: 1000, identity: { id: 'r1' } },
      end: 'waiting',
      handoff: '买了面包',
      wake,
      heldCalls: [],
      tier: 'continuing',
    });
    expect(episode.acts).toEqual(['trade act=buy item=bread quantity=1 → buy-1']);
    expect(JSON.stringify(episode)).not.toContain('feedback');
    expect(JSON.stringify(episode)).not.toContain('面包太贵了');

    const transcript = recentTranscript(wake, 2000, (s) => s.length);
    expect(transcript).toContain('我调用 trade');
    expect(transcript).not.toContain('feedback');
    expect(transcript).not.toContain('已记录，感谢反馈');
  });

  test('resolveTownRootFromDriverDirectory matches only standard driver dirs', () => {
    expect(resolveTownRootFromDriverDirectory('/data/civ/towns/t1/agent/r1')).toBe(
      '/data/civ/towns/t1',
    );
    expect(resolveTownRootFromDriverDirectory('/data/t1/opencode/r2')).toBe('/data/t1');
    expect(resolveTownRootFromDriverDirectory('/tmp/custom-dir/r1')).toBeUndefined();
  });
});

describe('multi-town consensus aggregation and CLI command', () => {
  test('aggregates single-town and multi-town civ directories ranked by uniqueActors descending', () => {
    const civDir = makeTempDir('feedback-civ-');
    const townADir = join(civDir, 'towns', 'town-a');
    const townBDir = join(civDir, 'towns', 'town-b');
    mkdirSync(townADir, { recursive: true });
    mkdirSync(townBDir, { recursive: true });

    const rec = (
      id: string,
      townId: string,
      actorId: string,
      actorName: string,
      kind: FeedbackRecord['kind'],
      target: string,
      what: string,
      extra: Partial<FeedbackRecord> = {},
    ) =>
      JSON.stringify({
        id,
        recordedAt: '2026-12-19T10:00:00.000Z',
        simulationTime: 1000,
        townId,
        actorId,
        actorName,
        kind,
        target,
        what,
        recentToolCalls: [],
        ...extra,
      });

    // 3 distinct residents across 2 towns complain about normalized "trade.buy" (with casing/punct variants).
    // 1 single resident in town-a spams 4 entries on "ux_friction / map-ui".
    writeFileSync(
      join(townADir, RESIDENT_FEEDBACK_FILE),
      [
        rec('1', 'town-a', 'r1', '甲', 'unreasonable_rule', 'Trade.Buy', '买菜价格贵得离谱', {
          suggestion: '下调批发加价',
          recentToolCalls: [{ tool: 'query', actOrTopic: 'market', ok: true }],
        }),
        rec('2', 'town-a', 'r2', '乙', 'unreasonable_rule', '`trade/buy`', '同样觉得进价太贵', {
          recentToolCalls: [
            { tool: 'trade', actOrTopic: 'buy', ok: false, error: 'price-too-high' },
          ],
        }),
        rec('3', 'town-a', 'r9', '丙', 'ux_friction', 'map-ui', '按钮太小 1'),
        rec('4', 'town-a', 'r9', '丙', 'ux_friction', 'map-ui', '按钮太小 2'),
        rec('5', 'town-a', 'r9', '丙', 'ux_friction', 'map-ui', '按钮太小 3'),
        rec('6', 'town-a', 'r9', '丙', 'ux_friction', 'map-ui', '按钮太小 4'),
        'NOT VALID JSON LINE',
      ].join('\n') + '\n',
    );
    writeFileSync(
      join(townBDir, RESIDENT_FEEDBACK_FILE),
      [
        rec('7', 'town-b', 'r1', '丁', 'unreasonable_rule', 'trade.buy', '跨镇也有同样倒挂问题', {
          recentToolCalls: [
            { tool: 'trade', actOrTopic: 'buy', ok: false, error: 'price-too-high' },
          ],
        }),
        rec(
          '8',
          'town-b',
          'r3',
          '戊',
          'missing_capability',
          '合租合同',
          '想和邻居签合租但没有入口',
        ),
      ].join('\n') + '\n',
    );

    expect(normalizeFeedbackTarget(' `Trade / Buy` ')).toBe('trade.buy');
    const report = buildFeedbackReport(civDir);
    expect(report.totalEntries).toBe(8);
    expect(report.malformedLines).toBe(1);
    // town-a:r1 and town-b:r1 are distinct residents.
    expect(report.uniqueActors).toBe(5);
    expect(report.towns).toEqual(['town-a', 'town-b']);
    expect(report.byKind).toEqual({
      unreasonable_rule: 3,
      missing_capability: 1,
      ux_friction: 4,
      state_bug: 0,
    });

    // Ranked by uniqueActors desc: trade.buy (3 residents, 3 hits) MUST outrank map-ui (1 resident, 4 hits).
    expect(report.clusters[0]).toMatchObject({
      kind: 'unreasonable_rule',
      normalizedTarget: 'trade.buy',
      uniqueActors: 3,
      totalCount: 3,
      towns: ['town-a', 'town-b'],
      topErrors: [{ error: 'price-too-high', count: 2 }],
    });
    expect(report.clusters[0]?.samples).toHaveLength(3);
    expect(report.clusters[1]).toMatchObject({
      kind: 'ux_friction',
      normalizedTarget: 'map-ui',
      uniqueActors: 1,
      totalCount: 4,
    });
    expect(report.clusters[2]).toMatchObject({
      kind: 'missing_capability',
      target: '合租合同',
      uniqueActors: 1,
      totalCount: 1,
    });

    const md = renderFeedbackReportMarkdown(report);
    expect(md).toContain('# 居民调试反馈共识报告');
    expect(md).toContain('共识排行榜（按独立居民数降序）');
    expect(md).toContain('3 位居民 / 3 次');
    expect(md).toContain('price-too-high');
    expect(md).toContain('未能解析行数：1');

    // Single-town discovery works too.
    const singleReport = buildFeedbackReport(townBDir);
    expect(singleReport.totalEntries).toBe(2);
    expect(singleReport.towns).toEqual(['town-b']);

    // Registry & help wiring + --out write.
    expect(OPERATOR_HELP).toContain('feedback-report --root DIR');
    const cmd = operatorCommand('feedback-report');
    expect(cmd).toBeDefined();
    if (cmd === undefined) return;
    const outPath = join(civDir, 'feedback-report.md');
    const chunks: string[] = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk: string | Uint8Array) => {
      chunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
      return true;
    };
    try {
      void cmd.run({
        root: civDir,
        roots: [civDir],
        positionals: [],
        values: { root: [civDir], out: outPath } as Parameters<typeof cmd.run>[0]['values'],
      });
    } finally {
      process.stdout.write = origWrite;
    }
    expect(readFileSync(outPath, 'utf8')).toBe(md);
    expect(chunks.join('')).toBe(md);
  });
});
