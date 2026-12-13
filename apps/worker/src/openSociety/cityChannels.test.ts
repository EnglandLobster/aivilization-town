import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { CITY_CHANNELS, CITY_SERVICES_AUTHOR } from '@aivilization/content';
import { createOpenSocietyManifest } from './manifest';
import type { OpenSocietyManifest } from './types';
import { createTownManifest } from './runProfile';
import { OPEN_CAPABILITY_CATALOG_VERSION } from './catalog';
import { OpenSocietyRuntime } from './runtime';
import { CITY_APP_ENTRIES, CITY_INFRASTRUCTURE_ROUTES } from './cityApps/cityAppCatalog';
import { CITY_APP_CAPABILITY_TOOLS_V1, CITY_APP_TOOLS } from './cityApps/cityAppTools';
import { CITY_APP_IDS, CITY_INFRASTRUCTURES } from './cityApps/cityAppTypes';
import { cityAppPage } from './cityApps/paging';
import { signpostLinesFor } from './cityApps/signpostRegistry';
import { executeCityAppQuery } from './cityApps/cityAppQuery';
import { residentLifeInbox } from './lifeContext';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function setup(cityChannels = true) {
  const root = mkdtempSync(join(tmpdir(), 'city-apps-'));
  roots.push(root);
  const manifest = createOpenSocietyManifest({ count: 2, cityChannels });
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  const a = manifest.residents[0]!.id,
    b = manifest.residents[1]!.id;
  runtime.beginTurn(a);
  runtime.beginTurn(b);
  let ordinal = 0;
  const call = (name: string, args: Record<string, unknown>, actor = a) =>
    runtime.invoke(actor, { name, arguments: args, requestId: `app-request-${++ordinal}` });
  return { runtime, root, manifest, a, b, call };
}
test('new towns install six apps once; context provides only bounded entry points', () => {
  const { runtime, manifest, a, call } = setup();
  expect(runtime.state.cityChannels?.apps).toHaveLength(6);
  expect(Object.values(runtime.state.information.spaces)).toHaveLength(8);
  expect(Object.values(runtime.state.information.documents)).toHaveLength(15);
  expect(
    Object.values(runtime.state.information.documents).every(
      (doc) => doc.authorId === CITY_SERVICES_AUTHOR,
    ),
  ).toBe(true);
  expect(runtime.state.world).toEqual(manifest.initialWorld);
  expect(runtime.context(a).publicServices?.apps).toHaveLength(6);
  expect(JSON.stringify(runtime.context(a).publicServices)).not.toContain('可选空模板');
  expect(call('files.index', { prefix: 'posts/' })).toMatchObject({ ok: true, data: { total: 0 } });
  expect(call('files.read', { spaceId: 'city-directory', path: 'index.md' })).toMatchObject({
    ok: true,
    data: { authorId: CITY_SERVICES_AUTHOR },
  });
  for (const app of CITY_CHANNELS)
    for (const channel of app.channels) {
      expect(call('files.read', { spaceId: channel.spaceId, path: 'README.md' }).ok).toBe(true);
      expect(call('files.read', { spaceId: channel.spaceId, path: 'TEMPLATE.md' }).ok).toBe(true);
    }
  const revision = runtime.state.revision;
  runtime.installCityApps();
  expect(runtime.state.revision).toBe(revision);
});
test('two residents discover and read original posts; foreign edits and guide edits are refused', () => {
  const { runtime, a, b, call } = setup();
  const original = '  不要求大家同意我的感受。\n<script>globalThis.injected=true</script>\n';
  expect(
    call('files.create', {
      spaceId: 'app-shops',
      path: 'posts/my-shop.md',
      title: '我的开店想法',
      relatedTo: 'restaurant',
      content: original,
    }).ok,
  ).toBe(true);
  const indexed = call(
    'files.index',
    { spaceId: 'app-shops', relatedTo: 'restaurant', prefix: 'posts/' },
    b,
  );
  expect(indexed).toMatchObject({
    ok: true,
    data: { total: 1, items: [{ authorId: a, title: '我的开店想法', relatedTo: 'restaurant' }] },
  });
  expect(JSON.stringify(indexed)).not.toContain(original);
  expect(JSON.stringify(indexed)).not.toContain('content');
  expect(call('files.read', { spaceId: 'app-shops', path: 'posts/my-shop.md' }, b)).toMatchObject({
    data: { content: original },
  });
  expect(
    call(
      'files.create',
      {
        spaceId: 'app-reviews',
        path: 'posts/b.md',
        title: '尚未去过，想问问',
        relatedTo: 'restaurant',
        tags: ['询问'],
        content: '我没有消费过，仅表达兴趣。',
      },
      b,
    ).ok,
  ).toBe(true);
  expect(call('files.index', { relatedTo: 'restaurant', prefix: 'posts/' })).toMatchObject({
    data: { total: 2 },
  });
  for (const [spaceId, path] of [
    ['app-shops', 'posts/my-shop.md'],
    ['app-reviews', 'README.md'],
  ]) {
    expect(
      call('files.update', { spaceId, path, content: '覆盖', expectedRevision: 1 }, b),
    ).toMatchObject({ ok: false, error: 'permission-denied' });
    expect(call('files.delete', { spaceId, path, expectedRevision: 1 }, b)).toMatchObject({
      ok: false,
      error: 'permission-denied',
    });
  }
  expect(Object.keys(runtime.state.world.enterprises)).toHaveLength(0);
});
test('legacy installation is explicit, idempotent and replays exactly including originals', () => {
  const { runtime, root, manifest, a, call } = setup(false);
  expect(runtime.context(a)).not.toHaveProperty('publicServices');
  runtime.installCityApps();
  call('files.create', {
    spaceId: 'app-community',
    path: 'posts/a.md',
    title: '原话',
    content: '\n原文  \n',
  });
  const expected = structuredClone(runtime.state);
  runtime.close();
  const reopened = new OpenSocietyRuntime(root);
  runtimes.push(reopened);
  expect(reopened.state).toEqual(expected);
  expect(reopened.manifest).toEqual(manifest);
  reopened.installCityApps();
  expect(reopened.state.revision).toBe(expected.revision);
});
test('an occupied app ID aborts all seed writes and preserves previous user data', () => {
  const { runtime, call } = setup(false);
  call('spaces.create', {
    id: 'app-reviews',
    title: '居民先创建的空间',
    visibility: 'public',
    posting: 'owner',
  });
  const before = structuredClone(runtime.state);
  expect(() => runtime.installCityApps()).toThrow('city-app-install-conflict');
  expect(runtime.state).toEqual(before);
  expect(runtime.state.information.spaces['city-directory']).toBeUndefined();
});

