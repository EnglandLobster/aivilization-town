import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { asLocationId } from '@aivilization/sim-core';
import { OPEN_SOCIETY_TOOLS } from './catalog';
import { parseCapabilityFlags, parseResidentCommand } from './commandGrammar';
import { createOpenSocietyManifest, serializableWorldPolicy } from './manifest';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

// Scripted mechanism evidence for public-registries-v1: the runtime is driven directly, no model.
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function town(publicRegistries = true, count = 4) {
  const root = mkdtempSync(join(tmpdir(), 'public-registries-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({
    count,
    seed: 'registries',
    initialization: 'settled',
    addressedWake: true,
    ...(publicRegistries ? { publicRegistries: true } : {}),
  });
  let r = new OpenSocietyRuntime(root, m);
  clean.push(() => r.close());
  const [a, b, c, d] = m.residents.map((x) => x.id) as [string, string, string, string];
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `p${++n}` });
    r.finishTurn(actor, { summary: 'scripted' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown> & { items: Record<string, unknown>[] };
  };
  const now = () => r.state.world.clock.now;
  const advance = (ms: number) => expect(r.advanceTime(ms, `t${++n}`).ok).toBe(true);
  const signpost = (id: string, place: string) =>
    (
      r.context(id) as unknown as {
        signposts: { places: { place: string; newSinceYourLastLook: number }[] };
      }
    ).signposts.places.find((p) => p.place === place)!.newSinceYourLastLook;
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
    now,
    advance,
    signpost,
    replay,
  };
}
type Town = ReturnType<typeof town>;
const charter = (members: readonly string[], listed?: boolean) => ({
  title: '修车互助会',
  terms: '我们互相帮忙修车，愿意来的人写一句话申请。',
  members,
  voters: members,
  threshold: 1,
  quorum: 1,
  timing: 'early',
  revote: true,
  ...(listed === undefined ? {} : { listed }),
});
/** A remote service order from `buyer` to `seller`, taken to `paid`. */
function paidOrder(t: Town, id: string, buyer: string, seller: string) {
  t.ok(buyer, 'orders.create', { id, offerId: `offer-${seller}`, offerRevision: 1, quantity: 1 });
  t.ok(seller, 'orders.accept', { id, expectedRevision: 1 });
  t.ok(buyer, 'orders.pay', { id, expectedRevision: 2 });
}
function offer(t: Town, seller: string) {
  t.ok(seller, 'offers.publish', {
    id: `offer-${seller}`,
    kind: 'service',
    deliveryMode: 'remote',
    commodity: 'service',
    description: '远程写一封信',
    unitPrice: 5,
    maxQuantity: 1000,
  });
}
function completedOrder(t: Town, id: string, buyer: string, seller: string) {
  paidOrder(t, id, buyer, seller);
  t.ok(seller, 'orders.deliver', { id, expectedRevision: 3, content: '信已寄出' });
  t.ok(buyer, 'orders.confirm', { id, expectedRevision: 4 });
}

