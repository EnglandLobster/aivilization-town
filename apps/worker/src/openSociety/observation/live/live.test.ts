import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { asLocationId } from '@aivilization/sim-core';
import { createOpenSocietyManifest, serializableWorldPolicy } from '../../manifest';
import { OpenSocietyRuntime } from '../../runtime';
import { applyOpenSocietyCommit, initialOpenSocietyState } from '../../state';
import type { OpenSocietyManifest } from '../../types';
import { createTownManifest, townLifeFeatures } from '../../runProfile';
import { AtlasAddresses, atlasMoment, journeyOf } from './atlas';
import { createTownObserver } from './service';
import { smallCounty } from '../../testFixtures/smallTownDefinition';

const HOUR = 3_600_000;
const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

function foundedTown() {
  const root = mkdtempSync(join(tmpdir(), 'observer-live-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const base = createOpenSocietyManifest({
    definition: smallCounty(3),
    seed: 'observer-live-v1',
    interrupts: true,
    nearby: true,
    mood: true,
  });
  const [a, b, c] = base.residents.map((resident) => resident.id) as [string, string, string];
  const now = base.initialWorld.clock.now;
  const initialWorld = {
    ...base.initialWorld,
    agents: Object.fromEntries(
      Object.entries(base.initialWorld.agents).map(([id, agent]) => [
        id,
        {
          ...agent,
          locationId: asLocationId('county-woodlot'),
          residenceLocationId: asLocationId('county-home-1'),
          job: null,
        },
      ]),
    ),
    moodByAgent: Object.fromEntries(
      base.residents.map((resident) => [
        resident.id,
        {
          mood: 70,
          stress: 10,
          moodSettledAt: now,
          recentLaborMs: 0,
          laborBuckets: [],
          lastMeal: { at: now, dietTier: 2 },
        },
      ]),
    ),
  };
  const manifest: OpenSocietyManifest = {
    ...base,
    initialWorld,
    worldPolicies: serializableWorldPolicy(base.seed, initialWorld, base.rhythm),
  };
  // One snapshot per commit keeps a journal-snapshots/ directory in the hash test's town.
  const runtime = new OpenSocietyRuntime(root, manifest, { snapshotBytes: 1 });
  clean.push(() => runtime.close());
  let ordinal = 0;
  const call = (actor: string, name: string, args: Record<string, unknown>) => {
    const active = runtime.state.residents[actor]?.activeTurnId;
    const running = active !== undefined && runtime.state.turns[active]?.status === 'running';
    if (!running) runtime.beginTurn(actor);
    const result = runtime.invoke(actor, { name, arguments: args, requestId: `o-${++ordinal}` });
    if (!running) runtime.finishTurn(actor, { summary: 'observer test' });
    assert.equal(result.ok, true, `${name}: ${result.error}`);
    return result;
  };
  call(a, 'nearby.speak', { recipientIds: [b], content: '我先去市场，回来再聊。' });
  call(b, 'world.move', { targetLocationId: 'county-market' });
  call(b, 'messages.send', { recipientId: a, content: '晚上一起吃饭？' });
  call(a, 'messages.send', { recipientId: b, content: '好，看完医生就过去。' });
  runtime.advanceTime(5 * 60_000, 'tick-1');
  call(c, 'world.move', { targetLocationId: 'county-market' });
  runtime.advanceTime(30 * 60_000, 'tick-2');
  for (let index = 0; index < 24; index += 1) runtime.advanceTime(10 * 60_000, `tick-${index + 3}`);
  return { root, manifest, runtime, a, b, c, call };
}

function hashTree(root: string): string {
  const hash = createHash('sha256');
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((left, right) =>
      left.name.localeCompare(right.name),
    )) {
      const path = join(dir, entry.name);
      hash.update(`${relative(root, path)}\0`);
      if (entry.isDirectory()) walk(path);
      else hash.update(readFileSync(path));
    }
  };
  walk(root);
  return hash.digest('hex');
}