// ---------------------------------------------------------------------------
// Track T4: city-apps-v2 facade, deterministic paging, D7 privacy and signposts.
// ---------------------------------------------------------------------------

function ledgerManifest(seed = 'city-ledgers') {
  return createTownManifest({
    profile: 'town-v2',
    count: 3,
    seed,
    cityLedgers: true,
    attestedReviews: true,
  });
}
function ledgerTown(manifest: OpenSocietyManifest = ledgerManifest()) {
  const root = mkdtempSync(join(tmpdir(), 'city-ledgers-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  const [a, b, c] = manifest.residents.map((resident) => resident.id) as [string, string, string];
  let ordinal = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, {
      name,
      arguments: args,
      requestId: `ledger-${++ordinal}`,
    });
    runtime.finishTurn(actor, { summary: 'scripted' });
    return result;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const result = call(actor, name, args);
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    return result.data as Record<string, unknown> & { items: Record<string, unknown>[] };
  };
  return { runtime, root, manifest, a, b, c, call, ok };
}
type LedgerTown = ReturnType<typeof ledgerTown>;

function publishOffer(t: LedgerTown, seller: string, id = 'offer-a', unitPrice = 5) {
  t.ok(seller, 'offers.publish', {
    id,
    kind: 'service',
    deliveryMode: 'remote',
    commodity: 'service',
    description: '远程写一封信',
    unitPrice,
    maxQuantity: 1000,
  });
}
function completedOrder(
  t: LedgerTown,
  a: string,
  b: string,
  id = 'o-done',
  offerId = 'offer-done',
) {
  publishOffer(t, b, offerId);
  t.ok(a, 'orders.create', { id, offerId, offerRevision: 1, quantity: 2 });
  t.ok(b, 'orders.accept', { id, expectedRevision: 1 });
  t.ok(a, 'orders.pay', { id, expectedRevision: 2 });
  t.ok(b, 'orders.deliver', { id, expectedRevision: 3, content: '信已寄出' });
  t.ok(a, 'orders.confirm', { id, expectedRevision: 4 });
}

