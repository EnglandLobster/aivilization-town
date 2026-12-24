import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { ChatCompletionClient, ChatMessage } from '@aivilization/llm';
import { episodeOf, recentTranscript } from './memory/memoryLog';
import { RESIDENT_AGENT_SYSTEM_PROMPT_DEBUG } from './residentAgentPrompt';
import { RESIDENT_TOOLS_WITH_FEEDBACK, executeResidentAgentTool } from './residentAgentTools';
import { runResidentAgentWake } from './residentAgentWake';
import { describeResidentDriver, resolveResidentDriver } from './residentDriver';
import {
  createResidentFeedbackSession,
  extractFeedbackMetaFromContext,
  MAX_FEEDBACK_PER_WAKE,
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

  test('resolveResidentDriver and describeResidentDriver thread debugFeedback', () => {
    const onCfg = resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://127.0.0.1:8000/v1' },
      { AIVILIZATION_LLM_API_KEY: 'k' },
    );
    expect(onCfg.kind === 'agent' ? onCfg.debugFeedback : undefined).toBe(true);
    expect(describeResidentDriver(onCfg)).toMatchObject({
      debugFeedback: true,
    });

    const offCfg = resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://127.0.0.1:8000/v1' },
      { AIVILIZATION_LLM_API_KEY: 'k', [RESIDENT_FEEDBACK_ENV]: 'off' },
    );
    expect(offCfg.kind === 'agent' ? offCfg.debugFeedback : undefined).toBe(false);
    expect(describeResidentDriver(offCfg)).toMatchObject({
      debugFeedback: false,
    });
  });
});

