import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { asLocationId, createSeededRandom } from '@aivilization/sim-core';
import { canReadGroup, communicationBlocked } from '@aivilization/information';
import { OpenSocietyRuntime } from './runtime';
import { createOpenSocietyManifest, serializableWorldPolicy } from './manifest';
import { residentLifeInbox } from './lifeContext';
import { visiblePeople } from './context';
import { canReadGroupInvitation } from './groupInvitationAccess';
import { unreadMentions } from './publicRegistries';
import { newReviewsOfMe } from './marketStreet';
import { residentIdentity } from './residentIdentity';
import { pendingRemindersOf } from './contextIndexes';
import type { OpenSocietyManifest, OpenSocietyState } from './types';

/**
 * The context's derived lookups (contextIndexes.ts) must give the context the full scans gave,
 * byte for byte. The reference functions below are the scanning code they replaced, verbatim; they
 * are compared on a played town after every call and on that town's tables grown a hundredfold
 * with shuffled statuses, parties and places.
 */

function scanningLifeInbox(s: OpenSocietyState, actorId: string, limit: number) {
  const items: {
    kind: string;
    id: string;
    at: number;
    readWith: string;
    section?: 'decisions' | 'appointments' | 'messages';
    dueAt?: number;
  }[] = [];
  for (const i of Object.values(s.communication?.invitations ?? {}))
    if (i.status === 'pending' && canReadGroupInvitation(s, i, actorId))
      items.push({
        kind: 'group-invitation',
        id: i.id,
        at: i.at,
        readWith: 'town groups invitations',
      });
  // public-registries-v1: only a group message that names me is pushed; the rest are a count in
  // the signposts. Without it, every unread message of my groups is listed (historical behavior).
  if (s.publicRegistries)
    for (const m of unreadMentions(s, actorId))
      items.push({
        kind: 'group-mention',
        id: m.id,
        at: m.at,
        readWith: `town groups messages --group-id ${m.groupId}`,
      });
  else
    for (const m of Object.values(s.communication?.messages ?? {}))
      if (
        s.communication &&
        m.authorId !== actorId &&
        !s.communication.readMessageIds?.[actorId]?.includes(m.id) &&
        canReadGroup(s.communication, actorId, m.groupId) &&
        !communicationBlocked(s.communication, actorId, m.authorId)
      )
        items.push({
          kind: 'group-message',
          id: m.id,
          at: m.at,
          readWith: `town groups messages --group-id ${m.groupId}`,
        });
  // market-street-v1: a new review of something I sold is addressed to me (it does not wake me).
  for (const r of newReviewsOfMe(s, actorId, 6))
    items.push({
      kind: 'review-of-your-sale',
      id: r.id,
      at: r.at,
      section: 'messages',
      readWith: `town orders reviews --seller-id ${actorId}`,
    });
  for (const p of Object.values(s.collaboration?.proposals ?? {}))
    if (p.status === 'open' && p.participants.includes(actorId) && p.consents[actorId] !== true)
      items.push({
        kind: 'proposal',
        id: p.id,
        at: p.at,
        dueAt: p.expiresAt,
        readWith: `town proposals read --id ${p.id}`,
      });
  for (const o of Object.values(s.world.residentCommerce?.orders ?? {}))
    if (
      [o.buyerId, o.sellerId].includes(actorId) &&
      !['completed', 'cancelled', 'refunded', 'settled'].includes(o.status)
    )
      items.push({ kind: 'order', id: o.id, at: o.at, readWith: `town orders read --id ${o.id}` });
  for (const r of Object.values(s.world.residentCommerce?.requests ?? {}))
    if (!r.closed && r.payers.includes(actorId) && !r.paidBy.includes(actorId))
      items.push({
        kind: 'payment-request',
        id: r.id,
        at: r.at,
        readWith: `town payments read --id ${r.id}`,
      });
  const sections = ['decisions', 'appointments', 'messages'] as const;
  const queues = sections.map((section) =>
    items
      .map((item) => ({
        ...item,
        section:
          item.section ??
          (item.kind === 'group-message' || item.kind === 'group-mention'
            ? ('messages' as const)
            : ('decisions' as const)),
      }))
      .filter((item) => item.section === section)
      .sort(
        (a, b) =>
          (a.dueAt ?? Number.MAX_SAFE_INTEGER) - (b.dueAt ?? Number.MAX_SAFE_INTEGER) ||
          b.at - a.at ||
          a.kind.localeCompare(b.kind, 'en') ||
          a.id.localeCompare(b.id, 'en'),
      ),
  );
  const selected: typeof items = [];
  // Round-robin reserves room for each nonempty channel without a subjective importance score.
  for (let row = 0; selected.length < Math.min(6, limit) && row < items.length; row++) {
    for (const queue of queues) {
      if (selected.length >= Math.min(6, limit)) break;
      if (queue[row]) selected.push(queue[row]!);
    }
  }
  return {
    version: 'resident-attention-v2',
    items: selected,
    total: items.length,
    sections: sections.map((section, i) => ({
      section,
      total: queues[i]!.length,
      shown: selected.filter((item) => item.section === section).length,
    })),
    note: s.publicRegistries
      ? 'Separate bounded channels for pending decisions, accepted appointments and unread group messages that @-mention you (other group messages are a count in signposts). Deadlines are factual, not obligations. You may ignore or defer; query the relevant CLI for omitted items.'
      : 'Separate bounded channels for pending decisions, accepted appointments and unread group messages. Deadlines are factual, not obligations. You may ignore or defer; query the relevant CLI for omitted items.',
  };
}
function scanningPeople(state: OpenSocietyState, manifest: OpenSocietyManifest, actorId: string) {
  const agent = state.world.agents[actorId];
  if (state.world.transitByAgent?.[actorId] !== undefined) return [];
  return Object.values(state.world.agents)
    .filter(
      (other) =>
        other.agentId !== actorId &&
        agent?.locationId !== null &&
        other.locationId === agent?.locationId &&
        state.world.transitByAgent?.[other.agentId] === undefined,
    )
    .map((other) => ({
      id: other.agentId,
      name:
        residentIdentity(state, manifest, other.agentId)?.displayName ??
        other.registration?.displayName ??
        other.agentId,
      job: other.job,
    }));
}
function scanningReminders(state: OpenSocietyState, actorId: string) {
  return Object.values(state.reminders)
    .filter((reminder) => reminder.ownerId === actorId && !reminder.done)
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id, 'en'));
}

