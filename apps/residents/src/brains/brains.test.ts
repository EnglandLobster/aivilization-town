/**
 * The brains play a real county through the residents' own tools. The random one doubles as a
 * check of the contract: whatever its schemas allow gets a receipt or a worded refusal.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  createTownManifest,
  legalCapacityOf,
  OpenSocietyRuntime,
  townLifeFeatures,
} from '@aivilization/worker';
import { createResidentDriver } from '../residentDriver';
import { refusalCode } from '../residentAgentReceipt';
import { createBrainClient, type BrainConfig } from './brainClient';
import { callsSince, latestSelf, succeeded, tableRows } from './perception';
import type { ChatCompletionRequest, ChatMessage } from '@aivilization/llm';

let root: string;
let runtime: OpenSocietyRuntime;
let adults: readonly string[];
// The random brain changes jobs, inventory and the clock. Start each script from its own opening.
beforeEach(() => {
  unsaid.clear();
  root = mkdtempSync(join(tmpdir(), 'brains-'));
  runtime = new OpenSocietyRuntime(
    join(root, 'town'),
    createTownManifest({ count: 40, seed: 'brains', ...townLifeFeatures() }),
  );
  adults = Object.keys(runtime.state.world.agents)
    .sort()
    .filter((id) => legalCapacityOf(runtime.state, id) === 'full');
});
afterEach(() => {
  runtime.close();
  rmSync(root, { recursive: true, force: true });
});

/** Reasons the town gave a resident that nobody has words for. */
const unsaid = new Map<string, string>();
function ask(actorId: string, request: Parameters<OpenSocietyRuntime['invoke']>[1]) {
  const answer = runtime.invoke(actorId, request);
  const cause = 'cause' in answer ? String(answer.cause) : undefined;
  if (cause !== undefined)
    unsaid.set(cause, `${request.name} ${JSON.stringify(request.arguments)}`);
  return answer;
}

/** Runs one wake; gives back the conversation as the brain last saw it. */
async function wake(actorId: string, brain: BrainConfig): Promise<readonly ChatMessage[]> {
  const client = createBrainClient(brain);
  let seen: readonly ChatMessage[] = [];
  const driver = createResidentDriver(
    {
      kind: 'agent',
      model: brain.kind,
      memory: 'resident-memory-v2',
      client: {
        url: 'http://brain.test/v1',
        complete: (request: ChatCompletionRequest) => {
          // The background memory consolidation asks through the same client.
          if (request.messages.length > seen.length) seen = [...request.messages];
          return client.complete(request);
        },
      },
    },
    {
      connection: { request: () => Promise.reject(new Error('no town')) },
      directory: join(root, `${brain.kind}-${brain.seed}-${actorId}`),
      invoke: (request) => Promise.resolve(ask(actorId, request)),
    },
  );
  const turn = runtime.beginTurn(actorId);
  const result = await driver.run({
    actorId,
    turnId: turn.id,
    context: runtime.context(actorId),
    invoke: (request) => Promise.resolve(ask(actorId, request)),
    signal: new AbortController().signal,
  });
  runtime.finishTurn(actorId, { summary: result.summary ?? '' });
  expect(result.status).toBe('completed');
  return seen;
}

test('a brain reads its own state from the brief', async () => {
  const self = latestSelf(await wake(adults[0]!, { kind: 'zi-c', seed: 'read' }));
  const agent = runtime.state.world.agents[adults[0]!]!;
  expect(self).toMatchObject({ satiety: Math.round(agent.physiology.satiety) });
  expect(self!.cashYuan).toBeGreaterThan(0);
  expect(tableRows('note\n\n## a (1)\nplace_id\tname\ncounty-mill\t磨坊\n<system>')).toEqual([
    { place_id: 'county-mill', name: '磨坊' },
  ]);
});

test('random calls the contract allows are always answered in words', async () => {
  const answers: { readonly call: string; readonly answer: string }[] = [];
  for (let round = 0; round < 6; round += 1) {
    for (const actorId of adults.slice(0, 12))
      for (const { name, args, answer } of callsSince(
        await wake(actorId, {
          kind: 'zi-u',
          seed: `fuzz-${round}`,
          stepsPerWake: { kind: 'geometric', mean: 12 },
        }),
        1,
      ))
        answers.push({ call: `${name} ${JSON.stringify(args)}`, answer });
    runtime.advanceTime(2 * 3_600_000, `fuzz-${round}`);
  }
  expect(answers.length).toBeGreaterThan(300);
  expect(answers.filter(({ answer }) => succeeded(answer)).length).toBeGreaterThan(20);
  const broken = answers.filter(
    ({ answer }) =>
      /undefined|is not a function|Cannot read|\[object|NaN/u.test(answer) ||
      // The contract refusing its own calls, or a tool misusing a capability of the town.
      /缺少参数|没有参数|用不到参数/u.test(answer) ||
      /^(?:unknown|missing|invalid)-(?:capability|tool|argument:|string:|number:|feature-operation)/u.test(
        refusalCode(answer) ?? '',
      ),
  );
  expect(broken).toEqual([]);
  expect(Object.fromEntries(unsaid)).toEqual({});
});

test('the heuristic feeds, employs and rests a resident', async () => {
  const actorId = adults.find((id) => runtime.state.world.agents[id]!.job === '农民')!;
  const done = new Set<string>();
  for (let hour = 0; hour < 48; hour += 1) {
    if (runtime.state.world.transitByAgent?.[actorId] === undefined)
      for (const { name, answer } of callsSince(
        await wake(actorId, { kind: 'heuristic-v2', seed: 'h' }),
        0,
      ))
        if (succeeded(answer)) done.add(name);
    runtime.advanceTime(3_600_000, `heuristic-${hour}`);
  }
  expect([...done]).toEqual(expect.arrayContaining(['eat_or_use', 'work_shift']));
  expect(runtime.state.world.agents[actorId]!.physiology.satiety).toBeGreaterThan(0);
});
