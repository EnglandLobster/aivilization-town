import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { residentDwellingVacancies } from '@aivilization/world';
import { digest, forEachCommittedRecord, verifyOpenSocietyJournal } from './journal';
import { generatedNewcomers } from './manifest';
import { createTownManifest } from './runProfile';
import { planResidentRound } from './roundSchedule';
import { residentIds } from './residentIdentity';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import type { OpenSocietyJournalStorage } from './journal';

const DAY = 86_400_000;
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});
function town(
  count: number,
  immigration?: { maxArrivalsPerInterval: number; maxPopulation: number },
  storage?: OpenSocietyJournalStorage,
) {
  const root = mkdtempSync(join(tmpdir(), 'immigration-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createTownManifest({
    count,
    seed: 'arrivals',
    initialization: 'newcomers',
    ...(immigration ? { immigration } : {}),
  });
  let r = new OpenSocietyRuntime(root, manifest, storage);
  const close = () => r.close();
  cleanup.push(() => close());
  return {
    root,
    manifest,
    get r() {
      return r;
    },
    reopen() {
      r.close();
      r = new OpenSocietyRuntime(root, undefined, storage);
      return r;
    },
  };
}
const arrivalsCommits = (r: OpenSocietyRuntime) =>
  r.journal.commits.filter((c) => c.capability === 'system.immigration');
const population = (r: OpenSocietyRuntime) => Object.keys(r.state.residents).length;

test('arrivals happen at the day boundary, bounded by each of the three limits in turn', () => {
  // max-arrivals: 3 residents, 97 vacant homes, 5 a day, cap 50.
  const a = town(3, { maxArrivalsPerInterval: 5, maxPopulation: 50 });
  expect(a.r.advanceTime(3_600_000, 'a-0').ok).toBe(true);
  expect(population(a.r)).toBe(3);
  const short = a.r.advanceTime(DAY, 'a-1');
  expect(short.ok).toBe(true);
  // The advance stops at the boundary so arrivals are decided on the world there.
  expect(short.data).toMatchObject({ shortenedFrom: DAY + 3_600_000 });
  expect(a.r.state.world.clock.now).toBe(DAY);
  expect(population(a.r)).toBe(8);
  const [first] = arrivalsCommits(a.r);
  expect(first?.result.data).toMatchObject({
    population: 3,
    vacancy: 97,
    limitedBy: 'max-arrivals',
    arrived: ['resident-0004', 'resident-0005', 'resident-0006', 'resident-0007', 'resident-0008'],
  });
  // Nothing more until the next boundary.
  expect(a.r.advanceTime(3_600_000, 'a-2').ok).toBe(true);
  expect(population(a.r)).toBe(8);

  // max-population: cap 6 lets only 3 in, then nobody.
  const b = town(3, { maxArrivalsPerInterval: 5, maxPopulation: 6 });
  b.r.advanceTime(DAY, 'b-1');
  expect(population(b.r)).toBe(6);
  expect(arrivalsCommits(b.r)[0]?.result.data).toMatchObject({ limitedBy: 'max-population' });
  b.r.advanceTime(DAY, 'b-2');
  expect(population(b.r)).toBe(6);
  expect(arrivalsCommits(b.r)[1]?.result.data).toMatchObject({ arrived: [] });

  // vacancy: one full district has 60 free homes; after they fill, no vacancy means no arrivals.
  const c = town(40, { maxArrivalsPerInterval: 100, maxPopulation: 1000 });
  expect(residentDwellingVacancies(c.r.state.world)).toEqual([
    { locationId: 'residential-block', vacant: 60 },
  ]);
  c.r.advanceTime(DAY, 'c-1');
  expect(population(c.r)).toBe(100);
  expect(arrivalsCommits(c.r)[0]?.result.data).toMatchObject({
    vacancy: 60,
    limitedBy: 'vacancy',
  });
  expect(residentDwellingVacancies(c.r.state.world)).toEqual([
    { locationId: 'residential-block', vacant: 0 },
  ]);
  c.r.advanceTime(DAY, 'c-2');
  expect(population(c.r)).toBe(100);
  expect(arrivalsCommits(c.r)[1]?.result.data).toMatchObject({ vacancy: 0, arrived: [] });
}, 60_000);

