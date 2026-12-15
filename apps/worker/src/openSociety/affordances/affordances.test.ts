/**
 * affordance-menu-v1: a handle is a snapshot of the terms; changed terms run only within the
 * resident's own tolerance (maxPrice), never silently. End to end, a bank-app handle deposits through
 * the town bank's own command, and the result reads in 元.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { ToolRefusal } from '../arguments';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { handleOf, resolveHandle, type Affordance } from './affordances';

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
  test('a handle names the action, not its price or shelf; maxPrice is still a ceiling', () => {
    const seen = handleOf(counter(1, 12));
    const same = resolveHandle({
      items: menu(counter(1, 12)),
      handle: `[${seen}]`,
      quantity: '2 碗',
      requestId: 'r1',
      actorId: 'a',
    });
    expect(same.call).toMatchObject({
      name: 'orders.buy-now',
      arguments: { offerRevision: 1, quantity: 2 },
    });
    // The seller raised the price: the handle is the same action and still works at today's
    // price; a maxPrice below it is refused with the new line.
    const raised = menu(counter(2, 14));
    expect(raised[0]!.handle).toBe(seen);
    const accepted = resolveHandle({
      items: raised,
      handle: seen,
      requestId: 'r2',
      actorId: 'a',
    });
    expect(accepted.call.arguments).toMatchObject({ offerRevision: 2 });
    const refused = refusal(() =>
      resolveHandle({
        items: raised,
        handle: seen,
        maxPrice: '13 元',
        requestId: 'r3',
        actorId: 'a',
      }),
    );
    expect(refused.reason).toBe('price-above-your-limit');
    expect(refused.data?.now).toBe(`[${raised[0]!.handle}] 买 面条，每份 14 元`);
    const tolerated = resolveHandle({
      items: raised,
      handle: seen,
      maxPrice: '15 元',
      requestId: 'r4',
      actorId: 'a',
    });
    expect(tolerated.call.arguments).toMatchObject({ offerRevision: 2 });
    // Gone from the menu (sold out, moved away): refused, never substituted by the engine here.
    expect(
      refusal(() => resolveHandle({ items: [], handle: seen, requestId: 'r5', actorId: 'a' }))
        .reason,
    ).toBe('handle-not-here');
  });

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
        ...(bank.now ?? []),
        ...bank.menu,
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
