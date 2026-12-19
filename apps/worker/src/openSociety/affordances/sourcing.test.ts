import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test, beforeAll } from 'vitest';

// Legacy gen2 affordance-menu compatibility test; new towns default to toolSet: 'ai-native'.
let __prevToolSet: string | undefined;
beforeAll(() => {
  __prevToolSet = process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  process.env.AIVILIZATION_RESIDENT_TOOL_SET = 'gen2';
});
afterAll(() => {
  if (__prevToolSet === undefined) delete process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  else process.env.AIVILIZATION_RESIDENT_TOOL_SET = __prevToolSet;
});

import { w3PropertyStateOf, writeW3PropertyProjection } from '@aivilization/world';
import { industryStateOf, writeIndustryProjection } from '@aivilization/world';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function makeRuntime(): OpenSocietyRuntime {
  const dir = mkdtempSync(join(tmpdir(), 'g2-sourcing-'));
  roots.push(dir);
  return new OpenSocietyRuntime(dir, createTownManifest({ profile: 'county-g2', count: 150 }));
}

function adultNonOwner(runtime: OpenSocietyRuntime): string {
  const owners = new Set(
    Object.values(runtime.state.world.enterprises).map((e) => String(e.ownerAgentId)),
  );
  const found = Object.keys(runtime.state.residents)
    .filter((id) => legalCapacityOf(runtime.state, id) === 'full' && !owners.has(id))
    .sort(
      (a, b) =>
        (runtime.state.world.agents[b]?.balance ?? 0) -
        (runtime.state.world.agents[a]?.balance ?? 0),
    )[0];
  expect(found, 'an adult non-owner').toBeDefined();
  return found!;
}

function injectCounter(
  runtime: OpenSocietyRuntime,
  input: {
    readonly id: string;
    readonly commodity: string;
    readonly placeId: string;
    readonly unitPrice: number;
    readonly at?: number;
    readonly sellerId: string;
  },
): void {
  const mechanics = runtime.state.world.residentCommerce!;
  const offers = mechanics.offers as unknown as Record<string, Record<string, unknown>>;
  const template = Object.values(mechanics.offers).find(
    (offer) => offer.active && offer.counter === true,
  );
  expect(template, 'a template counter offer in the opening').toBeDefined();
  offers[input.id] = {
    ...template,
    active: true,
    counter: true,
    shelf: 100,
    maxQuantity: 100,
    revision: 1,
    at: input.at ?? 10_000,
    commodity: input.commodity,
    placeId: input.placeId,
    unitPrice: input.unitPrice,
    sellerId: input.sellerId,
    id: input.id,
  };
}

