import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { ChatCompletionClient, ChatMessage } from '@aivilization/llm';
import { episodeOf } from './memory/memoryLog';
import { RESIDENT_AGENT_SYSTEM_PROMPT_DEBUG } from './residentAgentPrompt';
import { RESIDENT_TOOLS_WITH_FEEDBACK } from './residentAgentTools';
import { runResidentAgentWake } from './residentAgentWake';
import {
  createResidentFeedbackSession,
  extractFeedbackMetaFromContext,
  RESIDENT_FEEDBACK_FILE,
  type FeedbackRecord,
} from './residentFeedback';
import type { TownConnection } from './townConnection';

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const CONNECTION: TownConnection = { request: () => Promise.reject(new Error('no town')) };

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

describe('local execution, side-channel enrichment, rate limiting, and memory isolation', () => {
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
  });
});
