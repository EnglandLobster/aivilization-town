import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { asLocationId } from '@aivilization/sim-core';
import { createOpenSocietyManifest, serializableWorldPolicy } from './manifest';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { newReviewsOfMe } from './marketStreet';

// Scripted mechanism evidence for market-street-v1 through the resident command surface; no model.
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const HOUR = 3_600_000;

/**
 * a keeps a restaurant at the seeded `restaurant` (a place without a building), with five bowls
 * of Beef Rice and some apples; b is hungry at the town square; c and d are at the school.
 */
function town(marketStreet = true, attestedReviews = false) {
  const root = mkdtempSync(join(tmpdir(), 'market-street-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({
    count: 4,
    seed: 'market',
    initialization: 'settled',
    addressedWake: true,
    publicRegistries: true,
    ...(marketStreet ? { marketStreet: true } : {}),
    ...(attestedReviews ? { attestedReviews: true } : {}),
  });
  const [a, b, c, d] = m.residents.map((x) => x.id) as [string, string, string, string];
  const place: Record<string, string> = { [a]: 'restaurant', [b]: 'town-square' };
  const initialWorld = {
    ...m.initialWorld,
    agents: Object.fromEntries(
      Object.entries(m.initialWorld.agents).map(([id, agent]) => [
        id,
        {
          ...agent,
          locationId: asLocationId(place[id] ?? 'school'),
          balance: 500,
          physiology: { ...agent.physiology, satiety: id === b ? 30 : 90 },
          inventory: id === a ? { 'Beef Rice': 5, Apple: 3, Wood: 2 } : { Apple: 6 },
        },
      ]),
    ),
  };
  const manifest = {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  };
  let r = new OpenSocietyRuntime(root, manifest);
  clean.push(() => r.close());
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `m${++n}` });
    r.finishTurn(actor, { summary: 'scripted' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown> & { items: Record<string, unknown>[] };
  };
  const agent = (id: string) => r.state.world.agents[id]!;
  const advance = (ms: number) => expect(r.advanceTime(ms, `t${++n}`).ok).toBe(true);
  const walk = (id: string, to: string) => {
    ok(id, 'world.move', { targetLocationId: to });
    for (let i = 0; i < 48 && agent(id).locationId !== to; i++) advance(5 * 60_000);
    expect(agent(id).locationId).toBe(to);
  };
  const context = (id: string) => r.context(id) as unknown as Record<string, unknown>;
  const signpost = (id: string, place: string) =>
    (
      context(id).signposts as { places: { place: string; newSinceYourLastLook: number }[] }
    ).places.find((p) => p.place === place)?.newSinceYourLastLook;
  const inbox = (id: string) =>
    (context(id).lifeInbox as { items: { kind: string; id: string }[] }).items;
  const replay = () => {
    const before = structuredClone(r.state),
      bytes = readFileSync(join(root, 'journal.jsonl'));
    r.close();
    r = new OpenSocietyRuntime(root);
    clean.push(() => r.close());
    expect(r.state).toEqual(before);
    expect(readFileSync(join(root, 'journal.jsonl'))).toEqual(bytes);
  };
  return {
    get r() {
      return r;
    },
    a,
    b,
    c,
    d,
    call,
    ok,
    agent,
    advance,
    walk,
    context,
    signpost,
    inbox,
    replay,
  };
}
type Town = ReturnType<typeof town>;
/** A remote service of `seller`'s, bought and completed by `buyer`. */
function remoteService(t: Town, seller: string) {
  t.ok(seller, 'offers.publish', {
    id: `letters-${seller}`,
    kind: 'service',
    deliveryMode: 'remote',
    commodity: 'service',
    description: '代写一封信',
    unitPrice: 2,
    maxQuantity: 1000,
  });
}
function completeRemote(t: Town, id: string, buyer: string, seller: string) {
  t.ok(buyer, 'orders.create', { id, offerId: `letters-${seller}`, offerRevision: 1, quantity: 1 });
  t.ok(seller, 'orders.accept', { id, expectedRevision: 1 });
  t.ok(buyer, 'orders.pay', { id, expectedRevision: 2 });
  t.ok(seller, 'orders.deliver', { id, expectedRevision: 3, content: '信已寄出' });
  t.ok(buyer, 'orders.confirm', { id, expectedRevision: 4 });
}

