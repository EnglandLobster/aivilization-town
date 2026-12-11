/**
 * resident-harness-v2 moat tests, on a real metro-v4 town (the W4 soak's shape) behind the real
 * resident server.
 *
 * Evidence they guard (W4 metro soak, conversation.json of mtv4-r00131 and mtv4-r00133): both
 * commercial-bank presidents opened with a ~50,000-character message whose `self` said
 * `"job": null`, `resourcePrincipalsWith: "principals_list"` and `energy: 92.00000000000045`; they
 * never learnt they ran a bank. What a resident needs to be themselves must be stated in full on
 * every wake, also after the conversation reopens, while the system prompt and the tools stay
 * byte-identical for every resident and no sent message is ever rewritten.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type {
  ChatAssistantMessage,
  ChatCompletionClient,
  ChatCompletionRequest,
  ChatCompletionResult,
  ChatMessage,
} from '@aivilization/llm';
import {
  createTownManifest,
  OpenSocietyRuntime,
  residentRoles,
  type RoleKind,
} from '@aivilization/worker';
import { loadResidentCredentials } from './credentials';
import { createResidentAgentDriver } from './residentAgent';
import { executeResidentAgentTool } from './residentAgentTools';
import { startResidentServer } from './server';
import type { TownConnection } from './townConnection';

type Sent = { readonly messages: ChatMessage[]; readonly tools: unknown };
type Step = ChatAssistantMessage | ((request: ChatCompletionRequest) => ChatCompletionResult);
const say = (content: string): ChatAssistantMessage => ({ role: 'assistant', content });
/** A reply that reports a large conversation, so the wake ends past the compaction threshold. */
const large =
  (content: string): Step =>
  () => ({
    model: 'fixture-model',
    message: say(content),
    finishReason: 'stop',
    usage: { promptTokens: 5_000, cachedPromptTokens: 0, completionTokens: 10 },
    attempts: 1,
  });
function scripted(steps: Step[]) {
  const requests: Sent[] = [];
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: (request) => {
      requests.push({ messages: structuredClone([...request.messages]), tools: request.tools });
      const step = steps.shift();
      if (step === undefined) throw new Error('script exhausted');
      if (typeof step === 'function') return Promise.resolve(step(request));
      return Promise.resolve({
        model: 'fixture-model',
        message: step,
        finishReason: 'stop',
        usage: { promptTokens: 100, cachedPromptTokens: 60, completionTokens: 10 },
        attempts: 1,
      });
    },
  };
  return { client, requests };
}

let root = '';
let runtime: OpenSocietyRuntime;
let credentials: ReturnType<typeof loadResidentCredentials>;
let server: Awaited<ReturnType<typeof startResidentServer>>;
const holders = new Map<RoleKind | 'ordinary', string>();

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'resident-harness-'));
  const manifest = createTownManifest({ profile: 'metro-v4', count: 500 });
  runtime = new OpenSocietyRuntime(root, manifest);
  const ids = manifest.residents.map((resident) => resident.id);
  for (const id of ids) {
    const kinds = residentRoles(runtime.state, manifest, id).map((role) => role.kind);
    if (kinds.length === 0 && !holders.has('ordinary')) holders.set('ordinary', id);
    for (const kind of kinds) if (!holders.has(kind)) holders.set(kind, id);
  }
  credentials = loadResidentCredentials(root, ids);
  server = await startResidentServer(runtime, credentials);
});
afterAll(async () => {
  await server.close();
  runtime.close();
  rmSync(root, { recursive: true, force: true });
});

const connectionOf = (actorId: string): TownConnection => ({
  endpoint: server.url,
  token: credentials.residents[actorId]!,
});
async function wake(actorId: string, client: ChatCompletionClient) {
  const turn = runtime.beginTurn(actorId);
  const result = await createResidentAgentDriver({
    connection: connectionOf(actorId),
    client,
    model: 'fixture-model',
    directory: join(root, 'agent', actorId),
    compactTokens: 1_000,
  }).run({
    actorId,
    turnId: turn.id,
    context: runtime.context(actorId),
    signal: AbortSignal.timeout(20_000),
    invoke: () => Promise.reject(new Error('unused')),
  });
  runtime.finishTurn(actorId, result);
  expect(runtime.advanceTime(600_000, `after-${turn.id}`).ok).toBe(true);
}
const text = (message: ChatMessage | undefined) => String(message?.content ?? '');