test('a listed association is found and applied to by a non-member, the application wakes a voter, and admission works', () => {
  const t = town();
  t.ok(t.a, 'collectives.create', {
    id: 'club',
    configuration: charter([t.a], true),
    expiresAt: t.now() + DAY,
  });
  t.ok(t.a, 'collectives.create', {
    id: 'secret',
    configuration: charter([t.a]),
    expiresAt: t.now() + DAY,
  });
  // The directory lists only what its members listed; an unlisted collective stays invisible.
  const listed = t.ok(t.c, 'collectives.directory');
  expect(listed.items).toEqual([
    expect.objectContaining({
      id: 'club',
      name: '修车互助会',
      purposeExcerpt: '我们互相帮忙修车，愿意来的人写一句话申请。',
      memberCount: 1,
      youAreAMember: false,
      applyWith: "town collectives apply --id club --content '...'",
    }),
  ]);
  expect(t.ok(t.c, 'collectives.directory', { id: 'club' })).toMatchObject({
    purpose: '我们互相帮忙修车，愿意来的人写一句话申请。',
  });
  expect(t.call(t.c, 'collectives.directory', { id: 'secret' }).error).toBe(
    'listed-collective-not-found',
  );
  expect(t.call(t.c, 'collectives.apply', { id: 'secret', content: '我想加入' }).error).toBe(
    'listed-collective-not-found',
  );
  expect(t.call(t.c, 'collectives.read', { id: 'secret' }).error).toBe('collective-not-found');
  expect(t.call(t.a, 'collectives.apply', { id: 'club', content: 'x' }).error).toBe(
    'already-a-member',
  );

  // The voter sleeps long; the application is addressed to them and wakes them (paced).
  const at = t.now();
  t.ok(t.a, 'schedule.wait', { until: at + 8 * HOUR, summary: 'later' });
  t.advance(15 * 60_000);
  t.ok(t.c, 'collectives.apply', { id: 'club', content: '我会修自行车，想加入。' });
  const woken = t.r.state.residents[t.a]!;
  expect(woken.wakeReason).toBe('addressed-collective-application:club');
  expect(woken.nextWakeAt).toBeLessThan(at + 8 * HOUR);
  expect(t.call(t.c, 'collectives.applications', { collectiveId: 'club' }).error).toBe(
    'collective-not-found',
  );
  expect(t.ok(t.a, 'collectives.applications', { collectiveId: 'club' }).items).toEqual([
    expect.objectContaining({ applicantId: t.c, content: '我会修自行车，想加入。' }),
  ]);

  // Admission is the collective's own path: an amendment, the vote, the applicant's join.
  t.ok(t.a, 'collectives.propose', {
    id: 'admit-c',
    collectiveId: 'club',
    expectedVersion: 1,
    terms: '接纳申请人',
    action: { kind: 'amend', configuration: { ...charter([t.a, t.c], true), voters: [t.a] } },
    closesAt: t.now() + HOUR,
    executeBefore: t.now() + DAY,
  });
  t.ok(t.a, 'collectives.vote', { id: 'admit-c', expectedRevision: 1, vote: 'yes' });
  t.ok(t.a, 'collectives.decide', { id: 'admit-c', expectedRevision: 2 });
  t.ok(t.c, 'collectives.join', { id: 'admit-c', expectedRevision: 3, accept: true });
  t.ok(t.a, 'collectives.execute', { id: 'admit-c', expectedRevision: 4 });
  expect(t.r.state.collectives!.charters.club!.members).toEqual([t.a, t.c]);
  expect(t.ok(t.c, 'collectives.directory').items[0]).toMatchObject({
    memberCount: 2,
    youAreAMember: true,
  });
  // An amendment that leaves out `listed` takes the collective out of the directory.
  t.ok(t.a, 'collectives.propose', {
    id: 'unlist',
    collectiveId: 'club',
    expectedVersion: 2,
    terms: '不再公开',
    action: { kind: 'amend', configuration: { ...charter([t.a, t.c]), voters: [t.a] } },
    closesAt: t.now() + HOUR,
    executeBefore: t.now() + DAY,
  });
  t.ok(t.a, 'collectives.vote', { id: 'unlist', expectedRevision: 1, vote: 'yes' });
  t.ok(t.a, 'collectives.decide', { id: 'unlist', expectedRevision: 2 });
  t.ok(t.a, 'collectives.execute', { id: 'unlist', expectedRevision: 3 });
  expect(t.r.state.collectives!.charters.club!.listed).toBeUndefined();
  expect(t.ok(t.d, 'collectives.directory').items).toEqual([]);
  t.replay();
});

