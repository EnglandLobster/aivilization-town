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
                    counter: true as const,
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
      .find(
        (id) =>
          legalCapacityOf(runtime.state, id) === 'full' &&
          runtime.state.world.agents[id]?.job === null,
      )!;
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
      const expectedCap = Math.min(
        postingFirm.maxEmployees,
        postingFirm.employeeAgentIds.length + 2,
      );
      expect(calls.at(-1)!.args.openSlots).toBe(expectedCap);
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

describe('lr42/lr43 6h real failure regressions', () => {
  test('query views hide empty shelves for buyers, hide full firms in jobs browse, expose availableRecipes and gov proposalActionKinds', () => {
    const runtime = fresh('ai-native');
    const actor = Object.keys(runtime.state.world.agents).sort()[0]!;
    const firms = Object.values(runtime.state.world.enterprises);
    const openFirm = firms[0]!;
    const fullFirm = firms[1]!;
    const owner = openFirm.ownerAgentId;

    const patchedOffers = {
      ...(runtime.state.world.residentCommerce?.offers ?? {}),
      'empty-counter-1': {
        id: 'empty-counter-1',
        kind: 'goods' as const,
        at: 0,
        active: true,
        revision: 1,
        sellerId: owner,
        sellerAccount: { kind: 'enterprise' as const, id: openFirm.enterpriseId },
        commodity: '测试空货架',
        description: 'empty shelf',
        unitPrice: 500,
        maxQuantity: 10,
        shelf: 0,
        counter: true as const,
        placeId: openFirm.placeId ?? Object.keys(runtime.state.world.locations)[0]!,
      },
    };
    const patchedEnterprises = {
      ...runtime.state.world.enterprises,
      [openFirm.enterpriseId]: {
        ...openFirm,
        status: 'active' as const,
        jobPosting: { openSlots: 2, wageOffer: 16800, postedAt: 0 },
      },
      [fullFirm.enterpriseId]: {
        ...fullFirm,
        status: 'active' as const,
        ownerAgentId: 'other-owner' as typeof fullFirm.ownerAgentId,
        employeeAgentIds: [],
        jobPosting: { openSlots: 0, wageOffer: 16800, postedAt: 0 },
      },
      'fake-svc-firm': {
        ...openFirm,
        enterpriseId: 'fake-svc-firm',
        name: '测试职教中心',
        industryTag: 'education',
        productionRecipeId: 'class-hour',
        status: 'active' as const,
      },
    };
    const state = {
      ...runtime.state,
      world: {
        ...runtime.state.world,
        enterprises: patchedEnterprises,
        residentCommerce: {
          ...runtime.state.world.residentCommerce!,
          offers: patchedOffers,
        },
      },
    };

    const runQ = (args: Record<string, unknown>, asActor = actor) =>
      executeAiNativeTool({
        state,
        manifest: runtime.manifest,
        policies: {
          ...(runtime.manifest.worldPolicies as Record<string, unknown>),
          firmRecipes: [
            {
              id: 'make-tofu',
              industryTag: 'food-processing',
              inputs: { 大豆: 1 },
              outputs: { 豆腐: 2 },
              workMs: 1_800_000,
            },
          ],
        } as never,
        actorId: asActor,
        capability: 'ai.query',
        args,
        requestId: reqId('reg-q'),
        dispatch: () => ({ ok: true, data: {}, revision: 1, simulationTime: 0 }),
      });

    // Buyers do not see empty-shelf counter.
    const buyerMarket = runQ({ topic: 'market', target: '测试空货架' });
    expect(buyerMarket.ok).toBe(true);
    const buyerRows = (buyerMarket.ok ? (buyerMarket.data as { rows: unknown[] }).rows : []) ?? [];
    expect(buyerRows.some((r) => (r as { offerId?: string }).offerId === 'empty-counter-1')).toBe(
      false,
    );

    // Owner viewing scope="mine" still sees their empty-shelf counter to manage/restock.
    const ownerMarket = runQ({ topic: 'market', scope: 'mine', target: '测试空货架' }, owner);
    expect(ownerMarket.ok).toBe(true);
    const ownerRows = (ownerMarket.ok ? (ownerMarket.data as { rows: unknown[] }).rows : []) ?? [];
    expect(ownerRows.some((r) => (r as { offerId?: string }).offerId === 'empty-counter-1')).toBe(
      true,
    );

    // Jobs browse hides fullFirm (openSlots=0) while showing openFirm (openSlots=2).
    const jobsRes = runQ({ topic: 'jobs' });
    expect(jobsRes.ok).toBe(true);
    const ej = (
      jobsRes.ok
        ? (jobsRes.data as { enterpriseJobs: { enterpriseId: string }[] }).enterpriseJobs
        : []
    ).map((x) => x.enterpriseId);
    expect(ej).toContain(openFirm.enterpriseId);
    expect(ej).not.toContain(fullFirm.enterpriseId);

    // Targeted jobs query still reveals fullFirm with openSlots=0.
    const jobsTarget = runQ({ topic: 'jobs', target: fullFirm.enterpriseId });
    expect(jobsTarget.ok).toBe(true);
    const targetList = jobsTarget.ok
      ? (jobsTarget.data as { enterpriseJobs: { enterpriseId: string; openSlots: number }[] })
          .enterpriseJobs
      : [];
    expect(
      targetList.some((x) => x.enterpriseId === fullFirm.enterpriseId && x.openSlots === 0),
    ).toBe(true);

    // Business view clears stale fake-service productionRecipeId and exposes availableRecipes.
    const bizRes = runQ({ topic: 'business', target: 'fake-svc-firm' });
    expect(bizRes.ok).toBe(true);
    const svcFirm = (
      bizRes.ok ? (bizRes.data as { firms: Record<string, unknown>[] }).firms : []
    )[0];
    expect(svcFirm?.productionRecipeId).toBeNull();
    expect(svcFirm?.productionMode).toBe('service-order');
    expect(svcFirm?.availableRecipes).toEqual([]);

    // Gov view exposes proposalActionKinds.
    const govRes = runQ({ topic: 'gov' });
    expect(govRes.ok).toBe(true);
    const kinds = govRes.ok
      ? (govRes.data as { proposalActionKinds: unknown[] }).proposalActionKinds
      : [];
    expect(kinds.length).toBeGreaterThanOrEqual(3);
  });

  test('business.set_line resolves output names, is idempotent, guides retail/service firms; work routes to live.work; claim_wage auto-locates claim', () => {
    const runtime = fresh('ai-native');
    const actor = Object.keys(runtime.state.world.agents).sort()[0]!;
    const baseFirm = Object.values(runtime.state.world.enterprises)[0]!;
    const actorBrand = actor as typeof baseFirm.ownerAgentId;
    const { productionRecipeId: _omit, ...baseFirmWithoutRecipe } = baseFirm;
    void _omit;
    const state = {
      ...runtime.state,
      world: {
        ...runtime.state.world,
        enterprises: {
          ...runtime.state.world.enterprises,
          'tofu-firm': {
            ...baseFirm,
            enterpriseId: 'tofu-firm',
            name: '豆腐坊',
            ownerAgentId: actorBrand,
            industryTag: 'food-processing',
            productionRecipeId: 'make-tofu',
            status: 'active' as const,
            earnedPayroll: {
              policyVersion: 'enterprise-earned-payroll-v1' as const,
              revision: 1,
              legacyUnattributedAmount: 0,
              claims: {
                'claim-1': {
                  id: 'claim-1',
                  actorId: actorBrand,
                  laborId: 'labor-1',
                  revision: 3,
                  startedAt: 1000,
                  settledAt: 2000,
                  plannedMs: 3600000,
                  totalWageCents: 2000,
                  elapsedMs: 3600000,
                  earnedCents: 2000,
                  paidCents: 0,
                  status: 'ended' as const,
                },
              },
            },
          },
          'mill-firm': {
            ...baseFirm,
            enterpriseId: 'mill-firm',
            name: '小磨坊',
            ownerAgentId: actorBrand,
            industryTag: 'food-processing',
            productionRecipeId: 'mill-flour',
            status: 'active' as const,
          },
          'retail-firm': {
            ...baseFirmWithoutRecipe,
            enterpriseId: 'retail-firm',
            name: '日杂店',
            ownerAgentId: actorBrand,
            industryTag: 'retail',
            status: 'active' as const,
          },
        },
      },
    };
    const policies = {
      ...(runtime.manifest.worldPolicies as Record<string, unknown>),
      firmRecipes: [
        {
          id: 'make-tofu',
          industryTag: 'food-processing',
          inputs: { 大豆: 1 },
          outputs: { 豆腐: 2 },
          workMs: 1_800_000,
        },
        {
          id: 'mill-flour',
          industryTag: 'food-processing',
          inputs: { 小麦: 1 },
          outputs: { 面粉: 2 },
          workMs: 1_800_000,
        },
      ],
    };

    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const runBiz = (args: Record<string, unknown>) =>
      executeAiNativeTool({
        state,
        manifest: runtime.manifest,
        policies: policies as never,
        actorId: actor,
        capability: 'ai.business',
        args,
        requestId: reqId('reg-biz'),
        dispatch: (child) => {
          calls.push({ name: child.name, args: child.arguments });
          return { ok: true, data: {}, revision: 1, simulationTime: 0 };
        },
      });

    // Idempotent already-making
    const idem = runBiz({ act: 'set_line', firmId: 'tofu-firm', target: 'make-tofu' });
    expect(idem.ok).toBe(true);
    expect(idem.ok ? (idem.data as { alreadyMaking?: boolean }).alreadyMaking : false).toBe(true);

    // Output commodity name deterministically resolves to recipeId
    const byName = runBiz({ act: 'set_line', firmId: 'mill-firm', target: '豆腐' });
    expect(byName.ok).toBe(true);
    expect(calls.at(-1)).toEqual({
      name: 'world.set_production_line',
      args: { enterpriseId: 'mill-firm', recipeId: 'make-tofu' },
    });

    // Unknown recipe returns valid recipe candidates
    const unk = runBiz({ act: 'set_line', firmId: 'mill-firm', target: '不存在配方' });
    expect(unk.ok).toBe(false);
    expect(unk.ok ? [] : unk.candidates?.map((c) => c.id)).toContain('make-tofu');

    // Retail firm explains no set_line needed
    const retail = runBiz({ act: 'set_line', firmId: 'retail-firm', target: '日用品' });
    expect(retail.ok).toBe(false);
    expect(retail.ok ? '' : retail.error).toBe('no-recipe-for-industry');

    // business.work routes directly to world.work
    const workRes = runBiz({ act: 'work', firmId: 'tofu-firm', target: 'make-tofu', quantity: 4 });
    expect(workRes.ok).toBe(true);
    expect(calls.at(-1)!.name).toBe('world.work');

    // claim_wage auto-locates claim-1 and expectedRevision=3
    const claimRes = runBiz({ act: 'claim_wage', firmId: 'tofu-firm' });
    expect(claimRes.ok).toBe(true);
    expect(calls.at(-1)).toEqual({
      name: 'world.claim_wage',
      args: { id: 'claim-1', expectedRevision: 3 },
    });
  });

  test('live.wake auto-locates rest session or returns alreadyAwake; live.eat handles generic food words', () => {
    const runtime = fresh('ai-native');
    const actor = Object.keys(runtime.state.world.agents).sort()[0]!;
    const calls: { name: string; args: Record<string, unknown> }[] = [];

    const runLive = (state: typeof runtime.state, args: Record<string, unknown>) =>
      executeAiNativeTool({
        state,
        manifest: runtime.manifest,
        policies: {
          ...(runtime.manifest.worldPolicies as Record<string, unknown>),
          satietyRecoveryByCommodity: { 大米: 25 },
        } as never,
        actorId: actor,
        capability: 'ai.live',
        args,
        requestId: reqId('reg-live'),
        dispatch: (child) => {
          calls.push({ name: child.name, args: child.arguments });
          return { ok: true, data: {}, revision: 1, simulationTime: 0 };
        },
      });

    // Already awake -> idempotent ok
    const awakeRes = runLive(runtime.state, { act: 'wake' });
    expect(awakeRes.ok).toBe(true);
    expect(awakeRes.ok ? (awakeRes.data as { alreadyAwake?: boolean }).alreadyAwake : false).toBe(
      true,
    );

    // Active rest session -> forwards id + expectedRevision
    const sleepingState = {
      ...runtime.state,
      world: {
        ...runtime.state.world,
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
      },
    };
    const wakeRes = runLive(sleepingState, { act: 'wake' });
    expect(wakeRes.ok).toBe(true);
    expect(calls.at(-1)).toEqual({
      name: 'world.stop_rest',
      args: { id: 'rest-42', expectedRevision: 7 },
    });

    // Generic food word "早餐" falls back to edible item in inventory
    const fedState = {
      ...runtime.state,
      world: {
        ...runtime.state.world,
        agents: {
          ...runtime.state.world.agents,
          [actor]: {
            ...runtime.state.world.agents[actor]!,
            inventory: { 大米: 2 },
          },
        },
      },
    };
    const eatRes = runLive(fedState, { act: 'eat', target: '早餐' });
    expect(eatRes.ok).toBe(true);
    expect(calls.at(-1)).toEqual({
      name: 'world.eat',
      args: { commodityName: '大米', quantity: 1 },
    });
  });

  test('trade.buy routes all offers to unified orders.buy-now, skips empty shelves, enforces cap; reprice routes directly to offers.reprice', () => {
    const runtime = fresh('ai-native');
    const actor = Object.keys(runtime.state.world.agents).sort()[0]!;
    const placeA = Object.keys(runtime.state.world.locations)[0]!;
    const placeB = Object.keys(runtime.state.world.locations)[1]!;
    const calls: { name: string; args: Record<string, unknown> }[] = [];

    const sellerId = Object.keys(runtime.state.world.agents).sort()[1]!;
    const state = {
      ...runtime.state,
      world: {
        ...runtime.state.world,
        agents: {
          ...runtime.state.world.agents,
          [sellerId]: {
            ...runtime.state.world.agents[sellerId]!,
            inventory: {
              ...runtime.state.world.agents[sellerId]!.inventory,
              大米: 10,
            },
          },
        },
        residentCommerce: {
          ...runtime.state.world.residentCommerce!,
          offers: {
            'stall-rice': {
              id: 'stall-rice',
              kind: 'goods' as const,
              at: 0,
              active: true,
              revision: 2,
              sellerId,
              commodity: '大米',
              description: 'stall',
              unitPrice: 600,
              maxQuantity: 10,
              placeId: placeA,
            },
            'auto-counter:grocery:日用品:1': {
              id: 'auto-counter:grocery:日用品:1',
              kind: 'goods' as const,
              at: 0,
              active: true,
              revision: 1,
              sellerId: actor,
              sellerAccount: { kind: 'enterprise' as const, id: 'grocery' },
              commodity: '日用品',
              description: 'auto',
              unitPrice: 1200,
              maxQuantity: 5,
              shelf: 5,
              counter: true as const,
              placeId: placeA,
            },
            'empty-noodle': {
              id: 'empty-noodle',
              kind: 'goods' as const,
              at: 0,
              active: true,
              revision: 1,
              sellerId: 'other-seller',
              commodity: '挂面',
              description: 'empty',
              unitPrice: 400,
              maxQuantity: 0,
              shelf: 0,
              counter: true as const,
              placeId: placeA,
            },
            'stock-noodle-b': {
              id: 'stock-noodle-b',
              kind: 'goods' as const,
              at: 0,
              active: true,
              revision: 1,
              sellerId: 'other-seller',
              commodity: '挂面',
              description: 'in stock',
              unitPrice: 500,
              maxQuantity: 5,
              shelf: 5,
              counter: true as const,
              placeId: placeB,
            },
          },
        },
      },
    };

    const runTrade = (args: Record<string, unknown>) =>
      executeAiNativeTool({
        state,
        manifest: runtime.manifest,
        policies: runtime.manifest.worldPolicies as never,
        actorId: actor,
        capability: 'ai.trade',
        args,
        requestId: reqId('reg-tr'),
        dispatch: (child) => {
          calls.push({ name: child.name, args: child.arguments });
          return { ok: true, data: {}, revision: 1, simulationTime: 0 };
        },
      });

    // Non-counter offer routes directly to unified orders.buy-now (zero orders.create deadlock patch)
    const stallBuy = runTrade({ act: 'buy', item: 'stall-rice', quantity: 1 });
    expect(stallBuy.ok).toBe(true);
    expect(calls.at(-1)!.name).toBe('orders.buy-now');

    // Cap respected: 5元 < 6元 refuses without dispatching
    const capped = runTrade({ act: 'buy', item: '大米', place: placeA, quantity: 1, priceYuan: 5 });
    expect(capped.ok).toBe(false);
    expect(capped.ok ? '' : capped.error).toBe('price-above-cap');

    // Empty counter at placeA returns offer-not-found with placeB in-stock candidates
    const missed = runTrade({ act: 'buy', item: '挂面', place: placeA, quantity: 1 });
    expect(missed.ok).toBe(false);
    expect(missed.ok ? [] : missed.candidates?.map((c) => c.id)).toContain('stock-noodle-b');

    // Legacy non-ASCII auto-counter reprice routes directly to offers.reprice (zero adapter workaround patch)
    const repriceRes = runTrade({
      act: 'reprice',
      item: 'auto-counter:grocery:日用品:1',
      priceYuan: 13.5,
    });
    expect(repriceRes.ok).toBe(true);
    expect(calls.at(-1)).toEqual({
      name: 'offers.reprice',
      args: { id: 'auto-counter:grocery:日用品:1', expectedRevision: 1, unitPrice: 13.5 },
    });
  });

  test('say.post defaults to app-community; bank gives no-commercial-bank; gov.propose/decree refuse free text cleanly; propose lists missing fields', () => {
    const runtime = fresh('ai-native');
    const actor = Object.keys(runtime.state.world.agents).sort()[0]!;
    const calls: { name: string; args: Record<string, unknown> }[] = [];

    const runTool = (capability: string, args: Record<string, unknown>, dispatchResp?: unknown) =>
      executeAiNativeTool({
        state: runtime.state,
        manifest: runtime.manifest,
        policies: runtime.manifest.worldPolicies as never,
        actorId: actor,
        capability,
        args,
        requestId: reqId('reg-misc'),
        dispatch: (child) => {
          calls.push({ name: child.name, args: child.arguments });
          if (dispatchResp !== undefined) return dispatchResp as never;
          return { ok: true, data: {}, revision: 1, simulationTime: 0 };
        },
      });

    // say.post without `to` lands on real board space (never nonexistent 'plaza')
    const postRes = runTool('ai.say', { kind: 'post', title: '开业', text: '欢迎光临' });
    expect(postRes.ok).toBe(true);
    expect(calls.at(-1)!.name).toBe('files.create');
    expect(calls.at(-1)!.args.spaceId).not.toBe('plaza');

    // Unknown board space returns candidates
    const badBoard = runTool('ai.say', { kind: 'post', to: 'board:nonexistent', text: 'hi' });
    expect(badBoard.ok).toBe(false);
    expect(badBoard.ok ? '' : badBoard.error).toBe('board-not-found');
    expect(badBoard.ok ? 0 : (badBoard.candidates?.length ?? 0)).toBeGreaterThan(0);

    // Commercial bank act when town has no commercial bank gives clear guidance
    const bankRes = runTool('ai.bank', { act: 'account_open' });
    expect(bankRes.ok).toBe(false);
    expect(bankRes.ok ? '' : bankRes.error).toBe('no-commercial-bank');

    // gov.propose free text returns actionable refusal without fabricating fiscal numbers
    const govRes = runTool('ai.gov', { act: 'propose', text: '设轻省岗位' });
    expect(govRes.ok).toBe(false);
    expect(govRes.ok ? '' : govRes.error).toBe('gov-propose-needs-structured-action');

    // propose template-values-missing spells out missing field names & labels
    const other = Object.keys(runtime.state.world.agents).sort()[1]!;
    const propRes = runTool(
      'ai.propose',
      { to: other, template: 'employ', text: '雇你', values: { wage: 200 } },
      {
        ok: false,
        error: 'agreement:template-values-missing',
        data: {
          missing: ['place', 'occupation'],
          values: { place: '场所 ID', occupation: '岗位' },
        },
        revision: 1,
        simulationTime: 0,
      },
    );
    expect(propRes.ok).toBe(false);
    expect(propRes.ok ? '' : propRes.message).toContain('place（场所 ID）');
    expect(propRes.ok ? '' : propRes.message).toContain('occupation（岗位）');
  });

  test('executors auto-supply expectedRevision for orders, deposits, and governance.vote and never leak missing-argument:expectedRevision', () => {
    const runtime = fresh('ai-native');
    const [seller, buyer] = Object.keys(runtime.state.world.agents).sort() as [string, string];
    const now = runtime.state.world.clock.now;
    const placeId = runtime.state.world.agents[seller]!.locationId!;
    (
      runtime.state.world as { residentCommerce: typeof runtime.state.world.residentCommerce }
    ).residentCommerce = {
      ...runtime.state.world.residentCommerce!,
      orders: {
        ...runtime.state.world.residentCommerce!.orders,
        'ord-inperson-paid': {
          id: 'ord-inperson-paid',
          offerId: 'o1',
          offerRevision: 1,
          sellerId: seller,
          buyerId: buyer,
          kind: 'goods',
          deliveryMode: 'in-person',
          placeId,
          commodity: '大米',
          terms: '大米',
          quantity: 2,
          total: 1000,
          revision: 3,
          status: 'paid',
          escrow: 1000,
          stockHeld: 2,
          paid: 1000,
          refunded: 0,
          delivered: false,
          at: now,
          statements: [],
        },
        'ord-shipped-paid': {
          id: 'ord-shipped-paid',
          offerId: 'o2',
          offerRevision: 1,
          sellerId: seller,
          buyerId: buyer,
          kind: 'goods',
          deliveryMode: 'shipped',
          pickupPointId: placeId,
          placeId,
          commodity: '茶叶',
          terms: '茶叶',
          quantity: 1,
          total: 1200,
          revision: 5,
          status: 'paid',
          escrow: 1200,
          stockHeld: 1,
          paid: 1200,
          refunded: 0,
          delivered: false,
          at: now,
          statements: [],
        },
        'ord-draft-pending': {
          id: 'ord-draft-pending',
          offerId: 'o3',
          offerRevision: 1,
          sellerId: seller,
          buyerId: buyer,
          kind: 'goods',
          deliveryMode: 'in-person',
          placeId,
          commodity: '猪肉',
          terms: '猪肉',
          quantity: 2,
          total: 2000,
          revision: 2,
          status: 'pending',
          escrow: 0,
          stockHeld: 0,
          paid: 0,
          refunded: 0,
          delivered: false,
          at: now,
          statements: [],
        },
      },
      deposits: {
        ...runtime.state.world.residentCommerce!.deposits,
        'dep-1': {
          id: 'dep-1',
          payerId: buyer,
          beneficiaryId: seller,
          amount: 500,
          held: 500,
          purpose: '押金',
          status: 'held',
          revision: 4,
          at: now,
        },
      },
    };
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const run = (capability: string, args: Record<string, unknown>, actorId = seller) =>
      executeAiNativeTool({
        state: runtime.state,
        manifest: runtime.manifest,
        policies: runtime.manifest.worldPolicies as never,
        actorId,
        capability,
        args,
        requestId: reqId('rev-pass'),
        dispatch: (child) => {
          calls.push({ name: child.name, args: child.arguments });
          if (child.name === 'orders.deliver' && child.arguments.id === 'ord-draft-pending') {
            return {
              ok: false,
              error: 'seller-paid-required',
              revision: 1,
              simulationTime: now,
            };
          }
          return { ok: true, data: {}, revision: 1, simulationTime: now };
        },
      });

    // In-person order_deliver auto-supplies expectedRevision=3
    expect(run('ai.trade', { act: 'order_deliver', item: 'ord-inperson-paid' }).ok).toBe(true);
    expect(calls.at(-1)).toEqual({
      name: 'orders.deliver',
      args: { id: 'ord-inperson-paid', expectedRevision: 3, content: '已交付 大米 ×2' },
    });

    // Shipped order_deliver routes through parcels.send with expectedRevision=5
    const prevLogistics = runtime.state.world.residentLogistics;
    (runtime.state.world as { residentLogistics: unknown }).residentLogistics = prevLogistics ?? {};
    expect(run('ai.trade', { act: 'order_deliver', item: 'ord-shipped-paid' }).ok).toBe(true);
    expect(calls.at(-1)).toEqual({
      name: 'parcels.send',
      args: { orderId: 'ord-shipped-paid', expectedRevision: 5, tier: 'standard' },
    });
    (runtime.state.world as { residentLogistics: unknown }).residentLogistics = prevLogistics;

    // Commodity name passed to order_deliver/confirm/refund returns order-not-found with candidates (never missing-argument:expectedRevision)
    const deliverBad = run('ai.trade', { act: 'order_deliver', item: '猪肉' });
    expect(deliverBad.ok).toBe(false);
    expect(deliverBad.ok ? '' : deliverBad.error).toBe('order-not-found');
    expect(deliverBad.ok ? [] : deliverBad.candidates?.map((c) => c.id)).toContain(
      'ord-inperson-paid',
    );
    const confirmBad = run('ai.trade', { act: 'order_confirm', item: '猪肉' }, buyer);
    expect(confirmBad.ok).toBe(false);
    expect(confirmBad.ok ? '' : confirmBad.error).toBe('order-not-found');
    const refundBad = run('ai.trade', { act: 'order_refund', item: '猪肉' });
    expect(refundBad.ok).toBe(false);
    expect(refundBad.ok ? '' : refundBad.error).toBe('order-not-found');

    // Pending draft order: deliver hits seller-paid-required with order_refund hint; seller refund cancels it
    const deliverPending = run('ai.trade', { act: 'order_deliver', item: 'ord-draft-pending' });
    expect(deliverPending.ok).toBe(false);
    expect(deliverPending.ok ? '' : deliverPending.error).toBe('seller-paid-required');
    expect(deliverPending.ok ? '' : deliverPending.next).toContain('order_refund');

    expect(run('ai.trade', { act: 'order_refund', item: 'ord-draft-pending' }).ok).toBe(true);
    expect(calls.at(-1)).toEqual({
      name: 'orders.cancel',
      args: { id: 'ord-draft-pending', expectedRevision: 2 },
    });

    // Deposit release/settle auto-supply expectedRevision=4; missing returns deposit-not-found
    expect(run('ai.bank', { act: 'deposit_release', target: 'dep-1' }).ok).toBe(true);
    expect(calls.at(-1)).toEqual({
      name: 'deposits.release',
      args: { id: 'dep-1', expectedRevision: 4 },
    });
    expect(run('ai.bank', { act: 'deposit_settle', target: 'dep-1' }, buyer).ok).toBe(true);
    expect(calls.at(-1)).toEqual({
      name: 'deposits.settle',
      args: { id: 'dep-1', expectedRevision: 4 },
    });
    const missingDep = run('ai.bank', { act: 'deposit_release', target: 'dep-missing' });
    expect(missingDep.ok).toBe(false);
    expect(missingDep.ok ? '' : missingDep.error).toBe('deposit-not-found');

    // gov.vote auto-supplies proposal revision; missing returns public-proposal-not-found
    if (runtime.state.world.publicGovernance !== undefined) {
      (runtime.state.world.publicGovernance.authority.proposals as Record<string, unknown>)[
        'prop-rev-test'
      ] = {
        id: 'prop-rev-test',
        revision: 6,
      };
      expect(run('ai.gov', { act: 'vote', target: 'prop-rev-test', value: 'yes' }).ok).toBe(true);
      expect(calls.at(-1)).toEqual({
        name: 'governance.vote',
        args: { id: 'prop-rev-test', expectedRevision: 6, choice: 'yes' },
      });
    }
    const missingProp = run('ai.gov', { act: 'vote', target: 'prop-missing', value: 'yes' });
    expect(missingProp.ok).toBe(false);
    expect(missingProp.ok ? '' : missingProp.error).toBe('public-proposal-not-found');
  });
});
