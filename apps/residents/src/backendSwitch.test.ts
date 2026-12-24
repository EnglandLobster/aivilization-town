/**
 * A resident whose conversation grew on a backend with a large window waits there while it is limited.
 * When it has no quota left they are moved, in the middle of a wake or before one, to a backend that
 * keeps shorter ones: the conversation is folded to that one's size and the same request asked
 * again. What was done stays done, once, and is remembered.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createChatCompletionClient, type ChatMessage } from '@aivilization/llm';
import { OpenSocietyRuntime } from '@aivilization/worker';
import { BACKENDS_FILE, openBackends } from './backends';
import { foundingManifest } from './operator/founding';
import { createResidentAgentDriver, loadResidentConversation } from './residentAgent';
import { estimateRequestTokens } from './softCompaction';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const undo of cleanup.splice(0).reverse()) undo();
});
type Wire = { messages: { role: string; content: string | null }[]; tools: object };

test('a long conversation is folded to the size of the backend it goes to, and comes back', async () => {
  const root = mkdtempSync(join(tmpdir(), 'backend-switch-'));
  const town = new OpenSocietyRuntime(join(root, 'town'), foundingManifest({ count: '40' }));
  cleanup.push(
    () => rmSync(root, { recursive: true, force: true }),
    () => town.close(),
  );
  const me = town.manifest.residents[0]!.id;
  let at = 1_000_000;
  let cloudSays: string | undefined;
  let waited = 0;
  const asked: { name: string; size: number; text: string }[] = [];
  /** What the model says next, whichever machine it runs on. */
  let says: { name: string; args: object }[] = [];
  const limits = { cloud: [60_000, 80_000], own: [15_000, 20_000] } as const;
  const open = () =>
    openBackends({
      root,
      plans: (['cloud', 'own'] as const).map((name) => ({
        name,
        concurrency: 1,
        share: name === 'cloud' ? 9 : 1,
        servedModel: 'm',
        configure: (fetch) => ({
          kind: 'agent' as const,
          model: 'm',
          memory: 'resident-memory-v2' as const,
          softCompactTokens: 0,
          tailTokens: 2_000,
          compactTokens: limits[name][0],
          hardLimitTokens: limits[name][1],
          client: createChatCompletionClient({ endpoint: `http://${name}.test/v1`, fetch: fetch! }),
        }),
      })),
      drain: () => {},
      stop: () => {},
      now: () => at,
      sleep: (ms) => {
        waited += ms;
        at += ms;
        cloudSays = undefined;
        return Promise.resolve();
      },
      fetch: (url, init) => {
        const name = new URL(url as string).hostname.replace('.test', '');
        const { messages, tools } = JSON.parse(init!.body as string) as Wire;
        const size = estimateRequestTokens(messages as ChatMessage[], tools);
        if (name === 'cloud' && cloudSays !== undefined)
          return Promise.resolve(new Response(cloudSays, { status: 429 }));
        asked.push({ name, size, text: JSON.stringify(messages) });
        const { name: tool, args } = says.shift()!;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              model: 'm',
              choices: [
                {
                  finish_reason: 'tool_calls',
                  message: {
                    content: null,
                    tool_calls: [
                      {
                        id: `c${asked.length}`,
                        function: { name: tool, arguments: JSON.stringify(args) },
                      },
                    ],
                  },
                },
              ],
              usage: { prompt_tokens: size, completion_tokens: 10 },
            }),
          ),
        );
      },
    });
  let pool = open();
  pool.settle([me]);
  expect(pool.of(me).name).toBe('cloud');
  const directory = join(root, 'agent', me);
  const done: string[] = [];
  let afterStep: (() => void) | undefined;
  const wake = async (steps: typeof says) => {
    says = [...steps];
    const { id: turnId } = town.beginTurn(me);
    const { client, limitsNow, ...config } = pool.configOf(me);
    const result = await createResidentAgentDriver({
      ...config,
      client,
      ...(limitsNow === undefined ? {} : { limitsNow }),
      directory,
      debugFeedback: false,
      connection: { endpoint: 'http://127.0.0.1:9', token: 'none' },
      invoke: (request) => {
        const answer = town.invoke(me, request);
        done.push(request.name);
        afterStep?.();
        return Promise.resolve(answer);
      },
    }).run({
      actorId: me,
      turnId,
      context: town.context(me) as Record<string, unknown>,
      signal: new AbortController().signal,
      invoke: () => Promise.reject(new Error('unused')),
    });
    town.finishTurn(me, { summary: result.summary });
    expect(result.status).toBe('completed');
    expect(says).toEqual([]);
  };
  const look = { name: 'query_table', args: { topic: 'market' } };
  const bye = (summary: string) => ({
    name: 'wait_until',
    args: { summary, until_time: '1 小时后' },
  });
  const size = () => loadResidentConversation(directory)?.sizeTokens ?? 0;

  for (let i = 0; size() < 22_000; i++) {
    expect(i).toBeLessThan(12);
    await wake([look, { name: 'query_table', args: { topic: 'places' } }, bye(`留话${i}`)]);
  }
  expect(asked.every(({ name }) => name === 'cloud')).toBe(true);

  // Limited after the first act of a wake: the same request again, there, and nothing folded.
  const grown = size();
  done.length = 0;
  afterStep = () => {
    cloudSays = 'Requests rate limit exceeded';
    afterStep = undefined;
  };
  await wake([look, bye('等了一会儿')]);
  expect([waited, asked.at(-1)!.name]).toEqual([60_000, 'cloud']);
  expect(done).toEqual(['query_table', 'wait_until']);
  expect(size()).toBeGreaterThan(grown);

  // No quota left after the first act of a wake.
  await wake([bye('要记住的话')]);
  const spent = 'Your token-plan quota has been exhausted.';
  const before = asked.length;
  done.length = 0;
  afterStep = () => (cloudSays = spent);
  await wake([{ name: 'query_table', args: { topic: 'jobs' } }, look, bye('换了地方')]);
  const moved = asked.slice(before);
  expect(moved.map(({ name }) => name)).toEqual(['cloud', 'own', 'own']);
  expect(done).toEqual(['query_table', 'query_table', 'wait_until']);
  expect(moved[0]!.size).toBeGreaterThan(20_000);
  expect(moved[1]!.size).toBeLessThan(20_000);
  // What was last said, and this wake's own act with its answer, went along.
  expect(moved[1]!.text).toContain('要记住的话');
  expect(moved[1]!.text).toMatch(/topic[\\"]+:[\\"]+jobs/u);
  expect(size()).toBeLessThan(15_000);

  // Released, they are home again, where the conversation goes on.
  afterStep = undefined;
  cloudSays = undefined;
  const file = join(root, BACKENDS_FILE);
  const kept = JSON.parse(readFileSync(file, 'utf8')) as {
    backends: Record<string, { stopped?: object }>;
  };
  delete kept.backends.cloud!.stopped;
  writeFileSync(file, JSON.stringify(kept));
  pool = open();
  pool.settle([me]);
  for (let i = 0; size() < 22_000; i++) {
    expect(i).toBeLessThan(12);
    await wake([look, { name: 'query_table', args: { topic: 'places' } }, bye(`又回来${i}`)]);
    expect(asked.at(-1)!.name).toBe('cloud');
  }

  // Gone before a wake: it begins elsewhere, folded before the first request.
  await wake([bye('走之前的话')]);
  cloudSays = spent;
  await pool.backends[0]!.config.client.complete({
    model: 'm',
    messages: [{ role: 'user', content: 'x' }],
    tools: [],
  }).catch(() => undefined);
  const start = asked.length;
  await wake([look, bye('在这边')]);
  expect(asked.slice(start).map(({ name }) => name)).toEqual(['own', 'own']);
  expect(asked[start]!.size).toBeLessThan(15_000);
  expect(asked[start]!.text).toContain('走之前的话');
}, 60_000);
