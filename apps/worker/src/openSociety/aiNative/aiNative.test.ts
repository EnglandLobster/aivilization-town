import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import {
  AI_NATIVE_CAPABILITY_NAMES,
  AI_NATIVE_TOOLS,
  AI_NATIVE_TOPICS,
  childRequestId,
  centsToYuan,
  enrichRefusal,
  executeAiNativeTool,
  findForbiddenLegacyTerms,
  resolveEnterprise,
  resolvePlace,
  resolveResident,
  yuanToCents,
  type AiToolErr,
  type AiToolOk,
} from './index';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const fresh = (toolSet?: 'ai-native' | 'gen2' | 'legacy') => {
  const root = mkdtempSync(join(tmpdir(), 'ainative-test-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(
    root,
    createTownManifest({ profile: 'county-g2', count: 150 }),
    undefined,
    toolSet === undefined ? {} : { toolSet },
  );
  runtimes.push(runtime);
  return runtime;
};

let seq = 0;
const reqId = (prefix: string) => `${prefix}-${++seq}`;

describe('AI-Native catalog contract', () => {
  test('registers exactly the 13 remote ai.* capabilities with flat schemas (2..7 props)', () => {
    expect(AI_NATIVE_TOOLS.map((t) => t.name)).toEqual([...AI_NATIVE_CAPABILITY_NAMES]);
    expect(AI_NATIVE_TOOLS).toHaveLength(13);

    const forbiddenNames = new Set([
      'look',
      'do',
      'town',
      'org',
      'read_guide',
      'recall',
      'remember',
      'wait',
    ]);
    const forbiddenProps = new Set([
      'handle',
      'expectedRevision',
      'offerRevision',
      'offset',
      'limit',
    ]);

    for (const def of AI_NATIVE_TOOLS) {
      expect(forbiddenNames.has(def.name)).toBe(false);
      expect(def.inputSchema.additionalProperties).toBe(false);
      const keys = Object.keys(def.inputSchema.properties);
      expect(keys.length).toBeGreaterThanOrEqual(2);
      expect(keys.length).toBeLessThanOrEqual(7);
      for (const key of keys) {
        expect(forbiddenProps.has(key)).toBe(false);
      }
    }
  });

  test('preserves multi-town migrate/naturalize and intertown_buy/intertown_sell enums', () => {
    const live = AI_NATIVE_TOOLS.find((t) => t.name === 'ai.live')!;
    const liveActs = (live.inputSchema.properties.act as { readonly enum: readonly string[] }).enum;
    expect(liveActs).toContain('migrate');
    expect(liveActs).toContain('naturalize');

    const trade = AI_NATIVE_TOOLS.find((t) => t.name === 'ai.trade')!;
    const tradeActs = (trade.inputSchema.properties.act as { readonly enum: readonly string[] })
      .enum;
    expect(tradeActs).toContain('intertown_buy');
    expect(tradeActs).toContain('intertown_sell');
  });
});

describe('selfHeal helpers', () => {
  test('converts yuan and cents cleanly', () => {
    expect(yuanToCents(5.8)).toBe(580);
    expect(yuanToCents(42.5)).toBe(4250);
    expect(yuanToCents(0)).toBeUndefined();
    expect(yuanToCents(0, { allowZero: true })).toBe(0);
    expect(yuanToCents(-1)).toBeUndefined();
    expect(yuanToCents(1.234)).toBeUndefined();
    expect(centsToYuan(580)).toBe(5.8);
    expect(centsToYuan(4250)).toBe(42.5);
  });

  test('childRequestId stays valid and <= 96 chars', () => {
    const longId = 'a'.repeat(120);
    const child = childRequestId(longId, 12);
    expect(child.length).toBeLessThanOrEqual(96);
    expect(/^[a-zA-Z0-9][a-zA-Z0-9_:-]{0,95}$/.test(child)).toBe(true);
  });

  test('enrichRefusal never emits legacy handle/CLI instructions', () => {
    const reasons = [
      'turnkey-over-budget',
      'budget-exceeded',
      'price-above-cap',
      'supplier-short',
      'port-quota-exhausted',
      'permit-required',
      'not-at-location',
      'insufficient-balance',
      'contact-required',
      'minor-capacity-restricted',
      'office-required',
      'offer-not-found',
    ];
    for (const tool of [
      'query',
      'go',
      'trade',
      'business',
      'property',
      'bank',
      'gov',
      'propose',
      'respond',
      'pay',
    ]) {
      for (const reason of reasons) {
        const e = enrichRefusal(tool, reason);
        expect(e.ok).toBe(false);
        expect(findForbiddenLegacyTerms(`${e.message}\n${e.next}`)).toEqual([]);
      }
    }
  });
});

describe('runtime integration and zero-truncation 15-topic query', () => {
  test('ai-native mode isolates affordances/* and exposes strictly the 13 ai.* tools', () => {
    const runtime = fresh('ai-native');
    const discovered = runtime.discover('');
    expect(discovered.tools.map((t) => t.name)).toEqual([...AI_NATIVE_CAPABILITY_NAMES]);

    const actor = Object.keys(runtime.state.world.agents)
      .sort()
      .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;
    runtime.beginTurn(actor);

    const lookRefused = runtime.invoke(actor, {
      name: 'affordances.look',
      arguments: {},
      requestId: reqId('legacy-look'),
    });
    expect(lookRefused.ok).toBe(false);
    expect(lookRefused.error).toBe('affordances-disabled-in-ai-native');

    const doRefused = runtime.invoke(actor, {
      name: 'affordances.do',
      arguments: { handle: 'h123456' },
      requestId: reqId('legacy-do'),
    });
    expect(doRefused.ok).toBe(false);
    expect(doRefused.error).toBe('affordances-disabled-in-ai-native');

    runtime.finishTurn(actor, { summary: 'ai-native-isolation' });
  });

  test('legacy/gen2 mode keeps existing affordances tools untouched when ai-native is off', () => {
    const runtime = fresh('gen2');
    const names = new Set(runtime.discover('').tools.map((t) => t.name));
    expect(names.has('affordances.look')).toBe(true);
    expect(names.has('affordances.do')).toBe(true);
    expect(names.has('ai.query')).toBe(false);
  });

  test('all 15 ai.query topics succeed with zero truncation on a 150-resident town', () => {
    const runtime = fresh('ai-native');
    const actor = Object.keys(runtime.state.world.agents)
      .sort()
      .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;
    runtime.beginTurn(actor);

    for (const topic of AI_NATIVE_TOPICS) {
      const res = runtime.invoke(actor, {
        name: 'ai.query',
        arguments: { topic },
        requestId: reqId(`q-${topic}`),
      });
      expect(res.ok, `${topic}: ${res.error}`).toBe(true);
      const envelope = res.data as AiToolOk<Record<string, unknown>>;
      expect(envelope.ok).toBe(true);
      expect(envelope.tool).toBe('query');
      expect(envelope.data.topic).toBe(topic);
      const serialized = JSON.stringify(envelope);
      expect(serialized.includes('truncated')).toBe(false);
      expect(/\[h[0-9a-z]{6,}\]/u.test(serialized)).toBe(false);

      if (topic === 'people') {
        expect(envelope.data.total).toBe(Object.keys(runtime.state.world.agents).length);
        expect((envelope.data.people as unknown[]).length).toBeGreaterThanOrEqual(150);
      }
      if (topic === 'places') {
        expect(envelope.data.total).toBe(Object.keys(runtime.state.world.locations).length);
      }
    }

    runtime.finishTurn(actor, { summary: 'query-all-15' });
  });

  test('entity resolvers return exact IDs or actionable candidates', () => {
    const runtime = fresh('ai-native');
    const firstAgent = Object.values(runtime.state.world.agents)[0]!;
    expect(resolveResident(runtime.state, firstAgent.agentId).ok).toBe(true);
    expect(resolveResident(runtime.state, '不存在的人___xyz').ok).toBe(false);

    const firstFirm = Object.values(runtime.state.world.enterprises)[0]!;
    expect(resolveEnterprise(runtime.state, `enterprise:${firstFirm.enterpriseId}`).ok).toBe(true);
    expect(resolveEnterprise(runtime.state, firstFirm.name).ok).toBe(true);

    const firstPlace = Object.values(runtime.state.world.locations)[0]!;
    expect(resolvePlace(runtime.state, firstPlace.locationId).ok).toBe(true);
  });

  test('executor hooks route Circuit A (set_policy) and Circuit B (turnkey build) cleanly', () => {
    const runtime = fresh('ai-native');
    const firstFirm = Object.values(runtime.state.world.enterprises)[0]!;
    const actor = firstFirm.ownerAgentId;

    let policyCalled = false;
    const polRes = executeAiNativeTool({
      state: runtime.state,
      manifest: runtime.manifest,
      policies: runtime.manifest.worldPolicies as never,
      actorId: actor,
      capability: 'ai.business',
      args: {
        act: 'set_policy',
        firmId: firstFirm.enterpriseId,
        policy: { autoRestock: true, preferLocal: true, cashReserveYuan: 200 },
      },
      requestId: reqId('hook-policy'),
      dispatch: () => ({ ok: false, error: 'unexpected', revision: 0, simulationTime: 0 }),
      hooks: {
        onSetEnterprisePolicy: (input) => {
          policyCalled = true;
          return { ok: true, tool: 'business', data: { enterpriseId: input.enterpriseId } };
        },
      },
    });
    expect(policyCalled).toBe(true);
    expect(polRes.ok).toBe(true);

    const missingBudget = executeAiNativeTool({
      state: runtime.state,
      manifest: runtime.manifest,
      policies: runtime.manifest.worldPolicies as never,
      actorId: actor,
      capability: 'ai.property',
      args: { act: 'build', parcelId: 'parcel-1', areaSqm: 40 },
      requestId: reqId('hook-build-no-budget'),
      dispatch: () => ({ ok: false, error: 'unexpected', revision: 0, simulationTime: 0 }),
    }) as AiToolErr;
    expect(missingBudget.ok).toBe(false);
    expect(missingBudget.error).toBe('missing-budget');
    expect(findForbiddenLegacyTerms(`${missingBudget.message}\n${missingBudget.next}`)).toEqual([]);

    let buildBudgetCents = 0;
    const buildRes = executeAiNativeTool({
      state: runtime.state,
      manifest: runtime.manifest,
      policies: runtime.manifest.worldPolicies as never,
      actorId: actor,
      capability: 'ai.property',
      args: {
        act: 'build',
        parcelId: 'parcel-1',
        areaSqm: 40,
        spec: 'old-brick',
        maxBudgetYuan: 50000,
      },
      requestId: reqId('hook-build'),
      dispatch: () => ({ ok: false, error: 'unexpected', revision: 0, simulationTime: 0 }),
      hooks: {
        onTurnkeyBuild: (input) => {
          buildBudgetCents = input.maxBudgetCents;
          return { ok: true, tool: 'property', data: { parcelId: input.parcelId } };
        },
      },
    });
    expect(buildRes.ok).toBe(true);
    expect(buildBudgetCents).toBe(5_000_000);
  });

  test('ai.habit upsert auto-supplies expectedRevision without exposing it to the model', () => {
    const runtime = fresh('ai-native');
    const actor = Object.keys(runtime.state.world.agents)
      .sort()
      .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;
    const calls: { name: string; args: Record<string, unknown> }[] = [];

    const stateWithHabit = {
      ...runtime.state,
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
    } as typeof runtime.state;

    const res = executeAiNativeTool({
      state: stateWithHabit,
      manifest: runtime.manifest,
      policies: runtime.manifest.worldPolicies as never,
      actorId: actor,
      capability: 'ai.habit',
      args: { action: 'set', kind: 'buy', target: '大米', below: 2, maxPriceYuan: 6.5 },
      requestId: reqId('habit-upsert'),
      dispatch: (child) => {
        calls.push({ name: child.name, args: child.arguments });
        return { ok: true, data: { id: 'hab-1' }, revision: 1, simulationTime: 0 };
      },
    });
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args.id).toBe('hab-1');
    expect(calls[0]!.args.expectedRevision).toBe(4);
    expect(calls[0]!.args.maxPrice).toBe(6.5);
  });

  test('ai.trade buy returns price-above-cap with candidates and zero legacy handle text', () => {
    const runtime = fresh('ai-native');
    const actor = Object.keys(runtime.state.world.agents)
      .sort()
      .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;
    const firstOffer = Object.values(runtime.state.world.residentCommerce?.offers ?? {}).find(
      (o) => o.active && o.unitPrice > 100,
    );
    if (firstOffer === undefined) return;
    const tooLowYuan = 0.01;
    const res = executeAiNativeTool({
      state: runtime.state,
      manifest: runtime.manifest,
      policies: runtime.manifest.worldPolicies as never,
      actorId: actor,
      capability: 'ai.trade',
      args: { act: 'buy', item: firstOffer.id, quantity: 1, priceYuan: tooLowYuan },
      requestId: reqId('trade-cap'),
      dispatch: () => ({ ok: false, error: 'unexpected', revision: 0, simulationTime: 0 }),
    }) as AiToolErr;
    expect(res.ok).toBe(false);
    expect(res.error).toBe('price-above-cap');
    expect(res.candidates?.length).toBeGreaterThan(0);
    expect(findForbiddenLegacyTerms(`${res.message}\n${res.next}`)).toEqual([]);
  });

  test('ai.pay anti-double-debit guard reports alreadySettled without calling payments.transfer', () => {
    const runtime = fresh('ai-native');
    const agents = Object.keys(runtime.state.world.agents).sort();
    const debtor = agents[0]!;
    const creditor = agents[1]!;
    const now = runtime.state.world.clock.now;
    let dispatched = 0;

    const stateWithSettled = {
      ...runtime.state,
      agreements: {
        agreements: {},
        obligations: {
          'A1.1': {
            id: 'A1.1',
            source: { kind: 'agreement', id: 'A1' },
            status: 'fulfilled',
            closedAt: now,
            debtorId: debtor,
            creditorId: creditor,
            content: { kind: 'money', amountCents: 5000 },
          },
        },
        openObligations: [],
        cases: {},
      },
    } as unknown as typeof runtime.state;

    const res = executeAiNativeTool({
      state: stateWithSettled,
      manifest: runtime.manifest,
      policies: runtime.manifest.worldPolicies as never,
      actorId: debtor,
      capability: 'ai.pay',
      args: { to: creditor, amountYuan: 50 },
      requestId: reqId('pay-double-guard'),
      dispatch: () => {
        dispatched += 1;
        return { ok: true, data: {}, revision: 1, simulationTime: now };
      },
    }) as AiToolOk<{ alreadySettled: boolean; obligationId: string }>;

    expect(dispatched).toBe(0);
    expect(res.ok).toBe(true);
    expect(res.data.alreadySettled).toBe(true);
    expect(res.data.obligationId).toBe('A1.1');
  });
});
