/**
 * resident-harness-v2 driver moats on synthetic contexts: person cards are shown once per
 * conversation while unchanged and again after a reopen (the page lives in the notebook, not the
 * conversation); a closing conversation first gets one notebook-only step; a reply wake says so and
 * may end in silence.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import type {
  ChatAssistantMessage,
  ChatCompletionClient,
  ChatCompletionResult,
  ChatMessage,
} from '@aivilization/llm';
import { createResidentAgentDriver } from './residentAgent';
import { NOTEBOOK_ONLY_STEP } from './residentAgentWake';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const standing = {
  version: 'resident-standing-v1',
  name: '李四',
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
};
const card = (page: string) => ({
  id: 'r2',
  name: '王二',
  why: ['here'],
  page: { key: 'person-r2', text: page, truncated: false, revision: 1, updatedAt: 0 },
  facts: [{ at: 'Day 1 · 10:00', kind: 'message', fact: 'r2 said to you: 周三还钱' }],
});
const context = (extra: Record<string, unknown> = {}) => ({
  identity: { id: 'r1', displayName: '李四', background: '', provenance: 'initial-background' },
  wakeReason: 'free-activity',
  simulationTime: 1_000,
  revision: 1,
  budget: { maxCallsPerTurn: 40, usedCalls: 0 },
  memories: { items: [], total: 0 },
  standing,
  personCards: [card('赊了我 5 元')],
  ...extra,
});
type Step = ChatAssistantMessage | (() => ChatCompletionResult);
function provider(steps: Step[]) {
  const requests: ChatMessage[][] = [];
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: (request) => {
      requests.push(structuredClone([...request.messages]));
      const step = steps.shift();
      if (step === undefined) throw new Error('script exhausted');
      if (typeof step === 'function') return Promise.resolve(step());
      return Promise.resolve({
        model: 'm',
        message: step,
        finishReason: step.toolCalls ? 'tool_calls' : 'stop',
        usage: { promptTokens: 100, cachedPromptTokens: 0, completionTokens: 10 },
        attempts: 1,
      });
    },
  };
  return { client, requests };
}
const say = (content: string | null, toolCalls?: ChatAssistantMessage['toolCalls']) =>
  ({ role: 'assistant', content, ...(toolCalls ? { toolCalls } : {}) }) as ChatAssistantMessage;
const big = (content: string) => () => ({
  model: 'm',
  message: say(content),
  finishReason: 'stop',
  usage: { promptTokens: 5_000, cachedPromptTokens: 0, completionTokens: 10 },
  attempts: 1,
});

function driver(steps: Step[], slimSameDay = false) {
  const dir = mkdtempSync(join(tmpdir(), 'harness-driver-'));
  dirs.push(dir);
  const p = provider(steps);
  const runs: OpenToolRequest[] = [];
  let turn = 0;
  const run = (ctx: Record<string, unknown>) =>
    createResidentAgentDriver({
      connection: { endpoint: 'http://127.0.0.1:1', token: 't' },
      client: p.client,
      model: 'm',
      directory: dir,
      townReference: false,
      compactTokens: 1_000,
      ...(slimSameDay ? { slimSameDay: true } : {}),
      invoke: (request) => {
        runs.push(request);
        return Promise.resolve({ ok: true, data: {}, revision: 1, simulationTime: 1 });
      },
    }).run({
      actorId: 'r1',
      turnId: `turn-${++turn}`,
      context: ctx,
      signal: new AbortController().signal,
      invoke: () => Promise.reject(new Error('unused')),
    });
  return { run, requests: p.requests, runs };
}
const text = (message: ChatMessage | undefined) => String(message?.content ?? '');

test('a card is shown once while unchanged, again when it changes, and again after a reopen', async () => {
  const d = driver([say('一'), say('二'), big('三'), say('不写'), say('交接'), say('四')]);
  await d.run(context());
  await d.run(context());
  await d.run(context({ personCards: [card('赊了我 5 元，已还 2 元')] }));
  await d.run(context());
  const [opening, second, third, , , reopened] = d.requests;
  expect(text(opening![1])).toContain('PEOPLE IN THIS WAKE');
  expect(text(opening![1])).toContain('你写的页（person-r2，第 1 版）：赊了我 5 元');
  expect(text(second!.at(-1))).not.toContain('赊了我');
  expect(text(second!.at(-1))).toContain('1 more people involved');
  expect(text(third!.at(-1))).toContain('已还 2 元');
  // After the reopen the new conversation shows the page again: nothing is lost across it.
  expect(reopened).toHaveLength(2);
  expect(text(reopened![1])).toContain('赊了我 5 元');
});

test('before a conversation closes, one step runs only notebook writes', async () => {
  const update = {
    id: 'n1',
    name: 'cognition_update',
    arguments: JSON.stringify({
      key: 'person-r2',
      kind: 'note',
      statement: '王二守信用',
      evidenceIds: [],
    }),
  };
  const move = { id: 'n2', name: 'travel_go', arguments: '{"targetLocationId":"x"}' };
  const d = driver([big('很长了'), say(null, [update, move]), say('交接')]);
  const result = await d.run(context());
  expect(result.status).toBe('completed');
  const [, notebook, handoff] = d.requests;
  expect(text(notebook!.at(-1))).toBe(NOTEBOOK_ONLY_STEP);
  // Only the notebook write reached the town; the move was answered as not run.
  expect(d.runs.map((r) => r.name)).toEqual(['cognition.update']);
  expect(
    handoff!.some((m) => m.role === 'tool' && m.content.includes('not-run-notebook-only')),
  ).toBe(true);
  expect(text(handoff!.at(-1))).toContain('CONVERSATION FULL');
});

test('a reply wake says who spoke and the step limit; ending in silence is a completed wake', async () => {
  const d = driver([say('先这样'), say('')]);
  await d.run(context());
  const result = await d.run(
    context({
      wakeReason: 'interrupt:in-person:speaker:r2:spk-1',
      replyWake: { speakerId: 'r2', maxSteps: 3 },
      budget: { maxCallsPerTurn: 3, usedCalls: 0 },
    }),
  );
  expect(result.status).toBe('completed');
  const message = text(d.requests[1]!.at(-1));
  expect(message).toContain('REPLY WAKE: r2 spoke to you face to face');
  expect(message).toContain('at most 3 steps');
  expect(message).toContain('Not answering is allowed');
  expect(d.runs).toHaveLength(0);
});

test('small-model mode: a later wake the same day leads with the compact status; a change or a new day gives it whole', async () => {
  const bank = {
    kind: 'bank-officer',
    title: '商业银行甲行长',
    powers: ['存贷利率'],
    entries: ['banking'],
    subjectId: 'bank-a',
    since: 0,
    sinceDay: 1,
  };
  const officer = { ...standing, roles: [bank], rolesTotal: 1 };
  const company = { version: 'social-need-v1', company: 42, lastCompanyAt: 0, windowHours: 72 };
  const at = (simulationTime: number, extra: Record<string, unknown> = {}) =>
    context({ simulationTime, standing: officer, self: { social: company }, ...extra });
  const t = driver([say('一'), say('二'), say('三'), say('四')], true);
  await t.run(at(9 * 3_600_000));
  await t.run(at(10 * 3_600_000));
  const sameDay = text(t.requests[1]!.at(-1));
  expect(sameDay).toContain('工作、家人与职权：与今天早些时候本对话里写的相同（未变）');
  expect(sameDay).toContain('与人来往：上次 simulationTime 0（约 10 小时前）；陪伴 42/100');
  expect(sameDay).not.toContain('你是商业银行甲行长');
  // A role change that day: the full status, and the change as its own line.
  await t.run(at(11 * 3_600_000, { standing: { ...officer, roles: [], rolesTotal: 0 } }));
  expect(text(t.requests[2]!.at(-1))).toContain('职权：普通居民');
  // The next day: the full status again.
  await t.run(at(30 * 3_600_000, { standing: { ...officer, roles: [], rolesTotal: 0 } }));
  expect(text(t.requests[3]!.at(-1))).not.toContain('与今天早些时候');
  // Off (the default): every wake carries the full status.
  const plain = driver([say('一'), say('二')]);
  await plain.run(at(9 * 3_600_000));
  await plain.run(at(10 * 3_600_000));
  expect(text(plain.requests[1]!.at(-1))).toContain('你是商业银行甲行长');
});