/** The indexed lookups give the context parts the scans gave, byte for byte, for every resident. */
function expectSame(state: OpenSocietyState, manifest: OpenSocietyManifest, ids: string[]) {
  for (const id of [...ids, 'nobody'])
    for (const limit of [1, 6, 1_000]) {
      expect(JSON.stringify(residentLifeInbox(state, id, limit))).toBe(
        JSON.stringify(scanningLifeInbox(state, id, limit)),
      );
    }
  for (const id of [...ids, 'nobody']) {
    expect(JSON.stringify(visiblePeople(state, manifest, id))).toBe(
      JSON.stringify(scanningPeople(state, manifest, id)),
    );
    expect(
      JSON.stringify(
        [...pendingRemindersOf(state, id)].sort(
          (a, b) => a.at - b.at || a.id.localeCompare(b.id, 'en'),
        ),
      ),
    ).toBe(JSON.stringify(scanningReminders(state, id)));
  }
}

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.reverse()) fn();
  cleanup.length = 0;
});

function playedTown() {
  const root = mkdtempSync(join(tmpdir(), 'context-indexes-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const created = createOpenSocietyManifest({ count: 6, life: true });
  const places = Object.keys(created.initialWorld.locations).slice(0, 2);
  const initialWorld = {
    ...created.initialWorld,
    agents: Object.fromEntries(
      Object.entries(created.initialWorld.agents).map(([id, a], i) => [
        id,
        { ...a, locationId: asLocationId(places[i % places.length]!) },
      ]),
    ),
  };
  const manifest = {
    ...created,
    initialWorld,
    worldPolicies: serializableWorldPolicy(created.seed, initialWorld),
  };
  const runtime = new OpenSocietyRuntime(root, manifest);
  cleanup.push(() => runtime.close());
  const ids = manifest.residents.map((r) => r.id);
  let n = 0;
  const call = (actorId: string, name: string, args: Record<string, unknown>) => {
    runtime.beginTurn(actorId);
    const r = runtime.invoke(actorId, { name, arguments: args, requestId: `c-${++n}` });
    runtime.finishTurn(actorId, { summary: 'test' });
    expect(r.ok, `${name}: ${r.error}`).toBe(true);
    expectSame(runtime.state, runtime.manifest, ids);
    return r;
  };
  return { runtime, ids, call };
}

test('indexed context lookups equal the full scans on a played town, after every call', () => {
  const { runtime, ids, call } = playedTown();
  const [a, b, c, d, e, f] = ids as [string, string, string, string, string, string];
  call(a, 'groups.create', { id: 'g', title: 'g' });
  const invite = call(a, 'groups.invite', { groupId: 'g', residentId: b }).data as { id: string };
  call(a, 'groups.invite', { groupId: 'g', residentId: c });
  call(b, 'groups.accept', { id: invite.id, expectedRevision: 1 });
  call(b, 'groups.send', { groupId: 'g', content: 'hello' });
  call(a, 'proposals.create', { id: 'p1', participants: [b, c], terms: 't', expiresAt: 9e9 });
  call(d, 'proposals.create', { id: 'p2', participants: [a, e, f], terms: 't', expiresAt: 5e9 });
  call(b, 'proposals.respond', { id: 'p1', expectedRevision: 1, accept: true });
  call(a, 'offers.publish', {
    id: 'o',
    kind: 'service',
    commodity: 'service',
    description: 's',
    unitPrice: 1,
    maxQuantity: 10,
  });
  call(b, 'orders.create', { id: 'x1', offerId: 'o', offerRevision: 1, quantity: 1 });
  call(c, 'orders.create', { id: 'x2', offerId: 'o', offerRevision: 1, quantity: 1 });
  call(a, 'orders.accept', { id: 'x1', expectedRevision: 1 });
  call(c, 'orders.cancel', { id: 'x2', expectedRevision: 1 });
  call(a, 'payments.request', { id: 'r1', payers: [b, c, d], amountEach: 1, description: 'r' });
  call(b, 'payments.pay', { id: 'r1', expectedRevision: 1 });
  call(e, 'schedule.remind', { id: 'later', at: 20_000, text: 'later' });
  call(e, 'schedule.remind', { id: 'sooner', at: 10_000, text: 'sooner' });
  call(f, 'schedule.remind', { id: 'mine', at: 10_000, text: 'mine' });
  const state = runtime.state;
  expect(Object.keys(state.world.residentCommerce?.orders ?? {}).length).toBeGreaterThan(1);
  expect(Object.keys(state.reminders).length).toBeGreaterThan(1);
  expect(residentLifeInbox(state, b, 6).total).toBeGreaterThan(0);
});

test('indexed context lookups equal the full scans on tables grown a hundredfold', () => {
  const { runtime, ids, call } = playedTown();
  const [a, b, c] = ids as [string, string, string];
  call(a, 'groups.create', { id: 'g', title: 'g' });
  call(a, 'groups.invite', { groupId: 'g', residentId: b });
  call(a, 'proposals.create', { id: 'p', participants: [b, c], terms: 't', expiresAt: 9e9 });
  call(a, 'offers.publish', {
    id: 'o',
    kind: 'service',
    commodity: 'service',
    description: 's',
    unitPrice: 1,
    maxQuantity: 10,
  });
  call(b, 'orders.create', { id: 'x', offerId: 'o', offerRevision: 1, quantity: 1 });
  call(a, 'payments.request', { id: 'r', payers: [b, c], amountEach: 1, description: 'r' });
  call(c, 'schedule.remind', { id: 'm', at: 10_000, text: 'm' });

  const s = runtime.state;
  const commerce = s.world.residentCommerce!;
  const order = commerce.orders.x!;
  const request = commerce.requests.r!;
  const proposal = s.collaboration!.proposals.p!;
  const invitation = Object.values(s.communication!.invitations)[0]!;
  const reminder = s.reminders.m!;
  const random = createSeededRandom('context-indexes');
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random.nextFloat() * items.length)]!;
  const some = (count: number) => Array.from({ length: count }, () => pick(ids));
  const statuses = ['created', 'accepted', 'paid', 'completed', 'cancelled', 'refunded', 'settled'];
  const at = () => Math.floor(random.nextFloat() * 1_000);
  const places = Object.keys(s.world.locations);
  const grown: OpenSocietyState = {
    ...s,
    reminders: Object.fromEntries(
      Array.from({ length: 300 }, (_, i) => [
        `m${i}`,
        { ...reminder, id: `m${i}`, ownerId: pick(ids), at: at(), done: random.nextFloat() < 0.3 },
      ]),
    ),
    collaboration: {
      ...s.collaboration!,
      proposals: Object.fromEntries(
        Array.from({ length: 300 }, (_, i) => [
          `p${i}`,
          {
            ...proposal,
            id: `p${i}`,
            at: at(),
            status: pick(['open', 'open', 'accepted', 'expired'] as const),
            participants: some(1 + (i % 4)),
            consents: Object.fromEntries(some(2).map((id) => [id, random.nextFloat() < 0.5])),
          },
        ]),
      ),
    },
    communication: {
      ...s.communication!,
      invitations: Object.fromEntries(
        Array.from({ length: 300 }, (_, i) => [
          `i${i}`,
          {
            ...invitation,
            id: `i${i}`,
            at: at(),
            residentId: pick(ids),
            kind: pick(['invite', 'request'] as const),
            status: pick(['pending', 'pending', 'accepted', 'rejected'] as const),
          },
        ]),
      ),
    },
    world: {
      ...s.world,
      agents: Object.fromEntries(
        Object.entries(s.world.agents).map(([id, agent], i) => [
          id,
          { ...agent, locationId: i === 0 ? null : asLocationId(pick(places.slice(0, 3))) },
        ]),
      ),
      residentCommerce: {
        ...commerce,
        orders: Object.fromEntries(
          Array.from({ length: 300 }, (_, i) => {
            const [buyerId, sellerId] = i % 7 === 0 ? [pick(ids), pick(ids)] : some(2);
            return [
              `x${i}`,
              {
                ...order,
                id: `x${i}`,
                at: at(),
                buyerId: buyerId!,
                sellerId: i % 11 === 0 ? buyerId! : sellerId!,
                status: pick(statuses) as typeof order.status,
              },
            ];
          }),
        ),
        requests: Object.fromEntries(
          Array.from({ length: 300 }, (_, i) => {
            const payers = [...new Set(some(1 + (i % 4)))];
            return [
              `r${i}`,
              {
                ...request,
                id: `r${i}`,
                at: at(),
                payers,
                paidBy: payers.filter(() => random.nextFloat() < 0.3),
                closed: random.nextFloat() < 0.2,
              },
            ];
          }),
        ),
      },
    },
  };
  expectSame(grown, runtime.manifest, ids);
  // A changed table is a new object and gives fresh lookups; the old one keeps its own.
  const fewer: OpenSocietyState = { ...grown, reminders: { m0: grown.reminders.m0! } };
  expectSame(fewer, runtime.manifest, ids);
  expectSame(grown, runtime.manifest, ids);
});