describe('read-only observation of a committed town', () => {
  test('keyframe positioning equals a replay from genesis for every chosen commit', () => {
    const { root } = foundedTown();
    const observer = createTownObserver({ root, keyframeEveryCommits: 7 });
    observer.refresh();
    expect(observer.history.revision).toBeGreaterThan(20);
    const chosen = [1, 2, 5, 7, 8, 13, 20, observer.history.revision];
    for (const commit of chosen) {
      let replay = initialOpenSocietyState(observer.history.manifest);
      for (const record of observer.history.commitsThrough(commit))
        replay = applyOpenSocietyCommit(replay, record);
      expect(observer.history.stateAt(commit)).toEqual(replay);
    }
  });

  test('a simulation instant resolves to its last commit and replays the same atlas', () => {
    const { root } = foundedTown();
    const observer = createTownObserver({ root });
    observer.refresh();
    const at = observer.history.simulationTime - HOUR;
    const commit = observer.history.commitAt(at);
    expect(commit).toBeGreaterThan(0);
    expect(observer.atlas({ at }).commit).toBe(commit);
    expect(observer.atlas({ at })).toEqual(observer.atlas({ commit }));
    expect(() => observer.atlas({ at, commit })).toThrow('observer-query-commit-and-at');
  });

  test('a same-time later commit cannot leak into an earlier revision', () => {
    const root = mkdtempSync(join(tmpdir(), 'observer-same-time-'));
    clean.push(() => rmSync(root, { recursive: true, force: true }));
    const base = createOpenSocietyManifest({
      definition: smallCounty(2),
      seed: 'observer-same-time-v1',
    });
    const runtime = new OpenSocietyRuntime(root, base);
    clean.push(() => runtime.close());
    const [a, b] = base.residents.map((resident) => resident.id) as [string, string];
    const send = (actor: string, recipientId: string, content: string, ordinal: number) => {
      runtime.beginTurn(actor);
      const result = runtime.invoke(actor, {
        name: 'messages.send',
        arguments: { recipientId, content },
        requestId: `same-time-${ordinal}`,
      });
      runtime.finishTurn(actor, { summary: 'same-time replay test' });
      expect(result.ok, result.error).toBe(true);
    };
    send(a, b, '第一封：只应在第一修订里。', 1);
    send(b, a, '第二封：同一时刻的后续提交。', 2);

    const observer = createTownObserver({ root });
    observer.refresh();
    const lines = readFileSync(join(root, 'journal.jsonl'), 'utf8').split('\n').filter(Boolean);
    const firstMessageCommit = lines.findIndex((line) => line.includes('第一封')) + 1;
    expect(firstMessageCommit).toBeGreaterThan(0);
    const later = lines.slice(firstMessageCommit).join('\n');
    expect(later).toContain('第二封');
    // Both commits settle at the same simulation time; only their sequence is different.
    const target = firstMessageCommit;
    expect(observer.history.stateAt(target).world.clock.now).toBe(
      observer.history.stateAt(target + 1).world.clock.now,
    );

    const prefix = mkdtempSync(join(tmpdir(), 'observer-same-time-prefix-'));
    clean.push(() => rmSync(prefix, { recursive: true, force: true }));
    writeFileSync(join(prefix, 'manifest.json'), readFileSync(join(root, 'manifest.json')));
    writeFileSync(join(prefix, 'journal.jsonl'), `${lines.slice(0, target).join('\n')}\n`);
    const prefixObserver = createTownObserver({ root: prefix });
    prefixObserver.refresh();

    const map = observer.atlas({ commit: target }, b);
    expect(map).toEqual(prefixObserver.atlas({}, b));
    expect(map.resident?.day.quotes).toEqual([]);
    expect(observer.atlas({}, b).resident?.day.quotes).toEqual([]);
    expect(JSON.stringify(observer.atlas({}, b))).not.toContain('第二封');
    expect(map.people.find((p) => p.residentId === b)?.cash).toBe(
      prefixObserver.history.currentState.world.agents[b]?.balance,
    );
  });

  test('opening and reading leaves every town-directory byte unchanged', () => {
    const { root, runtime } = foundedTown();
    runtime.close();
    expect(readdirSync(root)).toContain('journal-snapshots');
    const before = hashTree(root);
    const observer = createTownObserver({ root });
    observer.refresh();
    observer.atlas({}, 'resident-0001');
    expect(hashTree(root)).toBe(before);
  });

  test('reads a town while its writer is open and picks up later commits', () => {
    const { root, runtime } = foundedTown();
    const observer = createTownObserver({ root });
    observer.refresh();
    const revision = observer.history.revision;
    runtime.advanceTime(HOUR, 'more-time');
    observer.refresh();
    expect(observer.history.revision).toBeGreaterThan(revision);
    expect(observer.atlas().commit).toBe(observer.history.revision);
  });
});

