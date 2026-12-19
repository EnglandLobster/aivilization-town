/**
 * affordance-menu-v1: a handle is a snapshot of the terms; changed terms run only within the
 * resident's own tolerance (maxPrice), never silently. End to end, a bank-app handle deposits through
 * the town bank's own command, and the result reads in 元.
 */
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

import { ToolRefusal } from '../arguments';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { yuanText } from '../units/humanUnits';
import {
  handleOf,
  menuArgumentHint,
  menuLineText,
  resolveHandle,
  type Affordance,
} from './affordances';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const counter = (revision: number, unitPrice: number): Affordance => ({
  identity: ['counter', 'offer-1'],
  snapshot: [revision, unitPrice],
  unitPriceCents: unitPrice * 100,
  label: `买 面条，每份 ${unitPrice} 元`,
  needs: 'quantity',
  call: ({ quantity, newId }) => ({
    name: 'orders.buy-now',
    arguments: { id: newId, offerId: 'offer-1', offerRevision: revision, quantity },
  }),
});
const menu = (item: Affordance) => [{ ...item, handle: handleOf(item) }];
const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof ToolRefusal) return error;
  }
  throw new Error('expected a refusal');
};

describe('affordance handles', () => {
  const seenAt = (priceCents: number, availableQuantity?: number) =>
    new Map([
      [
        handleOf(counter(1, priceCents / 100)),
        {
          unitPriceCents: priceCents,
          ...(availableQuantity === undefined ? {} : { availableQuantity }),
        },
      ],
    ]);

  test('a handle is the same action across terms; a buyer is refused a price rise it did not see', () => {
    const seen = handleOf(counter(1, 12));
    const same = resolveHandle({
      items: menu(counter(1, 12)),
      handle: `[${seen}]`,
      quantity: '2 碗',
      requestId: 'r1',
      actorId: 'a',
      seenTerms: seenAt(1200),
    });
    expect(same.call).toMatchObject({
      name: 'orders.buy-now',
      arguments: { offerRevision: 1, quantity: 2 },
    });
    // Price falls or stays: runs as usual.
    expect(
      resolveHandle({
        items: menu(counter(2, 10)),
        handle: seen,
        requestId: 'r1b',
        actorId: 'a',
        seenTerms: seenAt(1200),
      }).call.arguments,
    ).toMatchObject({ offerRevision: 2 });
    // The seller raised the price: the same handle is refused with the new price and current line.
    const raised = menu(counter(2, 14));
    expect(raised[0]!.handle).toBe(seen);
    const raisedRefusal = refusal(() =>
      resolveHandle({
        items: raised,
        handle: seen,
        requestId: 'r2',
        actorId: 'a',
        seenTerms: seenAt(1200),
      }),
    );
    expect(raisedRefusal.reason).toBe('terms-changed');
    expect(raisedRefusal.data?.now).toContain(`[${raised[0]!.handle}] 买 面条，每份 14 元`);
    expect(raisedRefusal.data?.now).toContain('quantity=1');
    expect(raisedRefusal.data?.previousPrice).toBe('12 元');
    expect(raisedRefusal.data?.currentPrice).toBe('14 元');
    // An explicit maxPrice ceiling is the buyer's consent to the higher price.
    expect(
      resolveHandle({
        items: raised,
        handle: seen,
        maxPrice: '15 元',
        requestId: 'r4',
        actorId: 'a',
        seenTerms: seenAt(1200),
      }).call.arguments,
    ).toMatchObject({ offerRevision: 2 });
    expect(
      refusal(() =>
        resolveHandle({
          items: raised,
          handle: seen,
          maxPrice: '13 元',
          requestId: 'r3',
          actorId: 'a',
          seenTerms: seenAt(1200),
        }),
      ).reason,
    ).toBe('price-above-your-limit');
    // No menu view ever recorded for this priced handle: refused with the current line.
    expect(
      refusal(() =>
        resolveHandle({
          items: raised,
          handle: seen,
          requestId: 'r5',
          actorId: 'a',
          seenTerms: new Map(),
        }),
      ).reason,
    ).toBe('terms-not-seen');
    // Gone from the menu (sold out, moved away): refused, never substituted by the engine here.
    expect(
      refusal(() =>
        resolveHandle({
          items: [],
          handle: seen,
          requestId: 'r6',
          actorId: 'a',
          seenTerms: seenAt(1200),
        }),
      ).reason,
    ).toBe('handle-not-here');
  });

  test('a seller is refused a lower price symmetrically; a short stock says how many are available', () => {
    const sellerItem = (price: number): Affordance => ({
      identity: ['outside-sell', '大米'],
      snapshot: [price],
      unitPriceCents: price,
      priceSide: 'receive',
      availableQuantity: 5,
      label: `卖给外地 大米（你有 5），每份约 ${price / 100} 元`,
      needs: 'quantity',
      call: ({ quantity }) => ({
        name: 'world.export',
        arguments: { commodityName: '大米', quantity },
      }),
    });
    const handle = handleOf(sellerItem(1000));
    const seen = new Map([[handle, { unitPriceCents: 1000, availableQuantity: 5 }]]);
    // Rises for the seller or stays: runs; a lower price than seen is refused.
    expect(
      resolveHandle({
        items: [{ ...sellerItem(1200), handle }],
        handle,
        quantity: '2',
        requestId: 's1',
        actorId: 'a',
        seenTerms: seen,
      }).call.arguments,
    ).toMatchObject({ quantity: 2 });
    const lowered = refusal(() =>
      resolveHandle({
        items: [{ ...sellerItem(800), handle }],
        handle,
        requestId: 's2',
        actorId: 'a',
        seenTerms: seen,
      }),
    );
    expect(lowered.reason).toBe('terms-changed');
    expect(lowered.data?.currentPrice).toBe('8 元');
    // Quantity fell below what the resident asks: refused saying how many are left.
    const short = refusal(() =>
      resolveHandle({
        items: [{ ...sellerItem(1000), availableQuantity: 2, handle }],
        handle,
        quantity: '3',
        requestId: 's3',
        actorId: 'a',
        seenTerms: seen,
      }),
    );
    expect(short.reason).toBe('quantity-not-enough');
    expect(short.data?.available).toBe(2);
    expect(short.data?.now).toContain('[h');
    // Enough still runs.
    expect(
      resolveHandle({
        items: [{ ...sellerItem(1000), availableQuantity: 2, handle }],
        handle,
        quantity: '2',
        requestId: 's4',
        actorId: 'a',
        seenTerms: seen,
      }).call.arguments,
    ).toMatchObject({ quantity: 2 });
  });

  test('a buyer who saw a menu is refused a later price rise or short stock, with the new line', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gen2-consent-'));
    roots.push(dir);
    const runtime = new OpenSocietyRuntime(
      dir,
      createTownManifest({ profile: 'county-g2', count: 150 }),
    );
    try {
      const mechanics = runtime.state.world.residentCommerce!;
      const all = Object.values(mechanics.offers);
      const offer = all.find(
        (o) => o.active && o.counter === true && (o.shelf ?? 0) >= 2 && o.placeId !== undefined,
      );
      expect(offer).toBeDefined();
      const offerId = offer!.id;
      const placeId = offer!.placeId!;
      const seller = offer!.sellerId;
      const buyer = Object.keys(runtime.state.world.agents)
        .sort()
        .find((id) => {
          if (id === seller) return false;
          if (legalCapacityOf(runtime.state, id) !== 'full') return false;
          const agent = runtime.state.world.agents[id]!;
          if (agent.balance < 10_000) return false;
          if (offer!.sellerAccount?.kind === 'enterprise') {
            const firm = runtime.state.world.enterprises[offer!.sellerAccount.id];
            if (firm?.ownerAgentId === id) return false;
            if ((firm?.employeeAgentIds as readonly string[] | undefined)?.includes(id) === true)
              return false;
          }
          return true;
        });
      expect(buyer).toBeDefined();
      // Put the buyer at the counter for the test (only where the counter menu is read).
      const agents = runtime.state.world.agents as unknown as Record<
        string,
        { locationId: string | null }
      >;
      agents[buyer!]!.locationId = placeId;
      runtime.beginTurn(buyer!);
      const look = runtime.invoke(buyer!, {
        name: 'affordances.look',
        arguments: { more: true },
        requestId: 'consent-look',
      });
      expect(look.ok, look.error).toBe(true);
      const line = (look.data as { menu: string[] }).menu.find((entry) =>
        entry.includes(`买 ${offer!.commodity}，每份 ${yuanText(Math.round(offer!.unitPrice))}`),
      );
      expect(line).toBeDefined();
      const handle = /^\[([^\]]+)\]/u.exec(line!)![1]!;
      const mutableOffers = mechanics.offers as unknown as Record<
        string,
        { unitPrice: number; shelf?: number }
      >;
      const mutable = mutableOffers[offerId]!;
      const oldPrice = mutable.unitPrice;
      mutable.unitPrice = oldPrice + 100;
      const raised = runtime.invoke(buyer!, {
        name: 'affordances.do',
        arguments: { handle, quantity: '1' },
        requestId: 'consent-do-1',
      });
      expect(raised.ok).toBe(false);
      expect(raised.error).toBe('terms-changed');
      const raisedData = raised.data as {
        now?: string;
        previousPrice?: string;
        currentPrice?: string;
      };
      expect(raisedData.now).toContain(`[${handle}]`);
      expect(raisedData.currentPrice).toContain(
        String((oldPrice + 100) / 100).replace(/\.0$/u, ''),
      );
      // An explicit maxPrice is consent: the same handle runs at the new price.
      const accepted = runtime.invoke(buyer!, {
        name: 'affordances.do',
        arguments: {
          handle,
          quantity: '1',
          maxPrice: `${Math.ceil((oldPrice + 100) / 100)} 元`,
        },
        requestId: 'consent-do-2',
      });
      expect(accepted.ok, accepted.error).toBe(true);
      // The shelf falls short of the asked quantity: refused telling how many are left.
      const currentOffer = (
        runtime.state.world.residentCommerce!.offers as unknown as Record<
          string,
          { shelf?: number; unitPrice: number }
        >
      )[offerId]!;
      currentOffer.shelf = 1;
      currentOffer.unitPrice = oldPrice + 100;
      const beforeTurn = runtime.invoke(buyer!, {
        name: 'affordances.look',
        arguments: { more: true },
        requestId: 'consent-look-2',
      });
      expect(beforeTurn.ok).toBe(true);
      const short = runtime.invoke(buyer!, {
        name: 'affordances.do',
        arguments: { handle, quantity: '3' },
        requestId: 'consent-do-3',
      });
      expect(short.ok).toBe(false);
      expect(short.error).toBe('quantity-not-enough');
      expect((short.data as { available?: number }).available).toBe(1);
      const enough = runtime.invoke(buyer!, {
        name: 'affordances.do',
        arguments: { handle, quantity: '1' },
        requestId: 'consent-do-4',
      });
      expect(enough.ok, enough.error).toBe(true);
      runtime.finishTurn(buyer!, { summary: 'consent' });
    } finally {
      runtime.close();
    }
  }, 60_000);

  test('a county-g2 town hides the replaced world.build_housing from discovery and calls', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gen2-menu-'));
    roots.push(dir);
    const runtime = new OpenSocietyRuntime(
      dir,
      createTownManifest({ profile: 'county-g2', count: 150 }),
    );
    try {
      const discovered = runtime.discover('build_housing').tools.map((tool) => tool.name);
      expect(discovered).not.toContain('world.build_housing');
      const actor = Object.keys(runtime.state.residents)
        .sort()
        .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;
      runtime.beginTurn(actor);
      const refused = runtime.invoke(actor, {
        name: 'world.build_housing',
        arguments: {},
        requestId: 'legacy-build',
      });
      expect(refused.ok).toBe(false);
      expect(refused.error).toBe('unknown-capability');
      runtime.finishTurn(actor, { summary: 'legacy-build' });
    } finally {
      runtime.close();
    }
  }, 60_000);

  test('a bank-app handle deposits through the town bank in a county-g2 town', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gen2-menu-'));
    roots.push(dir);
    const runtime = new OpenSocietyRuntime(
      dir,
      createTownManifest({ profile: 'county-g2', count: 150 }),
    );
    try {
      // An adult: the first ids of the 150 opening are infants and children.
      const actor = Object.keys(runtime.state.residents)
        .sort()
        .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;
      runtime.beginTurn(actor);
      const look = runtime.invoke(actor, {
        name: 'affordances.look',
        arguments: { app: '银行' },
        requestId: 'look-1',
      });
      expect(look.ok, look.error).toBe(true);
      const lines = (look.data as { menu: string[] }).menu;
      const deposit = lines.find((line) => line.includes('存钱到镇银行'))!;
      const handle = /^\[(h[0-9a-z]+)\]/u.exec(deposit)![1]!;
      const before = runtime.state.world.agents[actor]!.balance;
      const done = runtime.invoke(actor, {
        name: 'affordances.do',
        arguments: { handle, amount: '100 元', app: '银行' },
        requestId: 'do-1',
      });
      expect(done.ok, done.error).toBe(true);
      expect(runtime.state.world.agents[actor]!.balance).toBe(before - 10_000);
      // The done handle answers with the menu of the app it ran in as it now stands: no look needed next.
      const bank = runtime.invoke(actor, {
        name: 'affordances.look',
        arguments: { app: '银行' },
        requestId: 'look-2',
      }).data as { now?: string[]; menu: string[] };
      expect((done.data as { menuNow?: unknown }).menuNow).toEqual([
        ...bank.menu,
        ...(bank.now ?? []),
      ]);
      // The journal holds the bank's own command, not the facade.
      expect(runtime.journal.lookup(actor, 'do-1')?.result.ok).toBe(true);
      const missing = runtime.invoke(actor, {
        name: 'affordances.do',
        arguments: { handle, app: '银行' },
        requestId: 'do-2',
      });
      expect(missing.error).toBe('amount-in-yuan-required');
      runtime.finishTurn(actor, { summary: 'test' });
    } finally {
      runtime.close();
    }
  }, 60_000);
});

