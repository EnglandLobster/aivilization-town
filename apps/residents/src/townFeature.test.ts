/**
 * Regression (W2a county soak §6.4): the native agent's `town` tool answered `town feature <op>`
 * with "no area or group named 'feature'", so no enabled mechanism was ever reachable. The tree now
 * asks the town for its enabled operations and runs them through `feature.invoke`; the static tree,
 * the tools array and the v0 town's answers are unchanged.
 */
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import { describe, expect, test } from 'vitest';
import { executeResidentAgentTool, RESIDENT_AGENT_TOOLS } from './residentAgentTools';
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
    const listing = await run({ command: 'feature' }, town.invoke);
    expect(listing.ok).toBe(true);
    expect(listing.content).toContain('skill.practice');
    expect(listing.content).toContain('venue.open');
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

describe('town feature without the prefix (W3 soak P2-2)', () => {
  function metro() {
    const calls: OpenToolRequest[] = [];
    const operations = [
      { name: 'district.map', description: 'The districts.', payload: '{}' },
      { name: 'ledger.statement', description: 'A ledger.', payload: '{"enterpriseId": text}' },
      { name: 'notice.post', description: 'Post a notice.', payload: '{"text": text}' },
      { name: 'contacts.exchange', description: 'Swap contacts.', payload: '{"with": text}' },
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

  test('a listed operation named bare (dotted or as two words) runs as feature <operation>', async () => {
    const town = metro();
    const ran = await run({ command: 'district.map', args: {} }, town.invoke);
    expect(ran.ok).toBe(true);
    expect(ran.capability).toBe('feature.invoke');
    expect(town.calls.at(-1)?.arguments).toEqual({ operation: 'district.map', payload: '{}' });
    const words = await run({ command: 'notice post', args: { text: 'open' } }, town.invoke);
    expect(words.ok).toBe(true);
    expect(town.calls.at(-1)?.arguments).toEqual({
      operation: 'notice.post',
      payload: '{"text":"open"}',
    });
    // Named without args it explains the operation, exactly as `feature <operation>` does.
    const usage = await run({ command: 'town ledger.statement' }, town.invoke);
    expect(usage.ok).toBe(true);
    expect(usage.content).toContain('"enterpriseId": text');
    const spaced = await run({ command: 'contacts exchange', args: { with: 'r2' } }, town.invoke);
    expect(spaced.ok).toBe(true);
    expect(town.calls.at(-1)?.arguments).toEqual({
      operation: 'contacts.exchange',
      payload: '{"with":"r2"}',
    });
  });

  test('a name the town does not list keeps the tree answer; a town without mechanisms too', async () => {
    const town = metro();
    const unknown = await run({ command: 'bank.vault', args: {} }, town.invoke);
    expect(unknown.ok).toBe(false);
    expect(unknown.content).toContain("no area or group named 'bank.vault'");
    expect(town.calls.every((call) => call.arguments['operation'] === 'list')).toBe(true);
    const none = (request: OpenToolRequest) => {
      void request;
      return Promise.resolve({ ok: false, error: 'feature-not-enabled' });
    };
    const refused = await run({ command: 'district.map', args: {} }, none);
    expect(refused.ok).toBe(false);
    expect(refused.content).toContain("no area or group named 'district.map'");
  });
});
