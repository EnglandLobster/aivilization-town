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
import { residentIdentity } from '../residentIdentity';
import { createTownManifest } from '../runProfile';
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

type State = OpenSocietyRuntime['state'];
type Call = { readonly name: string; readonly args: Readonly<Record<string, unknown>> };

let root: string;
let runtime: OpenSocietyRuntime;
let adults: readonly string[];
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'town-tools-'));
  runtime = new OpenSocietyRuntime(root, createTownManifest({ profile: 'county-g2', count: 150 }));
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

describe('body', () => {
  test('sleep lasts as asked, and until morning when it is not said', () => {
    const seconds = (args: object, now = runtime.state.world.clock.now) =>
      run(
        'sleep_or_rest',
        { action: 'sleep', ...args },
        { state: withWorld({ clock: { ...runtime.state.world.clock, now } }) },
      ).calls[0]!;
    expect(seconds({ hours: 8 })).toEqual({
      name: 'world.sleep',
      args: { durationSeconds: 28_800 },
    });
    // 00:20 on day 1, up at 07:00.
    expect(seconds({}, 1_200_000).args.durationSeconds).toBe(24_000);
  });

  test('waking and claiming wages need no record number from the resident', () => {
    const actor = adults[0]!;
    expect(dataOf(run('sleep_or_rest', { action: 'wake' })).already_awake).toBe(true);
    const asleep = withWorld({
      residentRest: {
        policy: { version: 'elapsed-rest-v1' },
        activeByActor: { [actor]: 'rest-42' },
        sessions: {
          'rest-42': {
            id: 'rest-42',
            actorId: actor,
            revision: 7,
            startedAt: 0,
            until: 28_800_000,
            settledAt: 0,
            elapsedMs: 0,
          },
        },
      } as never,
    });
    expect(run('sleep_or_rest', { action: 'wake' }, { state: asleep }).calls).toEqual([
      { name: 'world.stop_rest', args: { id: 'rest-42', expectedRevision: 7 } },
    ]);
    const firm = Object.values(runtime.state.world.enterprises)[0]!;
    const owed = withWorld({
      enterprises: {
        ...runtime.state.world.enterprises,
        [firm.enterpriseId]: {
          ...firm,
          earnedPayroll: {
            policyVersion: 'enterprise-earned-payroll-v1',
            revision: 1,
            claims: {
              'claim-1': {
                id: 'claim-1',
                actorId: actor,
                laborId: 'labor-1',
                revision: 3,
                startedAt: 1000,
                settledAt: 2000,
                plannedMs: 3_600_000,
                totalWageCents: 2000,
                elapsedMs: 3_600_000,
                earnedCents: 2000,
                paidCents: 0,
                status: 'ended',
              },
            },
          },
        } as never,
      },
    });
    expect(
      run('job_employment', { action: 'claim_wage', firm_id: firm.enterpriseId }, { state: owed })
        .calls,
    ).toEqual([{ name: 'world.claim_wage', args: { id: 'claim-1', expectedRevision: 3 } }]);
  });

  test('a shift is for the hours asked at the job the resident has', () => {
    const employed = adults.find((id) => runtime.state.world.agents[id]?.job !== null)!;
    const [call] = run('work_shift', { action: 'start', hours: 1 }, { actor: employed }).calls;
    expect(call!.name).toBe('world.work');
    expect(call!.args.laborSeconds).toBe(3600);
    expect(call!.args.occupationName).toBeTruthy();
  });

  test('a habit is updated in place', () => {
    const actor = adults[0]!;
    const state = {
      ...withOffers({
        'counter-rice': {
          id: 'counter-rice',
          revision: 1,
          active: true,
          counter: true,
          sellerId: 'other-seller',
          commodity: '大米',
          placeId: 'county-grocery',
          unitPrice: 600,
          maxQuantity: 100,
          shelf: 50,
        },
      }),
      residents: {
        ...runtime.state.residents,
        [actor]: {
          ...runtime.state.residents[actor]!,
          routines: [
            {
              id: 'hab-1',
              revision: 4,
              status: 'active' as const,
              spec: { kind: 'buy' as const, commodity: '大米', below: 1, maxPrice: 600 },
            },
          ],
        },
      },
    } as State;
    const { calls } = run(
      'manage_habit',
      { action: 'set', kind: 'buy', item: '大米', below_threshold: 2, max_price_yuan: 6.5 },
      { state },
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args).toMatchObject({
      id: 'hab-1',
      expectedRevision: 4,
      maxUnitPrice: 6.5,
      offerId: 'counter-rice',
    });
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
    const over = run('port_or_intertown_trade', {
      action: 'import',
      commodity: '茶叶',
      quantity: 1,
      unit_price_yuan: 0.01,
    });
    expect(refused(over).error).toBe('price-above-cap');
    expect(over.calls).toEqual([]);
    const { calls } = run('port_or_intertown_trade', {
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
        cases: {},
      },
    } as unknown as State;
    const paid = run('transfer_pay', { to_account: creditor, amount_yuan: 50 }, { state });
    expect(paid.calls).toEqual([]);
    expect(dataOf(paid)).toMatchObject({ already_settled: true, obligation_id: 'A1.1' });
  });

  test('orders and escrow are moved by ID alone', () => {
    const [seller, buyer] = adults as [string, string];
    const placeId = runtime.state.world.agents[seller]!.locationId!;
    const order = (id: string, commodity: string, revision: number, more: object) => ({
      id,
      offerId: `offer-${id}`,
      offerRevision: 1,
      sellerId: seller,
      buyerId: buyer,
      kind: 'goods',
      deliveryMode: 'in-person',
      placeId,
      commodity,
      terms: commodity,
      quantity: 2,
      total: 1000,
      revision,
      status: 'paid',
      escrow: 1000,
      stockHeld: 2,
      paid: 1000,
      refunded: 0,
      delivered: false,
      at: 0,
      statements: [],
      ...more,
    });
    const state = withWorld({
      residentCommerce: {
        ...runtime.state.world.residentCommerce!,
        orders: {
          paid: order('paid', '大米', 3, {}),
          pending: order('pending', '猪肉', 2, { status: 'pending', escrow: 0, paid: 0 }),
        },
        deposits: {
          'dep-1': {
            id: 'dep-1',
            payerId: buyer,
            beneficiaryId: seller,
            amount: 500,
            held: 500,
            purpose: '押金',
            status: 'held',
            revision: 4,
            at: 0,
          },
        },
      } as never,
    });
    const as = (actor: string, name: TownToolName, args: object, answer?: OpenToolResult) =>
      run(name, { ...args }, { actor, state, ...(answer ? { answer: () => answer } : {}) });

    expect(as(seller, 'fulfill_order', { action: 'deliver', order_id: 'paid' }).calls).toEqual([
      {
        name: 'orders.deliver',
        args: { id: 'paid', expectedRevision: 3, content: '已交付 大米 ×2' },
      },
    ]);
    const byGoods = refused(as(seller, 'fulfill_order', { action: 'deliver', order_id: '猪肉' }));
    expect(byGoods.error).toBe('order-not-found');
    expect(byGoods.candidates?.map((candidate) => candidate.id)).toContain('paid');
    const unpaid = refused(
      as(
        seller,
        'fulfill_order',
        { action: 'deliver', order_id: 'pending' },
        { ok: false, error: 'seller-paid-required', revision: 1, simulationTime: 0 },
      ),
    );
    expect(unpaid.next).toContain('fulfill_order(action="refund"');
    expect(as(seller, 'fulfill_order', { action: 'refund', order_id: 'pending' }).calls).toEqual([
      { name: 'orders.cancel', args: { id: 'pending', expectedRevision: 2 } },
    ]);
    expect(
      as(seller, 'bank_account', { action: 'escrow_release', escrow_id: 'dep-1' }).calls,
    ).toEqual([{ name: 'deposits.release', args: { id: 'dep-1', expectedRevision: 4 } }]);
    expect(
      refused(as(seller, 'bank_account', { action: 'escrow_release', escrow_id: 'dep-9' })).error,
    ).toBe('escrow-not-found');
  });
});

