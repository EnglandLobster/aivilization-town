/**
 * Dynamic `town feature` visibility (integration wiring, W2a batch 3b).
 *
 * A county-v2 context lists the enabled mechanism operations and the resident CLI dispatches them
 * through `feature.invoke`; a v0 context lists none and the CLI refuses without a transport call.
 */
import { describe, expect, test, vi } from 'vitest';
import { runResidentCli } from './residentCli';
import { findResidentCapabilities } from './capabilityDiscovery';
import type { TownConnection } from './townConnection';

const connection: TownConnection = { endpoint: 'http://127.0.0.1:12345', token: 'test-token' };

function stubTown(context: unknown, invoke: unknown = { ok: true, revision: 1 }) {
  const fetch = vi.fn((url: string | URL, init?: RequestInit) => {
    void init;
    return Promise.resolve(
      new Response(JSON.stringify(String(url).endsWith('/context') ? context : invoke), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('town feature', () => {
  test('a county context lists its operations and dispatches one through feature.invoke', async () => {
    const fetch = stubTown({
      features: {
        operations: [
          { name: 'attributes.reveal', description: 'Inspect a batch.' },
          { name: 'interrupt.preferences', description: 'Read the exception list.' },
        ],
      },
    });
    const help = await runResidentCli(['feature', '--help'], connection);
    expect(help.exitCode).toBe(0);
    expect(help.output).toContain('attributes.reveal');
    expect(help.output).toContain('interrupt.preferences');
    const result = await runResidentCli(
      ['feature', 'attributes.reveal', '--payload', '{"batchId":"b-1"}', '--request-id', 'r-1'],
      connection,
    );
    expect(result.exitCode).toBe(0);
    const invokeCall = fetch.mock.calls.find((call) => String(call[0]).endsWith('/invoke'));
    const body = JSON.parse(String((invokeCall?.[1]?.body ?? '') as string)) as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      name: 'feature.invoke',
      arguments: { operation: 'attributes.reveal', payload: '{"batchId":"b-1"}' },
      requestId: 'r-1',
    });
    vi.unstubAllGlobals();
  });

  test('a v0 context has no feature operations and makes no invoke call', async () => {
    const fetch = stubTown({});
    const help = await runResidentCli(['feature', '--help'], connection);
    expect(help.exitCode).toBe(1);
    expect(help.output).toContain('feature-not-enabled');
    expect(fetch.mock.calls.some((call) => String(call[0]).endsWith('/invoke'))).toBe(false);
    vi.unstubAllGlobals();
  });

  test('find includes the enabled operations but no static catalog entry changes', () => {
    const found = findResidentCapabilities(['feature'], {
      features: [{ name: 'attributes.reveal', description: 'Inspect a batch.' }],
    });
    expect(found.total).toBeGreaterThan(0);
    expect(found.items.map((item) => item.name)).toContain('town feature attributes.reveal');
    expect(findResidentCapabilities(['feature']).total).toBe(0);
  });
});