test('the catalogue covers all six apps and every §4.4 infrastructure row, live at v92', () => {
  expect(OPEN_CAPABILITY_CATALOG_VERSION).toBe('open-capabilities-v103');
  expect(CITY_APP_TOOLS).toEqual(CITY_APP_CAPABILITY_TOOLS_V1);
  expect(CITY_APP_CAPABILITY_TOOLS_V1.map((tool) => tool.name)).toEqual([
    'city.query',
    'city.act',
    'city.review',
  ]);
  for (const app of CITY_APP_IDS) {
    expect(CITY_APP_ENTRIES.some((entry) => entry.app === app && entry.action === 'query')).toBe(
      true,
    );
    expect(CITY_APP_ENTRIES.some((entry) => entry.app === app && entry.action === 'act')).toBe(
      true,
    );
  }
  // Every act and review entry names the existing capability it routes to; queries never pretend to.
  for (const entry of CITY_APP_ENTRIES) {
    if (entry.action === 'query') expect(entry.aliasOf).toBeUndefined();
    else expect(entry.aliasOf, `${entry.app}/${entry.route}`).toBeTruthy();
  }
  expect(CITY_INFRASTRUCTURE_ROUTES.map((row) => row.infrastructure)).toEqual([
    ...CITY_INFRASTRUCTURES,
  ]);
  const entryOf = (app: string, route: string, action: string) =>
    CITY_APP_ENTRIES.find(
      (entry) => entry.app === app && entry.route === route && entry.action === action,
    );
  for (const row of CITY_INFRASTRUCTURE_ROUTES) {
    expect(row.query, row.infrastructure).toBeTruthy();
    expect(entryOf(row.query!.app, row.query!.route, 'query')).toBeTruthy();
    if (row.act) expect(entryOf(row.act.app, row.act.route, 'act')).toBeTruthy();
    if (row.review) expect(entryOf(row.review.app, row.review.route, 'review')).toBeTruthy();
  }
  // Transit, school and hospital are read in government; using them is in person, never in an app.
  for (const infrastructure of ['transit', 'school', 'hospital'] as const) {
    const row = CITY_INFRASTRUCTURE_ROUTES.find((item) => item.infrastructure === infrastructure)!;
    expect(row.query!.app).toBe('government');
    expect(row.act).toBeUndefined();
  }
  for (const capability of ['world.move', 'world.study', 'world.doctor', 'transit.ride'])
    expect(CITY_APP_ENTRIES.some((entry) => entry.aliasOf === capability)).toBe(false);
  const courts = CITY_INFRASTRUCTURE_ROUTES.find((row) => row.infrastructure === 'courts')!;
  expect(courts.query).toEqual({ app: 'government', route: 'courts' });
  expect(courts.review).toEqual({ app: 'government', route: 'review-ruling' });
});