test('a newcomer is a full resident, generated as init would, and can act like anyone', () => {
  const t = town(3, { maxArrivalsPerInterval: 2, maxPopulation: 10 });
  const r = t.r;
  const supply = r.state.world.moneySupply;
  r.advanceTime(DAY, 'day-1');
  const newcomer = 'resident-0004';
  // Identity, cash, schooling and body are those init gives the same position.
  const init = createTownManifest({ count: 5, seed: 'arrivals', initialization: 'newcomers' });
  expect(r.state.arrivedResidents?.[newcomer]).toEqual(init.residents[3]);
  const body = r.state.world.agents[newcomer]!;
  const initBody = init.initialWorld.agents[newcomer]!;
  expect(body).toMatchObject({
    physiology: initBody.physiology,
    educationScore: initBody.educationScore,
    educationLevel: initBody.educationLevel,
    balance: initBody.balance,
    job: null,
    inventory: {},
    locationId: 'residential-block',
    residenceLocationId: 'residential-block',
  });
  expect(generatedNewcomers(t.manifest, t.r.townDefinition, 0, 3).map((n) => n.identity)).toEqual(
    t.manifest.residents,
  );
  // Starting cash is new money from outside, so the supply grew by exactly that.
  const cash = ['resident-0004', 'resident-0005'].reduce(
    (sum, id) => sum + r.state.world.agents[id]!.balance,
    0,
  );
  expect(r.state.world.moneySupply).toBe(supply + cash);

  // Scheduled like anyone: due at once, with a context.
  const plan = planResidentRound(r.state, r.manifest.policy, 10);
  expect(plan.kind === 'round' && plan.actorIds).toContain(newcomer);
  expect(r.context(newcomer).identity).toMatchObject({ id: newcomer });
  expect(r.experiences(newcomer)[0]?.summary).toContain('You arrived in town');
  let n = 0;
  const ok = (actor: string, name: string, args: Record<string, unknown>) => {
    r.beginTurn(actor);
    const result = r.invoke(actor, { name, arguments: args, requestId: `n-${++n}` });
    r.finishTurn(actor, { summary: 'test' });
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    return result;
  };
  ok(newcomer, 'messages.send', {
    recipientId: 'resident-0001',
    content: 'Hello, I just moved in.',
  });
  ok('resident-0001', 'messages.send', { recipientId: newcomer, content: 'Welcome!' });
  expect(r.state.residents[newcomer]!.unreadMessageIds.length).toBe(1);
  ok(newcomer, 'messages.read', { id: r.state.residents[newcomer]!.unreadMessageIds[0]! });
  ok(newcomer, 'world.move', { targetLocationId: 'market' });
  r.advanceTime(r.state.world.transitByAgent![newcomer]!.arrivesAt - r.state.world.clock.now, 'go');
  expect(r.state.world.agents[newcomer]!.locationId).toBe('market');
  ok(newcomer, 'world.trade', { side: 'buy', commodityName: 'Apple', quantity: 1 });
  const satiety = r.state.world.agents[newcomer]!.physiology.satiety;
  r.advanceTime(4 * 3_600_000, 'hungry');
  expect(r.state.world.agents[newcomer]!.physiology.satiety).toBeLessThan(satiety);
  const hungry = r.state.world.agents[newcomer]!.physiology.satiety;
  ok(newcomer, 'world.eat', { commodityName: 'Apple', quantity: 1 });
  expect(r.state.world.agents[newcomer]!.physiology.satiety).toBeGreaterThan(hungry);
  // Organizations check membership against the population, which now includes the newcomer.
  ok('resident-0001', 'collectives.create', {
    id: 'club',
    configuration: {
      title: 'Neighbours',
      terms: 'Both of us decide.',
      members: ['resident-0001', newcomer],
      voters: ['resident-0001', newcomer],
      threshold: 2,
      quorum: 2,
      timing: 'early',
      revote: true,
    },
    expiresAt: r.state.world.clock.now + 10_000,
  });
  ok(newcomer, 'collectives.respond', { id: 'club', expectedRevision: 1, accept: true });
  expect(r.state.collectives!.charters.club!.status).toBe('active');
  ok(newcomer, 'world.apply_job', { occupationName: 'Cleaner' });
  // The public rule and its latest facts are readable through an existing query.
  expect(ok(newcomer, 'housing.list', {}).data).toMatchObject({
    newcomers: {
      policy: { version: 'resident-immigration-v1', maxArrivalsPerInterval: 2, maxPopulation: 10 },
      nextEvaluationAt: 2 * DAY,
      latestEvaluation: { at: DAY, population: 3, vacancy: 97, arrivals: 2 },
    },
  });

  // Money reconciles: the starting cash is an attributed external inflow.
  const metrics = createSocietyMetrics(r.manifest);
  forEachCommittedRecord(t.root, (commit) => metrics.add(commit));
  const result = metrics.result();
  expect(result.coverage.balancesReconciled).toBe(true);
  expect(result.coverage.unattributedMoney).toEqual({});
  expect(result.population).toBe(5);
  expect(result.immigration).toEqual({ initialPopulation: 3, arrivals: 2, evaluations: 1 });
  expect(result.economy.byResident[newcomer]!.inflow).toMatchObject({
    'external:resident-immigration': initBody.balance,
  });
});