test('completed orders, refunds and cancellations after payment, and loan defaults are public lines with their parties', () => {
  const t = town();
  offer(t, t.b);
  completedOrder(t, 'o-done', t.a, t.b);
  paidOrder(t, 'o-refund', t.a, t.b);
  t.ok(t.b, 'orders.refund', { id: 'o-refund', expectedRevision: 3, amount: 5 });
  paidOrder(t, 'o-cancel', t.a, t.b);
  t.ok(t.a, 'orders.cancel', { id: 'o-cancel', expectedRevision: 3 });
  // Cancelled before any payment: nothing was broken after money moved, no line.
  t.ok(t.a, 'orders.create', {
    id: 'o-early',
    offerId: `offer-${t.b}`,
    offerRevision: 1,
    quantity: 1,
  });
  t.ok(t.a, 'orders.cancel', { id: 'o-early', expectedRevision: 1 });

  // d borrows, gives the cash away and misses the daily payments past the grace.
  t.ok(t.d, 'world.borrow', { amount: 50 });
  t.ok(t.d, 'payments.transfer', {
    targetId: t.c,
    amount: Math.floor(t.r.state.world.agents[t.d]!.balance * 100) / 100,
    note: '送给你',
  });
  const loan = () =>
    Object.values(t.r.state.world.bank!.loans).find((l) => l.borrowerAgentId === t.d)!;
  for (let day = 0; day < 8 && loan().status === 'active'; day++)
    for (let step = 0; step < 4; step++) t.advance(6 * HOUR);
  expect(loan().status).toBe('defaulted');

  const lines = t.ok(t.c, 'orders.registry', { limit: 30 }).items;
  expect(lines.map((l) => [l.id, l.kind])).toEqual([
    ['commerce-4', 'loan-defaulted'],
    ['commerce-3', 'order-cancelled-after-payment'],
    ['commerce-2', 'order-refunded'],
    ['commerce-1', 'order-completed'],
  ]);
  expect(lines[3]).toMatchObject({ orderId: 'o-done', buyerId: t.a, sellerId: t.b, amount: 5 });
  expect(lines[2]).toMatchObject({ orderId: 'o-refund', by: t.b, refunded: 5, amount: 5 });
  expect(lines[1]).toMatchObject({ orderId: 'o-cancel', by: t.a, refunded: 5, amount: 5 });
  expect(lines[0]).toMatchObject({ borrowerId: t.d, lender: 'town-bank', loanId: loan().loanId });
  expect(lines[0]!.amount).toBeGreaterThan(0);
  // Each party's own index; nobody else's lines and no full scan.
  expect(t.ok(t.c, 'orders.registry', { residentId: t.b }).items.map((l) => l.id)).toEqual([
    'commerce-3',
    'commerce-2',
    'commerce-1',
  ]);
  expect(t.ok(t.c, 'orders.registry', { residentId: t.d }).items.map((l) => l.id)).toEqual([
    'commerce-4',
  ]);
  expect(t.ok(t.c, 'orders.registry', { limit: 2, offset: 2 })).toMatchObject({
    total: 4,
    nextOffset: null,
  });
  t.replay();
});

test('signpost counts rise with what is new and drop to 0 after I read that place; group messages are counted, not pushed', () => {
  const t = town();
  expect(t.r.context(t.c)).not.toHaveProperty('publicServices');
  offer(t, t.b);
  completedOrder(t, 'o1', t.a, t.b);
  expect(t.signpost(t.c, 'commerce')).toBe(1);
  t.ok(t.c, 'orders.registry');
  expect(t.signpost(t.c, 'commerce')).toBe(0);
  completedOrder(t, 'o2', t.a, t.b);
  expect(t.signpost(t.c, 'commerce')).toBe(1);
  expect(t.signpost(t.d, 'commerce')).toBe(2);

  t.ok(t.a, 'collectives.create', {
    id: 'club',
    configuration: charter([t.a], true),
    expiresAt: t.now() + DAY,
  });
  expect(t.signpost(t.c, 'associations')).toBe(1);
  t.ok(t.c, 'collectives.directory');
  expect(t.signpost(t.c, 'associations')).toBe(0);

  const posts = t.signpost(t.c, 'posts');
  t.ok(t.a, 'files.create', {
    spaceId: 'app-community',
    path: `posts/${t.a}-1.md`,
    content: '周末有人一起修车吗？',
  });
  expect(t.signpost(t.c, 'posts')).toBe(posts + 1);
  t.ok(t.c, 'files.index', { prefix: 'posts/' });
  expect(t.signpost(t.c, 'posts')).toBe(0);

  const decisions = t.signpost(t.c, 'decisions');
  expect(decisions).toBe(0);

  // Group messages: a count in the signposts; only an @-mention is pushed as an item.
  t.ok(t.a, 'groups.create', { id: 'g', title: '小组' });
  t.ok(t.a, 'groups.invite', { groupId: 'g', residentId: t.b });
  const invitation = Object.values(t.r.state.communication!.invitations)[0]!;
  t.ok(t.b, 'groups.accept', {
    id: invitation.id,
    expectedRevision: t.r.state.communication!.groups.g!.revision,
  });
  t.ok(t.a, 'groups.send', { groupId: 'g', content: '大家好' });
  t.ok(t.a, 'groups.send', { groupId: 'g', content: `@${t.b} 明天你来吗？` });
  expect(t.signpost(t.b, 'groups')).toBe(2);
  expect(t.signpost(t.a, 'groups')).toBe(0);
  const inbox = (t.r.context(t.b) as unknown as { lifeInbox: { items: { kind: string }[] } })
    .lifeInbox.items;
  expect(inbox.map((i) => i.kind)).toEqual(['group-mention']);
  expect(JSON.stringify(t.r.context(t.b))).not.toContain('大家好');
  t.ok(t.b, 'groups.messages', { groupId: 'g' });
  expect(t.signpost(t.b, 'groups')).toBe(0);
  expect(
    (t.r.context(t.b) as unknown as { lifeInbox: { items: unknown[] } }).lifeInbox.items,
  ).toEqual([]);
  t.replay();
});

