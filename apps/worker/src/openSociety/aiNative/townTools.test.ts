/**
 * The town's tools against a real county: arguments arrive as the resident wrote them, the
 * executors supply what a resident should never have to know (revisions, durations, claims), and
 * a refusal says what to do next.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { OpenToolRequest, OpenToolResult } from '@aivilization/agent-runtime';
import { OpenSocietyRuntime } from '../runtime';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import {
  QUERY_TOPICS,
  runTownTool,
  type AiNativeHooks,
  type AiToolErr,
  type AiToolOk,
  type AiToolResult,
  type TownToolName,
} from './index';
import { createTownManifest } from '../testFixtures/manifests';

type State = OpenSocietyRuntime['state'];
type Call = { readonly name: string; readonly args: Readonly<Record<string, unknown>> };

let root: string;
let runtime: OpenSocietyRuntime;
let adults: readonly string[];
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'town-tools-'));
  runtime = new OpenSocietyRuntime(root, createTownManifest({ count: 150 }));
  adults = Object.keys(runtime.state.world.agents)
    .sort()
    .filter((id) => legalCapacityOf(runtime.state, id) === 'full');
});
afterAll(() => {
  runtime.close();
  rmSync(root, { recursive: true, force: true });
});

let sequence = 0;
const requestId = () => `tool-test-${(sequence += 1)}`;
const done: OpenToolResult = { ok: true, data: {}, revision: 1, simulationTime: 0 };

/** Runs one tool on a state and records what it asked the town to do. */
function run(
  name: TownToolName,
  args: Readonly<Record<string, unknown>>,
  options: {
    readonly actor?: string;
    readonly state?: State;
    readonly policies?: Readonly<Record<string, unknown>>;
    readonly hooks?: Partial<AiNativeHooks>;
    readonly answer?: (request: OpenToolRequest) => OpenToolResult;
  } = {},
): { readonly result: AiToolResult; readonly calls: readonly Call[] } {
  const calls: Call[] = [];
  const result = runTownTool(
    {
      state: options.state ?? runtime.state,
      manifest: runtime.manifest,
      policies: { ...runtime.manifest.worldPolicies, ...options.policies } as never,
      actorId: options.actor ?? adults[0]!,
      requestId: requestId(),
      hooks: (options.hooks ?? {}) as AiNativeHooks,
    },
    name,
    args,
    (request) => {
      calls.push({ name: request.name, args: request.arguments });
      return options.answer?.(request) ?? done;
    },
  );
  return { result, calls };
}
const refused = (outcome: { readonly result: AiToolResult }): AiToolErr => {
  expect(outcome.result.ok, JSON.stringify(outcome.result)).toBe(false);
  return outcome.result as AiToolErr;
};
const dataOf = (outcome: { readonly result: AiToolResult }): Record<string, unknown> => {
  expect(outcome.result.ok, JSON.stringify(outcome.result)).toBe(true);
  return (outcome.result as AiToolOk<Record<string, unknown>>).data;
};
const withWorld = (change: Partial<State['world']>): State => ({
  ...runtime.state,
  world: { ...runtime.state.world, ...change },
});
const withOffers = (offers: Readonly<Record<string, unknown>>, agents = {}): State =>
  withWorld({
    agents: { ...runtime.state.world.agents, ...agents },
    residentCommerce: { ...runtime.state.world.residentCommerce!, offers: offers as never },
  });

