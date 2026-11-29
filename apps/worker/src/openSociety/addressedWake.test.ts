import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { RESIDENT_MESSAGE_PACING_POLICY } from '@aivilization/agent-runtime';
import { createOpenSocietyManifest } from './manifest';
import { dueResidents } from './roundSchedule';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';

// Scripted mechanism evidence: the runtime is driven directly, no model is involved.
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const PACE = RESIDENT_MESSAGE_PACING_POLICY.minIntervalMs;
const HOUR = 3_600_000;

function town(addressedWake = true, count = 12) {
  const root = mkdtempSync(join(tmpdir(), 'addressed-wake-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createOpenSocietyManifest({
    count,
    continuity: true,
    messagePacing: true,
    addressedWake,
    resourceControl: true,
  });
  const r = new OpenSocietyRuntime(root, m);
  clean.push(() => r.close());
  const ids = m.residents.map((x) => x.id);
  const [a, b, c] = ids as [string, string, string];
  let n = 0;
  const turn = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `w${++n}` });
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    r.finishTurn(actor, { summary: 'test' });
    return v.data as Record<string, unknown>;
  };
  const advance = (ms: number) => expect(r.advanceTime(ms, `t${++n}`).ok).toBe(true);
  const now = () => r.state.world.clock.now;
  /** The resident ends an opportunity waiting for 8 hours; returns when that opportunity began. */
  const waitLong = (id: string) => {
    const at = now();
    turn(id, 'schedule.wait', { until: at + 8 * HOUR, summary: 'later' });
    return at;
  };
  const wake = (id: string) => r.state.residents[id]!;
  return { root, r, ids, a, b, c, turn, advance, now, waitLong, wake };
}
type Town = ReturnType<typeof town>;

const later = (t: Town) => t.now() + 6 * HOUR;
const charter = (members: readonly string[]) => ({
  title: '自己的合作',
  terms: '全体同意',
  members,
  voters: members,
  threshold: members.length,
  quorum: members.length,
  timing: 'early',
  revote: true,
});
/** Each case: optional preparation, then one event by someone else addressed to `to`. */
const cases: {
  kind: string;
  to: (t: Town) => string;
  prepare?: (t: Town) => void;
  act: (t: Town) => void;
}[] = [
  {
    kind: 'message',
    to: (t) => t.b,
    act: (t) => t.turn(t.a, 'messages.send', { recipientId: t.b, content: 'hi' }),
  },
  {
    kind: 'addressed-group-invitation',
    to: (t) => t.b,
    prepare: (t) => t.turn(t.a, 'groups.create', { id: 'g', title: '小组' }),
    act: (t) => t.turn(t.a, 'groups.invite', { groupId: 'g', residentId: t.b }),
  },
  {
    kind: 'addressed-group-join-request',
    to: (t) => t.a,
    prepare: (t) => t.turn(t.a, 'groups.create', { id: 'g', title: '小组' }),
    act: (t) => t.turn(t.c, 'groups.join-request', { groupId: 'g' }),
  },
  {
    kind: 'addressed-proposal',
    to: (t) => t.b,
    act: (t) =>
      t.turn(t.a, 'proposals.create', {
        id: 'p',
        participants: [t.b],
        terms: '一起做',
        expiresAt: later(t),
      }),
  },
  {
    kind: 'addressed-order',
    to: (t) => t.b,
    prepare: (t) =>
      t.turn(t.b, 'offers.publish', {
        id: 'offer',
        kind: 'service',
        commodity: 'service',
        description: '帮忙',
        unitPrice: 5,
        maxQuantity: 3,
      }),
    act: (t) =>
      t.turn(t.a, 'orders.create', { id: 'o', offerId: 'offer', offerRevision: 1, quantity: 1 }),
  },
  {
    // The next step of an order is addressed to the other side: here the buyer must pay.
    kind: 'addressed-order',
    to: (t) => t.b,
    prepare: (t) => {
      t.turn(t.a, 'offers.publish', {
        id: 'offer',
        kind: 'service',
        commodity: 'service',
        description: '帮忙',
        unitPrice: 5,
        maxQuantity: 3,
      });
      t.turn(t.b, 'orders.create', { id: 'o', offerId: 'offer', offerRevision: 1, quantity: 1 });
    },
    act: (t) => t.turn(t.a, 'orders.accept', { id: 'o', expectedRevision: 1 }),
  },
  {
    kind: 'addressed-payment-request',
    to: (t) => t.b,
    act: (t) =>
      t.turn(t.a, 'payments.request', {
        id: 'pay',
        payers: [t.b],
        amountEach: 2,
        description: '均摊',
      }),
  },
  {
    kind: 'addressed-collective-charter',
    to: (t) => t.b,
    act: (t) =>
      t.turn(t.a, 'collectives.create', {
        id: 'club',
        configuration: charter([t.a, t.b]),
        expiresAt: later(t),
      }),
  },
  {
    // A passed amendment admitting a new member waits for that member to join.
    kind: 'addressed-collective-join',
    to: (t) => t.b,
    prepare: (t) => {
      t.turn(t.a, 'collectives.create', {
        id: 'club',
        configuration: charter([t.a, t.c]),
        expiresAt: later(t),
      });
      t.turn(t.c, 'collectives.respond', { id: 'club', expectedRevision: 1, accept: true });
      t.turn(t.a, 'collectives.propose', {
        id: 'admit',
        collectiveId: 'club',
        expectedVersion: 1,
        terms: '接纳新成员',
        action: { kind: 'amend', configuration: charter([t.a, t.c, t.b]) },
        closesAt: t.now() + HOUR,
        executeBefore: later(t),
      });
      t.turn(t.a, 'collectives.vote', { id: 'admit', expectedRevision: 1, vote: 'yes' });
      t.turn(t.c, 'collectives.vote', { id: 'admit', expectedRevision: 2, vote: 'yes' });
    },
    act: (t) => t.turn(t.a, 'collectives.decide', { id: 'admit', expectedRevision: 3 }),
  },
  {
    kind: 'addressed-register-nomination',
    to: (t) => t.b,
    prepare: (t) =>
      t.turn(t.a, 'registers.create', {
        id: 'ledger',
        title: '记录',
        visibility: 'private',
        readers: [],
        editors: [],
        fields: { statement: 'string' },
      }),
    act: (t) =>
      t.turn(t.a, 'registers.nominate', { id: 'ledger', expectedRevision: 1, successorId: t.b }),
  },
  {
    kind: 'addressed-program-mandate',
    to: (t) => t.b,
    act: (t) =>
      t.turn(t.a, 'programs.publish', {
        id: 'coop',
        title: '合作',
        purpose: '需要你的授权',
        runners: [t.a],
        definition: {
          steps: [
            {
              principalId: t.b,
              capability: 'payments.transfer',
              arguments: { targetId: t.a, amount: 1, note: '自愿' },
            },
          ],
        },
      }),
  },
  {
    kind: 'addressed-control-offer',
    to: (t) => t.b,
    prepare: (t) => t.turn(t.a, 'groups.create', { id: 'g', title: '交接' }),
    act: (t) =>
      t.turn(t.a, 'resources.offer', {
        kind: 'group',
        id: 'g',
        expectedRevision: 1,
        expectedControlVersion: 1,
        target: { kind: 'resident', id: t.b },
        expiresAt: later(t),
        terms: '请接管',
      }),
  },
];