test('policy off: no signposts or registers, group messages are pushed as before', () => {
  const t = town(false);
  expect(t.r.state.publicRegistries).toBeUndefined();
  expect(t.r.context(t.c)).not.toHaveProperty('signposts');
  expect(t.r.context(t.c)).toHaveProperty('publicServices');
  expect(t.call(t.c, 'orders.registry').error).toBe('public-registries-not-enabled');
  expect(t.call(t.c, 'collectives.directory').error).toBe('public-registries-not-enabled');
  expect(
    t.call(t.a, 'collectives.create', {
      id: 'club',
      configuration: charter([t.a], true),
      expiresAt: t.now() + DAY,
    }).error,
  ).toBe('invalid-collective-configuration');
  t.ok(t.a, 'groups.create', { id: 'g', title: '小组' });
  t.ok(t.a, 'groups.invite', { groupId: 'g', residentId: t.b });
  const invitation = Object.values(t.r.state.communication!.invitations)[0]!;
  t.ok(t.b, 'groups.accept', {
    id: invitation.id,
    expectedRevision: t.r.state.communication!.groups.g!.revision,
  });
  t.ok(t.a, 'groups.send', { groupId: 'g', content: '大家好' });
  const inbox = (t.r.context(t.b) as unknown as { lifeInbox: { items: { kind: string }[] } })
    .lifeInbox.items;
  expect(inbox.map((i) => i.kind)).toEqual(['group-message']);
});

test('the signposts stay the same small size with many associations and register lines', () => {
  const t = town(true, 4);
  const size = () =>
    JSON.stringify((t.r.context(t.c) as unknown as { signposts: unknown }).signposts).length;
  const empty = size();
  offer(t, t.b);
  for (let i = 0; i < 40; i++) completedOrder(t, `o${i}`, t.a, t.b);
  for (const founder of [t.a, t.b])
    for (let i = 0; i < 20; i++)
      t.ok(founder, 'collectives.create', {
        id: `club-${founder}-${i}`,
        configuration: { ...charter([founder], true), terms: '长'.repeat(4000) },
        expiresAt: t.now() + DAY,
      });
  const full = size();
  expect(t.signpost(t.c, 'commerce')).toBe(40);
  expect(t.signpost(t.c, 'associations')).toBe(40);
  // Only the digits of the counts grow: places are fixed, nothing is listed in the wake.
  expect(full - empty).toBeLessThan(16);
  expect(full).toBeLessThan(1_600);
  // A page of the directory carries excerpts, not whole charters.
  const page = t.ok(t.c, 'collectives.directory', { limit: 30 });
  expect(page.items).toHaveLength(30);
  expect(JSON.stringify(page).length).toBeLessThan(t.r.manifest.policy.maxResultChars);
});