test('county atlas records trade metadata and keeps the bank separate from physical locations', () => {
  const state = initialOpenSocietyState(createTownManifest({ count: 40, ...townLifeFeatures() }));
  const addresses = new AtlasAddresses();
  addresses.record(state);
  const sites = addresses.sites(state);
  const firm = Object.values(state.world.enterprises)[0]!;
  const before = { ...state, world: { ...state.world, enterprises: {} } };
  expect(atlasMoment(before, state, 1)?.changes).toContainEqual(
    expect.objectContaining({ kind: 'shop', id: 'firm:' + firm.enterpriseId, name: firm.name }),
  );
  const bank = sites.find((p) => p.id === 'institution:bank');
  expect(bank).toMatchObject({ bankBalance: state.world.bank!.balance, firms: [] });
  expect(bank).not.toHaveProperty('locationId');
  expect(sites.find((p) => p.locationId === 'county-mill')?.firms).toMatchObject([
    { industryTag: 'food-processing', productionRecipeId: 'mill-flour' },
  ]);
});

test('atlas pins the actual trip boundaries and new addresses even between state snapshots', () => {
  const { manifest } = foundedTown();
  const state = initialOpenSocietyState(manifest);
  const person = manifest.residents[0]!;
  const id = person.id;
  const agent = state.world.agents[id]!;
  const from = asLocationId('county-woodlot'),
    to = asLocationId('county-market');
  const trip = {
    agentId: agent.agentId,
    fromLocationId: from,
    toLocationId: to,
    by: 'bus' as const,
    purpose: 'shopping' as const,
    legs: [{ mode: 'bus' as const, path: [0, 1], metres: 3, seconds: 5, line: 'line' }],
    usualSeconds: 5,
    travelDurationSeconds: 5,
    departedAt: 100,
    arrivesAt: 5100,
    reason: 'move',
  };
  const moving = { ...state, world: { ...state.world, transitByAgent: { [id]: trip } } };
  expect(journeyOf(moving, id)).toEqual({
    from,
    to,
    purpose: 'shopping',
    legs: [{ mode: 'bus', path: [0, 1], seconds: 5, line: 'line' }],
    departedAt: 100,
    arrivesAt: 5100,
  });
  expect(atlasMoment(state, moving, 10)?.departures).toEqual([id]);
  expect(
    atlasMoment(
      moving,
      { ...moving, world: { ...moving.world, transitByAgent: { [id]: { ...trip } } } },
      11,
    ),
  ).toBeUndefined();
  expect(atlasMoment(moving, state, 12)).toBeUndefined();
  const arrived = {
    ...state,
    world: {
      ...state.world,
      agents: { ...state.world.agents, [id]: { ...agent, locationId: to } },
    },
  };
  expect(atlasMoment(moving, arrived, 13)?.arrivals).toEqual([id]);
  const previous = { ...state, world: { ...state.world, locations: {}, enterprises: {} } };
  const changes = atlasMoment(
    previous,
    { ...state, arrivedResidents: { [id]: person } },
    14,
  )?.changes;
  expect(changes).toContainEqual(
    expect.objectContaining({ kind: 'building', id: 'place:county-market' }),
  );
  expect(changes).toContainEqual(expect.objectContaining({ kind: 'resident', id }));
});