test('every app has a closed query/act loop through the facade, with paged reads', () => {
  const t = ledgerTown();
  // market: publish through the app, then read the catalog.
  t.ok(t.a, 'city.act', {
    app: 'market',
    operation: 'publish-offer',
    args: {
      id: 'offer-a',
      kind: 'service',
      deliveryMode: 'remote',
      commodity: 'service',
      description: '远程写一封信',
      unitPrice: 5,
      maxQuantity: 1000,
    },
  });
  const offers = t.ok(t.c, 'city.query', { app: 'market', operation: 'offers' });
  expect(offers).toMatchObject({ app: 'market', total: 1, start: 0, end: 1 });
  expect(offers.items[0]).toMatchObject({ id: 'offer-a', sellerId: t.a, unitPrice: 5 });
  expect(typeof offers.revision).toBe('number');

  // reviews: a completed order is reviewed through the app (the existing order review path).
  completedOrder(t, t.b, t.a, 'o-2');
  t.ok(t.b, 'city.act', {
    app: 'reviews',
    operation: 'write-order-review',
    args: { orderId: 'o-2', stars: 4, content: '信写得很认真。' },
  });
  const recent = t.ok(t.c, 'city.query', { app: 'reviews', operation: 'recent' });
  expect(recent.items[0]).toMatchObject({
    id: 'attested-review-1',
    stars: 4,
    content: '信写得很认真。',
  });
  expect(JSON.stringify(recent)).not.toMatch(/average|rating|score|ranking|recommendation/);

  // work: found a firm and post a job through the app, then read the postings.
  t.ok(t.a, 'city.act', {
    app: 'work',
    operation: 'found-enterprise',
    args: {
      enterpriseId: 'firm',
      name: '木工房',
      occupationName: '木工',
      initialCapital: 100,
      maxEmployees: 2,
    },
  });
  t.ok(t.a, 'city.act', {
    app: 'work',
    operation: 'post-job',
    args: { enterpriseId: 'firm', wageOffer: 50, openSlots: 1 },
  });
  const postings = t.ok(t.c, 'city.query', { app: 'work', operation: 'postings' });
  expect(postings.items[0]).toMatchObject({ id: 'firm', wageOffer: 50, openSlots: 1 });

  // life: a public post is created through the app.
  t.ok(t.a, 'city.act', {
    app: 'life',
    operation: 'create-post',
    args: {
      spaceId: 'app-community',
      path: 'posts/hi.md',
      title: '打个招呼',
      content: '大家好。',
    },
  });
  const posts = t.ok(t.b, 'city.query', { app: 'life', operation: 'posts' });
  expect(posts.items[0]).toMatchObject({ path: 'posts/hi.md', authorId: t.a });

  // bank: a deposit is a bank act; the account view is mine only.
  t.ok(t.a, 'city.act', { app: 'bank', operation: 'deposit', args: { amount: 5 } });
  const account = t.ok(t.a, 'city.query', { app: 'bank', operation: 'account' });
  expect(account.items.some((row) => row.id === 'deposit')).toBe(true);

  // government: a collective is created through the app; the decisions view stays a paged list.
  t.ok(t.a, 'city.act', {
    app: 'government',
    operation: 'create-collective',
    args: {
      id: 'club',
      configuration: {
        title: '修车互助会',
        terms: '我们互相帮忙修车，愿意来的人写一句话申请。',
        members: [t.a],
        voters: [t.a],
        threshold: 1,
        quorum: 1,
        timing: 'early',
        revote: true,
      },
      expiresAt: t.runtime.state.world.clock.now + 3_600_000,
    },
  });
  const decisions = t.ok(t.c, 'city.query', { app: 'government', operation: 'decisions' });
  expect(decisions).toMatchObject({ app: 'government', total: 0, start: 0, end: 0 });
  expect(t.runtime.state.collectives!.charters.club).toBeDefined();
});