test.each(cases.map((x, i) => [`${i}:${x.kind}`, x] as const))(
  'a waiting addressee is woken at the paced time with the cause: %s',
  (_, x) => {
    const t = town();
    x.prepare?.(t);
    const to = x.to(t);
    const waited = t.waitLong(to);
    t.advance(60_000);
    x.act(t);
    expect(t.wake(to).nextWakeAt).toBe(waited + PACE);
    expect(t.wake(to).wakeReason.split(':')[0]).toBe(x.kind);
    // Nobody else involved is woken by it.
    for (const id of t.ids.slice(3)) expect(t.wake(id).wakeReason).toBe('free-activity');
  },
);

test.each(cases.map((x, i) => [`${i}:${x.kind}`, x] as const))(
  'without the policy only a direct message moves the wake: %s',
  (_, x) => {
    const t = town(false);
    x.prepare?.(t);
    const to = x.to(t);
    const waited = t.waitLong(to);
    t.advance(60_000);
    x.act(t);
    if (x.kind === 'message') expect(t.wake(to).nextWakeAt).toBe(waited + PACE);
    else
      expect(t.wake(to)).toMatchObject({
        nextWakeAt: waited + 8 * HOUR,
        wakeReason: 'free-activity',
      });
    expect(t.r.manifest.policy.addressedWake).toBeUndefined();
    expect(t.r.context(to)).not.toHaveProperty('addressedWake');
  },
);