test('menu lines carry their shortest argument example and unit; all missing args are reported at once', () => {
  const item = {
    identity: ['test'],
    snapshot: [],
    label: '请对方在店里干活并说明要求',
    needs: 'amount' as const,
    asks: ['to', 'when', 'text'] as const,
    call: () => ({ name: 'test.call', arguments: {} }),
  };
  const handle = handleOf(item);
  const line = menuLineText({ ...item, handle });
  expect(line).toContain('amount=10 元');
  expect(line).toContain('to=对方ID');
  expect(line).toContain('when=');
  expect(line).toContain('text=一句话');
  const introLine = menuLineText({
    ...item,
    handle: handleOf(item),
    label: '介绍你认识的两个人互相认识：to=两人的 ID，用逗号隔开',
  });
  expect(introLine).toContain('to=ID1,ID2');
  expect(introLine).not.toContain('to=对方ID');
  const refused = refusal(() =>
    resolveHandle({
      items: [{ ...item, handle }],
      handle,
      requestId: 'missing-all',
      actorId: 'a',
    }),
  );
  expect(refused.reason).toBe('missing-arguments');
  expect(refused.data?.missing).toEqual(['amount', 'to', 'when', 'text']);
});

describe('menu argument unit hint', () => {
  test('a stay-days action that mentions travel hours is hinted in 天, not 小时', () => {
    expect(
      menuArgumentHint({
        label:
          '去外地打工：地级市电子厂（80公里，单程4小时，路费 35 元，日薪 165 元，外地食宿 50 元/天，净攒 115 元/天；quantity 填天数 3–90，不填默认 3 天）',
        needs: 'quantity',
      }),
    ).toBe('（例 quantity=1 天）');
    expect(
      menuArgumentHint({
        label: '在此干活，4 小时（数量写小时数）',
        needs: 'quantity',
      }),
    ).toBe('（例 quantity=1 小时）');
  });
});
