/**
 * brain-providers-v1: the non-model brains behind the agent's own client. Each reply is a function
 * of the seed and the conversation; a zero-intelligence act is a world-changing capability of the
 * catalog called the way a model would call it; ZI-C never names more money than the cash left;
 * the heuristic eats when hungry.
 */
import { describe, expect, test } from 'vitest';
import type { ChatMessage } from '@aivilization/llm';
import { RESIDENT_COMMANDS } from '../cliCatalog';
import { RESIDENT_AGENT_TOOLS } from '../residentAgentTools';
import { createBrainClient } from './brainClient';

const self = (cash: number, satiety = 90, inventory: Record<string, number> = {}) =>
  JSON.stringify({
    ok: true,
    revision: 3,
    simulationTime: 36_000_000,
    data: {
      agentId: 'r1',
      balance: cash,
      physiology: { energy: 80, satiety, health: 100 },
      inventory,
      job: null,
      locationId: 'county-market',
    },
  });
const opening: ChatMessage[] = [
  { role: 'system', content: 'You are one resident.' },
  {
    role: 'user',
    content:
      'CURRENT AUTHENTICATED CONTEXT\n{"simulationTime":36000000,"nearbyPeople":{"items":[{"id":"r2","name":"甲"}]},"self":{"agentId":"r1","locationId":"county-market"},"inbox":{"items":[{"id":"msg-1","senderId":"r3"}]},"offers":[{"offerId":"offer-9","commodity":"大米","revision":2}]}',
  },
];
const afterObserve = (cash: number, satiety?: number, inventory?: Record<string, number>) => [
  ...opening,
  {
    role: 'assistant' as const,
    content: null,
    toolCalls: [{ id: 'c0', name: 'city_observe', arguments: '{"view":"self"}' }],
  },
  { role: 'tool' as const, toolCallId: 'c0', content: self(cash, satiety, inventory) },
];
const ask = (kind: 'zi-u' | 'zi-c' | 'heuristic-v1', messages: ChatMessage[], seed = 'b1') =>
  createBrainClient({ kind, seed }).complete({
    model: `brain:${kind}`,
    messages,
    tools: RESIDENT_AGENT_TOOLS,
    sessionId: 'conv-1',
  });

const MUTATING_ROUTES = new Set(
  RESIDENT_COMMANDS.filter((command) => command.definition.mutates).map((command) => command.route),
);
const DIRECT = new Set(RESIDENT_AGENT_TOOLS.map((tool) => tool.name));
const MONEY = /(price|amount|wage|budget|principal|capital|rent|fee|currency|payment|deposit)/iu;

describe('brain-providers-v1', () => {
  test('every wake opens with the resident observing their own state', async () => {
    for (const kind of ['zi-u', 'zi-c', 'heuristic-v1'] as const) {
      const reply = await ask(kind, opening);
      expect(reply.message.toolCalls?.[0]).toMatchObject({ name: 'city_observe' });
    }
  });

  test('zero-intelligence acts are catalog acts, deterministic per seed, ZI-C within the cash', async () => {
    const replies = await Promise.all(
      Array.from({ length: 60 }, (_, index) => ask('zi-c', afterObserve(100), `seed-${index}`)),
    );
    const again = await ask('zi-c', afterObserve(100), 'seed-7');
    expect(again.message).toEqual(replies[7]!.message);
    let named = 0;
    for (const reply of replies) {
      const call = reply.message.toolCalls?.[0];
      if (call === undefined) continue;
      const args = JSON.parse(call.arguments) as Record<string, unknown>;
      if (call.name === 'town') expect(MUTATING_ROUTES.has(String(args.command))).toBe(true);
      else expect(DIRECT.has(call.name)).toBe(true);
      const inner = (call.name === 'town' ? args.args : args) as Record<string, unknown>;
      for (const [key, value] of Object.entries(inner ?? {}))
        if (typeof value === 'number' && MONEY.test(key)) {
          named++;
          expect(value, `${call.name} ${key}`).toBeLessThanOrEqual(100);
        }
    }
    expect(named).toBeGreaterThan(0);
  });

  test('the heuristic eats what it holds when hungry', async () => {
    const hungry = await ask('heuristic-v1', afterObserve(500, 20, { 大米: 2 }));
    expect(hungry.message.toolCalls?.[0]).toMatchObject({
      name: 'life_eat',
      arguments: JSON.stringify({ commodityName: '大米', quantity: 1 }),
    });
  });
});