test('a newer review at the same instant is not skipped by the unread count', () => {
  const t = town(true, true);
  const { a, b } = t;
  remoteService(t, a);
  completeRemote(t, 'letter-1', b, a);
  completeRemote(t, 'letter-2', b, a);
  t.ok(b, 'reviews.attach', {
    kind: 'order',
    sourceId: 'letter-1',
    content: 'first',
    stars: 4,
  });
  // Reading the seller's own storefront acknowledges the first review.
  t.ok(a, 'offers.storefront', { sellerId: a });
  expect(newReviewsOfMe(t.r.state, a, 10).map((review) => review.id)).toEqual([]);
  // A second review about the same seller at the same instant must be the unread one.
  t.ok(b, 'reviews.attach', {
    kind: 'order',
    sourceId: 'letter-2',
    content: 'second',
    stars: 5,
  });
  expect(newReviewsOfMe(t.r.state, a, 10).map((review) => review.id)).toEqual([
    'attested-review-2',
  ]);
});

test('a restaurant at a place, found by search; the meal is ordered, served and eaten on site, reviewed with stars and answered', () => {
  const t = town();
  const { a, b, c } = t;
  // The shop: a meal served on site, and apples to take away, both at the restaurant.
  t.ok(a, 'offers.publish', {
    id: 'beef-rice',
    kind: 'goods',
    commodity: 'Beef Rice',
    description: '牛肉饭一碗，堂食',
    unitPrice: 8,
    maxQuantity: 2,
    placeId: 'restaurant',
    servedOnSite: true,
  });
  t.ok(a, 'offers.publish', {
    id: 'apples',
    kind: 'goods',
    commodity: 'Apple',
    description: '新鲜苹果，可外带',
    unitPrice: 1,
    maxQuantity: 3,
    placeId: 'restaurant',
  });
  const refuse = (args: Record<string, unknown>) =>
    t.call(a, 'offers.publish', {
      kind: 'goods',
      description: 'x',
      unitPrice: 1,
      maxQuantity: 1,
      ...args,
    }).error;
  expect(refuse({ id: 'w', commodity: 'Wood', placeId: 'restaurant', servedOnSite: true })).toBe(
    'served-on-site-goods-must-be-food',
  );
  expect(refuse({ id: 'm', commodity: 'Apple', placeId: 'moon' })).toBe('unknown-place:moon');
  expect(refuse({ id: 'n', commodity: 'Apple', servedOnSite: true })).toBe(
    'served-on-site-needs-place-id',
  );

  // b finds the shop by a plain word, and by its place; newest first.
  const found = t.ok(b, 'offers.list', { query: '牛肉' }).items;
  expect(found.map((o) => o.id)).toEqual(['beef-rice']);
  expect(found[0]).toMatchObject({ sellerId: a, placeId: 'restaurant', servedOnSite: true });
  expect(t.ok(b, 'offers.list', { placeId: 'restaurant' }).items.map((o) => o.id)).toEqual([
    'apples',
    'beef-rice',
  ]);
  expect(t.ok(b, 'offers.list', { commodity: 'Apple' }).items.map((o) => o.id)).toEqual(['apples']);

  // Ordering a meal from elsewhere is refused with the place; b walks there and orders.
  const order = { id: 'meal-1', offerId: 'beef-rice', offerRevision: 1, quantity: 1 };
  expect(t.call(b, 'orders.create', order).error).toBe(
    'served-on-site:buyer-must-be-at:restaurant',
  );
  t.walk(b, 'restaurant');
  t.ok(b, 'orders.create', order);
  t.ok(a, 'orders.accept', { id: 'meal-1', expectedRevision: 1 });
  t.ok(b, 'orders.pay', { id: 'meal-1', expectedRevision: 2 });
  t.ok(a, 'orders.deliver', { id: 'meal-1', expectedRevision: 3, content: '上菜了' });
  // Served, not handed over: the bowl is held until b, at the table, confirms.
  expect(t.agent(b).inventory['Beef Rice'] ?? 0).toBe(0);
  const hungry = t.agent(b).physiology.satiety,
    sellerCash = t.agent(a).balance;
  const confirmed = t.ok(b, 'orders.confirm', { id: 'meal-1', expectedRevision: 4 });
  expect(confirmed.ate).toEqual({ commodity: 'Beef Rice', quantity: 1 });
  expect(t.agent(b).physiology.satiety).toBeGreaterThan(hungry + 40);
  expect(t.agent(b).inventory['Beef Rice'] ?? 0).toBe(0);
  expect(t.agent(a).inventory['Beef Rice']).toBe(4);
  expect(t.agent(a).balance).toBe(sellerCash + 8);
  expect(t.r.state.world.residentCommerce!.orders['meal-1']!.status).toBe('completed');

  // b reviews it, with stars; the seller is told at their next wake, and not woken for it.
  t.ok(a, 'schedule.wait', { until: t.r.state.world.clock.now + 8 * HOUR, summary: 'later' });
  const asleep = t.r.state.residents[a]!;
  const review = t.ok(b, 'orders.review', {
    orderId: 'meal-1',
    stars: 4,
    content: '牛肉饭很香，分量足。',
  });
  expect(review).toMatchObject({
    id: 'review-1',
    orderId: 'meal-1',
    registerLineId: 'commerce-1',
    reviewerId: b,
    sellerId: a,
    offerId: 'beef-rice',
    commodity: 'Beef Rice',
    placeId: 'restaurant',
    stars: 4,
  });
  expect(t.r.state.residents[a]!.nextWakeAt).toBe(asleep.nextWakeAt);
  expect(t.r.state.residents[a]!.wakeReason).toBe(asleep.wakeReason);
  expect(t.inbox(a)).toContainEqual(
    expect.objectContaining({ kind: 'review-of-your-sale', id: 'review-1' }),
  );
  // A review is text: the order, money and goods are as they were.
  expect(t.agent(a).balance).toBe(sellerCash + 8);
  expect(t.r.state.world.residentCommerce!.orders['meal-1']!.revision).toBe(5);

  // Who may review, and how often.
  expect(t.call(b, 'orders.review', { orderId: 'meal-1', content: '再说一次' }).error).toBe(
    'order-already-reviewed',
  );
  expect(t.call(c, 'orders.review', { orderId: 'meal-1', content: '听说不错' }).error).toBe(
    'only-the-buyer-of-this-order-may-review-it',
  );
  t.ok(b, 'orders.create', { id: 'meal-2', offerId: 'beef-rice', offerRevision: 1, quantity: 1 });
  expect(t.call(b, 'orders.review', { orderId: 'meal-2', content: '还没吃' }).error).toBe(
    'order-not-completed-in-the-register',
  );
  t.ok(b, 'orders.cancel', { id: 'meal-2', expectedRevision: 1 });
  expect(
    t.call(b, 'orders.review', { orderId: 'meal-1', stars: 6, content: 'x' }).error,
  ).toBeDefined();

  // The seller answers once.
  expect(t.call(b, 'orders.reply', { reviewId: 'review-1', content: '我自己回' }).error).toBe(
    'only-the-seller-may-reply',
  );
  t.ok(a, 'orders.reply', { reviewId: 'review-1', content: '谢谢光临，欢迎再来。' });
  expect(t.call(a, 'orders.reply', { reviewId: 'review-1', content: '再回' }).error).toBe(
    'review-already-replied',
  );
  // Reading my own reviews clears what was pushed to me.
  t.ok(a, 'orders.reviews', { sellerId: a });
  expect(t.inbox(a).filter((i) => i.kind === 'review-of-your-sale')).toEqual([]);

  // More reviews of a's other sales, with stars in no particular order.
  remoteService(t, a);
  const stars = [1, 5, undefined, 2];
  for (const [i, s] of stars.entries()) {
    completeRemote(t, `letter-${i}`, i % 2 ? c : b, a);
    t.ok(i % 2 ? c : b, 'orders.review', {
      orderId: `letter-${i}`,
      content: `第${i}封信`,
      ...(s === undefined ? {} : { stars: s }),
    });
  }

  // The storefront: offers, places, register lines, reviews with the reply, per-star counts.
  const shop = t.ok(c, 'offers.storefront', { sellerId: a, limit: 5 }) as unknown as {
    offers: { items: { id: string }[]; total: number };
    placesOfSale: unknown[];
    commerceRegister: { items: { id: string; orderId: string }[]; total: number };
    reviews: { items: { id: string; stars?: number; reply: unknown }[]; total: number };
    stars: unknown;
  };
  expect(shop.offers.items.map((o) => o.id)).toEqual(['letters-' + a, 'apples', 'beef-rice']);
  expect(shop.placesOfSale).toEqual([{ placeId: 'restaurant', activeOffers: 2 }]);
  expect(shop.commerceRegister.total).toBe(5);
  expect(shop.commerceRegister.items.map((l) => l.orderId)).toEqual([
    'letter-3',
    'letter-2',
    'letter-1',
    'letter-0',
    'meal-1',
  ]);
  expect(shop.reviews.total).toBe(5);
  // By time, newest first; never by stars.
  expect(shop.reviews.items.map((r) => [r.id, r.stars])).toEqual([
    ['review-5', 2],
    ['review-4', undefined],
    ['review-3', 5],
    ['review-2', 1],
    ['review-1', 4],
  ]);
  expect(shop.reviews.items[4]!.reply).toMatchObject({ content: '谢谢光临，欢迎再来。' });
  expect(shop.stars).toEqual({
    total: 5,
    perStarLevel: { '1': 1, '2': 1, '3': 0, '4': 1, '5': 1 },
    withoutStars: 1,
  });
  // No computed figure but the counts: nothing averaged, scored or ranked.
  const facts = { ...(shop as unknown as Record<string, unknown>), note: undefined };
  expect(JSON.stringify(facts)).not.toMatch(/average|score|rank|recommend/i);
  t.replay();
});