test('the paging contract is deterministic: newest first, same instant by ID ascending', () => {
  const records = [
    { id: 'b', at: 100 },
    { id: 'c', at: 200 },
    { id: 'a', at: 100 },
    { id: 'd', at: 50 },
  ];
  const first = cityAppPage(records, { limit: 2 }, 7);
  expect(first).toEqual({
    items: [
      { id: 'c', at: 200 },
      { id: 'a', at: 100 },
    ],
    total: 4,
    start: 0,
    end: 2,
    revision: 7,
  });
  const second = cityAppPage(records, { offset: 2, limit: 2 }, 7);
  expect(second.items.map((record) => record.id)).toEqual(['b', 'd']);
  expect(second).toMatchObject({ total: 4, start: 2, end: 4 });
  const past = cityAppPage(records, { offset: 9, limit: 2 }, 8);
  expect(past).toEqual({ items: [], total: 4, start: 4, end: 4, revision: 8 });
  // Controls beyond the page bounds are clamped, never negative.
  expect(cityAppPage(records, { offset: -3, limit: 0 }, 1)).toMatchObject({
    total: 4,
    start: 0,
    end: 1,
  });
  // The read page reports the revision committed when the query ran, not a projected one.
  const t = ledgerTown(ledgerManifest('page-revision'));
  publishOffer(t, t.a);
  const view = executeCityAppQuery({
    state: t.runtime.state,
    actorId: t.c,
    args: { app: 'market', operation: 'offers' },
  });
  expect(view.data).toMatchObject({
    total: 1,
    start: 0,
    end: 1,
    revision: t.runtime.state.revision,
  });
});

test('an app act is a true alias: the app path and the old path end in the same state and events', () => {
  const operations: readonly {
    app: string;
    operation: string;
    direct: string;
    args: Record<string, unknown>;
    setup?: (town: LedgerTown) => void;
  }[] = [
    {
      app: 'market',
      operation: 'create-order',
      direct: 'orders.create',
      setup: (town) => publishOffer(town, town.b, 'offer-trade'),
      args: { id: 'o-trade', offerId: 'offer-trade', offerRevision: 1, quantity: 2 },
    },
    {
      app: 'market',
      operation: 'publish-offer',
      direct: 'offers.publish',
      args: {
        id: 'offer-a',
        kind: 'service',
        deliveryMode: 'remote',
        commodity: 'service',
        description: '远程写一封信',
        unitPrice: 5,
        maxQuantity: 1000,
      },
    },
    {
      app: 'work',
      operation: 'found-enterprise',
      direct: 'world.found_enterprise',
      args: {
        enterpriseId: 'firm',
        name: '木工房',
        occupationName: '木工',
        initialCapital: 100,
        maxEmployees: 2,
      },
    },
    {
      app: 'government',
      operation: 'create-collective',
      direct: 'collectives.create',
      args: {
        id: 'club',
        configuration: {
          title: '修车互助会',
          terms: '我们互相帮忙修车。',
          members: [],
          voters: [],
          threshold: 1,
          quorum: 1,
          timing: 'early',
          revote: true,
        },
      },
    },
  ];
  for (const operation of operations) {
    const viaApp = ledgerTown(ledgerManifest('alias'));
    const viaOld = ledgerTown(ledgerManifest('alias'));
    const appArgs =
      operation.app === 'government'
        ? {
            ...operation.args,
            configuration: {
              ...(operation.args.configuration as Record<string, unknown>),
              members: [viaApp.a],
              voters: [viaApp.a],
            },
            expiresAt: viaApp.runtime.state.world.clock.now + 3_600_000,
          }
        : operation.args;
    const oldArgs =
      operation.app === 'government'
        ? {
            ...operation.args,
            configuration: {
              ...(operation.args.configuration as Record<string, unknown>),
              members: [viaOld.a],
              voters: [viaOld.a],
            },
            expiresAt: viaOld.runtime.state.world.clock.now + 3_600_000,
          }
        : operation.args;
    operation.setup?.(viaApp);
    operation.setup?.(viaOld);
    viaApp.runtime.beginTurn(viaApp.a);
    viaOld.runtime.beginTurn(viaOld.a);
    const appResult = viaApp.runtime.invoke(viaApp.a, {
      name: 'city.act',
      arguments: { app: operation.app, operation: operation.operation, args: appArgs },
      requestId: 'alias-1',
    });
    const oldResult = viaOld.runtime.invoke(viaOld.a, {
      name: operation.direct,
      arguments: oldArgs,
      requestId: 'alias-1',
    });
    expect(appResult.ok, appResult.error).toBe(true);
    expect(oldResult.ok, oldResult.error).toBe(true);
    expect(viaApp.runtime.state).toEqual(viaOld.runtime.state);
  }
});