describe('business', () => {
  const recipe = (id: string, output: string) => ({
    id,
    industryTag: 'food-processing',
    inputs: { 大豆: 1 },
    outputs: { [output]: 2 },
    workMs: 1_800_000,
  });
  const mine = (): { state: State; policies: Readonly<Record<string, unknown>> } => {
    const base = Object.values(runtime.state.world.enterprises)[0]!;
    const firm = (enterpriseId: string, more: object) => ({
      ...base,
      enterpriseId,
      name: enterpriseId,
      ownerAgentId: adults[0]!,
      industryTag: 'food-processing',
      status: 'active',
      productionRecipeId: undefined,
      ...more,
    });
    return {
      state: withWorld({
        enterprises: {
          tofu: firm('tofu', { productionRecipeId: 'make-tofu' }),
          mill: firm('mill', { productionRecipeId: 'mill-flour' }),
          shop: firm('shop', { industryTag: 'retail' }),
        } as never,
      }),
      policies: { firmRecipes: [recipe('make-tofu', '豆腐'), recipe('mill-flour', '面粉')] },
    };
  };
  const setLine = (firm_id: string, recipe_id: string) =>
    run(
      'manage_enterprise',
      { action: 'set_line', firm_id, recipe_id },
      { ...mine(), hooks: { onSetEnterprisePolicy: () => ({ ok: true, data: {} }) } },
    );

  test('a line is set by recipe or product, once, and only where there is one', () => {
    expect(dataOf(setLine('tofu', 'make-tofu')).already_making).toBe(true);
    expect(setLine('mill', '豆腐').calls).toEqual([
      {
        name: 'world.set_production_line',
        args: { enterpriseId: 'mill', recipeId: 'make-tofu' },
      },
    ]);
    expect(refused(setLine('mill', '没有的配方')).candidates?.map((c) => c.id)).toContain(
      'make-tofu',
    );
    expect(refused(setLine('shop', '日用品')).error).toBe('no-recipe-for-industry');
  });

  test('a policy change carries exactly what was said', () => {
    const changes: unknown[] = [];
    run(
      'set_shop_policy',
      {
        firm_id: 'tofu',
        cash_reserve_yuan: 200,
        skus: [{ commodity: '豆腐', retail_price_yuan: 3.5 }],
      },
      {
        ...mine(),
        hooks: {
          onSetEnterprisePolicy: ({ change }) => {
            changes.push(JSON.parse(JSON.stringify(change)));
            return { ok: true, data: {} };
          },
        },
      },
    );
    expect(changes).toEqual([
      {
        removeSkus: [],
        cashReserveCents: 20_000,
        skus: [{ commodity: '豆腐', retailPriceCents: 350 }],
      },
    ]);
  });

  test('building needs a budget, in cents once it is given', () => {
    const missing = refused(run('manage_property', { action: 'build', parcel_id: 'parcel-1' }));
    expect(missing).toMatchObject({ error: 'missing-argument' });
    expect(`${missing.message}${missing.next}`).toContain('max_budget_yuan');
    const budgets: number[] = [];
    run(
      'manage_property',
      { action: 'build', parcel_id: 'parcel-1', max_budget_yuan: 50_000 },
      {
        hooks: {
          onTurnkeyBuild: ({ maxBudgetCents }) => {
            budgets.push(maxBudgetCents);
            return { ok: true, data: {} };
          },
        },
      },
    );
    expect(budgets).toEqual([5_000_000]);
  });
});