test('a second-hand sale of goods from inventory is an ordinary goods offer', () => {
  const t = town();
  const { c, d } = t;
  t.ok(c, 'offers.publish', {
    id: 'old-apples',
    kind: 'goods',
    commodity: 'Apple',
    description: '家里多的苹果，便宜卖',
    unitPrice: 0.5,
    maxQuantity: 4,
  });
  const before = { c: t.agent(c).balance, d: t.agent(d).balance };
  t.ok(d, 'orders.create', { id: 'used', offerId: 'old-apples', offerRevision: 1, quantity: 4 });
  t.ok(c, 'orders.accept', { id: 'used', expectedRevision: 1 });
  expect(t.agent(c).inventory.Apple).toBe(2);
  t.ok(d, 'orders.pay', { id: 'used', expectedRevision: 2 });
  t.ok(c, 'orders.deliver', { id: 'used', expectedRevision: 3, content: '给你' });
  t.ok(d, 'orders.confirm', { id: 'used', expectedRevision: 4 });
  expect(t.agent(d).inventory.Apple).toBe(10);
  expect(t.agent(c).balance).toBe(before.c + 2);
  expect(t.agent(d).balance).toBe(before.d - 2);
  // And it can be reviewed like any completed order.
  t.ok(d, 'orders.review', { orderId: 'used', content: '苹果有点软，但很便宜。' });
  t.replay();
});