test('D7: a city-apps-v2 public register shows only anonymous prices to non-parties', () => {
  const t = ledgerTown(ledgerManifest('privacy-new'));
  completedOrder(t, t.a, t.b);
  expect(t.runtime.state.cityLedgers).toBeDefined();
  // A third party reads the app view and the old register: both are anonymous.
  for (const [name, args] of [
    ['city.query', { app: 'market', operation: 'registry' }],
    ['orders.registry', {}],
  ] as const) {
    const page = t.ok(t.c, name, args);
    const line = page.items[0]!;
    expect(line).toMatchObject({ id: 'commerce-1', kind: 'order-completed', quantity: 2 });
    expect(line).toHaveProperty('commodity');
    expect(line).toHaveProperty('unitPrice');
    expect(line).not.toHaveProperty('buyerId');
    expect(line).not.toHaveProperty('sellerId');
    expect(line).not.toHaveProperty('orderId');
    expect(line).not.toHaveProperty('amount');
    expect(line).not.toHaveProperty('refunded');
    expect(line).not.toHaveProperty('by');
  }
  // A party sees their own complete record.
  const own = t.ok(t.a, 'orders.registry', {});
  expect(own.items[0]).toMatchObject({
    id: 'commerce-1',
    orderId: 'o-done',
    buyerId: t.a,
    sellerId: t.b,
    amount: 10,
  });
  // Another resident's per-person filter cannot be used as a side channel.
  expect(t.call(t.c, 'orders.registry', { residentId: t.a })).toMatchObject({
    ok: false,
    error: 'registry-resident-filter-own-only',
  });
  expect(t.ok(t.a, 'orders.registry', { residentId: t.a }).items[0]).toMatchObject({
    buyerId: t.a,
    sellerId: t.b,
  });
});

test('D7 is opt-in: a town without city-apps-v2 keeps the original public register bytes', () => {
  const manifest = createTownManifest({ profile: 'town-v2', count: 3, seed: 'privacy-old' });
  const t = ledgerTown(manifest);
  expect(t.runtime.state.cityLedgers).toBeUndefined();
  completedOrder(t, t.a, t.b);
  const page = t.ok(t.c, 'orders.registry', {});
  expect(page.items[0]).toMatchObject({
    id: 'commerce-1',
    kind: 'order-completed',
    orderId: 'o-done',
    buyerId: t.a,
    sellerId: t.b,
    amount: 10,
  });
  // The old town may filter by any resident, as before.
  expect(t.ok(t.c, 'orders.registry', { residentId: t.a }).items).toHaveLength(1);
  // The facade is not available where the policy is off.
  expect(t.call(t.c, 'city.query', { app: 'market', operation: 'offers' })).toMatchObject({
    ok: false,
    error: 'city-apps-v2-not-enabled',
  });
});