test('stocks read and withdraw accept the forms residents wrote; production start takes a duration', () => {
  const tool = (name: string) => OPEN_SOCIETY_TOOLS.find((x) => x.name === name)!;
  const parse = (command: string) => {
    const [group, op, ...flags] = parseResidentCommand(command);
    return parseCapabilityFlags(tool(`${group}.${op}`), flags);
  };
  expect(parse('town stocks read stock-0006-workshop')).toMatchObject({
    id: 'stock-0006-workshop',
  });
  expect(parse('town stocks read --stock-id stock-0006-workshop')).toMatchObject({
    id: 'stock-0006-workshop',
  });
  expect(
    parse("town stocks withdraw --id stock-0008-main --item 'Copper Ore' --quantity 3"),
  ).toEqual({ id: 'stock-0008-main', items: { 'Copper Ore': 3 } });
  expect(
    parse(
      'town stocks withdraw --stock-id crate-0007 --expected-revision 66 --commodity-name Wheat --quantity 9',
    ),
  ).toEqual({ id: 'crate-0007', expectedRevision: 66, items: { Wheat: 9 } });
  expect(
    parse(
      `town stocks withdraw --id s --expected-revision 64 --recipient-id r --items '[{"item":"Silicon Ore","quantity":3}]'`,
    ),
  ).toEqual({ id: 's', expectedRevision: 64, recipientId: 'r', items: { 'Silicon Ore': 3 } });
  expect(() => parse('town stocks read stock-1 --id stock-2')).toThrow('duplicate-flag:--id');
  expect(() => parse('town stocks withdraw --id s --item Wood')).toThrow(
    'item-needs-name-and-quantity',
  );
  expect(parse('town production start --id j --expected-revision 1 --for-seconds 60')).toEqual({
    id: 'j',
    expectedRevision: 1,
    forSeconds: 60,
  });

  // The same forms, executed: a gathering run started for a duration, then a withdrawal that
  // names neither the recipient nor the revision.
  const root = mkdtempSync(join(tmpdir(), 'usability-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createOpenSocietyManifest({
    count: 2,
    continuity: true,
    physicalProduction: true,
    initialization: 'newcomers',
  });
  const initialWorld = {
    ...m.initialWorld,
    agents: Object.fromEntries(
      Object.entries(m.initialWorld.agents).map(([id, a]) => [
        id,
        {
          ...a,
          locationId: asLocationId('workshop'),
          residentialTier: 1,
          inventory: {},
          physiology: { energy: 100, satiety: 100, health: 100 },
        },
      ]),
    ),
  };
  const r = new OpenSocietyRuntime(root, {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  });
  clean.push(() => r.close());
  const a = m.residents[0]!.id;
  let n = 0;
  const call = (name: string, args: Record<string, unknown>) => {
    r.beginTurn(a);
    const v = r.invoke(a, { name, arguments: args, requestId: `u${++n}` });
    r.finishTurn(a, { summary: 'scripted' });
    return v;
  };
  const ok = (name: string, args: Record<string, unknown>) => {
    const v = call(name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
  };
  ok('stocks.create', { id: 'food', locationId: 'workshop', title: '自己的' });
  ok('production.gather', {
    id: 'grain',
    stockId: 'food',
    expectedRevision: r.state.world.materials!.stocks.food!.revision,
    sourceId: 'source-wheat',
    sourceRevision: 1,
    quantity: 1,
    workers: [a],
    productName: '谷物',
    description: '自用',
  });
  const job = r.state.world.materials!.productions.grain!;
  expect(call('production.start', { id: 'grain', expectedRevision: job.revision }).error).toBe(
    'until-or-for-seconds-required',
  );
  expect(
    call('production.start', {
      id: 'grain',
      expectedRevision: job.revision,
      until: r.state.world.clock.now + 1,
      forSeconds: 1,
    }).error,
  ).toBe('give-until-or-for-seconds-not-both');
  const startedAt = r.state.world.clock.now;
  ok('production.start', {
    id: 'grain',
    expectedRevision: job.revision,
    forSeconds: Math.ceil(job.recipe.workMs / 1000),
  });
  expect(r.state.world.activityTimeByAgent[a]!.availableAt).toBeLessThanOrEqual(
    startedAt + Math.ceil(job.recipe.workMs / 1000) * 1000,
  );
  expect(r.advanceTime(job.recipe.workMs + 1000, `u${++n}`).ok).toBe(true);
  expect(r.state.world.materials!.stocks.food!.inventory).toEqual({ Wheat: 1 });
  ok('stocks.withdraw', { id: 'food', items: { Wheat: 1 } });
  expect(r.state.world.agents[a]!.inventory.Wheat).toBe(1);
});