describe('sourcing facts and menu relevance', () => {
  test('market default puts a habit commodity ahead of unrelated counters without price-ranking', () => {
    const runtime = makeRuntime();
    try {
      const buyer = adultNonOwner(runtime);
      const seller =
        Object.values(runtime.state.world.enterprises)
          .map((e) => String(e.ownerAgentId))
          .find((id) => id !== buyer) ?? buyer;
      const commodities = ['白酒', '板材', '水泥', '钢材', '砖', '砂石', '家具', '工具', '鞋'];
      for (const [index, commodity] of commodities.entries())
        injectCounter(runtime, {
          id: `test-offer-${index}`,
          commodity,
          placeId: 'county-market',
          unitPrice: 1000 + index,
          at: 20_000 - index,
          sellerId: seller,
        });
      (runtime.state.world.agents as unknown as Record<string, { locationId: string | null }>)[
        buyer
      ]!.locationId = 'county-home-1';
      runtime.beginTurn(buyer);
      const fullLines: string[] = [];
      let cursor: string | null = null;
      let page = 0;
      do {
        const full = runtime.invoke(buyer, {
          name: 'affordances.look',
          arguments: { app: '市集', more: true, ...(cursor === null ? {} : { cursor }) },
          requestId: `relevance-full-${page++}`,
        });
        expect(full.ok, full.error).toBe(true);
        const data = full.data as { menu: string[]; nextCursor?: string | null };
        fullLines.push(...data.menu);
        cursor = typeof data.nextCursor === 'string' ? data.nextCursor : null;
      } while (cursor !== null && page < 40);
      const defaultValue = runtime.invoke(buyer, {
        name: 'affordances.look',
        arguments: { app: '市集' },
        requestId: 'relevance-default',
      });
      expect(defaultValue.ok, defaultValue.error).toBe(true);
      const defaultLines = (defaultValue.data as { menu: string[] }).menu;
      const counterGood = (line: string) => /有 (.+?) 卖，每份/u.exec(line)?.[1];
      const defaultGoods = new Set(
        defaultLines.map(counterGood).filter((good): good is string => good !== undefined),
      );
      const target = fullLines
        .map(counterGood)
        .find((good): good is string => good !== undefined && !defaultGoods.has(good));
      expect(target, 'a counter good hidden from the default page').toBeDefined();

      const resident = runtime.state.residents[buyer] as unknown as {
        routines?: unknown[];
      };
      resident.routines = [
        ...(resident.routines ?? []),
        {
          id: 'habit-buy-target',
          ownerId: buyer,
          revision: 1,
          status: 'active',
          origin: 'resident',
          spec: {
            kind: 'buy',
            commodity: target!,
            offerId: 'offer-test',
            placeId: 'county-shop',
            whenBelow: 1,
            upTo: 2,
            maxUnitPrice: 1000,
            orSamePlace: true,
            travel: { mode: 'walk' },
          },
        },
      ];
      const after = runtime.invoke(buyer, {
        name: 'affordances.look',
        arguments: { app: '市集' },
        requestId: 'relevance-after',
      });
      expect(after.ok, after.error).toBe(true);
      const shown = (after.data as { menu: string[] }).menu;
      expect(shown.some((line) => counterGood(line) === target)).toBe(true);
      expect(shown.join('\n')).not.toContain('推荐');
      runtime.finishTurn(buyer, { summary: 'relevance' });
    } finally {
      runtime.close();
    }
  }, 60_000);

  test('a construction shortage line names local and outside handles and both can be done directly', () => {
    const runtime = makeRuntime();
    try {
      const buyer = adultNonOwner(runtime);
      injectCounter(runtime, {
        id: 'test-local-hardware',
        commodity: '五金件',
        placeId: 'county-hardware',
        unitPrice: 1500,
        at: 20_000,
        sellerId: Object.values(runtime.state.world.enterprises)
          .map((e) => String(e.ownerAgentId))
          .find((id) => id !== buyer)!,
      });
      (runtime.state.world.agents as unknown as Record<string, { locationId: string | null }>)[
        buyer
      ]!.locationId = 'county-home-1';
      runtime.beginTurn(buyer);
      const permits = w3PropertyStateOf(runtime.state.world).permits ?? {};
      const world = writeW3PropertyProjection(runtime.state.world, {
        ...w3PropertyStateOf(runtime.state.world),
        permits: {
          ...permits,
          'permit-short-test': {
            version: 'development-permit-v1',
            permitId: 'permit-short-test',
            parcelId: 'parcel-grant-west-1',
            applicantId: buyer,
            workKind: 'new-build',
            use: 'residential',
            floorAreaSqm: 100,
            heightM: 6,
            status: 'granted',
            authorityId: 'mayor',
            decidedAt: 0,
          },
        },
      });
      (runtime.state as unknown as { world: typeof world }).world = world;
      const look = runtime.invoke(buyer, {
        name: 'affordances.look',
        arguments: { app: '组织', more: true },
        requestId: 'short-look',
      });
      expect(look.ok, look.error).toBe(true);
      const menu = (look.data as { menu: string[] }).menu;
      const line = menu.find((entry) => entry.includes('建材还不够，还缺'));
      expect(line).toBeDefined();
      expect(line).toContain('本地');
      expect(line).toContain('外地');
      const outsideHandle = /外地 \[(h[0-9a-z]{6})\]/u.exec(line!)?.[1];
      expect(outsideHandle).toBeDefined();
      const localHandle = /本地 \[(h[0-9a-z]{6})\]/u.exec(line!)?.[1];
      expect(localHandle).toBeDefined();

      const outside = runtime.invoke(buyer, {
        name: 'affordances.do',
        arguments: { handle: outsideHandle!, quantity: '1' },
        requestId: 'short-buy-outside',
      });
      expect(outside.ok, outside.error).toBe(true);
      const local = runtime.invoke(buyer, {
        name: 'affordances.do',
        arguments: { handle: localHandle!, quantity: '1' },
        requestId: 'short-go-local',
      });
      expect(local.ok, local.error).toBe(true);
      runtime.finishTurn(buyer, { summary: 'shortage-handles' });
    } finally {
      runtime.close();
    }
  }, 60_000);

  test('a shop owner sees the compact shortage row on the first organization page beside shop items', () => {
    const runtime = makeRuntime();
    try {
      const owner = Object.values(runtime.state.world.enterprises)
        .map((enterprise) => String(enterprise.ownerAgentId))
        .find((id) => legalCapacityOf(runtime.state, id) === 'full');
      expect(owner).toBeDefined();
      const actor = owner!;
      const agent = runtime.state.world.agents[actor] as unknown as {
        locationId: string | null;
        inventory: Record<string, number>;
      };
      agent.locationId = 'county-home-1';
      agent.inventory = {};
      const permits = w3PropertyStateOf(runtime.state.world).permits ?? {};
      const world = writeW3PropertyProjection(runtime.state.world, {
        ...w3PropertyStateOf(runtime.state.world),
        permits: {
          ...permits,
          'permit-short-owner': {
            version: 'development-permit-v1',
            permitId: 'permit-short-owner',
            parcelId: 'parcel-grant-west-1',
            applicantId: actor,
            workKind: 'new-build',
            use: 'residential',
            floorAreaSqm: 100,
            heightM: 6,
            status: 'granted',
            authorityId: 'mayor',
            decidedAt: 0,
          },
        },
      });
      (runtime.state as unknown as { world: typeof world }).world = world;
      runtime.beginTurn(actor);
      const look = runtime.invoke(actor, {
        name: 'affordances.look',
        arguments: { app: '组织', more: true },
        requestId: 'short-owner-look',
      });
      expect(look.ok, look.error).toBe(true);
      const data = look.data as { menu: string[]; shown: number };
      expect(data.shown).toBeGreaterThan(1);
      const line = data.menu.find((entry) => entry.includes('建材还不够，还缺'));
      expect(line).toBeDefined();
      expect(line!.length).toBeLessThan(350);
      expect(data.menu.some((entry) => entry.startsWith('[') && entry !== line)).toBe(true);
      runtime.finishTurn(actor, { summary: 'shortage-owner' });
    } finally {
      runtime.close();
    }
  }, 60_000);

  test('a restocked counter shelf can be bought whole even when maxQuantity stays at opening stock', () => {
    const runtime = makeRuntime();
    try {
      const buyer = adultNonOwner(runtime);
      const seller =
        Object.values(runtime.state.world.enterprises)
          .map((e) => String(e.ownerAgentId))
          .find((id) => id !== buyer) ?? buyer;
      injectCounter(runtime, {
        id: 'test-restocked-counter',
        commodity: '五金件',
        placeId: 'county-hardware',
        unitPrice: 100,
        at: 20_000,
        sellerId: seller,
      });
      const offer = runtime.state.world.residentCommerce!.offers['test-restocked-counter'] as
        | { shelf: number; maxQuantity: number; placeId: string; sellerAccount?: unknown }
        | undefined;
      expect(offer).toBeDefined();
      delete offer!.sellerAccount;
      offer!.shelf = 250;
      offer!.maxQuantity = 120;
      offer!.placeId = 'county-hardware';
      (runtime.state.world.agents as unknown as Record<string, { locationId: string | null }>)[
        buyer
      ]!.locationId = 'county-hardware';
      const before = runtime.state.world.agents[buyer]!.inventory['五金件'] ?? 0;
      runtime.beginTurn(buyer);
      const look = runtime.invoke(buyer, {
        name: 'affordances.look',
        arguments: {},
        requestId: 'restocked-counter-look',
      });
      expect(look.ok, look.error).toBe(true);
      const menu = (look.data as { menu: string[] }).menu;
      const line = menu.find((entry) => entry.includes('买 五金件') && entry.includes('架上 250'));
      expect(line).toBeDefined();
      const handle = /^\[(h[0-9a-z]{6})\]/u.exec(line!)?.[1];
      expect(handle).toBeDefined();
      const bought = runtime.invoke(buyer, {
        name: 'affordances.do',
        arguments: { handle: handle!, quantity: '250' },
        requestId: 'restocked-counter-buy',
      });
      expect(bought.ok, bought.error).toBe(true);
      expect(runtime.state.world.agents[buyer]!.inventory['五金件']).toBe(before + 250);
      runtime.finishTurn(buyer, { summary: 'restocked-counter' });
    } finally {
      runtime.close();
    }
  }, 60_000);

  test('product registration hides duplicate and parent-missing trials, and shows the duplicate fact', () => {
    const runtime = makeRuntime();
    try {
      const actor = adultNonOwner(runtime);
      const other = Object.keys(runtime.state.residents)
        .sort()
        .find((id) => id !== actor && legalCapacityOf(runtime.state, id) === 'full')!;
      runtime.beginTurn(actor);
      const current = industryStateOf(runtime.state.world);
      const record = (definitionId: string, displayName: string) =>
        ({
          version: 'product-definition-v1',
          definitionId,
          displayName,
          description: '',
          registrantId: other,
          registeredAt: 0,
          definition: {
            version: 'product-definition-v1',
            definitionId,
            displayName,
            description: '',
            authorId: other,
            createdAt: 0,
            sourceTrialFactId: `trial-${definitionId}`,
            policyVersion: 'transformation-laws-v1',
            method: { methodId: 'seed-mix-blend-v1' },
            family: 'mix',
            parameters: {},
            depth: 2,
            lineage: { parentDefinitionIds: ['成衣'] },
          },
        }) as never;
      const trial = (
        trialId: string,
        definitionId: string,
        displayName: string,
        parents: readonly string[],
      ) =>
        ({
          trialId,
          actorId: actor,
          ownerId: actor,
          ownerKind: 'agent',
          method: { methodId: 'seed-mix-blend-v1' },
          methodId: 'seed-mix-blend-v1',
          family: 'mix',
          parameters: {},
          definitionId,
          displayName,
          depth: parents.length + 1,
          lineage: { parentDefinitionIds: parents },
          inputBatches: [],
          tools: [],
          evaluation: { outcome: 'success', output: { quantity: 1 }, batches: 1 },
          outputBatchIds: [],
          byproductBatchIds: [],
          at: 0,
        }) as never;
      const withState = (definitions: Record<string, unknown>) => {
        const world = writeIndustryProjection(runtime.state.world, {
          ...current,
          products: {
            ...current.products,
            definitions: definitions as never,
          },
          trials: {
            ...current.trials,
            't-dup': trial('t-dup', 'pd:dup', '我的重复试做', ['成衣']),
            't-parent': trial('t-parent', 'pd:parent', '父配方', ['成衣']),
            't-child': trial('t-child', 'pd:child', '子配方', ['pd:parent']),
          },
        });
        (runtime.state as unknown as { world: typeof world }).world = world;
      };
      withState({ 'pd:dup': record('pd:dup', '别人的好配方') });
      const first = runtime.invoke(actor, {
        name: 'affordances.look',
        arguments: { app: '组织', more: true },
        requestId: 'product-look-1',
      });
      expect(first.ok, first.error).toBe(true);
      const firstData = first.data as { now?: string[]; menu: string[] };
      expect(
        (firstData.now ?? []).some(
          (line) => line.includes('已由') && line.includes('别人的好配方'),
        ),
      ).toBe(true);
      expect(firstData.menu.some((line) => line.includes('登记试做成果「我的重复试做」'))).toBe(
        false,
      );
      expect(firstData.menu.some((line) => line.includes('登记试做成果「子配方」'))).toBe(false);
      expect(firstData.menu.some((line) => line.includes('登记试做成果「父配方」'))).toBe(true);

      withState({
        'pd:dup': record('pd:dup', '别人的好配方'),
        'pd:parent': record('pd:parent', '父配方'),
      });
      const second = runtime.invoke(actor, {
        name: 'affordances.look',
        arguments: { app: '组织', more: true },
        requestId: 'product-look-2',
      });
      expect(second.ok, second.error).toBe(true);
      const secondMenu = (second.data as { menu: string[] }).menu;
      expect(secondMenu.some((line) => line.includes('登记试做成果「子配方」'))).toBe(true);
      runtime.finishTurn(actor, { summary: 'product-menu' });
    } finally {
      runtime.close();
    }
  }, 60_000);
});