test('a busy addressee is woken when their activity ends, and during an opportunity at its end', () => {
  const t = town();
  t.turn(t.b, 'world.sleep', { durationSeconds: 4 * 3600 });
  const availableAt = t.r.state.world.activityTimeByAgent[t.b]!.availableAt;
  t.advance(PACE + 60_000);
  t.turn(t.a, 'proposals.create', {
    id: 'p',
    participants: [t.b],
    terms: 'x',
    expiresAt: later(t),
  });
  // Not woken mid-sleep: the end of the sleep was already their next wake, and stays it.
  expect(t.wake(t.b).nextWakeAt).toBe(availableAt);
  t.advance(availableAt - t.now());
  expect(t.wake(t.b)).toMatchObject({ nextWakeAt: availableAt, wakeReason: 'activity-completed' });
  // A request during the opportunity is scheduled when it ends, even if it ends in a long wait.
  const started = t.now();
  t.r.beginTurn(t.b);
  t.turn(t.a, 'payments.request', { id: 'r', payers: [t.b], amountEach: 1, description: 'x' });
  expect(
    t.r.invoke(t.b, {
      name: 'schedule.wait',
      arguments: { until: started + 8 * HOUR, summary: 'long' },
      requestId: 'long',
    }).ok,
  ).toBe(true);
  t.r.finishTurn(t.b, { summary: 'done' });
  expect(t.wake(t.b)).toMatchObject({
    nextWakeAt: started + PACE,
    wakeReason: 'addressed-payment-request:r',
  });
});

test('group, space, collective and public items wake nobody', () => {
  const t = town();
  const [, , , d] = t.ids as [string, string, string, string];
  t.turn(t.a, 'groups.create', { id: 'g', title: '小组' });
  for (const id of [t.b, t.c]) {
    t.turn(t.a, 'groups.invite', { groupId: 'g', residentId: id });
    const invitation = Object.values(t.r.state.communication!.invitations).find(
      (i) => i.residentId === id,
    )!;
    t.turn(id, 'groups.accept', {
      id: invitation.id,
      expectedRevision: t.r.state.communication!.groups.g!.revision,
    });
  }
  t.turn(t.a, 'collectives.create', {
    id: 'club',
    configuration: charter([t.a, t.b, t.c]),
    expiresAt: later(t),
  });
  t.turn(t.b, 'collectives.respond', { id: 'club', expectedRevision: 1, accept: true });
  t.turn(t.c, 'collectives.respond', { id: 'club', expectedRevision: 2, accept: true });
  const waited = [t.b, t.c, d].map((id) => [id, t.waitLong(id)] as const);
  t.advance(60_000);
  t.turn(t.a, 'groups.send', { groupId: 'g', content: '大家好' });
  t.turn(t.a, 'spaces.create', {
    id: 'notes',
    title: '公告',
    visibility: 'private',
    posting: 'owner',
    members: [t.b, t.c],
  });
  t.turn(t.a, 'files.create', { spaceId: 'notes', path: 'a.md', content: '公告原文' });
  t.turn(t.a, 'offers.publish', {
    id: 'offer',
    kind: 'service',
    commodity: 'service',
    description: '公开出售',
    unitPrice: 5,
    maxQuantity: 3,
  });
  // A collective decision is addressed to the collective; its voters see it at their next wake.
  t.turn(t.a, 'collectives.propose', {
    id: 'statement',
    collectiveId: 'club',
    expectedVersion: 1,
    terms: '请投票',
    action: { kind: 'statement' },
    closesAt: t.now() + HOUR,
    executeBefore: later(t),
  });
  for (const [id, at] of waited)
    expect(t.wake(id)).toMatchObject({ nextWakeAt: at + 8 * HOUR, wakeReason: 'scheduled-wake' });
});

test('a request to more than maxAddressees residents wakes none of them; up to the cap wakes all', () => {
  const t = town(true, 12);
  const cap = t.r.manifest.policy.addressedWake!.maxAddressees;
  const others = t.ids.filter((id) => id !== t.a);
  const waited = new Map(others.map((id) => [id, t.waitLong(id)]));
  t.advance(60_000);
  const many = others.slice(0, cap + 1);
  t.turn(t.a, 'proposals.create', {
    id: 'many',
    participants: many,
    terms: 'x',
    expiresAt: later(t),
  });
  t.turn(t.a, 'payments.request', { id: 'many', payers: many, amountEach: 1, description: 'x' });
  for (const id of others) expect(t.wake(id).nextWakeAt).toBe(waited.get(id)! + 8 * HOUR);

  const few = others.slice(0, cap);
  t.turn(t.a, 'proposals.create', {
    id: 'few',
    participants: few,
    terms: 'x',
    expiresAt: later(t),
  });
  for (const id of few) expect(t.wake(id).nextWakeAt).toBe(waited.get(id)! + PACE);
  expect(t.wake(others[cap]!).nextWakeAt).toBe(waited.get(others[cap]!)! + 8 * HOUR);
});

