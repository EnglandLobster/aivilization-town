import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, afterEach, expect, test } from 'vitest';
import {
  digest,
  forEachCommittedRecord,
  verifyOpenSocietyJournal,
  type OpenSocietyJournalStorage,
} from './journal';
import { generatedNewcomers } from './manifest';
import { createTownManifest } from './runProfile';
import { planResidentRound } from './roundSchedule';
import { residentIds } from './residentIdentity';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import { journalRecordsDigest } from './testFixtures/journalRecords';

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

describe('immigrationOff', () => {
  const cleanup: (() => void)[] = [];
  afterEach(() => {
    for (const close of cleanup.reverse()) close();
    cleanup.length = 0;
  });
  /**
   * With immigration off a town is the town of the code before resident-immigration-v1: these
   * digests were captured by running this same script at 0f0361ec, the commit this work started
   * from. The script crosses two day boundaries, where arrivals would be evaluated.
   * The manifest is compared without the capability catalog and Skill versions it names, and the
   * journal without its hash chain (which starts from the manifest digest), so a version bump does
   * not move these pins. State and journal were re-captured once, when compacted advances began to
   * keep the world sequence number they reached (`worldSequenceThrough`).
   */
  const PINNED = {
    state: '9c20d6730078fa08c55a40872dccab500dcfa3926860110a610279818c5f9336',
    journalRecords: '40aae764180f16ab6f94e1528653f5c35322d4871ee0f328bfee6e3afea6c9a2',
    manifest: '43f2613a0bf980772f75a546c250866abae1207a1e10982f2151458e97dc3d92',
  };
  test('immigration off: manifest, state and journal bytes are those of the code before it', () => {
    const root = mkdtempSync(join(tmpdir(), 'immigration-off-'));
    cleanup.push(() => rmSync(root, { recursive: true, force: true }));
    const manifest = createTownManifest({ count: 4, seed: 'off', initialization: 'settled' });
    const r = new OpenSocietyRuntime(root, manifest);
    cleanup.push(() => r.close());
    const ids = manifest.residents.map((x) => x.id);
    let n = 0;
    for (let day = 0; day < 2; day++) {
      for (const [i, id] of ids.entries()) {
        r.beginTurn(id);
        r.invoke(id, { name: 'world.observe', arguments: { view: 'self' }, requestId: `o-${++n}` });
        r.invoke(id, {
          name: 'messages.send',
          arguments: { recipientId: ids[(i + 1) % ids.length], content: `day ${day}` },
          requestId: `m-${++n}`,
        });
        r.invoke(id, {
          name: 'world.move',
          arguments: { targetLocationId: i % 2 ? 'market' : 'school' },
          requestId: `v-${++n}`,
        });
        r.finishTurn(id, { summary: 'scripted' });
      }
      for (let step = 0; step < 5; step++)
        expect(r.advanceTime(6 * 3_600_000, `a-${++n}`).ok).toBe(true);
    }
    const state = digest(r.state);
    const { capabilityCatalog, residentSkill, ...provenance } = manifest.provenance as Record<
      string,
      unknown
    >;
    void capabilityCatalog;
    void residentSkill;
    expect({
      state,
      journalRecords: journalRecordsDigest(root),
      manifest: digest({ ...manifest, provenance }),
    }).toEqual(PINNED);
  });
});