describe('reading tables', () => {
  test('every topic reads whole, in snake_case, with no epoch numbers', () => {
    const actor = adults[0]!;
    runtime.beginTurn(actor);
    const keysOf = (value: unknown): string[] =>
      Array.isArray(value)
        ? value.flatMap(keysOf)
        : value !== null && typeof value === 'object'
          ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)])
          : [];
    for (const topic of QUERY_TOPICS) {
      const answer = runtime.invoke(actor, {
        name: 'query_table',
        arguments: { topic },
        requestId: requestId(),
      });
      expect(answer.ok, `${topic}: ${JSON.stringify(answer)}`).toBe(true);
      const data = answer.data as Record<string, unknown>;
      expect(data.topic).toBe(topic);
      expect(JSON.stringify(data)).not.toContain('truncated');
      // A key may also be data (a commodity or an ID); what a program named is snake_case.
      expect(keysOf(data).filter((key) => /^[a-z]+[A-Z]/u.test(key))).toEqual([]);
      if (topic === 'people')
        expect(data.total).toBe(Object.keys(runtime.state.world.agents).length);
      if (topic === 'places')
        expect(data.total).toBe(Object.keys(runtime.state.world.locations).length);
    }
    runtime.finishTurn(actor, { summary: 'tables read' });
  });

  test('a buyer sees no empty shelf; its owner does', () => {
    const firm = Object.values(runtime.state.world.enterprises)[0]!;
    const shelf = {
      id: 'empty-counter-1',
      kind: 'goods',
      at: 0,
      active: true,
      revision: 1,
      sellerId: firm.ownerAgentId,
      sellerAccount: { kind: 'enterprise', id: firm.enterpriseId },
      commodity: '测试空货架',
      description: 'empty shelf',
      unitPrice: 500,
      maxQuantity: 10,
      shelf: 0,
      counter: true,
      placeId: firm.placeId,
    };
    const state = withOffers({ [shelf.id]: shelf });
    const rows = (actor: string, scope: string) =>
      dataOf(run('query_table', { topic: 'market', scope, filter: '测试空货架' }, { actor, state }))
        .rows as { offer_id: string }[];
    const other = adults.find((id) => id !== String(firm.ownerAgentId))!;
    expect(rows(other, 'all').map((row) => row.offer_id)).not.toContain(shelf.id);
    expect(rows(String(firm.ownerAgentId), 'mine').map((row) => row.offer_id)).toContain(shelf.id);
  });
});

describe('trade', () => {
  const [placeA, placeB] = ['county-grocery', 'county-market'];
  const offer = (id: string, commodity: string, unitPrice: number, shelf: number, at: string) => ({
    id,
    kind: 'goods',
    at: 0,
    active: true,
    revision: 1,
    sellerId: 'other-seller',
    commodity,
    description: id,
    unitPrice,
    maxQuantity: shelf,
    shelf,
    counter: true,
    placeId: at,
  });
  const market = () =>
    withOffers({
      rice: offer('rice', '大米', 600, 10, placeA),
      'noodle-empty': offer('noodle-empty', '挂面', 400, 0, placeA),
      'noodle-b': offer('noodle-b', '挂面', 500, 5, placeB),
    });

  test('a price cap is a cap, and an empty shelf points at a full one', () => {
    const state = market();
    const bought = run('market_buy', { item_or_offer_id: 'rice', quantity: 1 }, { state });
    expect(bought.calls.map((call) => call.name)).toEqual(['orders.buy-now']);
    const capped = run(
      'market_buy',
      { item_or_offer_id: '大米', place_id: placeA, max_price_yuan: 5 },
      { state },
    );
    expect(refused(capped).error).toBe('price-above-cap');
    expect(capped.calls).toEqual([]);
    const empty = refused(
      run('market_buy', { item_or_offer_id: '挂面', place_id: placeA }, { state }),
    );
    expect(empty.candidates?.map((candidate) => candidate.id)).toContain('noodle-b');
  });

  test('port trade honours the price limit before anything is ordered', () => {
    const over = run('port_trade', {
      action: 'import',
      commodity: '茶叶',
      quantity: 1,
      unit_price_yuan: 0.01,
    });
    expect(refused(over).error).toBe('price-above-cap');
    expect(over.calls).toEqual([]);
    const { calls } = run('port_trade', {
      action: 'import',
      commodity: '茶叶',
      quantity: 10,
      as_enterprise_id: 'gym',
    });
    expect(calls).toEqual([
      {
        name: 'world.import',
        args: { commodityName: '茶叶', quantity: 10, asEnterpriseId: 'gym' },
      },
    ]);
  });

  test('a sum already settled today is not paid twice', () => {
    const [debtor, creditor] = adults as [string, string];
    const state = {
      ...runtime.state,
      agreements: {
        agreements: {},
        obligations: {
          'A1.1': {
            id: 'A1.1',
            source: { kind: 'agreement', id: 'A1' },
            status: 'fulfilled',
            closedAt: runtime.state.world.clock.now,
            debtorId: debtor,
            creditorId: creditor,
            content: { kind: 'money', amountCents: 5000 },
          },
        },
        openObligations: [],
        openAgreements: [],
        cases: {},
      },
    } as unknown as State;
    const paid = run('transfer_pay', { to_account: creditor, amount_yuan: 50 }, { state });
    expect(paid.calls).toEqual([]);
    expect(paid.result).toMatchObject({ ok: false, error: 'say-what-it-is-for' });
  });
});
