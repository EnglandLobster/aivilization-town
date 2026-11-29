import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asLocationId } from '@aivilization/sim-core';
import { afterEach, expect, test } from 'vitest';
import { digest } from './journal';
import { serializableWorldPolicy } from './manifest';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});
/**
 * With resident-products-v1 off, a town that produces, eats, consumes and trades goods between
 * residents is the town of the code before it. Both digests were captured by running this same
 * script at 4f1e2f94, the commit this work was merged onto (the branch started at 5a98dd43; the
 * sequence fix in between changed both digests, see worldSequenceThrough.test.ts). Journal records are compared without
 * their hash chain, which starts from the manifest digest, and the manifest names the capability
 * catalog and Skill versions that this work bumped.
 */
const PINNED = {
  state: 'e8005bcf6d4594adbf9160b8fa0591a89b228262ad8c384ccfdf5e13ca0f141f',
  journalRecords: 'e98f27db3188c0dfb49bf6049e1489ecbc0cae72464353e2e20ef1ce247b5f57',
};
test('resident products off: state and journal are those of the code before it', () => {
  const root = mkdtempSync(join(tmpdir(), 'resident-products-off-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({ count: 3, seed: 'products-off', initialization: 'settled' });
  const initialWorld = {
    ...m.initialWorld,
    agents: Object.fromEntries(
      Object.entries(m.initialWorld.agents).map(([id, a]) => [
        id,
        {
          ...a,
          locationId: asLocationId('workshop'),
          inventory: { Wood: 3, Wheat: 4, Book: 1 },
          physiology: { energy: 100, satiety: 40, health: 100 },
        },
      ]),
    ),
  };
  const r = new OpenSocietyRuntime(root, {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  });
  cleanup.push(() => r.close());
  const [a, b, c] = m.residents.map((x) => x.id) as [string, string, string];
  let n = 0;
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `q${++n}` });
    r.finishTurn(actor, { summary: 'scripted' });
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
  };
  const materials = () => r.state.world.materials!;
  ok(a, 'production.recipes', { limit: 30 });
  ok(a, 'stocks.create', { id: 'shed', title: '棚', locationId: 'workshop' });
  ok(a, 'stocks.deposit', { id: 'shed', expectedRevision: 1, items: { Wood: 2 } });
  ok(a, 'production.create', {
    id: 'books',
    stockId: 'shed',
    expectedRevision: 2,
    recipeId: 'book',
    quantity: 1,
    productName: '书',
    description: '',
    workers: [a],
  });
  const job = materials().productions.books!;
  ok(a, 'production.start', {
    id: 'books',
    expectedRevision: job.revision,
    until: r.state.world.clock.now + job.recipe.workMs,
  });
  expect(r.advanceTime(job.recipe.workMs, `a-${++n}`).ok).toBe(true);
  ok(a, 'stocks.withdraw', {
    id: 'shed',
    expectedRevision: materials().stocks.shed!.revision,
    recipientId: a,
    items: { Book: 1 },
  });
  ok(b, 'world.eat', { commodityName: 'Wheat', quantity: 1 });
  ok(c, 'world.consume', { commodityName: 'Book', quantity: 1 });
  ok(a, 'offers.publish', {
    id: 'wheat',
    kind: 'goods',
    commodity: 'Wheat',
    description: '麦子',
    unitPrice: 3,
    maxQuantity: 1,
  });
  ok(b, 'orders.create', { id: 'o', offerId: 'wheat', offerRevision: 1, quantity: 1 });
  ok(a, 'orders.accept', { id: 'o', expectedRevision: 1 });
  ok(b, 'orders.pay', { id: 'o', expectedRevision: 2 });
  ok(a, 'orders.deliver', { id: 'o', expectedRevision: 3, content: '交付' });
  ok(b, 'orders.confirm', { id: 'o', expectedRevision: 4 });
  for (let step = 0; step < 2; step++)
    expect(r.advanceTime(6 * 3_600_000, `a-${++n}`).ok).toBe(true);
  expect(r.state.world.materials?.products).toBeUndefined();
  const lines = readFileSync(join(root, 'journal.jsonl'), 'utf8').split('\n').filter(Boolean);
  expect({
    state: digest(r.state),
    journalRecords: createHash('sha256')
      .update(
        lines
          .map((line) => {
            const { hash, previousHash, ...record } = JSON.parse(line) as Record<string, unknown>;
            void hash;
            void previousHash;
            return JSON.stringify(record);
          })
          .join('\n'),
      )
      .digest('hex'),
  }).toEqual(PINNED);
});