test('the observer exports this town’s road map and reads the day pair at the selected commit', () => {
  const root = mkdtempSync(join(tmpdir(), 'observer-street-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createTownManifest({
    count: 40,
    ...townLifeFeatures(),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  clean.push(() => runtime.close());
  const observer = createTownObserver({ root });
  observer.refresh();
  const opening = observer.atlas({ commit: 0 });
  const spatial = manifest.townDefinition!.spatial;
  if (spatial.layout !== 'explicit-areas' || spatial.version !== 'town-road-network-v1')
    throw Error('expected road town');
  expect(opening.map?.roadSegments).toEqual(spatial.roadSegments);
  expect(opening.map?.places).toEqual(spatial.places);
  expect(opening.map?.parcels).toEqual(spatial.parcels);
  expect(opening.map?.transitLines.map((l) => l.stops)).toEqual(
    manifest.townDefinition!.gen2!.traffic!.lines.map((l) => l.stops),
  );
  const state = initialOpenSocietyState(manifest);
  const addresses = new AtlasAddresses();
  addresses.record(state);
  const place = 'county-market';
  const id = 'place:' + place;
  const days = {
    '0': { passersByLocation: { [place]: ['a', 'b'] }, visitorsByLocation: { [place]: ['a'] } },
    '1': { passersByLocation: { [place]: ['c'] }, visitorsByLocation: {} },
  };
  const at = (now: number) =>
    addresses
      .sites({
        ...state,
        world: {
          ...state.world,
          clock: { ...state.world.clock, now },
          streetFootfall: { policyVersion: 'street-footfall-v1', days },
        },
      })
      .find((s) => s.id === id)?.footfall;
  const zero = { passers: 0, visitors: 0 };
  const first = { passers: 2, visitors: 1 };
  expect(at(24 * HOUR)).toEqual({ today: { passers: 1, visitors: 0 }, yesterday: first });
  expect(at(24 * HOUR - 1)).toEqual({ today: first, yesterday: zero });
  expect(opening.sites.find((s) => s.id === id)?.footfall).toEqual({
    today: zero,
    yesterday: zero,
  });
  expect(opening.sites.find((s) => s.id === 'institution:bank')).not.toHaveProperty('footfall');
});

test('the day index gives both parties the same speech reference without any conversation text', () => {
  const { root, a, b, c } = foundedTown();
  const o = createTownObserver({ root });
  o.refresh();
  const d = o.atlas({}, a).activityDay!;
  const talk = d.entries.find((e) => e.kind === 'talk')!;
  expect(talk).toMatchObject({ resident: a, other: b, location: 'county-woodlot', at: 7 * HOUR });
  expect(o.history.day({ resident: a }, 1, talk.commit - 1).entries).toEqual([]);
  expect(o.atlas({ commit: talk.commit }, b).activityDay?.entries).toEqual([talk]);
  expect(o.atlas({}, c).activityDay?.entries.some((e) => e.kind === 'talk')).toBe(false);
  for (const id of [a, b])
    expect(JSON.stringify(o.atlas({}, id))).not.toMatch(/市场，回来|晚上一起|看完医生/);
  expect(d.entries).toEqual([talk]);
  expect(o.history.day({ resident: a }, 2, d.commit).entries).toEqual([]);
});

test('the street hears what was said aloud in its minutes, and no letters', () => {
  const { root, a, b, runtime, call } = foundedTown();
  call(b, 'world.move', { targetLocationId: 'county-woodlot' });
  for (let i = 0; runtime.state.world.transitByAgent?.[b] !== undefined; i += 1)
    runtime.advanceTime(60 * 60_000, `back-${i}`);
  call(a, 'nearby.speak', { recipientIds: [b], content: '你回来了。' });
  const o = createTownObserver({ root });
  o.refresh();
  const heard = o.atlas().lately.sayings;
  expect(heard).toMatchObject([
    { resident: a, to: [b], text: '你回来了。', commit: heard[0]!.commit },
  ]);
  expect(o.atlas({ commit: heard[0]!.commit - 1 }).lately.sayings).toEqual([]);
  const first = o.atlas({ at: 7 * HOUR });
  expect(first.lately.sayings.map((s) => s.text)).toEqual(['我先去市场，回来再聊。']);
  // Somebody still writes this town, so it is seen as it is now; once it has stopped, by daylight.
  expect(o.atlas().opening).toBeUndefined();
  for (let i = 0; i < 80; i += 1) runtime.advanceTime(10 * 60_000, `night-${i}`);
  runtime.close();
  o.refresh();
  const opening = o.atlas({ commit: o.atlas().opening! });
  expect(opening.keyframes.at(-1)!.commit).toBe(opening.commit);
  expect(opening.lately.sayings.map((s) => s.text)).toEqual(['你回来了。']);
  expect(opening.opening).toBeUndefined();
  // The letters of the same minute are in the record and not in the street.
  expect(JSON.stringify(first)).not.toMatch(/晚上一起|看完医生/);
});