describe('the amnesia test: a role holder knows their role on the Nth wake, after a reopen', () => {
  const cases: readonly [RoleKind | 'ordinary', RegExp, RegExp][] = [
    [
      'bank-officer',
      /你是商业银行.行长（第 1 天起）。你管：存贷利率、放贷审批、准备金与流动性。/u,
      /入口：town banking/u,
    ],
    [
      'district-office',
      /你是区公所公职（district-[a-z-]+）。你管：区预算、区公务。/u,
      /入口：town civic/u,
    ],
    [
      'employer',
      /你是.+的所有人（.+，雇员 \d+ 人）（第 1 天起）。你管：招聘与解雇/u,
      /入口：town business/u,
    ],
    ['ordinary', /职权：普通居民，没有额外职权（town mine 可查）/u, /工作：/u],
  ];
  const firstRequests: Sent[] = [];
  for (const [kind, role, entry] of cases)
    test(kind, async () => {
      const actorId = holders.get(kind);
      expect(actorId, kind).toBeDefined();
      const provider = scripted([
        say('醒了，看看。'),
        say('照常。'),
        large('照常，但对话很长了。'),
        say('本子不用再写。'),
        say('交接：一切照常。'),
        say('新的对话，照常。'),
        say('又醒了，照常。'),
      ]);
      for (let n = 0; n < 5; n++) await wake(actorId!, provider.client);
      const [opening, second, third, , , reopened, after] = provider.requests;
      firstRequests.push(opening!);
      // The opening: the brief and the full header after the shared prefix; no operation list.
      const first = text(opening!.messages[1]);
      expect(first).toMatch(role);
      expect(first).toMatch(entry);
      expect(first).toContain('WHO YOU ARE (from the town');
      expect(first).not.toContain('"features"');
      expect(first).not.toContain('town feature');
      // No binary floating-point residue in what is about the resident (92.00000000000045).
      expect(first.slice(first.indexOf('WHO YOU ARE'))).not.toMatch(/\d\.\d{9,}/u);
      // The resident's own part (after the shared reference): it was ~33,700 characters.
      expect(first.slice(first.indexOf('WHO YOU ARE')).length).toBeLessThan(12_000);
      // Every later wake of the conversation repeats the header in full, with nothing changed.
      for (const sent of [second!, third!]) {
        const message = text(sent.messages.at(-1));
        expect(message).toContain('(1) WHO YOU ARE NOW:');
        expect(message).toMatch(role);
        expect(message).toMatch(entry);
      }
      // The reopened conversation opens again from the facts; and its next wake still says so.
      expect(reopened!.messages).toHaveLength(2);
      expect(text(reopened!.messages[1])).toMatch(role);
      const nth = text(after!.messages.at(-1));
      expect(nth).toContain('(1) WHO YOU ARE NOW:');
      expect(nth).toMatch(role);
      expect(nth).toMatch(entry);
      // No sent message is rewritten: each request of a conversation extends the one before.
      for (const [before, now] of [
        [opening!, second!],
        [second!, third!],
        [reopened!, after!],
      ] as const)
        expect(JSON.stringify(now.messages.slice(0, before.messages.length))).toBe(
          JSON.stringify(before.messages),
        );
    });

  test('the cache invariant: system prompt and tools byte-identical for every role', () => {
    expect(firstRequests).toHaveLength(cases.length);
    const [base, ...rest] = firstRequests;
    for (const sent of rest) {
      expect(JSON.stringify(sent.messages[0])).toBe(JSON.stringify(base!.messages[0]));
      expect(JSON.stringify(sent.tools)).toBe(JSON.stringify(base!.tools));
    }
    // The town reference leads the first user message, the same for everyone of the town.
    const reference = (sent: Sent) => text(sent.messages[1]).split('WHO YOU ARE')[0];
    for (const sent of rest) expect(reference(sent)).toBe(reference(base!));
    expect(reference(base!)).toContain('MECHANISMS');
    expect(reference(base!)).toContain('banking — 商业银行');
  });
});

describe('one tool entry: town mine, bare names, refusals that name the holder', () => {
  const run = (actorId: string, args: Record<string, unknown>) =>
    executeResidentAgentTool(
      { name: 'town', arguments: JSON.stringify(args) },
      connectionOf(actorId),
    );
  test('town mine answers each resident with their own roles and operations', async () => {
    const president = holders.get('bank-officer')!;
    runtime.beginTurn(president);
    const mine = JSON.parse((await run(president, { command: 'mine' })).content) as {
      ok: boolean;
      data: { roles: { kind: string; entries: string[]; operations: string[] }[] };
    };
    runtime.finishTurn(president, { summary: '' });
    expect(mine.ok).toBe(true);
    expect(mine.data.roles[0]).toMatchObject({ kind: 'bank-officer', entries: ['banking'] });
    expect(mine.data.roles[0]!.operations).toContain('banking bank.rates.post');
    const ordinary = holders.get('ordinary')!;
    runtime.beginTurn(ordinary);
    const none = JSON.parse((await run(ordinary, { command: 'mine' })).content) as {
      data: { roles: unknown[] };
    };
    expect(none.data.roles).toEqual([]);
    // Bare names of this town's operations run; a refusal for a missing role names who has it.
    const map = await run(ordinary, { command: 'district.map', args: {} });
    expect(map.ok).toBe(true);
    const refused = JSON.parse(
      (
        await run(ordinary, {
          command: 'bank.loan.offer',
          args: {
            bankId: 'mtv4-bank-a',
            borrowerId: ordinary,
            principalCents: 100,
            rateBps: 100,
            termDays: 10,
          },
        })
      ).content,
    ) as { ok: boolean; data: { requires: string; holders: { id: string; title: string }[] } };
    runtime.finishTurn(ordinary, { summary: '' });
    expect(refused.ok).toBe(false);
    expect(refused.data.requires).toBe('商业银行行长或高管');
    expect(refused.data.holders).toEqual([expect.objectContaining({ title: '商业银行甲行长' })]);
    // The group lists every banking operation of this town, gated ones marked.
    const group = await run(ordinary, { command: 'banking' });
    expect(group.content).toContain('bank.rates.post — As a bank officer');
    expect(group.content).toContain('[需要：商业银行行长或高管]');
  });
});