test('replay from genesis and reopening from a snapshot reproduce the grown town', () => {
  const t = town(3, { maxArrivalsPerInterval: 4, maxPopulation: 20 }, { snapshotBytes: 1 });
  for (let day = 1; day <= 3; day++) {
    t.r.advanceTime(DAY, `day-${day}`);
    for (const id of residentIds(t.r.state)) {
      t.r.beginTurn(id);
      t.r.invoke(id, {
        name: 'world.observe',
        arguments: { view: 'self' },
        requestId: `o-${day}-${id}`,
      });
      t.r.finishTurn(id, { summary: 'looked around' });
    }
  }
  expect(population(t.r)).toBe(15);
  const before = digest(t.r.state);
  const reopened = t.reopen();
  expect(reopened.journal.openedFromSnapshot).toBeGreaterThan(0);
  expect(digest(reopened.state)).toBe(before);
  // Newcomers keep their identities and grown bounds across the reopen.
  expect(reopened.context('resident-0015').identity).toMatchObject({ id: 'resident-0015' });
  expect(reopened.state.coordination!.policy.maxDuePerAdvance).toBe(128);
  reopened.close();
  const verified = verifyOpenSocietyJournal(t.root);
  expect(verified.stateDigest).toBe(before);
  expect(verified.snapshots.every((s) => s.status === 'equal')).toBe(true);
  t.reopen();
});

test('population-sized bounds follow the live population', () => {
  const t = town(127, { maxArrivalsPerInterval: 50, maxPopulation: 140 });
  expect(t.r.state.coordination!.policy.maxDuePerAdvance).toBe(128);
  t.r.advanceTime(DAY, 'grow');
  expect(population(t.r)).toBe(140);
  expect(t.r.state.coordination!.policy.maxDuePerAdvance).toBe(140);
});

test('immigration off: no boundary, no evaluation, the manifest of today', () => {
  const t = town(3);
  expect(t.r.state.world.residentImmigration).toBeUndefined();
  expect('immigration' in t.manifest.provenance).toBe(false);
  expect(digest(t.manifest)).toBe(
    digest(createTownManifest({ count: 3, seed: 'arrivals', initialization: 'newcomers' })),
  );
  t.r.advanceTime(3_600_000, 'off-0');
  const advanced = t.r.advanceTime(DAY, 'off');
  expect(advanced.data).not.toHaveProperty('shortenedFrom');
  expect(t.r.state.world.clock.now).toBe(DAY + 3_600_000);
  expect(arrivalsCommits(t.r)).toEqual([]);
  expect(t.r.state.arrivedResidents).toBeUndefined();
});