test('the reviews signpost counts new reviews and resets when read; the wake stays bounded with many shops and reviews', () => {
  const t = town();
  const { a, b, c, d } = t;
  const size = (id: string) => JSON.stringify(t.context(id)).length;
  expect(t.signpost(c, 'reviews')).toBe(0);
  remoteService(t, a);
  completeRemote(t, 'o-1', b, a);
  t.ok(b, 'orders.review', { orderId: 'o-1', stars: 3, content: '还行' });
  expect(t.signpost(c, 'reviews')).toBe(1);
  expect(t.signpost(b, 'reviews')).toBe(1);
  t.ok(c, 'orders.reviews');
  expect(t.signpost(c, 'reviews')).toBe(0);
  completeRemote(t, 'o-2', d, a);
  t.ok(d, 'orders.review', { orderId: 'o-2', content: '很快' });
  expect(t.signpost(c, 'reviews')).toBe(1);
  expect(t.signpost(b, 'reviews')).toBe(2);

  // Many shops and many reviews: the wake carries one signpost line and at most six pushed items.
  // c, who only watches from here on, measures the whole wake.
  const before = size(c);
  for (const seller of [b, d])
    for (let i = 0; i < 15; i++)
      t.ok(seller, 'offers.publish', {
        id: `shop-${seller}-${i}`,
        kind: 'service',
        deliveryMode: 'remote',
        commodity: 'service',
        description: '长'.repeat(2000),
        unitPrice: 1,
        maxQuantity: 10,
      });
  for (let i = 0; i < 30; i++) {
    const buyer = [b, d][i % 2]!;
    completeRemote(t, `many-${i}`, buyer, a);
    t.ok(buyer, 'orders.review', { orderId: `many-${i}`, stars: 5, content: '好'.repeat(900) });
  }
  expect(t.signpost(c, 'reviews')).toBe(31);
  // Budget: for a resident who sells nothing only the digits of counts grow; for the seller, the
  // pushed reviews are references (id, time, how to read), six at most, never their text.
  expect(size(c) - before).toBeLessThan(40);
  expect(JSON.stringify(t.context(a).lifeInbox).length).toBeLessThan(1_500);
  expect(JSON.stringify(t.context(a))).not.toContain('好好好');
  expect(t.inbox(a).filter((i) => i.kind === 'review-of-your-sale')).toHaveLength(6);
  const signposts = JSON.stringify(t.context(c).signposts).length;
  expect(signposts).toBeLessThan(1_900);
  // A page of reviews fits a result.
  expect(JSON.stringify(t.ok(c, 'orders.reviews', { limit: 10 })).length).toBeLessThan(
    t.r.manifest.policy.maxResultChars,
  );
  expect(JSON.stringify(t.ok(c, 'offers.list', { limit: 30 })).length).toBeLessThan(
    t.r.manifest.policy.maxResultChars,
  );
  t.replay();
}, 60_000);

test('policy off: no places of sale, service on site or reviews; market street requires the registries', () => {
  const t = town(false);
  const { a, b } = t;
  expect(t.r.state.world.residentCommerce!.market).toBeUndefined();
  expect(t.call(b, 'offers.storefront', { sellerId: a }).error).toBe('market-street-not-enabled');
  expect(t.call(b, 'orders.reviews').error).toBe('market-street-not-enabled');
  expect(
    t.call(a, 'offers.publish', {
      id: 'x',
      kind: 'goods',
      commodity: 'Apple',
      description: 'x',
      unitPrice: 1,
      maxQuantity: 1,
      placeId: 'restaurant',
    }).error,
  ).toBe('market-street-not-enabled');
  remoteService(t, a);
  completeRemote(t, 'o', b, a);
  expect(t.call(b, 'orders.review', { orderId: 'o', content: '好' }).error).toBe(
    'market-street-not-enabled',
  );
  expect(t.signpost(b, 'reviews')).toBeUndefined();
  expect(() => createOpenSocietyManifest({ count: 2, marketStreet: true })).toThrow(
    'market-street-requires-public-registries-and-commerce',
  );
});