describe('people', () => {
  test('a unique name reaches the resident, and contacts are exchanged with them', () => {
    const nameOf = (id: string) =>
      residentIdentity(runtime.state, runtime.manifest, id)?.displayName ?? id;
    const everyone = Object.keys(runtime.state.world.agents).map(nameOf);
    const other = adults
      .slice(1)
      .find((id) => everyone.filter((name) => name === nameOf(id)).length === 1)!;
    const [call] = run('speak_or_post', {
      kind: 'contact_exchange',
      to_person: nameOf(other),
    }).calls;
    expect(call).toMatchObject({
      name: 'feature.invoke',
      args: { operation: 'contacts.exchange' },
    });
    expect(JSON.parse(String(call!.args.payload))).toEqual({ otherId: other });
  });

  test('a post lands on a real board, and an unknown board names the real ones', () => {
    const [call] = run('speak_or_post', { kind: 'post', title: '开业', text: '欢迎光临' }).calls;
    expect(call!.name).toBe('files.create');
    const unknown = refused(
      run('speak_or_post', { kind: 'post', board_id: 'nowhere', text: 'hi' }),
    );
    expect(unknown.error).toBe('board-not-found');
    expect(unknown.candidates?.length).toBeGreaterThan(0);
  });

  test('a commercial-bank service in a town without one says so', () => {
    expect(refused(run('bank_account', { action: 'open_account' })).error).toBe(
      'no-commercial-bank',
    );
  });
});
