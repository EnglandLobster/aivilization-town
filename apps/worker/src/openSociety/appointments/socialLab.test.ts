/**
 * appointments-v1 and social-need-v1 (evidence: scripted). Moat invariants only:
 * - a proposal binds nobody else: only an invitee's own accept moves their body; a silent or
 *   declining invitee never sets off, and a proposal nobody accepts lapses at its start;
 * - when it stands, each party's body walks there in time through the body contract, and at start
 *   plus grace the town records who came; both parties' experiences name each other (person cards);
 * - company is folded only from committed company: two-way face-to-face talk and attended
 *   appointments refill it, one-way talk and words about oneself do not;
 * - all of it replays from genesis to the same state; a town without the policies has neither.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { digest, verifyOpenSocietyJournal } from '../journal';
import { socialNeedView } from '../socialNeed/socialNeed';
import { TOWN_SOCIAL_NEED, TOWN_TIERED_HISTORY } from '../townLifeTerms';
import { foldTieredHistory, tieredHistoryView } from '../tieredHistory/tieredHistory';

const HOUR = 3_600_000;
const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function town(social = true, tieredHistory = false) {
  const root = mkdtempSync(join(tmpdir(), 'social-lab-'));
  roots.push(root);
  const manifest = createTownManifest({
    profile: 'town-v2',
    count: 4,
    initialization: 'settled',
    ...townV2LifeFeatures(1),
    publicRegistries: true,
    marketStreet: true,
    ...(social ? { appointments: true, socialNeed: true } : {}),
    ...(tieredHistory ? { tieredHistory: true } : {}),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, { name, arguments: args, requestId: `lab-${++n}` });
    runtime.finishTurn(actor, { summary: '' });
    return result;
  };
  const op = (actor: string, operation: string, payload: Record<string, unknown>) =>
    call(actor, 'feature.invoke', { operation, payload: JSON.stringify(payload) });
  let advances = 0;
  const advanceTo = (at: number) => {
    while (runtime.state.world.clock.now < at) {
      const result = runtime.advanceTime(
        Math.min(at - runtime.state.world.clock.now, 86_400_000),
        `lab-advance-${++advances}`,
      );
      expect(result.ok, result.error).toBe(true);
    }
  };
  const ids = Object.keys(runtime.state.residents).sort();
  return { root, runtime, ids, call, op, advanceTo };
}

test('only an invitee’s own accept moves their body; who came is recorded and replays', () => {
  const t = town();
  const [a, b, c, d] = t.ids as [string, string, string, string];
  const homeOf = (id: string) => t.runtime.state.world.agents[id]!.locationId;
  const place = Object.keys(t.runtime.state.world.locations).find(
    (id) =>
      id !== homeOf(a) &&
      id !== homeOf(b) &&
      t.runtime.state.world.locations[id]!.kind === 'market',
  )!;
  const start = t.runtime.state.world.clock.now + 6 * HOUR;
  // Too soon is refused by name, and records nothing.
  expect(
    t.op(a, 'appointment.propose', {
      inviteeIds: [b],
      kind: 'chat',
      placeId: place,
      startAt: t.runtime.state.world.clock.now + 60_000,
    }).error,
  ).toMatch(/^appointment:too-soon/u);
  expect(t.runtime.state.appointments!.items).toEqual({});
  const proposed = t.op(a, 'appointment.propose', {
    inviteeIds: [b, c, d],
    kind: 'business',
    placeId: place,
    startAt: start,
    note: '谈谈开面馆的事',
  });
  expect(proposed.ok, proposed.error).toBe(true);
  const id = (proposed.data as { id: string }).id;
  // b accepts, c declines, d never answers. Nobody can answer for another.
  expect(t.op(a, 'appointment.respond', { appointmentId: id, answer: 'accept' }).error).toBe(
    'appointment:only-invitees-answer',
  );
  expect(t.op(b, 'appointment.respond', { appointmentId: id, answer: 'accept' }).ok).toBe(true);
  expect(t.op(c, 'appointment.respond', { appointmentId: id, answer: 'decline' }).ok).toBe(true);
  // The invitee sees it in their own context.
  t.runtime.beginTurn(d);
  expect(t.runtime.context(d).appointments?.items[0]).toMatchObject({ id, yourReply: 'pending' });
  t.runtime.finishTurn(d, { summary: '' });

  t.advanceTo(start + 15 * 60_000);
  const held = t.runtime.state.appointments!.items[id]!;
  expect(held.status).toBe('held');
  // Only the organizer and the one who accepted set off; c and d stayed where they were.
  expect(Object.keys(held.departures).sort()).toEqual([a, b].sort());
  expect(held.attendance).toEqual({ [a]: 'attended', [b]: 'attended' });
  expect(homeOf(a)).toBe(place);
  expect(homeOf(b)).toBe(place);
  expect(homeOf(c)).not.toBe(place);
  expect(homeOf(d)).not.toBe(place);
  // Each party's own experience names the other: the person cards' recorded facts.
  const recent = (id: string) => t.runtime.state.memories[id]?.recent ?? [];
  expect(recent(b).some((e) => e.people.includes(a) && e.summary.includes('你到了'))).toBe(true);
  expect(recent(a).some((e) => e.people.includes(b) && e.summary.includes('到场'))).toBe(true);

  // Company: the attended appointment refilled a and b; c, who declined, has none.
  const company = (id: string) =>
    socialNeedView(t.runtime.state, id, TOWN_SOCIAL_NEED, undefined).company;
  expect(company(a)).toBeGreaterThan(20);
  expect(company(b)).toBeGreaterThan(20);
  expect(company(c)).toBe(0);
  t.runtime.beginTurn(b);
  expect(t.runtime.context(b).self).toMatchObject({ social: { version: 'social-need-v1' } });
  t.runtime.finishTurn(b, { summary: '' });

  // A proposal nobody accepts lapses at its start and moves nobody.
  const lonely = t.op(c, 'appointment.propose', {
    inviteeIds: [d],
    kind: 'chat',
    placeId: place,
    startAt: t.runtime.state.world.clock.now + 2 * HOUR,
  });
  const lonelyId = (lonely.data as { id: string }).id;
  t.advanceTo(t.runtime.state.world.clock.now + 3 * HOUR);
  expect(t.runtime.state.appointments!.items[lonelyId]).toMatchObject({
    status: 'lapsed',
    departures: {},
  });

  const live = digest(t.runtime.state);
  t.runtime.close();
  runtimes.length = 0;
  expect(verifyOpenSocietyJournal(t.root).stateDigest).toBe(live);
});

test('company rises only with two-way face-to-face talk; a town without the policies has neither', () => {
  const t = town();
  const [a, b, c] = t.ids as [string, string, string];
  // Bring all three to one place so they can talk.
  const place = t.runtime.state.world.agents[a]!.locationId!;
  for (const id of [b, c]) {
    const moved = t.call(id, 'world.move', { targetLocationId: place });
    expect(moved.ok, moved.error).toBe(true);
    t.advanceTo(t.runtime.state.world.clock.now + 2 * HOUR);
  }
  const company = (id: string) =>
    socialNeedView(t.runtime.state, id, TOWN_SOCIAL_NEED, undefined).company;
  expect(t.call(a, 'nearby.speak', { recipientIds: [c], content: '早' }).ok).toBe(true);
  // One way: nobody's company moves; writing about oneself changes nothing either.
  t.call(c, 'cognition.update', {
    key: 'self',
    kind: 'self',
    statement: '我今天和很多人聊过天',
    evidenceIds: [],
  });
  expect([company(a), company(c)]).toEqual([0, 0]);
  expect(t.call(c, 'nearby.speak', { recipientIds: [a], content: '早啊' }).ok).toBe(true);
  expect(company(a)).toBeGreaterThan(0);
  expect(company(c)).toBeGreaterThan(0);
  expect(company(b)).toBe(0);
  // Alone, it falls with time.
  const before = company(a);
  t.advanceTo(t.runtime.state.world.clock.now + 5 * HOUR);
  expect(company(a)).toBeLessThan(before);

  const plain = town(false);
  const [x] = plain.ids as [string];
  expect(plain.runtime.state.appointments).toBeUndefined();
  plain.runtime.beginTurn(x);
  const context = plain.runtime.context(x);
  expect(context).not.toHaveProperty('appointments');
  expect(context.self).not.toHaveProperty('social');
  expect(plain.op(x, 'appointment.list', {}).error).toBe('feature-not-enabled');
});

test('tiered history folds own experiences by day, week and month, mechanically', () => {
  const DAY = 86_400_000;
  const experience = (ownerId: string, day: number, people: string[], n: number) => ({
    id: `e-${ownerId}-${day}-${n}`,
    ownerId,
    at: day * DAY + 3_600_000,
    kind: 'action' as const,
    summary: 'x',
    sourceIds: [],
    people,
    provenance: 'firsthand' as const,
    locationIds: ['market'],
  });
  let fold = foldTieredHistory(
    { version: 'tiered-history-v1', dayLengthMs: DAY, horizonDays: 120, days: {} },
    [
      experience('a', 0, ['b'], 1),
      experience('a', 20, ['b', 'c'], 1),
      experience('a', 38, ['c'], 1),
      experience('a', 39, ['c'], 1),
      experience('a', 39, ['b'], 2),
      experience('z', 39, ['a'], 1),
    ],
  );
  const view = tieredHistoryView(fold, 'a', 39 * DAY + 5, TOWN_TIERED_HISTORY, (id) =>
    id.toUpperCase(),
  );
  expect(view.days).toEqual([
    {
      span: 'Day 40',
      counts: { action: 2 },
      people: ['B（b）×1', 'C（c）×1'],
      places: ['market×2'],
    },
    { span: 'Day 39', counts: { action: 1 }, people: ['C（c）×1'], places: ['market×1'] },
  ]);
  expect(view.weeks).toEqual([
    {
      span: 'Day 17–Day 23',
      counts: { action: 1 },
      people: ['B（b）×1', 'C（c）×1'],
      places: ['market×1'],
    },
  ]);
  expect(view.months.map((span) => span.span)).toEqual(['Day 1–Day 9']);
  // Another resident's experiences never enter mine; days past the horizon are dropped.
  expect(JSON.stringify(view)).not.toContain('A（a）');
  fold = foldTieredHistory(fold, [experience('a', 200, [], 1)]);
  expect(Object.keys(fold.days['a']!)).toEqual(['200']);

  // In a town: the context carries the folded history and a short raw list.
  const t = town();
  const plainContext = (() => {
    t.runtime.beginTurn(t.ids[0]!);
    const context = t.runtime.context(t.ids[0]!);
    t.runtime.finishTurn(t.ids[0]!, { summary: '' });
    return context;
  })();
  expect(plainContext).not.toHaveProperty('history');
  const folded = town(true, true);
  const [p, q] = folded.ids as [string, string];
  for (let i = 0; i < 8; i++)
    expect(folded.call(p, 'messages.send', { recipientId: q, content: `第 ${i} 条` }).ok).toBe(
      true,
    );
  folded.runtime.beginTurn(q);
  const context = folded.runtime.context(q) as unknown as {
    history: { days: { counts: Record<string, number>; people: string[] }[] };
    memories: { items: unknown[]; total: number };
  };
  folded.runtime.finishTurn(q, { summary: '' });
  expect(context.memories.items).toHaveLength(TOWN_TIERED_HISTORY.recentItems);
  expect(context.memories.total).toBeGreaterThanOrEqual(8);
  expect(context.history.days[0]!.people[0]).toContain(`（${p}）×`);
});
