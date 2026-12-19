import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { residentIdentity } from '../residentIdentity';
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

const freshWithLr40Policies = () => {
  const root = mkdtempSync(join(tmpdir(), 'ainative-lr40-'));
  roots.push(root);
  const base = createTownManifest({ profile: 'county-g2', count: 150 });
  const manifest = {
    ...base,
    policy: {
      ...base.policy,
      interrupts: {
        version: 'resident-interrupts-v1' as const,
        bodyThresholds: { energy: 20, health: 20, satiety: 20 },
        checkpointIntervalMs: 3_600_000,
        deferRemoteMessagesDuringSleep: true,
        maxCheckpointWakesPerDay: 12,
        maxPendingSignals: 20,
        maxSocialWakesPerDay: 6,
        reflectionDayFraction: 0.8333333333333334,
      },
      body: {
        version: 'resident-body-v1' as const,
        acceptShorthandLegs: true,
        defaultWalkInSoleSettlement: true,
        maxIntentLifetimeMs: 172_800_000,
        maxLegs: 12,
        maxWalkLegMs: 3_600_000,
      },
      routines: {
        version: 'resident-routines-v1' as const,
        defaultWalkInSoleSettlement: true,
        kinds: ['eat', 'sleep', 'commute-work', 'watch', 'buy'] as const,
        maxLegsPerRoutine: 6,
        maxRoutines: 8,
      },
    },
  };
  const runtime = new OpenSocietyRuntime(root, manifest, undefined, { toolSet: 'ai-native' });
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

    const firstOffer = Object.values(runtime.state.world.residentCommerce?.offers ?? {}).find(
      (o) => o.active && o.counter === true && o.sellerId !== actor && o.placeId !== undefined,
    );
    const commodity = firstOffer?.commodity ?? '大米';
    const baseOffers = runtime.state.world.residentCommerce?.offers ?? {};
    const stateWithHabit = {
      ...runtime.state,
      world: {
        ...runtime.state.world,
        residentCommerce: {
          ...runtime.state.world.residentCommerce!,
          offers:
            firstOffer !== undefined
              ? baseOffers
              : {
                  ...baseOffers,
                  'counter-rice-test': {
                    id: 'counter-rice-test',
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
                },
        },
      },
      residents: {
        ...runtime.state.residents,
        [actor]: {
          ...runtime.state.residents[actor]!,
          routines: [
            {
              id: 'hab-1',
              revision: 4,
              status: 'active' as const,
              spec: { kind: 'buy' as const, commodity, below: 1, maxPrice: 600 },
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
      args: { action: 'set', kind: 'buy', target: commodity, below: 2, maxPriceYuan: 6.5 },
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
    expect(calls[0]!.args.maxUnitPrice).toBe(6.5);
    expect(calls[0]!.args.offerId).toBeTruthy();
    expect(calls[0]!.args.placeId).toBeTruthy();
    expect(calls[0]!.args.travelMode).toBe('walk');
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

describe('lr40/lr41 real Qwen4 payload regression suite', () => {
  test('ai.live sleep, work, eat, exam, and outwork_depart map exact canonical fields and defaults', () => {
    const runtime = fresh('ai-native');
    const actor = Object.keys(runtime.state.world.agents)
      .sort()
      .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;
    runtime.beginTurn(actor);

    // Real lr40 sleep payloads (omitted quantity, hours, seconds, numeric string target).
    const sleepCalls: { name: string; args: Record<string, unknown> }[] = [];
    for (const payload of [
      { act: 'sleep' },
      { act: 'sleep', quantity: 8 },
      { act: 'sleep', target: '8', note: '在中心小学过夜，天亮再找工作' },
      { act: 'sleep', target: '8', quantity: 28800 },
    ]) {
      const res = executeAiNativeTool({
        state: runtime.state,
        manifest: runtime.manifest,
        policies: runtime.manifest.worldPolicies as never,
        actorId: actor,
        capability: 'ai.live',
        args: payload,
        requestId: reqId('reg-sleep'),
        dispatch: (child) => {
          sleepCalls.push({ name: child.name, args: child.arguments });
          return { ok: true, data: {}, revision: 1, simulationTime: 0 };
        },
      });
      expect(res.ok).toBe(true);
    }
    expect(sleepCalls[0]!.name).toBe('world.sleep');
    expect(sleepCalls[0]!.args.durationSeconds).toBe(25200);
    expect(sleepCalls[1]!.args.durationSeconds).toBe(28800);
    expect(sleepCalls[2]!.args.durationSeconds).toBe(28800);
    expect(sleepCalls[3]!.args.durationSeconds).toBe(28800);

    // Real lr40/lr41 sleep at Day 1 00:20 -> wakes at 07:00 (24000s).
    const nightState = {
      ...runtime.state,
      world: {
        ...runtime.state.world,
        clock: { ...runtime.state.world.clock, now: 1_200_000 },
      },
    };
    const nightCalls: Record<string, unknown>[] = [];
    executeAiNativeTool({
      state: nightState,
      manifest: runtime.manifest,
      policies: runtime.manifest.worldPolicies as never,
      actorId: actor,
      capability: 'ai.live',
      args: { act: 'sleep' },
      requestId: reqId('reg-sleep-night'),
      dispatch: (child) => {
        nightCalls.push(child.arguments);
        return { ok: true, data: {}, revision: 1, simulationTime: 1_200_000 };
      },
    });
    expect(nightCalls[0]!.durationSeconds).toBe(24000);

    // Real lr40/lr41 work payloads -> laborSeconds + derived occupationName/enterpriseId.
    const employed = Object.keys(runtime.state.world.agents)
      .sort()
      .find(
        (id) =>
          legalCapacityOf(runtime.state, id) === 'full' &&
          runtime.state.world.agents[id]?.job !== null,
      )!;
    const workCalls: { name: string; args: Record<string, unknown> }[] = [];
    for (const payload of [
      { act: 'work', quantity: 1 },
      { act: 'work', target: 'grow-rice', quantity: 8 },
      { act: 'work', target: '职教教师', place: 'county-vocational' },
      { act: 'work', note: '五金工', quantity: 8 },
    ]) {
      const res = executeAiNativeTool({
        state: runtime.state,
        manifest: runtime.manifest,
        policies: runtime.manifest.worldPolicies as never,
        actorId: employed,
        capability: 'ai.live',
        args: payload,
        requestId: reqId('reg-work'),
        dispatch: (child) => {
          workCalls.push({ name: child.name, args: child.arguments });
          return { ok: true, data: {}, revision: 1, simulationTime: 0 };
        },
      });
      expect(res.ok).toBe(true);
    }
    for (const call of workCalls) {
      expect(call.name).toBe('world.work');
      expect(typeof call.args.laborSeconds).toBe('number');
      expect((call.args.laborSeconds as number) > 0).toBe(true);
      expect(typeof call.args.occupationName).toBe('string');
      expect((call.args.occupationName as string).length).toBeGreaterThan(0);
    }
    expect(workCalls[0]!.args.laborSeconds).toBe(3600);
    expect(workCalls[1]!.args.laborSeconds).toBe(28800);
    expect(workCalls[2]!.args.laborSeconds).toBe(14400);

    // Real lr41 eat & outwork_depart payloads.
    const miscCalls: { name: string; args: Record<string, unknown> }[] = [];
    expect(
      executeAiNativeTool({
        state: runtime.state,
        manifest: runtime.manifest,
        policies: runtime.manifest.worldPolicies as never,
        actorId: actor,
        capability: 'ai.live',
        args: { act: 'eat', target: '方便面', quantity: 1 },
        requestId: reqId('reg-eat'),
        dispatch: (child) => {
          miscCalls.push({ name: child.name, args: child.arguments });
          return { ok: true, data: {}, revision: 1, simulationTime: 0 };
        },
      }).ok,
    ).toBe(true);
    expect(miscCalls[0]).toEqual({
      name: 'world.eat',
      args: { commodityName: '方便面', quantity: 1 },
    });

    expect(
      executeAiNativeTool({
        state: runtime.state,
        manifest: runtime.manifest,
        policies: runtime.manifest.worldPolicies as never,
        actorId: actor,
        capability: 'ai.live',
        args: { act: 'outwork_depart', target: 'prefecture-factory' },
        requestId: reqId('reg-outwork'),
        dispatch: (child) => {
          miscCalls.push({ name: child.name, args: child.arguments });
          return { ok: true, data: {}, revision: 1, simulationTime: 0 };
        },
      }).ok,
    ).toBe(true);
    expect(miscCalls[1]).toEqual({
      name: 'world.outwork',
      args: { action: 'depart', destinationId: 'prefecture-factory', days: 30 },
    });
  });

  test('ai.go accepts canonical travel object, resolves enterprise IDs, and is idempotent when already here', () => {
    const runtime = freshWithLr40Policies();
    const actor = Object.keys(runtime.state.world.agents)
      .sort()
      .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;
    const currentPlace = runtime.state.world.agents[actor]!.locationId!;
    const otherPlace = Object.keys(runtime.state.world.locations).find(
      (id) => id !== currentPlace,
    )!;
    runtime.beginTurn(actor);

    // 1. Already here -> idempotent ok: true.
    const already = runtime.invoke(actor, {
      name: 'ai.go',
      arguments: { to: currentPlace },
      requestId: reqId('reg-go-here'),
    });
    expect(already.ok).toBe(true);
    expect((already.data as AiToolOk<{ alreadyHere: boolean }>).data.alreadyHere).toBe(true);

    // 2. Real lr40 payload against strict body town (NO body-input-v2!).
    const goRes = runtime.invoke(actor, {
      name: 'ai.go',
      arguments: { to: otherPlace, how: 'auto' },
      requestId: reqId('reg-go-auto'),
    });
    expect(goRes.ok, JSON.stringify(goRes)).toBe(true);

    // 3. Real lr40 payload targeting an enterprise ID resolves to its placeId cleanly.
    const ent = runtime.state.world.enterprises['cement-works'];
    if (ent !== undefined && ent.placeId !== undefined) {
      const entGo = runtime.invoke(actor, {
        name: 'ai.go',
        arguments: { to: 'cement-works' },
        requestId: reqId('reg-go-ent'),
      });
      if (!entGo.ok) {
        expect(entGo.error).toBe('walk-leg-exceeds-checkpoint-bound');
        expect((entGo.data as AiToolErr).next).toContain('分段前往');
      } else {
        expect(entGo.ok).toBe(true);
      }
    }
    const nearbyEnt = Object.values(runtime.state.world.enterprises).find(
      (e) => e.placeId !== undefined && e.placeId === otherPlace,
    );
    if (nearbyEnt !== undefined) {
      const nearRes = runtime.invoke(actor, {
        name: 'ai.go',
        arguments: { to: nearbyEnt.enterpriseId },
        requestId: reqId('reg-go-near-ent'),
      });
      expect(nearRes.ok, JSON.stringify(nearRes)).toBe(true);
    }
  });

  test('ai.habit real lr40/lr41 sleep/eat/commute-work/buy payloads succeed end-to-end', () => {
    const runtime = freshWithLr40Policies();
    const actor = Object.keys(runtime.state.world.agents)
      .sort()
      .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;
    runtime.beginTurn(actor);

    for (const payload of [
      { action: 'set', kind: 'sleep', at: '23:00', until: '06:00' },
      { action: 'set', kind: 'sleep', target: '23:00-06:00', at: '23:00', until: '06:00' },
      { action: 'set', kind: 'sleep', target: '23:00', until: '06:00' },
      { action: 'set', kind: 'sleep', until: '06:00', trigger: '23:00' },
      { action: 'set', kind: 'sleep', target: 'county-home-7', until: '06:30', triggerAt: '23:00' },
      { action: 'set', kind: 'eat', target: '大米', below: 40 },
    ]) {
      const res = runtime.invoke(actor, {
        name: 'ai.habit',
        arguments: payload,
        requestId: reqId('reg-habit'),
      });
      expect(res.ok, `payload=${JSON.stringify(payload)} res=${JSON.stringify(res)}`).toBe(true);
    }
  });

  test('ai.trade real lr40/lr41 buy/sell/import/export/reprice/stall payloads map exact schemas', () => {
    const runtime = fresh('ai-native');
    const actor = Object.keys(runtime.state.world.agents)
      .sort()
      .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;
    const calls: { name: string; args: Record<string, unknown> }[] = [];

    const run = (args: Record<string, unknown>) =>
      executeAiNativeTool({
        state: runtime.state,
        manifest: runtime.manifest,
        policies: runtime.manifest.worldPolicies as never,
        actorId: actor,
        capability: 'ai.trade',
        args,
        requestId: reqId('reg-trade'),
        dispatch: (child) => {
          calls.push({ name: child.name, args: child.arguments });
          return { ok: true, data: {}, revision: 1, simulationTime: 0 };
        },
      });

    // import with `item` or `commodity` alias -> world.import { commodityName, quantity, asEnterpriseId }
    expect(run({ act: 'import', item: '运输服务', asEnterpriseId: 'inn', quantity: 100 }).ok).toBe(
      true,
    );
    expect(calls.at(-1)).toEqual({
      name: 'world.import',
      args: { commodityName: '运输服务', quantity: 100, asEnterpriseId: 'inn' },
    });

    expect(run({ act: 'import', asEnterpriseId: 'gym', commodity: '茶叶', quantity: 10 }).ok).toBe(
      true,
    );
    expect(calls.at(-1)).toEqual({
      name: 'world.import',
      args: { commodityName: '茶叶', quantity: 10, asEnterpriseId: 'gym' },
    });

    // export with `commodity` alias
    expect(
      run({ act: 'export', asEnterpriseId: 'cement-works', commodity: '水泥', quantity: 90 }).ok,
    ).toBe(true);
    expect(calls.at(-1)).toEqual({
      name: 'world.export',
      args: { commodityName: '水泥', quantity: 90, asEnterpriseId: 'cement-works' },
    });

    // sell -> offers.publish { id, commodity, description, maxQuantity, unitPrice, ... }
    expect(
      run({ act: 'sell', item: '日用品', place: 'county-grocery', quantity: 100, priceYuan: 42 })
        .ok,
    ).toBe(true);
    expect(calls.at(-1)!.name).toBe('offers.publish');
    expect(calls.at(-1)!.args.maxQuantity).toBe(100);
    expect(typeof calls.at(-1)!.args.description).toBe('string');
    expect(typeof calls.at(-1)!.args.id).toBe('string');
    expect((calls.at(-1)!.args.id as string).length).toBeGreaterThan(0);

    // buy with asEnterpriseId -> orders.buy-now { id, offerId, offerRevision, quantity, asEnterpriseId }
    const activeOffer = Object.values(runtime.state.world.residentCommerce?.offers ?? {}).find(
      (o) => o.active,
    );
    if (activeOffer !== undefined) {
      expect(
        run({
          act: 'buy',
          item: activeOffer.id,
          asEnterpriseId: 'carpentry',
          quantity: 1,
        }).ok,
      ).toBe(true);
      expect(calls.at(-1)!.name).toBe('orders.buy-now');
      expect(typeof calls.at(-1)!.args.id).toBe('string');
      expect(calls.at(-1)!.args.asEnterpriseId).toBe('carpentry');
      expect('buyerAccount' in calls.at(-1)!.args).toBe(false);

      // reprice -> offers.reprice { id, expectedRevision, unitPrice }
      expect(run({ act: 'reprice', item: activeOffer.id, priceYuan: 99 }).ok).toBe(true);
      expect(calls.at(-1)).toEqual({
        name: 'offers.reprice',
        args: { id: activeOffer.id, expectedRevision: activeOffer.revision, unitPrice: 99 },
      });
    }

    // stall -> feature.invoke market.stall
    expect(run({ act: 'stall', place: 'county-grocery' }).ok).toBe(true);
    expect(calls.at(-1)!.name).toBe('feature.invoke');
    expect(calls.at(-1)!.args.operation).toBe('market.stall');

    // buy with explicit `port:` prefix routes cleanly to world.import
    expect(run({ act: 'buy', item: 'port:茶叶', asEnterpriseId: 'inn', quantity: 5 }).ok).toBe(
      true,
    );
    expect(calls.at(-1)).toEqual({
      name: 'world.import',
      args: { commodityName: '茶叶', quantity: 5, asEnterpriseId: 'inn' },
    });
  });

  test('ai.business real lr40/lr41 apply_job/post_job/set_line/set_policy payloads succeed cleanly', () => {
    const runtime = fresh('ai-native');
    const actor = Object.keys(runtime.state.world.agents)
      .sort()
      .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;
    const calls: { name: string; args: Record<string, unknown> }[] = [];

    const run = (
      args: Record<string, unknown>,
      hooks?: Parameters<typeof executeAiNativeTool>[0]['hooks'],
    ) =>
      executeAiNativeTool({
        state: runtime.state,
        manifest: runtime.manifest,
        policies: runtime.manifest.worldPolicies as never,
        actorId: actor,
        capability: 'ai.business',
        args,
        requestId: reqId('reg-biz'),
        ...(hooks === undefined ? {} : { hooks }),
        dispatch: (child) => {
          calls.push({ name: child.name, args: child.arguments });
          return { ok: true, data: {}, revision: 1, simulationTime: 0 };
        },
      });

    // apply_job targeting private enterprise -> world.join_enterprise (zero unknown-argument:enterpriseId)
    const privateFirm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.ownerAgentId !== undefined && e.ownerAgentId !== '' && e.ownerAgentId !== 'public',
    );
    if (privateFirm !== undefined) {
      expect(run({ act: 'apply_job', firmId: privateFirm.enterpriseId }).ok).toBe(true);
      expect(calls.at(-1)).toEqual({
        name: 'world.join_enterprise',
        args: { enterpriseId: privateFirm.enterpriseId },
      });
      expect(run({ act: 'apply_job', target: privateFirm.enterpriseId }).ok).toBe(true);
      expect(calls.at(-1)).toEqual({
        name: 'world.join_enterprise',
        args: { enterpriseId: privateFirm.enterpriseId },
      });
    }

    // post_job without amountYuan on a firm with existing wageOffer -> reuses wageOffer & openSlots
    const postingFirm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.jobPosting?.wageOffer !== undefined && e.jobPosting.wageOffer > 0,
    );
    if (postingFirm !== undefined) {
      expect(run({ act: 'post_job', firmId: postingFirm.enterpriseId, quantity: 2 }).ok).toBe(true);
      expect(calls.at(-1)!.name).toBe('world.post_job');
      expect(calls.at(-1)!.args.openSlots).toBe(2);
      expect(typeof calls.at(-1)!.args.wageOffer).toBe('number');
      expect('positions' in calls.at(-1)!.args).toBe(false);
    }

    // set_line without target returns clean aiErr instead of crashing with 400
    const missingLine = run({ act: 'set_line', firmId: 'gym' }) as AiToolErr;
    expect(missingLine.ok).toBe(false);
    expect(missingLine.error).toBe('missing-line-args');

    // set_policy tolerates LLM JSON string with trailing duplicate object (real lr41 payload!)
    let capturedPolicy: Readonly<Record<string, unknown>> | undefined;
    const rawPolicyStr =
      '{"autoRestock": true, "preferLocal": false, "cashReserveYuan": 5000, "skus": {"电": {"retailPriceYuan": 1.05, "targetShelf": 2000, "targetStock": 2000, "maxBuyPriceYuan": 0.84}}}, {"retailPriceYuan": 1.05}';
    const policyRes = run(
      { act: 'set_policy', firmId: 'power-station', policy: rawPolicyStr },
      {
        onSetEnterprisePolicy: ({ rawPolicy }) => {
          capturedPolicy = rawPolicy;
          return { ok: true, tool: 'business', data: rawPolicy };
        },
      },
    );
    expect(policyRes.ok).toBe(true);
    expect(capturedPolicy?.autoRestock).toBe(true);
    expect(capturedPolicy?.cashReserveYuan).toBe(5000);
  });

  test('ai.say resolves founding resident Chinese names and routes contact_exchange via feature.invoke', () => {
    const runtime = fresh('ai-native');
    const agentIds = Object.keys(runtime.state.world.agents).sort();
    expect(agentIds.length).toBeGreaterThanOrEqual(2);
    const actor = agentIds[0]!;
    const nameCounts = new Map<string, number>();
    for (const id of agentIds) {
      const nm = residentIdentity(runtime.state, runtime.manifest, id)?.displayName ?? id;
      nameCounts.set(nm, (nameCounts.get(nm) ?? 0) + 1);
    }
    const otherId = agentIds.find((id) => {
      if (id === actor) return false;
      const nm = residentIdentity(runtime.state, runtime.manifest, id)?.displayName ?? id;
      return nameCounts.get(nm) === 1;
    })!;
    const otherName =
      residentIdentity(runtime.state, runtime.manifest, otherId)?.displayName ?? otherId;
    const calls: { name: string; args: Record<string, unknown> }[] = [];

    const run = (args: Record<string, unknown>) =>
      executeAiNativeTool({
        state: runtime.state,
        manifest: runtime.manifest,
        policies: runtime.manifest.worldPolicies as never,
        actorId: actor,
        capability: 'ai.say',
        args,
        requestId: reqId('reg-say'),
        dispatch: (child) => {
          calls.push({ name: child.name, args: child.arguments });
          return { ok: true, data: {}, revision: 1, simulationTime: 0 };
        },
      });

    // Resolve founding resident by Chinese displayName!
    const talkRes = run({ to: otherName, text: '你好呀', kind: 'talk' });
    expect(talkRes.ok).toBe(true);
    expect(['nearby.speak', 'messages.send']).toContain(calls.at(-1)!.name);

    // contact_exchange routes through feature.invoke('contacts.exchange', { otherId }).
    const contactRes = run({
      to: otherName,
      text: '换个联系方式',
      kind: 'contact_exchange',
    });
    expect(contactRes.ok).toBe(true);
    expect(calls.at(-1)!.name).toBe('feature.invoke');
    expect(calls.at(-1)!.args.operation).toBe('contacts.exchange');
    expect(JSON.parse(calls.at(-1)!.args.payload as string)).toEqual({ otherId });
  });
});