describe('local execution, side-channel enrichment, rate limiting, and memory isolation', () => {
  test('submit_feedback rejected as unknown tool when disabled', async () => {
    const out = await executeResidentAgentTool(
      {
        name: 'submit_feedback',
        arguments: JSON.stringify({ kind: 'ux_friction', what: 'should fail when off' }),
      },
      CONNECTION,
      () => Promise.resolve({ ok: true }),
      { debugFeedback: false },
    );
    expect(out.ok).toBe(false);
    expect(out.content).toContain('Error [unknown-tool]:');
  });

  test('validates submit_feedback arguments strictly', async () => {
    const session = createResidentFeedbackSession({ actorId: 'r1' });
    const badKind = await executeResidentAgentTool(
      { name: 'submit_feedback', arguments: JSON.stringify({ kind: 'bogus', what: 'hi' }) },
      CONNECTION,
      () => Promise.resolve({ ok: true }),
      { debugFeedback: true, feedback: session },
    );
    expect(badKind.ok).toBe(false);
    expect(badKind.content).toContain('Error [invalid-argument]:');

    const emptyWhat = await executeResidentAgentTool(
      { name: 'submit_feedback', arguments: JSON.stringify({ kind: 'state_bug', what: '   ' }) },
      CONNECTION,
      () => Promise.resolve({ ok: true }),
      { debugFeedback: true, feedback: session },
    );
    expect(emptyWhat.ok).toBe(false);
    expect(emptyWhat.content).toContain('Error [missing-argument]:');
  });

  test('zero-error and error wakes enrich recentToolCalls into feedback.jsonl without touching worker or commands', async () => {
    const townRoot = makeTempDir('feedback-town-');
    const meta = extractFeedbackMetaFromContext(
      {
        townId: 'town-alpha',
        simulationTime: 259_200_000,
        clock: { now: '第 3 天 14:20' },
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
        expect(sha256(req.tools)).toBe(sha256(RESIDENT_TOOLS_WITH_FEEDBACK));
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
                { id: 'c1', name: 'query_table', arguments: JSON.stringify({ topic: 'business' }) },
                {
                  id: 'c2',
                  name: 'submit_feedback',
                  arguments: JSON.stringify({
                    kind: 'unreasonable_rule',
                    target: '煮面条成本',
                    what: '原料 8 元但熟面建议零售价只有 6 元，完全倒挂',
                    suggestion: '调整配方用量或原料基价',
                  }),
                },
                {
                  id: 'c3',
                  name: 'market_buy',
                  arguments: JSON.stringify({ item_or_offer_id: 'flour', quantity: 5 }),
                },
                {
                  id: 'c4',
                  name: 'submit_feedback',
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
              { id: 'c5', name: 'wait_until', arguments: JSON.stringify({ summary: '记完继续' }) },
            ],
          },
        });
      },
    };

    const messages: ChatMessage[] = [
      { role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT_DEBUG },
      { role: 'user', content: '第 3 天 14:20 醒来' },
    ];
    const outcome = await runResidentAgentWake(
      {
        client,
        model: 'test',
        connection: CONNECTION,
        invoke: (req) => {
          invokedCapabilities.push(req.name);
          if (req.name === 'market_buy') {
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
        limits: () => ({ compactTokens: 100_000, hardLimitTokens: 120_000 }),
        debugFeedback: true,
        feedback,
      },
      messages,
    );

    expect(outcome.end).toBe('waiting');
    // The feedback calls never reach the town.
    expect(invokedCapabilities).toEqual(['query_table', 'market_buy', 'wait_until']);
    // Commands count excludes both local feedback calls.
    expect(outcome.commands).toBe(3);

    const feedbackFile = join(townRoot, RESIDENT_FEEDBACK_FILE);
    expect(existsSync(feedbackFile)).toBe(true);
    const records = readFileSync(feedbackFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as FeedbackRecord);
    expect(records).toHaveLength(2);

    // Zero-error feedback after query_table(business).
    expect(records[0]).toMatchObject({
      townId: 'town-alpha',
      actorId: 'r1',
      actorName: '张三',
      locationId: 'market-1',
      turnId: 'turn-42',
      simulationTime: 259_200_000,
      dayTime: '第 3 天 14:20',
      recordedAt: '2026-12-19T12:00:00.000Z',
      kind: 'unreasonable_rule',
      target: '煮面条成本',
      recentToolCalls: [{ tool: 'query_table', actOrTopic: 'business', ok: true }],
    });

    // Hit-a-wall feedback after failed market_buy; target defaulted to 'general'.
    expect(records[1]).toMatchObject({
      kind: 'state_bug',
      target: 'general',
      recentToolCalls: [
        { tool: 'query_table', actOrTopic: 'business', ok: true },
        { tool: 'market_buy', ok: false, error: 'insufficient-funds' },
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
          name: 'submit_feedback',
          arguments: JSON.stringify({
            kind: 'ux_friction',
            target: `t${i}`,
            what: `issue ${i}`,
          }),
        },
        CONNECTION,
        () => Promise.resolve({ ok: true }),
        { debugFeedback: true, feedback: session },
      );
      results.push({ ok: out.ok, content: out.content });
    }
    expect(results.slice(0, 3).every((r) => r.ok && r.content.includes('反馈记下了'))).toBe(true);
    expect(results.slice(3).every((r) => r.ok && r.content.includes('没有再记'))).toBe(true);
    const lines = readFileSync(join(townRoot, RESIDENT_FEEDBACK_FILE), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(3);
  });

  test('memoryLog ignores submit_feedback calls in both episodeOf and recentTranscript', () => {
    const wake: ChatMessage[] = [
      { role: 'user', content: 'WAKE: 第 1 天 08:00' },
      {
        role: 'assistant',
        content: '我去买点吃的',
        toolCalls: [
          {
            id: 'f1',
            name: 'submit_feedback',
            arguments: JSON.stringify({
              kind: 'unreasonable_rule',
              target: 'bread',
              what: '面包太贵了',
            }),
          },
          {
            id: 't1',
            name: 'market_buy',
            arguments: JSON.stringify({ item_or_offer_id: 'bread', quantity: 1 }),
          },
        ],
      },
      {
        role: 'tool',
        toolCallId: 'f1',
        content: '已记录反馈；可继续当前计划或调用 wait_until。',
      },
      {
        role: 'tool',
        toolCallId: 't1',
        content: '已购得 bread ×1（buy-1）。',
      },
    ];
    const episode = episodeOf({
      seq: 1,
      turnId: 'turn-1',
      context: { simulationTime: 1000, identity: { id: 'r1' } },
      end: 'waiting',
      handoff: '买了面包',
      wake,
      heldCalls: [],
      tier: 'continuing',
    });
    expect(episode.acts).toEqual([
      '已购得 bread ×1（buy-1）。〔market_buy item_or_offer_id=bread quantity=1〕',
    ]);
    expect(JSON.stringify(episode)).not.toContain('submit_feedback');
    expect(JSON.stringify(episode)).not.toContain('面包太贵了');

    const transcript = recentTranscript(wake, 2000, (s) => s.length);
    expect(transcript).toContain('我调用 market_buy');
    expect(transcript).not.toContain('submit_feedback');
    expect(transcript).not.toContain('已记录反馈');
  });

  test('resolveTownRootFromDriverDirectory matches only standard driver dirs', () => {
    expect(resolveTownRootFromDriverDirectory('/data/civ/towns/t1/agent/r1')).toBe(
      '/data/civ/towns/t1',
    );
    expect(resolveTownRootFromDriverDirectory('/data/t1/opencode/r2')).toBeUndefined();
    expect(resolveTownRootFromDriverDirectory('/tmp/custom-dir/r1')).toBeUndefined();
  });
});