test('no computed score, average, ranking or recommendation leaks from any app read or signpost', () => {
  const t = ledgerTown(ledgerManifest('leak-scan'));
  completedOrder(t, t.b, t.a, 'o-scan');
  t.ok(t.b, 'city.act', {
    app: 'reviews',
    operation: 'write-order-review',
    args: { orderId: 'o-scan', stars: 5, content: '好。' },
  });
  const outputs: unknown[] = [
    t.ok(t.a, 'city.query', { app: 'market', operation: 'offers' }),
    t.ok(t.a, 'city.query', { app: 'reviews', operation: 'recent' }),
    t.ok(t.a, 'city.query', { app: 'reviews', operation: 'subject', args: { subjectId: t.a } }),
    t.ok(t.a, 'city.query', { app: 'work', operation: 'postings' }),
    t.ok(t.a, 'city.query', { app: 'life', operation: 'posts' }),
    t.ok(t.a, 'city.query', { app: 'bank', operation: 'account' }),
    t.ok(t.a, 'city.query', { app: 'government', operation: 'decisions' }),
    signpostLinesFor({ actorId: t.a, state: t.runtime.state }),
    CITY_APP_ENTRIES,
    CITY_INFRASTRUCTURE_ROUTES,
  ];
  const text = JSON.stringify(outputs);
  for (const forbidden of [
    '"average"',
    '"rating"',
    '"score"',
    '"ranking"',
    '"recommendation"',
    '"recommended"',
    '"reputation"',
  ])
    expect(text).not.toContain(forbidden);
  // Private facts never become a signpost count: no mood, illness, wage, account or message line.
  const signposts = signpostLinesFor({ actorId: t.a, state: t.runtime.state });
  expect(signposts.map((line) => line.app)).toEqual([
    'market',
    'reviews',
    'work',
    'life',
    'bank',
    'government',
  ]);
  expect(JSON.stringify(signposts)).not.toMatch(/illness|diagnos|mood|wage|balance|private/i);
});

