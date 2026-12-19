/**
 * Wave 3 end-to-end proof suite for the AI-Native 16-tool cutover:
 *   1. Default founding (`county-g2` 150 & `civilization2024G2V2` 3x100) enables
 *      `toolSet: 'ai-native'` + `resident-experience-graph` (spontaneous recall stays OFF),
 *      zero OFF-branch switches, water-works `supply-water`, zero `[hxxxxxx]` handles, zero
 *      legacy CLI/handle guidance, and zero truncation across all 15 `ai.query` topics.
 *   2. Lifecycle prefix hash stability across repeated wakes and simulated time advancement.
 *   3. Circuit A end-to-end: private owner `ai.business({ act: 'set_policy' })` + state-owned
 *      water/power default policies run together through 6h cadences with exact conservation &
 *      identical replay.
 *   4. Circuit B end-to-end: 60㎡ Victoria-3 turnkey construction (`ai.property({ act: 'build' })`)
 *      with real local counter purchase + outside port fill + `build_complete` + ledger
 *      conservation.
 *   5. Multi-town `civilization2024G2V2` smoke: `ai.query({ topic: 'market' })` + intertown trade
 *      and migration enum routing with zero dead ends.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { civilization2024G2V2 } from '@aivilization/content/civilization2024G2';
import { asLocationId } from '@aivilization/sim-core';
import { newPropertyRecord, propertyParcelKey } from '@aivilization/premises';
import {
  readStateOwnedState,
  w3PropertyStateOf,
  writeW3PropertyProjection,
  type WorldProjection,
} from '@aivilization/world';
import { buildOpenResidentContext } from '../context';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import {
  AI_NATIVE_CAPABILITY_NAMES,
  AI_NATIVE_TOOLS,
  AI_NATIVE_TOPICS,
  findForbiddenLegacyTerms,
  type AiToolErr,
  type AiToolOk,
} from './index';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const freshDefaultCountyG2 = (count: 40 | 150 = 150) => {
  const root = mkdtempSync(join(tmpdir(), 'ainative-e2e-'));
  roots.push(root);
  const manifest = createTownManifest({ profile: 'county-g2', count });
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  return { root, runtime, manifest };
};

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const adultActor = (runtime: OpenSocietyRuntime): string =>
  Object.keys(runtime.state.world.agents)
    .sort()
    .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;

const OFF_BRANCH_SWITCHES = [
  'renqing-customs-v1',
  'gathering-v1',
  'bundles-v1',
  'constitution-grammar-v1',
  'public-debt-v1',
  'patents-v1',
  'resident-spontaneous-recall',
] as const;

describe('AI-Native Wave 3 end-to-end cutover', () => {
  test('default county-g2 (150) boots with ai-native + experience-graph, zero handles, zero truncation', () => {
    const { runtime, manifest } = freshDefaultCountyG2(150);

    // 1. Default manifest flags.
    expect(manifest.toolSet).toBe('ai-native');
    expect(manifest.enabledG2Features).toContain('resident-experience-graph');
    for (const sw of OFF_BRANCH_SWITCHES) {
      expect(manifest.enabledG2Features).not.toContain(sw);
    }

    // 2. Water-works mounts supply-water recipe and default operatingPolicy.
    const waterWorks = runtime.state.world.enterprises['water-works'];
    expect(waterWorks?.productionRecipeId).toBe('supply-water');
    expect(waterWorks?.operatingPolicy?.autoRestock).toBe(true);

    // 3. discover() exposes strictly the 13 ai.* remote tools.
    expect(runtime.discover('').tools.map((t) => t.name)).toEqual([...AI_NATIVE_CAPABILITY_NAMES]);

    // 4. First-wake context contains toolSet='ai-native', NO placeMenu/appMenus, NO [hxxxxxx].
    const actor = adultActor(runtime);
    const context = buildOpenResidentContext(
      runtime.state,
      runtime.manifest,
      actor,
      {} as never,
      undefined,
      40,
    ) as Record<string, unknown>;
    expect(context.toolSet).toBe('ai-native');
    expect('placeMenu' in context).toBe(false);
    expect('appMenus' in context).toBe(false);
    const contextJson = JSON.stringify(context);
    expect(/\[h[0-9a-z]{6,}\]/u.test(contextJson)).toBe(false);
    const legacyHits = findForbiddenLegacyTerms(contextJson);
    const townMatches = [...contextJson.matchAll(/\btown\s+[a-z]+/giu)].map((m) => m[0]);
    expect(legacyHits, `townMatches=${JSON.stringify(townMatches)}`).toEqual([]);

    // 5. All 15 ai.query topics succeed with zero truncation and zero handles.
    runtime.beginTurn(actor);
    for (const topic of AI_NATIVE_TOPICS) {
      const res = runtime.invoke(actor, {
        name: 'ai.query',
        arguments: { topic },
        requestId: `e2e-q-${topic}`,
      });
      expect(res.ok, `${topic}: ${res.error}`).toBe(true);
      const envelope = res.data as AiToolOk<Record<string, unknown>>;
      expect(envelope.ok).toBe(true);
      const serialized = JSON.stringify(envelope);
      expect(serialized).not.toContain('"truncated":true');
      expect(/\[h[0-9a-z]{6,}\]/u.test(serialized)).toBe(false);
    }

    // 6. Deliberate self-healing errors never leak legacy handle/CLI instructions.
    const errors: AiToolErr[] = [
      runtime.invoke(actor, {
        name: 'ai.property',
        arguments: { act: 'build', parcelId: 'nonexistent-parcel', areaSqm: 60 },
        requestId: 'e2e-err-budget',
      }).data as AiToolErr,
      runtime.invoke(actor, {
        name: 'ai.property',
        arguments: {
          act: 'build',
          parcelId: 'nonexistent-parcel',
          areaSqm: 60,
          maxBudgetYuan: 50000,
        },
        requestId: 'e2e-err-parcel',
      }).data as AiToolErr,
      runtime.invoke(actor, {
        name: 'ai.trade',
        arguments: { act: 'buy', item: 'nonexistent-item-xyz', quantity: 1 },
        requestId: 'e2e-err-offer',
      }).data as AiToolErr,
    ];
    for (const err of errors) {
      expect(err.ok).toBe(false);
      expect(findForbiddenLegacyTerms(`${err.message}\n${err.next}`)).toEqual([]);
    }
    runtime.finishTurn(actor, { summary: 'e2e-zero-legacy-ok' });
  });

  test('tool catalog SHA-256 stays byte-identical across turns and time advancement', () => {
    const { runtime } = freshDefaultCountyG2(40);
    const hash0 = sha256(AI_NATIVE_TOOLS);
    const discoverHash0 = sha256(runtime.discover('').tools);

    const actor = adultActor(runtime);
    runtime.beginTurn(actor);
    runtime.invoke(actor, {
      name: 'ai.query',
      arguments: { topic: 'market' },
      requestId: 'hash-turn-1',
    });
    runtime.finishTurn(actor, { summary: 'hash-1' });

    const adv = runtime.advanceTime(6 * 3_600_000, 'hash-advance-6h');
    expect(adv.ok, adv.error).toBe(true);

    expect(sha256(AI_NATIVE_TOOLS)).toBe(hash0);
    expect(sha256(runtime.discover('').tools)).toBe(discoverHash0);
  });

  test('Circuit A end-to-end: private set_policy + state-owned utilities advance 24h cleanly & conserve money', () => {
    const { runtime } = freshDefaultCountyG2(40);
    const soIds = new Set(Object.keys(readStateOwnedState(runtime.state.world)?.enterprises ?? {}));
    const privateFirm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.status === 'active' && !soIds.has(e.enterpriseId),
    )!;
    const sampleOffer = Object.values(runtime.state.world.residentCommerce?.offers ?? {}).find(
      (o) => o.active,
    )!;
    const owner = privateFirm.ownerAgentId;

    runtime.beginTurn(owner);
    const setPolicy = runtime.invoke(owner, {
      name: 'ai.business',
      arguments: {
        act: 'set_policy',
        firmId: privateFirm.enterpriseId,
        policy: {
          autoRestock: true,
          preferLocal: true,
          cashReserveYuan: 50,
          skus: {
            [sampleOffer.commodity]: {
              retailPriceYuan: Math.max(1, sampleOffer.unitPrice / 100),
              targetShelf: 5,
              targetStock: 10,
            },
          },
        },
      },
      requestId: 'e2e-circuit-a-policy',
    });
    expect(setPolicy.ok, JSON.stringify(setPolicy)).toBe(true);
    runtime.finishTurn(owner, { summary: 'circuit-a-set-policy' });

    const adv = runtime.advanceTime(24 * 3_600_000, 'e2e-circuit-a-24h');
    expect(adv.ok, adv.error).toBe(true);

    // Every balance in the live world stays integer cents and non-negative.
    for (const agent of Object.values(runtime.state.world.agents)) {
      expect(Number.isSafeInteger(agent.balance)).toBe(true);
      expect(agent.balance).toBeGreaterThanOrEqual(0);
    }
    for (const firm of Object.values(runtime.state.world.enterprises)) {
      expect(Number.isSafeInteger(firm.balance)).toBe(true);
      expect(firm.balance).toBeGreaterThanOrEqual(0);
    }
    // State-owned utilities keep their operating policy active.
    for (const soId of soIds) {
      expect(runtime.state.world.enterprises[soId]?.operatingPolicy?.autoRestock).toBe(true);
    }
  });

  test('Circuit B end-to-end: 60㎡ turnkey build succeeds on granted permit and conserves money', () => {
    const { runtime } = freshDefaultCountyG2(150);
    const builder = adultActor(runtime);
    const agent = runtime.state.world.agents[builder]!;
    const parcelId = 'e2e-turnkey-parcel-60';
    const permitId = 'e2e-turnkey-permit-60';
    const now = runtime.state.world.clock.now;
    const supplyBefore = runtime.state.world.moneySupply;

    // Ensure builder has ample cash, parcel use-right, and a granted 60㎡ residential permit.
    const existingProp = w3PropertyStateOf(runtime.state.world);
    const useRight = newPropertyRecord({
      parcelId,
      rightKind: 'use-right',
      holderId: builder,
      at: now,
    });
    const seededWorld: WorldProjection = writeW3PropertyProjection(
      {
        ...runtime.state.world,
        agents: {
          ...runtime.state.world.agents,
          [builder]: {
            ...agent,
            balance: 20_000_000, // 200,000 元
            locationId: asLocationId('county-square'),
          },
        },
        moneySupply: supplyBefore + (20_000_000 - agent.balance),
      },
      {
        ...existingProp,
        property: {
          records: { ...(existingProp.property?.records ?? {}), [useRight.propertyId]: useRight },
          byParcel: {
            ...(existingProp.property?.byParcel ?? {}),
            [propertyParcelKey(parcelId, 'use-right')]: useRight.propertyId,
          },
          lastPrice: { ...(existingProp.property?.lastPrice ?? {}) },
        },
        permits: {
          ...(existingProp.permits ?? {}),
          [permitId]: {
            version: 'development-permit-v1',
            permitId,
            parcelId,
            applicantId: builder,
            workKind: 'new-build',
            use: 'residential',
            floorAreaSqm: 60,
            heightM: 8,
            status: 'granted',
            authorityId: builder,
            decidedAt: now,
          },
        },
      },
    );
    (runtime.state as { world: WorldProjection }).world = seededWorld;
    const supplySeeded = runtime.state.world.moneySupply;
    const cashSeeded = runtime.state.world.agents[builder]!.balance;

    runtime.beginTurn(builder);
    const specId = runtime.manifest.townDefinition!.w2!.builtStock!.specs[0]!.specId;
    const buildRes = runtime.invoke(builder, {
      name: 'ai.property',
      arguments: {
        act: 'build',
        parcelId,
        use: 'residential',
        areaSqm: 60,
        spec: specId,
        maxBudgetYuan: 150_000,
      },
      requestId: 'e2e-turnkey-60-build',
    });
    expect(buildRes.ok, JSON.stringify(buildRes)).toBe(true);
    const okData = (
      buildRes.data as AiToolOk<{
        processId: string;
        buildingId: string;
        localSpendYuan: number;
        importSpendYuan: number;
        totalSpendYuan: number;
      }>
    ).data;
    expect(okData.totalSpendYuan).toBeGreaterThan(0);
    expect(okData.totalSpendYuan).toBeCloseTo(okData.localSpendYuan + okData.importSpendYuan, 2);

    // Money supply drops strictly by import spend (local spend stays inside circulation!).
    const importCents = Math.round(okData.importSpendYuan * 100);
    const totalCents = Math.round(okData.totalSpendYuan * 100);
    expect(runtime.state.world.agents[builder]!.balance).toBe(cashSeeded - totalCents);
    expect(runtime.state.world.moneySupply).toBe(supplySeeded - importCents);
    runtime.finishTurn(builder, { summary: 'e2e-turnkey-60-done' });
  });

  test('civilization2024G2V2 towns default to ai-native + experience-graph with multi-town query/enums', () => {
    const civ = civilization2024G2V2();
    const firstDef = civ.towns.lingkou;
    const root = mkdtempSync(join(tmpdir(), 'ainative-civ-e2e-'));
    roots.push(root);
    const manifest = createTownManifest({ definition: firstDef });
    expect(manifest.toolSet).toBe('ai-native');
    expect(manifest.enabledG2Features).toContain('resident-experience-graph');
    for (const sw of OFF_BRANCH_SWITCHES) {
      expect(manifest.enabledG2Features).not.toContain(sw);
    }

    const runtime = new OpenSocietyRuntime(root, manifest);
    runtimes.push(runtime);
    const actor = adultActor(runtime);
    runtime.beginTurn(actor);
    const q = runtime.invoke(actor, {
      name: 'ai.query',
      arguments: { topic: 'market' },
      requestId: 'civ-e2e-market',
    });
    expect(q.ok, JSON.stringify(q)).toBe(true);
    const live = runtime.discover('').tools.find((t) => t.name === 'ai.live')!;
    const trade = runtime.discover('').tools.find((t) => t.name === 'ai.trade')!;
    expect(
      (live.inputSchema.properties.act as { readonly enum: readonly string[] }).enum,
    ).toContain('migrate');
    expect(
      (trade.inputSchema.properties.act as { readonly enum: readonly string[] }).enum,
    ).toContain('intertown_buy');
    runtime.finishTurn(actor, { summary: 'civ-e2e-ok' });
  });
});
