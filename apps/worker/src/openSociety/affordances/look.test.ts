/** Look paging/filters/direct board reads and menu eligibility matching execution. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { newPropertyRecord, propertyParcelKey } from '@aivilization/premises';
import {
  w3PropertyStateOf,
  writeOutworkByAgent,
  writeW3PropertyProjection,
  writeW4BankingState,
} from '@aivilization/world';
import {
  COUNTY_G2_ACTIVITIES_TERMS,
  countyTownG2DefinitionFor,
} from '@aivilization/content/countyTown2024G2';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { hasMindToWake, legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { emptyMenuText } from './affordanceTools';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const fresh = (withGathering = false) => {
  const root = mkdtempSync(join(tmpdir(), 'look-test-'));
  roots.push(root);
  const manifest = withGathering
    ? (() => {
        const baseDef = countyTownG2DefinitionFor(150);
        const def = {
          ...baseDef,
          gen2: {
            ...baseDef.gen2!,
            activities: COUNTY_G2_ACTIVITIES_TERMS,
          },
        };
        return createTownManifest({ profile: 'county-g2', count: 150, definition: def });
      })()
    : createTownManifest({ profile: 'county-g2', count: 150 });
  const runtime = new OpenSocietyRuntime(root, manifest, undefined, { toolSet: 'gen2' });
  runtimes.push(runtime);
  return runtime;
};
let seq = 0;
const id = (prefix: string) => `${prefix}-${++seq}`;

describe('breakpoint visibility and empty-menu facts', () => {
  test('a teahouse visitor sees leisure actions on the first page', () => {
    const runtime = fresh(true);
    const actor = Object.keys(runtime.state.world.agents)
      .sort()
      .find((candidate) => legalCapacityOf(runtime.state, candidate) === 'full')!;
    (runtime.state.world.agents as unknown as Record<string, { locationId: string | null }>)[
      actor
    ]!.locationId = 'county-teahouse';
    runtime.beginTurn(actor);
    const looked = runtime.invoke(actor, {
      name: 'affordances.look',
      arguments: {},
      requestId: id('teahouse-look'),
    });
    expect(looked.ok, looked.error).toBe(true);
    const menu = (looked.data as { menu: string[] }).menu;
    expect(menu.some((line) => line.includes('在这里办免费活动'))).toBe(true);
    expect(menu.some((line) => line.includes('在这里组一桌牌局'))).toBe(true);
    runtime.finishTurn(actor, { summary: 'teahouse' });
  });

  test('an empty bank app names the reason instead of claiming the town has no bank', () => {
    const runtime = fresh();
    const minor = Object.keys(runtime.state.residents)
      .sort()
      .find(
        (candidate) =>
          legalCapacityOf(runtime.state, candidate) !== 'full' &&
          hasMindToWake(runtime.state, candidate),
      )!;
    expect(minor).toBeDefined();
    runtime.beginTurn(minor);
    const looked = runtime.invoke(minor, {
      name: 'affordances.look',
      arguments: { app: '银行' },
      requestId: id('bank-minor'),
    });
    expect(looked.ok, looked.error).toBe(true);
    const data = looked.data as { menu: string[]; empty?: string };
    expect(data.menu).toHaveLength(0);
    expect(data.empty).toContain('未成年');
    expect(data.empty).not.toContain('镇上没有银行');
    runtime.finishTurn(minor, { summary: 'bank-minor' });
  });

  test('the empty bank text separates outwork, an active bank and a town with no bank', () => {
    const runtime = fresh();
    const actor = Object.keys(runtime.state.world.agents)
      .sort()
      .find((candidate) => legalCapacityOf(runtime.state, candidate) === 'full')!;
    expect(actor).toBeDefined();
    const noBankRecord = { ...runtime.state.world } as Record<string, unknown>;
    delete noBankRecord.bank;
    const noBank = noBankRecord as typeof runtime.state.world;
    const context = (world: typeof runtime.state.world) => ({
      state: { ...runtime.state, world },
      actorId: actor,
    });
    const away = writeOutworkByAgent(noBank, {
      [actor]: { agentId: actor, phase: 'working' } as never,
    });
    expect(emptyMenuText('银行', context(away))).toContain('外地务工');
    const withBank = writeW4BankingState(noBank, {
      banks: { 'county-bank': { status: 'active' } as never },
      facilities: {},
      insurance: {},
      resolutions: {},
    });
    expect(emptyMenuText('银行', context(withBank))).toContain('没有你能办理的业务');
    expect(emptyMenuText('银行', context(noBank))).toBe('镇上没有银行。');
  });

  test('a permit application line states the editable floor area range', () => {
    const runtime = fresh();
    const actor = Object.keys(runtime.state.world.agents)
      .sort()
      .find((candidate) => legalCapacityOf(runtime.state, candidate) === 'full')!;
    const record = newPropertyRecord({
      parcelId: 'parcel-grant-west-1',
      rightKind: 'use-right',
      holderId: actor,
      at: 0,
    });
    const before = w3PropertyStateOf(runtime.state.world);
    const world = writeW3PropertyProjection(runtime.state.world, {
      ...before,
      property: {
        records: { ...(before.property?.records ?? {}), [record.propertyId]: record },
        byParcel: {
          ...(before.property?.byParcel ?? {}),
          [propertyParcelKey(record.parcelId, record.rightKind)]: record.propertyId,
        },
        lastPrice: before.property?.lastPrice ?? {},
      },
    });
    (runtime.state as unknown as { world: typeof world }).world = world;
    runtime.beginTurn(actor);
    const looked = runtime.invoke(actor, {
      name: 'affordances.look',
      arguments: { app: '政务', more: true },
      requestId: id('permit-apply-area'),
    });
    expect(looked.ok, looked.error).toBe(true);
    const line = (looked.data as { menu: string[] }).menu.find((entry) =>
      entry.includes('申请建房开发许可（地块 parcel-grant-west-1'),
    );
    expect(line).toBeDefined();
    expect(line).toContain('quantity=建筑面积');
    expect(line).toContain('可自填');
    runtime.finishTurn(actor, { summary: 'permit-area' });
  });
});

describe('look paging and filters', () => {
  test('long menus return complete pages with shown/total/nextCursor and lose no line', () => {
    const runtime = fresh();
    const actor = Object.keys(runtime.state.world.agents)
      .sort()
      .find((candidate) => legalCapacityOf(runtime.state, candidate) === 'full')!;
    runtime.beginTurn(actor);
    const all: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    let total = 0;
    do {
      const res = runtime.invoke(actor, {
        name: 'affordances.look',
        arguments: { app: '市集', more: true, ...(cursor === null ? {} : { cursor }) },
        requestId: id('look-market'),
      });
      expect(res.ok, res.error).toBe(true);
      expect(JSON.stringify(res).length).toBeLessThanOrEqual(3_000);
      const data = res.data as {
        menu: string[];
        shown: number;
        total: number;
        nextCursor: string | null;
      };
      expect(data.shown).toBe(data.menu.length);
      expect(data.total).toBeGreaterThanOrEqual(data.shown);
      for (const line of data.menu) expect(line).toMatch(/^\[h[0-9a-z]{6,}\]\s/u);
      all.push(...data.menu);
      total = data.total;
      cursor = data.nextCursor;
      pages++;
    } while (cursor !== null && pages < 30);
    expect(cursor).toBeNull();
    expect(all.length).toBe(total);
    expect(new Set(all.map((line) => line.slice(1, line.indexOf(']')))).size).toBe(all.length);
    // Object filter narrows to matching lines and pages its own total.
    const firstLabel = all[0]!.replace(/^\[h[0-9a-z]{6,}\]\s*/u, '');
    const commodity = /有 (.+?) 卖/u.exec(firstLabel)?.[1] ?? /买 (.+?)，/u.exec(firstLabel)?.[1];
    expect(commodity).toBeDefined();
    const filtered: string[] = [];
    cursor = null;
    do {
      const res = runtime.invoke(actor, {
        name: 'affordances.look',
        arguments: {
          app: '市集',
          more: true,
          object: commodity!,
          ...(cursor === null ? {} : { cursor }),
        },
        requestId: id('look-filter'),
      });
      expect(res.ok, res.error).toBe(true);
      const data = res.data as {
        menu: string[];
        shown: number;
        total: number;
        nextCursor: string | null;
      };
      expect(data.shown).toBe(data.menu.length);
      for (const line of data.menu) expect(line).toContain(commodity!);
      filtered.push(...data.menu);
      cursor = data.nextCursor;
      pages++;
    } while (cursor !== null && pages < 60);
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered.length).toBeLessThanOrEqual(total);
    // Category filter returns only matching lines (看帖 on 广场).
    const plaza = runtime.invoke(actor, {
      name: 'affordances.look',
      arguments: { app: '广场', category: '看帖', more: true },
      requestId: id('look-category'),
    });
    expect(plaza.ok, plaza.error).toBe(true);
    const plazaLines = (plaza.data as { menu: string[] }).menu;
    expect(plazaLines.length).toBeGreaterThan(0);
    for (const line of plazaLines) expect(line).toMatch(/看「|最新的帖子/u);
    // Place filter for a market counter names that place only.
    const placeId = /（([a-z0-9-]+)）有 /u.exec(firstLabel)?.[1];
    if (placeId !== undefined) {
      const byPlace = runtime.invoke(actor, {
        name: 'affordances.look',
        arguments: { app: '市集', place: placeId, more: true },
        requestId: id('look-place'),
      });
      expect(byPlace.ok, byPlace.error).toBe(true);
      for (const line of (byPlace.data as { menu: string[] }).menu) expect(line).toContain(placeId);
    }
    runtime.finishTurn(actor, { summary: 'looked' });
  });

  test('a look without app lists who is here now and says absent people are not beside you', () => {
    const runtime = fresh();
    const actors = Object.keys(runtime.state.world.agents).sort();
    const pair = actors.flatMap((a) => {
      if (legalCapacityOf(runtime.state, a) !== 'full') return [];
      const place = runtime.state.world.agents[a]?.locationId;
      if (place === null || place === undefined) return [];
      const other = actors.find(
        (b) =>
          b !== a &&
          runtime.state.world.agents[b]?.locationId === place &&
          runtime.state.residents[b]?.deceased === undefined,
      );
      return other === undefined ? [] : [[a, other, place] as const];
    })[0];
    expect(pair).toBeDefined();
    const [actor, other] = pair!;
    runtime.beginTurn(actor);
    const looked = runtime.invoke(actor, {
      name: 'affordances.look',
      arguments: {},
      requestId: id('look-present'),
    });
    expect(looked.ok, looked.error).toBe(true);
    const data = looked.data as {
      presentPeople?: string[];
      presentTotal?: number;
      presentNote?: string;
    };
    expect(data.presentPeople).toBeDefined();
    expect(data.presentTotal).toBeGreaterThanOrEqual(1);
    expect(data.presentPeople!.join('\n')).toContain(other);
    expect(data.presentNote).toContain('不在名单上的此刻不在你身边');
    runtime.finishTurn(actor, { summary: 'looked' });
  });

  test('a known public board reads its latest posts directly; ambiguous/missing names list facts only', () => {
    const runtime = fresh();
    const actor = Object.keys(runtime.state.world.agents)
      .sort()
      .find((candidate) => legalCapacityOf(runtime.state, candidate) === 'full')!;
    runtime.beginTurn(actor);
    const direct = runtime.invoke(actor, {
      name: 'affordances.look',
      arguments: { app: '广场', object: '社区论坛', category: '最新帖子' },
      requestId: id('look-board'),
    });
    expect(direct.ok, direct.error).toBe(true);
    const data = direct.data as {
      space?: { spaceId: string; title: string };
      items?: { id?: string; path?: string; read?: unknown }[];
      shown: number;
      total: number;
      nextCursor: string | null;
    };
    expect(data.space?.spaceId).toBe('app-community');
    expect(Array.isArray(data.items)).toBe(true);
    expect(data.shown).toBe(data.items!.length);
    expect(JSON.stringify(direct).length).toBeLessThanOrEqual(3_000);
    // Same visibility and order as files.index: the first item is the same document.
    const index = runtime.invoke(actor, {
      name: 'files.index',
      arguments: { spaceId: data.space!.spaceId, limit: 10 },
      requestId: id('files-index'),
    });
    expect(index.ok, index.error).toBe(true);
    const indexItems = (index.data as { items: { id: string }[] }).items;
    if (data.items!.length > 0) expect(data.items![0]!.id).toBe(indexItems[0]!.id);
    const ambiguous = runtime.invoke(actor, {
      name: 'affordances.look',
      arguments: { app: '广场', object: 'app', category: '最新帖子' },
      requestId: id('look-ambiguous'),
    });
    expect(ambiguous.ok, ambiguous.error).toBe(true);
    const amb = ambiguous.data as {
      ambiguous?: boolean;
      spaces?: { spaceId: string }[];
      items?: unknown;
    };
    expect(amb.ambiguous).toBe(true);
    expect(amb.spaces!.length).toBeGreaterThan(1);
    expect(amb.items).toBeUndefined();
    const missing = runtime.invoke(actor, {
      name: 'affordances.look',
      arguments: { app: '广场', object: '不存在的栏目', category: '最新帖子' },
      requestId: id('look-missing'),
    });
    expect(missing.ok, missing.error).toBe(true);
    const notFound = missing.data as { notFound?: boolean; spaces?: unknown[]; items?: unknown };
    expect(notFound.notFound).toBe(true);
    expect(Array.isArray(notFound.spaces)).toBe(true);
    expect(notFound.items).toBeUndefined();
    runtime.finishTurn(actor, { summary: 'read' });
  });

  test('an ordinary employee may buy at their employer counter, while an owner/shareholder is still barred', () => {
    const runtime = fresh();
    const offer = Object.values(runtime.state.world.residentCommerce?.offers ?? {}).find(
      (o) =>
        o.active &&
        o.counter === true &&
        (o.shelf ?? 0) > 0 &&
        o.placeId !== undefined &&
        o.sellerAccount?.kind === 'enterprise',
    );
    expect(offer).toBeDefined();
    const firm = runtime.state.world.enterprises[offer!.sellerAccount!.id]!;
    // Ordinary non-owner, non-shareholder, non-controller employee can buy at their employer counter.
    const employee = Object.keys(runtime.state.world.agents)
      .sort()
      .find(
        (candidate) =>
          candidate !== offer!.sellerId &&
          candidate !== firm.ownerAgentId &&
          (firm.ownershipShares?.[candidate] ?? 0) <= 0 &&
          legalCapacityOf(runtime.state, candidate) === 'full' &&
          !(firm.employeeAgentIds as readonly string[]).includes(candidate),
      );
    expect(employee).toBeDefined();
    (firm as unknown as { employeeAgentIds: string[] }).employeeAgentIds.push(employee!);
    (runtime.state.world.agents as unknown as Record<string, { locationId: string | null }>)[
      employee!
    ]!.locationId = offer!.placeId!;
    (runtime.state.world.agents as unknown as Record<string, { balance: number }>)[
      employee!
    ]!.balance = Math.max(
      runtime.state.world.agents[employee!]!.balance,
      offer!.unitPrice * 2 + 1000,
    );
    runtime.beginTurn(employee!);
    const empBuy = runtime.invoke(employee!, {
      name: 'orders.buy-now',
      arguments: {
        id: 'direct-employee-buy',
        offerId: offer!.id,
        offerRevision: offer!.revision,
        quantity: 1,
      },
      requestId: id('buy-employee'),
    });
    expect(empBuy.ok, empBuy.error).toBe(true);
    runtime.finishTurn(employee!, { summary: 'bought at employer counter' });

    // Owner / shareholder insider is still refused with `enterprise-insider-cannot-buy`.
    const liveFirm = runtime.state.world.enterprises[firm.enterpriseId]!;
    const liveOffer = runtime.state.world.residentCommerce!.offers[offer!.id]!;
    const owner = liveFirm.ownerAgentId;
    const insider =
      liveOffer.sellerId === owner
        ? Object.keys(runtime.state.world.agents)
            .sort()
            .find(
              (c) =>
                c !== liveOffer.sellerId &&
                c !== owner &&
                c !== employee &&
                legalCapacityOf(runtime.state, c) === 'full',
            )!
        : owner;
    if (insider !== owner) {
      (liveFirm as unknown as { ownershipShares?: Record<string, number> }).ownershipShares = {
        ...liveFirm.ownershipShares,
        [insider]: 0.25,
      };
    }
    (runtime.state.world.agents as unknown as Record<string, { locationId: string | null }>)[
      insider
    ]!.locationId = liveOffer.placeId!;
    runtime.beginTurn(insider);
    const bought = runtime.invoke(insider, {
      name: 'orders.buy-now',
      arguments: {
        id: 'direct-insider-buy',
        offerId: liveOffer.id,
        offerRevision: liveOffer.revision,
        quantity: 1,
      },
      requestId: id('buy-insider'),
    });
    expect(bought.ok).toBe(false);
    expect(bought.error).toMatch(/enterprise-insider-cannot-buy/u);
    runtime.finishTurn(insider, { summary: 'checked' });
  });
});
