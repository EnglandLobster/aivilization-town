/**
 * Structured trade receipts and account/warehouse labels: local counters and the outside port
 * return the same receipt shape at the head of `do` data, and every menu line names whose money
 * pays and whose warehouse receives the goods without blocking the personal option.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, beforeAll, afterAll } from 'vitest';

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

import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { yuanText } from '../units/humanUnits';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const fresh = () => {
  const root = mkdtempSync(join(tmpdir(), 'trade-receipt-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(
    root,
    createTownManifest({ profile: 'county-g2', count: 150 }),
  );
  runtimes.push(runtime);
  return runtime;
};
let seq = 0;
const id = (prefix: string) => `${prefix}-${++seq}`;
const personName = (runtime: OpenSocietyRuntime, residentId: string) =>
  runtime.manifest.residents.find((resident) => resident.id === residentId)?.displayName ??
  residentId;
const lastEvents = (runtime: OpenSocietyRuntime) =>
  runtime.journal.commitAt(runtime.journal.commitCount).worldEvents ?? [];

function lookAll(
  runtime: OpenSocietyRuntime,
  actorId: string,
  app: string | undefined,
  extra: Record<string, unknown> = {},
): string[] {
  const lines: string[] = [];
  let cursor: string | null = null;
  let page = 0;
  do {
    const look = runtime.invoke(actorId, {
      name: 'affordances.look',
      arguments: {
        ...(app === undefined ? {} : { app }),
        more: true,
        ...extra,
        ...(cursor === null ? {} : { cursor }),
      },
      requestId: id('look'),
    });
    expect(look.ok, look.error).toBe(true);
    const data = look.data as { menu: string[]; nextCursor?: string | null };
    lines.push(...data.menu);
    cursor = typeof data.nextCursor === 'string' ? data.nextCursor : null;
    page++;
  } while (cursor !== null && page < 60);
  return lines;
}

describe('structured trade receipts and account labels', () => {
  test('a personal local counter purchase returns the common receipt first, with named account and balance', () => {
    const runtime = fresh();
    const mechanics = runtime.state.world.residentCommerce!;
    const offers = Object.values(mechanics.offers)
      .filter(
        (o) => o.active && o.counter === true && (o.shelf ?? 0) >= 2 && o.placeId !== undefined,
      )
      .sort((a, b) => a.id.localeCompare(b.id, 'en'));
    let picked: { offer: (typeof offers)[number]; buyer: string; line: string } | undefined;
    for (const offer of offers) {
      const buyer = Object.keys(runtime.state.world.agents)
        .sort()
        .find((id) => {
          if (id === offer.sellerId || legalCapacityOf(runtime.state, id) !== 'full') return false;
          const agent = runtime.state.world.agents[id]!;
          if (agent.balance < Math.round(offer.unitPrice) * 2) return false;
          if (offer.sellerAccount?.kind === 'enterprise') {
            const firm = runtime.state.world.enterprises[offer.sellerAccount.id];
            if (firm?.ownerAgentId === id) return false;
            if ((firm?.employeeAgentIds as readonly string[] | undefined)?.includes(id) === true)
              return false;
          }
          return true;
        });
      if (buyer === undefined) continue;
      (runtime.state.world.agents as unknown as Record<string, { locationId: string | null }>)[
        buyer
      ]!.locationId = offer.placeId!;
      runtime.beginTurn(buyer);
      const lines = lookAll(runtime, buyer, undefined);
      const line = lines.find(
        (entry) =>
          entry.includes(
            `【个人账户】买 ${offer.commodity}，每份 ${yuanText(Math.round(offer.unitPrice))}`,
          ) &&
          entry.includes('货进你的个人库存') &&
          entry.includes('扣你个人现金余额'),
      );
      if (line !== undefined) {
        picked = { offer, buyer, line };
        break;
      }
      runtime.finishTurn(buyer, { summary: 'next' });
    }
    expect(picked).toBeDefined();
    const { offer, buyer, line } = picked!;
    expect(line).toContain('货进你的个人库存');
    expect(line).toContain('扣你个人现金余额');
    const handle = /^\[([^\]]+)\]/u.exec(line)![1]!;
    const before = runtime.state.world.agents[buyer]!.balance;
    const done = runtime.invoke(buyer, {
      name: 'affordances.do',
      arguments: { handle, quantity: '1' },
      requestId: id('do-personal-counter'),
    });
    expect(done.ok, done.error).toBe(true);
    const data = done.data as Record<string, unknown>;
    expect(Object.keys(data)[0]).toBe('receipt');
    const receipt = data.receipt as Record<string, unknown>;
    expect(receipt).toMatchObject({
      commodity: offer.commodity,
      quantity: 1,
      unitPrice: `每份 ${yuanText(Math.round(offer.unitPrice))}`,
      total: yuanText(Math.round(offer.unitPrice)),
      direction: 'buy',
      market: 'local-counter',
      cashFlow: 'paid',
      accountKind: 'personal',
      accountId: buyer,
      accountName: personName(runtime, buyer),
      balanceAfter: yuanText(before - Math.round(offer.unitPrice)),
      reason: 'orders.buy-now',
    });
    expect(receipt.paidFrom).toContain('个人账户');
    expect(receipt.paidFrom).toContain(buyer);
    expect(receipt.inventoryAccount).toContain('个人账户');
    expect(runtime.state.world.agents[buyer]!.balance).toBe(before - Math.round(offer.unitPrice));
    runtime.finishTurn(buyer, { summary: 'bought' });
  }, 60_000);

  test('a boss counter purchase lists the enterprise option first with its account/warehouse and records it', () => {
    const runtime = fresh();
    const firms = Object.values(runtime.state.world.enterprises)
      .filter(
        (firm) =>
          firm.status === 'active' &&
          firm.ownerAgentId !== undefined &&
          legalCapacityOf(runtime.state, firm.ownerAgentId) === 'full',
      )
      .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
    const mechanics = runtime.state.world.residentCommerce!;
    const offers = Object.values(mechanics.offers).sort((a, b) => a.id.localeCompare(b.id, 'en'));
    let picked:
      | {
          firm: (typeof firms)[number];
          owner: string;
          offer: (typeof offers)[number];
          enterpriseLine: string;
          personalLine: string;
          lines: string[];
        }
      | undefined;
    for (const firm of firms) {
      const owner = firm.ownerAgentId;
      for (const offer of offers) {
        if (!offer.active || offer.counter !== true || (offer.shelf ?? 0) < 2) continue;
        if (offer.placeId === undefined) continue;
        if (offer.sellerAccount?.id === firm.enterpriseId) continue;
        if (offer.sellerId === owner) continue;
        if (firm.balance < Math.round(offer.unitPrice)) continue;
        (runtime.state.world.agents as unknown as Record<string, { locationId: string | null }>)[
          owner
        ]!.locationId = offer.placeId;
        runtime.beginTurn(owner);
        const lines = lookAll(runtime, owner, undefined);
        const enterpriseLine = lines.find((entry) =>
          entry.includes(
            `【企业账户】以${firm.name}的名义进 ${offer.commodity}，每份 ${yuanText(Math.round(offer.unitPrice))}`,
          ),
        );
        const personalLine = lines.find((entry) =>
          entry.includes(
            `【个人账户】买 ${offer.commodity}，每份 ${yuanText(Math.round(offer.unitPrice))}`,
          ),
        );
        if (
          enterpriseLine !== undefined &&
          personalLine !== undefined &&
          lines.indexOf(enterpriseLine) < lines.indexOf(personalLine)
        ) {
          picked = { firm, owner, offer, enterpriseLine, personalLine, lines };
          break;
        }
        runtime.finishTurn(owner, { summary: 'next' });
      }
      if (picked !== undefined) break;
    }
    expect(picked).toBeDefined();
    const { firm, owner, offer, enterpriseLine } = picked!;
    expect(enterpriseLine).toContain(`扣${firm.name}企业账户`);
    expect(enterpriseLine).toContain(`货进${firm.name}库存`);
    const handle = /^\[([^\]]+)\]/u.exec(enterpriseLine)![1]!;
    const before = runtime.state.world.enterprises[firm.enterpriseId]!.balance;
    const done = runtime.invoke(owner, {
      name: 'affordances.do',
      arguments: { handle, quantity: '1' },
      requestId: id('do-enterprise-counter'),
    });
    expect(done.ok, done.error).toBe(true);
    const data = done.data as Record<string, unknown>;
    expect(Object.keys(data)[0]).toBe('receipt');
    const receipt = data.receipt as Record<string, unknown>;
    expect(receipt).toMatchObject({
      commodity: offer.commodity,
      quantity: 1,
      unitPrice: `每份 ${yuanText(Math.round(offer.unitPrice))}`,
      total: yuanText(Math.round(offer.unitPrice)),
      direction: 'buy',
      market: 'local-counter',
      cashFlow: 'paid',
      accountKind: 'enterprise',
      accountId: firm.enterpriseId,
      accountName: firm.name,
      balanceAfter: yuanText(before - Math.round(offer.unitPrice)),
      reason: 'orders.buy-now',
    });
    expect(receipt.paidFrom).toContain('企业账户');
    expect(receipt.paidFrom).toContain(firm.name);
    expect(receipt.inventoryAccount).toContain(firm.name);
    runtime.finishTurn(owner, { summary: 'bought for firm' });
  }, 60_000);

  test('outside-port buy and sell use the same receipt and labelled personal/enterprise menu lines', () => {
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 150,
      seed: 'trade-receipt-port',
      ...townV2LifeFeatures(1),
      vitality: true,
    });
    const root = mkdtempSync(join(tmpdir(), 'trade-receipt-port-'));
    roots.push(root);
    const runtime = new OpenSocietyRuntime(root, manifest);
    runtimes.push(runtime);
    const terms = manifest.townDefinition?.w1?.port;
    expect(terms).toBeDefined();
    const adult = Object.keys(runtime.state.world.agents)
      .sort()
      .find(
        (candidate) =>
          legalCapacityOf(runtime.state, candidate) === 'full' &&
          (runtime.state.world.agents[candidate]?.balance ?? 0) > 200_000,
      );
    expect(adult).toBeDefined();
    runtime.beginTurn(adult!);
    // Pick a port good with a personal buy line whose landed price the actor can afford.
    let picked: { commodity: string; line: string; personalLine: string } | undefined;
    for (const good of terms!.goods) {
      const lines = lookAll(runtime, adult!, '外地', { object: good.commodity });
      const personalLine = lines.find((entry) =>
        entry.includes(`【个人账户】从外地买 ${good.commodity}，`),
      );
      if (personalLine !== undefined) {
        picked = { commodity: good.commodity, line: personalLine, personalLine };
        break;
      }
    }
    expect(picked).toBeDefined();
    const { commodity, line } = picked!;
    expect(line).toContain('货进你的个人库存');
    expect(line).toContain('扣你个人现金余额');
    const handle = /^\[([^\]]+)\]/u.exec(line)![1]!;
    const before = runtime.state.world.agents[adult!]!.balance;
    const imported = runtime.invoke(adult!, {
      name: 'affordances.do',
      arguments: { handle, app: '外地', quantity: '1' },
      requestId: id('do-port-import'),
    });
    expect(imported.ok, imported.error).toBe(true);
    const event = lastEvents(runtime).find((e) => e.type === 'PortTradeSettledV3');
    expect(event?.type).toBe('PortTradeSettledV3');
    if (event?.type !== 'PortTradeSettledV3') throw new Error('unreachable');
    const data = imported.data as Record<string, unknown>;
    expect(Object.keys(data)[0]).toBe('receipt');
    const receipt = data.receipt as Record<string, unknown>;
    expect(receipt).toMatchObject({
      commodity,
      quantity: 1,
      unitPrice: `每份 ${yuanText(Math.round(event.payload.unitPrice))}`,
      total: yuanText(event.payload.total),
      direction: 'buy',
      market: 'outside-port',
      cashFlow: 'paid',
      accountKind: 'personal',
      accountId: adult!,
      accountName: personName(runtime, adult!),
      balanceAfter: yuanText(before - event.payload.total),
      reason: 'external-trade-import',
    });
    expect(receipt.paidFrom).toContain('个人账户');
    expect(receipt.inventoryAccount).toContain('个人账户');
    // Export the same one unit back to the outside in the same wake: a sell receipt of the same shape.
    const sellLines = lookAll(runtime, adult!, '外地', { object: commodity });
    const sellLine = sellLines.find((entry) => entry.includes(`【个人账户】卖给外地 ${commodity}`));
    expect(sellLine).toBeDefined();
    const sellHandle = /^\[([^\]]+)\]/u.exec(sellLine!)![1]!;
    const beforeSell = runtime.state.world.agents[adult!]!.balance;
    const exported = runtime.invoke(adult!, {
      name: 'affordances.do',
      arguments: { handle: sellHandle, app: '外地', quantity: '1' },
      requestId: id('do-port-export'),
    });
    expect(exported.ok, exported.error).toBe(true);
    const sellEvent = lastEvents(runtime).find((e) => e.type === 'PortTradeSettledV3');
    expect(sellEvent?.type).toBe('PortTradeSettledV3');
    if (sellEvent?.type !== 'PortTradeSettledV3') throw new Error('unreachable');
    const sellData = exported.data as Record<string, unknown>;
    expect(Object.keys(sellData)[0]).toBe('receipt');
    const sellReceipt = sellData.receipt as Record<string, unknown>;
    expect(sellReceipt).toMatchObject({
      commodity,
      quantity: 1,
      total: yuanText(sellEvent.payload.total),
      direction: 'sell',
      market: 'outside-port',
      cashFlow: 'received',
      accountKind: 'personal',
      accountId: adult!,
      balanceAfter: yuanText(beforeSell + sellEvent.payload.total),
      reason: 'external-trade-export',
    });
    expect(sellReceipt.receivedInto).toContain('个人账户');
    expect(sellReceipt.inventoryAccount).toContain('个人账户');
    runtime.finishTurn(adult!, { summary: 'port receipts' });
  }, 60_000);

  test('a boss outside menu puts enterprise inputs first, with personal buying still present', () => {
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 150,
      seed: 'trade-receipt-enterprise-port',
      ...townV2LifeFeatures(1),
      vitality: true,
    });
    const root = mkdtempSync(join(tmpdir(), 'trade-receipt-enterprise-port-'));
    roots.push(root);
    const runtime = new OpenSocietyRuntime(root, manifest);
    runtimes.push(runtime);
    const terms = manifest.townDefinition?.w1?.port;
    expect(terms).toBeDefined();
    const firms = Object.values(runtime.state.world.enterprises)
      .filter(
        (firm) =>
          firm.status === 'active' &&
          firm.ownerAgentId !== undefined &&
          legalCapacityOf(runtime.state, firm.ownerAgentId) === 'full' &&
          firm.balance > 200_000,
      )
      .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
    expect(firms.length).toBeGreaterThan(0);
    let picked:
      | {
          firm: (typeof firms)[number];
          owner: string;
          commodity: string;
          enterpriseLine: string;
          personalLine: string;
          enterpriseIndex: number;
          personalIndex: number;
        }
      | undefined;
    for (const firm of firms) {
      const owner = firm.ownerAgentId;
      runtime.beginTurn(owner);
      for (const good of terms!.goods) {
        const lines = lookAll(runtime, owner, '外地', { object: good.commodity });
        const enterpriseLine = lines.find((entry) =>
          entry.includes(`【企业账户】以${firm.name}的名义从外地进 ${good.commodity}，`),
        );
        const personalLine = lines.find((entry) =>
          entry.includes(`【个人账户】从外地买 ${good.commodity}，`),
        );
        if (enterpriseLine !== undefined && personalLine !== undefined) {
          const enterpriseIndex = lines.indexOf(enterpriseLine);
          const personalIndex = lines.indexOf(personalLine);
          if (enterpriseIndex < personalIndex) {
            picked = {
              firm,
              owner,
              commodity: good.commodity,
              enterpriseLine,
              personalLine,
              enterpriseIndex,
              personalIndex,
            };
            break;
          }
        }
      }
      if (picked !== undefined) break;
      runtime.finishTurn(owner, { summary: 'next' });
    }
    expect(picked).toBeDefined();
    const { firm, owner, commodity, enterpriseLine, personalLine } = picked!;
    expect(enterpriseLine).toContain(`扣${firm.name}企业账户`);
    expect(enterpriseLine).toContain(`货进${firm.name}库存`);
    expect(personalLine).toContain('扣你个人现金余额');
    expect(personalLine).toContain('货进你的个人库存');
    const handle = /^\[([^\]]+)\]/u.exec(enterpriseLine)![1]!;
    const before = runtime.state.world.enterprises[firm.enterpriseId]!.balance;
    const done = runtime.invoke(owner, {
      name: 'affordances.do',
      arguments: { handle, app: '外地', quantity: '1' },
      requestId: id('do-enterprise-port-import'),
    });
    expect(done.ok, done.error).toBe(true);
    const event = lastEvents(runtime).find((e) => e.type === 'PortTradeSettledV3');
    expect(event?.type).toBe('PortTradeSettledV3');
    if (event?.type !== 'PortTradeSettledV3') throw new Error('unreachable');
    const receipt = (done.data as { receipt?: Record<string, unknown> }).receipt!;
    expect(receipt).toMatchObject({
      commodity,
      quantity: 1,
      direction: 'buy',
      market: 'outside-port',
      cashFlow: 'paid',
      accountKind: 'enterprise',
      accountId: firm.enterpriseId,
      accountName: firm.name,
      total: yuanText(event.payload.total),
      balanceAfter: yuanText(before - event.payload.total),
    });
    expect(receipt.paidFrom).toContain('企业账户');
    expect(receipt.paidFrom).toContain(firm.name);
    expect(receipt.inventoryAccount).toContain(firm.name);
    runtime.finishTurn(owner, { summary: 'firm import' });
  }, 60_000);

  test('the legacy external-market path returns the same structured receipt shape', () => {
    const current = createTownManifest({
      profile: 'county-g2',
      count: 150,
      seed: 'trade-receipt-legacy',
      ...townV2LifeFeatures(1),
      vitality: true,
    });
    const manifest = JSON.parse(JSON.stringify(current)) as typeof current;
    delete (manifest.provenance as Record<string, string | undefined>).outsidePortV3;
    const root = mkdtempSync(join(tmpdir(), 'trade-receipt-legacy-'));
    roots.push(root);
    const runtime = new OpenSocietyRuntime(root, manifest);
    runtimes.push(runtime);
    const actor = Object.keys(runtime.state.world.agents)
      .sort()
      .find(
        (candidate) =>
          legalCapacityOf(runtime.state, candidate) === 'full' &&
          (runtime.state.world.agents[candidate]?.balance ?? 0) > 100_000,
      );
    expect(actor).toBeDefined();
    runtime.beginTurn(actor!);
    let picked: { commodity: string; line: string } | undefined;
    for (const pool of Object.values(runtime.state.world.marketPools)) {
      if (!(pool.currencyReserve > 0) || !(pool.commodityReserve > 0)) continue;
      const lines = lookAll(runtime, actor!, '外地', { object: pool.commodity });
      const line = lines.find((entry) =>
        entry.includes(`【个人账户】从外地买 ${pool.commodity}，`),
      );
      if (line !== undefined) {
        picked = { commodity: pool.commodity, line };
        break;
      }
    }
    expect(picked).toBeDefined();
    const handle = /^\[([^\]]+)\]/u.exec(picked!.line)![1]!;
    const before = runtime.state.world.agents[actor!]!.balance;
    const done = runtime.invoke(actor!, {
      name: 'affordances.do',
      arguments: { handle, app: '外地', quantity: '1' },
      requestId: id('do-legacy-port'),
    });
    expect(done.ok, done.error).toBe(true);
    const event = lastEvents(runtime).find((e) => e.type === 'ExternalTradeExecuted');
    expect(event?.type).toBe('ExternalTradeExecuted');
    if (event?.type !== 'ExternalTradeExecuted') throw new Error('unreachable');
    const data = done.data as Record<string, unknown>;
    expect(Object.keys(data)[0]).toBe('receipt');
    const receipt = data.receipt as Record<string, unknown>;
    expect(receipt).toMatchObject({
      commodity: picked!.commodity,
      quantity: 1,
      unitPrice: `每份 ${yuanText(Math.round(event.payload.unitPrice))}`,
      total: yuanText(event.payload.totalCurrency),
      direction: 'buy',
      market: 'outside-port',
      cashFlow: 'paid',
      accountKind: 'personal',
      accountId: actor,
      balanceAfter: yuanText(before - event.payload.totalCurrency),
      reason: 'external-trade-import',
    });
    expect(receipt.paidFrom).toContain('个人账户');
    expect(receipt.inventoryAccount).toContain('个人账户');
  }, 60_000);
});