test('50 addressed events inside the pacing interval give one opportunity, counted by cause', () => {
  const t = town();
  const waited = t.waitLong(t.b);
  t.advance(60_000);
  for (let i = 0; i < 50; i++) {
    const sender = i % 2 === 0 ? t.a : t.c;
    if (i % 5 === 4) t.turn(sender, 'messages.send', { recipientId: t.b, content: `m${i}` });
    else
      t.turn(sender, 'proposals.create', {
        id: `p${i}`,
        participants: [t.b],
        terms: `t${i}`,
        expiresAt: later(t),
      });
    if (i % 10 === 9) t.advance(60_000);
  }
  // The first event set the wake; nothing later moved it or replaced the cause.
  expect(t.wake(t.b)).toMatchObject({
    nextWakeAt: waited + PACE,
    wakeReason: 'addressed-proposal:p0',
  });

  const opportunities = () =>
    [...t.r.journal.commits].filter(
      (commit) => commit.capability === 'turn.started' && commit.actorId === t.b,
    ).length;
  const before = opportunities();
  // Run every due resident through empty opportunities until well past the paced wake.
  // Until just before b's next free-activity wake would follow the paced one.
  const interval = t.wake(t.b).freeActivityIntervalMs ?? t.r.manifest.policy.freeActivityIntervalMs;
  while (t.now() < waited + PACE + interval - 60_000) {
    for (const id of dueResidents(t.r.state, t.r.manifest.policy)) {
      t.r.beginTurn(id);
      t.r.finishTurn(id, { summary: 'nothing' });
    }
    t.advance(60_000);
  }
  expect(opportunities() - before).toBe(1);
  const metrics = createSocietyMetrics(t.r.manifest);
  for (const commit of t.r.journal.commits) metrics.add(commit);
  expect(metrics.result().attention.wakeReasons).toMatchObject({ 'addressed-proposal': 1 });
});

test('an own wait is recorded as the cause when it comes before the paced wake', () => {
  const t = town();
  const at = t.now();
  t.turn(t.b, 'schedule.wait', { until: at + 10 * 60_000, summary: 'soon' });
  expect(t.wake(t.b).wakeReason).toBe('scheduled-wake');
  t.turn(t.a, 'proposals.create', {
    id: 'p',
    participants: [t.b],
    terms: 'x',
    expiresAt: later(t),
  });
  expect(t.wake(t.b)).toMatchObject({ nextWakeAt: at + 10 * 60_000, wakeReason: 'scheduled-wake' });
  // A request that arrives during the opportunity, ending in an earlier own wait, keeps the wait.
  t.advance(10 * 60_000);
  t.r.beginTurn(t.b);
  t.turn(t.a, 'payments.request', { id: 'r', payers: [t.b], amountEach: 1, description: 'x' });
  expect(
    t.r.invoke(t.b, {
      name: 'schedule.wait',
      arguments: { until: t.now() + 5 * 60_000, summary: 'soon again' },
      requestId: 'own',
    }).ok,
  ).toBe(true);
  t.r.finishTurn(t.b, { summary: 'done' });
  expect(t.wake(t.b)).toMatchObject({
    nextWakeAt: t.now() + 5 * 60_000,
    wakeReason: 'scheduled-wake',
  });
});

test('addressed wakes replay byte for byte', () => {
  const t = town();
  t.waitLong(t.b);
  t.advance(60_000);
  t.turn(t.a, 'proposals.create', {
    id: 'p',
    participants: [t.b],
    terms: 'x',
    expiresAt: later(t),
  });
  expect(t.r.context(t.b)).toMatchObject({ addressedWake: { maxAddressees: 8 } });
  const before = structuredClone(t.r.state),
    bytes = readFileSync(join(t.root, 'journal.jsonl'));
  t.r.close();
  const next = new OpenSocietyRuntime(t.root);
  clean.push(() => next.close());
  expect(next.state).toEqual(before);
  expect(readFileSync(join(t.root, 'journal.jsonl'))).toEqual(bytes);
});

test('a request committed by the clock (a collective deadline) wakes its addressee too', () => {
  const t = town();
  const deadline = { ...charter([t.a, t.c]), timing: 'deadline' };
  t.turn(t.a, 'collectives.create', { id: 'club', configuration: deadline, expiresAt: later(t) });
  t.turn(t.c, 'collectives.respond', { id: 'club', expectedRevision: 1, accept: true });
  t.turn(t.a, 'collectives.propose', {
    id: 'admit',
    collectiveId: 'club',
    expectedVersion: 1,
    terms: '接纳新成员',
    action: { kind: 'amend', configuration: { ...deadline, members: [t.a, t.c, t.b] } },
    closesAt: t.now() + 10 * 60_000,
    executeBefore: later(t),
  });
  t.turn(t.a, 'collectives.vote', { id: 'admit', expectedRevision: 1, vote: 'yes' });
  t.turn(t.c, 'collectives.vote', { id: 'admit', expectedRevision: 2, vote: 'yes' });
  const waited = t.waitLong(t.b);
  t.advance(15 * 60_000);
  expect(t.r.state.collectives!.decisions.admit!.status).toBe('passed');
  expect(t.wake(t.b)).toMatchObject({
    nextWakeAt: waited + PACE,
    wakeReason: 'addressed-collective-join:admit',
  });
});
