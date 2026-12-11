/**
 * Regression (W2a county soak §6.4): the native agent's `town` tool answered `town feature <op>`
 * with "no area or group named 'feature'", so no enabled mechanism was ever reachable. The tree now
 * asks the town for its enabled operations and runs them through `feature.invoke`; the static tree,
 * the tools array and the v0 town's answers are unchanged.
 */
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import { describe, expect, test } from 'vitest';
import { executeResidentAgentTool, RESIDENT_AGENT_TOOLS } from './residentAgentTools';
import { FEATURE_GROUPS } from '@aivilization/worker';
import { TOWN_TREE } from './townCommandTree';
import type { TownConnection } from './townConnection';

const connection: TownConnection = { endpoint: 'http://127.0.0.1:1', token: 'test' };

function county(): {
  calls: OpenToolRequest[];
  invoke: (request: OpenToolRequest) => Promise<unknown>;
} {
  const calls: OpenToolRequest[] = [];
  return {
    calls,
    invoke: (request) => {
      calls.push(request);
      if (request.arguments['operation'] === 'list')
        return Promise.resolve({
          ok: true,
          data: {
            operations: [
              {
                name: 'skill.practice',
                description: 'Record practice hours.',
                payload: '{"hours": number}',
              },
              { name: 'venue.open', description: 'Open a venue.', payload: '{"premisesId": text}' },
            ],
          },
        });
      return Promise.resolve({ ok: true, data: { done: request.arguments['operation'] } });
    },
  };
}

const run = (
  args: Record<string, unknown>,
  invoke: (request: OpenToolRequest) => Promise<unknown>,
  name = 'town',
) => executeResidentAgentTool({ name, arguments: JSON.stringify(args) }, connection, invoke);

describe('town feature', () => {
  test('lists, explains and runs the operations a town enabled', async () => {
    const town = county();
    const listing = await run({ command: 'feature skill.practice --help' }, town.invoke);
    expect(listing.ok).toBe(true);
    expect(listing.content).toContain('skill.practice');
    const usage = await run({ command: 'town feature skill.practice' }, town.invoke);
    expect(usage.content).toContain('"hours": number');
    const ran = await run({ command: 'feature skill.practice', args: { hours: 2 } }, town.invoke);
    expect(ran.ok).toBe(true);
    expect(ran.capability).toBe('feature.invoke');
    expect(town.calls.at(-1)).toMatchObject({
      name: 'feature.invoke',
      arguments: { operation: 'skill.practice', payload: '{"hours":2}' },
    });
    // The entry's own function name works too.
    const direct = await run(
      { operation: 'venue.open', payload: { premisesId: 'p-1' } },
      town.invoke,
      'feature_invoke',
    );
    expect(direct.ok).toBe(true);
    expect(town.calls.at(-1)?.arguments).toEqual({
      operation: 'venue.open',
      payload: '{"premisesId":"p-1"}',
    });
  });

  test('a town with no mechanism says so; the static tree and tools never change', async () => {
    const none = (request: OpenToolRequest) =>
      Promise.resolve(
        request.arguments['operation'] === 'list'
          ? { ok: false, error: 'feature-not-enabled' }
          : { ok: false, error: 'feature-not-enabled' },
      );
    const listing = await run({ command: 'feature' }, none);
    expect(listing.ok).toBe(false);
    expect(listing.content).toContain('no versioned mechanism');
    expect(listing.content).not.toContain("no area or group named 'feature'");
    expect(TOWN_TREE.some((area) => area.key === 'feature')).toBe(false);
    expect(RESIDENT_AGENT_TOOLS.some((tool) => tool.name.startsWith('feature'))).toBe(false);
  });
});