test('both city facades refuse when their own gate is off', () => {
  const off = setup();
  expect(
    off.call('city.act', {
      app: 'market',
      operation: 'publish-offer',
      args: {
        id: 'off-offer',
        kind: 'service',
        deliveryMode: 'remote',
        commodity: 'service',
        description: 'x',
        unitPrice: 1,
        maxQuantity: 2,
      },
    }),
  ).toMatchObject({ ok: false, error: 'city-ledgers-not-enabled' });
  expect(off.runtime.state.world.residentCommerce?.offers?.['off-offer']).toBeUndefined();

  const reviewsOnly = createOpenSocietyManifest({
    count: 2,
    publicRegistries: true,
    marketStreet: true,
    attestedReviews: true,
  });
  const root = mkdtempSync(join(tmpdir(), 'reviews-only-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(root, reviewsOnly);
  runtimes.push(runtime);
  const a = reviewsOnly.residents[0]!.id;
  runtime.beginTurn(a);
  const refused = runtime.invoke(a, {
    name: 'city.review',
    arguments: { app: 'reviews', operation: 'attach', args: {} },
    requestId: 'reviews-only-1',
  });
  runtime.finishTurn(a, { summary: 'scripted' });
  expect(refused).toMatchObject({ ok: false, error: 'city-ledgers-not-enabled' });
});

test('app review reads and writes are scoped to the app’s fact kinds', () => {
  const t = ledgerTown(ledgerManifest('review-scope'));
  completedOrder(t, t.a, t.b, 'o-scope');
  const review = t.ok(t.a, 'reviews.attach', {
    kind: 'order',
    sourceId: 'o-scope',
    content: 'scoped',
    stars: 4,
  }).review as { id: string; revision: number };
  const market = t.ok(t.c, 'city.query', { app: 'market', operation: 'reviews' }).items;
  const work = t.ok(t.c, 'city.query', { app: 'work', operation: 'reviews' }).items;
  const government = t.ok(t.c, 'city.query', {
    app: 'government',
    operation: 'reviews',
  }).items;
  const all = t.ok(t.c, 'city.query', { app: 'reviews', operation: 'recent' }).items;
  const tool = t.ok(t.c, 'reviews.list', { reviewId: review.id }).items;
  for (const items of [market, all, tool])
    expect(items[0]).toMatchObject({
      id: review.id,
      revision: review.revision,
    });
  expect(work).toEqual([]);
  expect(government).toEqual([]);
  // The write side refuses a fact outside the named app before a second record is made.
  expect(
    t.call(t.a, 'city.review', {
      app: 'market',
      operation: 'review-order',
      args: { factKind: 'employment', sourceId: 'x', content: 'x' },
    }),
  ).toMatchObject({ ok: false, error: 'review-fact-outside-app' });
  expect(
    t.call(t.a, 'city.review', {
      app: 'work',
      operation: 'review-employment',
      args: { factKind: 'order', sourceId: 'o-scope', content: 'x' },
    }),
  ).toMatchObject({ ok: false, error: 'review-fact-outside-app' });
});

test('a storefront is not a back door into another seller’s raw D7 orders', () => {
  const t = ledgerTown(ledgerManifest('storefront-d7'));
  completedOrder(t, t.a, t.b, 'o-d7');
  const bystander = t.ok(t.c, 'offers.storefront', { sellerId: t.b });
  const register = bystander.commerceRegister as { items: unknown[]; total: number };
  const publicText = JSON.stringify(register);
  for (const leaked of ['o-d7', 'buyerId', 'sellerId', 'orderId', 'amount', 'refund'])
    expect(publicText).not.toContain(leaked);
  // A non-owner sees the same global authorized register, not a per-seller filtered count.
  const global = t.ok(t.c, 'orders.registry');
  expect(register.total).toBe(global.total);
  // The seller still sees their own line as a party.
  const own = t.ok(t.b, 'offers.storefront', { sellerId: t.b });
  expect(JSON.stringify(own.commerceRegister)).toContain('o-d7');
});

test('the review facade writes and reads the one shared record through T3 ports', () => {
  const t = ledgerTown(ledgerManifest('review-port'));
  completedOrder(t, t.b, t.a, 'o-port');
  const attached = t.ok(t.b, 'city.review', {
    app: 'reviews',
    operation: 'attach',
    args: { factKind: 'order', sourceId: 'o-port', content: '我的原话。', stars: 4 },
  });
  const review = attached.review as { id: string; revision: number };
  expect(review.id).toBe('attested-review-1');
  // The reviews app and the tool read the same store: same ID, same revision, same words.
  const listed = t.ok(t.a, 'reviews.list', {});
  expect(listed.items[0]).toMatchObject({
    id: review.id,
    revision: review.revision,
    content: '我的原话。',
    stars: 4,
  });
  const recent = t.ok(t.c, 'city.query', { app: 'reviews', operation: 'recent' });
  expect(recent.items[0]).toMatchObject({ id: review.id, revision: review.revision });
  // Exactly one record exists; a second review of the same fact by the same author is refused.
  expect(
    t.call(t.b, 'city.review', {
      app: 'reviews',
      operation: 'attach',
      args: { factKind: 'order', sourceId: 'o-port', content: '再说一次。' },
    }),
  ).toMatchObject({ ok: false, error: 'review-already-attached' });
  // The reviewed party answers once through the facade; the reply is the same record's reply.
  const replied = t.ok(t.a, 'city.review', {
    app: 'reviews',
    operation: 'reply',
    args: { reviewId: review.id, content: '谢谢。' },
  });
  expect(replied).toMatchObject({ accepted: true, reviewId: review.id });
  expect(t.ok(t.c, 'reviews.list', { reviewId: review.id }).items[0]).toMatchObject({
    id: review.id,
    reply: { content: '谢谢。' },
  });
});

test('city app signposts merge into the life inbox only where city-apps-v2 runs', () => {
  const enabled = ledgerTown(ledgerManifest('signposts-on'));
  const inbox = residentLifeInbox(enabled.runtime.state, enabled.a, 6) as unknown as {
    cityApps?: { signposts: { app: string; count: number }[] };
  };
  expect(inbox.cityApps?.signposts.map((line) => line.app)).toEqual([
    'market',
    'reviews',
    'work',
    'life',
    'bank',
    'government',
  ]);
  const disabled = ledgerTown(
    createTownManifest({ profile: 'town-v2', count: 3, seed: 'signposts-off' }),
  );
  expect(residentLifeInbox(disabled.runtime.state, disabled.a, 6)).not.toHaveProperty('cityApps');
});