describe('one tree: mechanism groups and bare names (resident-harness-v2)', () => {
  function metro() {
    const calls: OpenToolRequest[] = [];
    const operations = [
      {
        name: 'district.map',
        group: 'infrastructure',
        description: 'The districts.',
        payload: '{}',
      },
      {
        name: 'ledger.statement',
        group: 'enterprise',
        description: 'A ledger.',
        payload: '{"enterpriseId": text}',
      },
      {
        name: 'notice.post',
        group: 'network',
        description: 'Post a notice.',
        payload: '{"text": text}',
      },
      {
        name: 'contacts.exchange',
        group: 'network',
        description: 'Swap contacts.',
        payload: '{"with": text}',
      },
      {
        name: 'bank.deposit',
        group: 'banking',
        description: 'Pay cash in.',
        payload: '{"bankId": text, "amountCents": integer}',
      },
      {
        name: 'bank.loan.offer',
        group: 'banking',
        description: 'As a bank officer, offer a loan.',
        payload: '{"bankId": text}',
        requires: '商业银行行长或高管',
      },
    ];
    return {
      calls,
      invoke: (request: OpenToolRequest) => {
        calls.push(request);
        if (request.arguments['operation'] === 'list')
          return Promise.resolve({ ok: true, data: { operations } });
        return Promise.resolve({ ok: true, data: { done: request.arguments['operation'] } });
      },
    };
  }

  test('a group lists its operations with what a gated one needs; any spelling of a name runs it', async () => {
    const town = metro();
    const group = await run({ command: 'banking' }, town.invoke);
    expect(group.ok).toBe(true);
    expect(group.content).toContain('banking — 商业银行');
    expect(group.content).toContain(
      'bank.loan.offer — As a bank officer, offer a loan. [需要：商业银行行长或高管]',
    );
    expect(group.content).not.toContain('district.map');
    for (const [command, operation] of [
      ['district.map', 'district.map'],
      ['ledger.statement', 'ledger.statement'],
      ['ledger statement', 'ledger.statement'],
      ['notice post', 'notice.post'],
      ['banking bank.loan.offer', 'bank.loan.offer'],
      ['bank loan offer', 'bank.loan.offer'],
      // An exact name of this town wins over the static `bank deposit` (the public town bank).
      ['bank.deposit', 'bank.deposit'],
      ['town feature contacts.exchange', 'contacts.exchange'],
    ] as const) {
      const ran = await run({ command, args: {} }, town.invoke);
      expect(ran, command).toMatchObject({ ok: true, capability: 'feature.invoke' });
      expect(town.calls.at(-1)?.arguments, command).toEqual({ operation, payload: '{}' });
    }
    // Named without args it explains the operation, and names a gate.
    const usage = await run({ command: 'bank.loan.offer' }, town.invoke);
    expect(usage.content).toContain('usage: town {"command": "bank.loan.offer"');
    expect(usage.content).toContain('需要：商业银行行长或高管');
    // The static two-word path still reaches the public town bank's own operation.
    const statik = await run({ command: 'bank deposit', args: { amount: 5 } }, town.invoke);
    expect(statik.capability).toBe('world.deposit');
    // The town is asked for its listing once per process and town.
    expect(town.calls.filter((call) => call.arguments['operation'] === 'list')).toHaveLength(1);
  });

  test("a miss names the three nearest operations, this town's mechanisms included", async () => {
    const town = metro();
    const unknown = await run({ command: 'ledger.statment', args: {} }, town.invoke);
    expect(unknown.ok).toBe(false);
    expect(unknown.content).toMatch(/Nearest: [^\n]*ledger\.statement/u);
    expect(town.calls.every((call) => call.arguments['operation'] === 'list')).toBe(true);
    const none = (request: OpenToolRequest) => {
      void request;
      return Promise.resolve({ ok: false, error: 'feature-not-enabled' });
    };
    const refused = await run({ command: 'district.map', args: {} }, none);
    expect(refused.ok).toBe(false);
    expect(refused.content).toContain("no area, group or operation named 'district.map'");
    expect(refused.content).toMatch(/Nearest: \S+, \S+, \S+\./u);
  });
  test('older spellings run under their current name and say it (harness-v2 soak P2)', async () => {
    const town = metro();
    // W3-era prompts: the group in front of the name, `feature.invoke` as a command or a tool.
    for (const [call, name, legacy] of [
      [
        { command: 'enterprise.ledger.statement', args: { enterpriseId: 'e-1' } },
        'town',
        'enterprise.ledger.statement',
      ],
      [
        {
          command: 'feature.invoke',
          args: { operation: 'ledger.statement', payload: { enterpriseId: 'e-1' } },
        },
        'town',
        'feature.invoke',
      ],
      [
        { operation: 'ledger.statement', payload: { enterpriseId: 'e-1' } },
        'feature_invoke',
        'feature_invoke',
      ],
    ] as const) {
      const ran = await run(call, town.invoke, name);
      expect(ran, legacy).toMatchObject({
        ok: true,
        capability: 'feature.invoke',
        operation: 'ledger.statement',
        legacy,
      });
      expect(town.calls.at(-1)?.arguments, legacy).toEqual({
        operation: 'ledger.statement',
        payload: '{"enterpriseId":"e-1"}',
      });
      expect((JSON.parse(ran.content) as { routedAs?: string }).routedAs, legacy).toContain(
        '"command": "ledger.statement"',
      );
    }
    // The current name runs without a routing note.
    const current = await run(
      { command: 'ledger.statement', args: { enterpriseId: 'e-1' } },
      town.invoke,
    );
    expect(current.legacy).toBeUndefined();
    expect((JSON.parse(current.content) as { routedAs?: string }).routedAs).toBeUndefined();
  });
});

test('a mechanism group key is never an area or a static group: one name, one node', () => {
  const taken = new Set([
    ...TOWN_TREE.map((area) => area.key),
    ...TOWN_TREE.flatMap((area) => area.groups.map((group) => group.name)),
  ]);
  for (const group of FEATURE_GROUPS) expect(taken.has(group.key), group.key).toBe(false);
});
