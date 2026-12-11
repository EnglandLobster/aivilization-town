/**
 * W5 block Ⅱ moat: inter-town migration and the delayed gazette on the golden federation (RFC W5
 * §9 Ⅱ, §11; evidence grade: scripted fixture). Three real civ-v5 members of eight people run as
 * real towns under one civilization directory; a scripted epoch loop delivers envelopes.
 *
 * Pinned: CV4 at every epoch checkpoint (one person, one place; present + in journey = 24; travel
 * cash equals what the journeys carry, credited exactly once with the same bundle digest); each
 * town's M0 moves by exactly the carried cash and the fare; the gazette reaches a neighbour only
 * by its envelope, one day late (CV5b); the voted ceiling turns a traveller back with every cent;
 * the named refusals; exactly-once delivery (CA3); and each town directory, copied out alone,
 * replays from genesis to its live state (CV5a).
 */
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  civPopulationFailures,
  journeyCashFailures,
  type MigrationJourney,
} from '@aivilization/society';
import { isResidentPresent, passiveResidentIds, readCivMigration } from '@aivilization/world';
import { digest, verifyOpenSocietyJournal } from '../openSociety/journal';
import { applyOpenSocietyCommit, initialOpenSocietyState } from '../openSociety/state';
import { runRegisteredFeatureOperation } from '../openSociety/featureOperations/registry';
import { verifiedTownDefinition } from '../openSociety/townDefinition';
import {
  GOLDEN_FEDERATION_HOUR as HOUR,
  goldenTownRoot,
  openGoldenFederation,
  presenceIn,
  type GoldenFederation,
} from '../openSociety/goldenTown/migrationBeats';
import { migrationCustodyAt } from './conservation/migration';

const DAY = 24 * HOUR;
const LI_QI = 'qs:r-li-qi';
const WANG_YAO = 'qs:r-wang-yao';
const WANG_XIU = 'qs:r-wang-xiu';
const ZHOU = 'qs:r-zhou-mianxiang';
const OFFICER = 'qs:r-wang-qi';

let civRoot: string;
let fed: GoldenFederation;
const cash = (fed: GoldenFederation, town: 'qingshui' | 'dongdu' | 'beiling', actor: string) =>
  Math.round((fed.runtimes[town].state.world.agents[actor]?.balance ?? Number.NaN) * 100);
const m0 = (fed: GoldenFederation, town: 'qingshui' | 'dongdu' | 'beiling') =>
  Math.round(fed.runtimes[town].state.world.moneySupply * 100);

/** Every journey a town's journal departed, and every journey a town credited. */
function journeyFacts(f: GoldenFederation) {
  const departures: { journeyId: string; cashCents: number; portableDigest: string }[] = [];
  const credits: typeof departures = [];
  const fares: number[] = [];
  for (const runtime of Object.values(f.runtimes))
    for (const commit of runtime.journal.commits)
      for (const event of commit.worldEvents ?? []) {
        const journey = (event.payload as { journey?: MigrationJourney }).journey;
        if (journey === undefined) continue;
        const entry = {
          journeyId: journey.journeyId,
          cashCents: journey.cashCents,
          portableDigest: journey.portableDigest,
        };
        if (event.type === 'ResidentDepartedForTown') {
          // A return journey after a refusal is not a departure of its own: it carries the same cash.
          departures.push(entry);
          fares.push(journey.fareCents);
        }
        if (event.type === 'ResidentArrivedFromTown') credits.push(entry);
      }
  return { departures, credits, fares };
}

/**
 * Every migration commit of every town, replayed from genesis: how the traveller's cash and the
 * town's M0 moved in exactly that commit (a commit carries its one migration fact).
 */
function migrationCommitDeltas(f: GoldenFederation) {
  const rows: {
    town: string;
    type: string;
    actorId: string;
    cashCents: number;
    fareCents: number;
    balanceDelta: number;
    m0Delta: number;
  }[] = [];
  for (const [town, runtime] of Object.entries(f.runtimes)) {
    let state = initialOpenSocietyState(runtime.manifest);
    for (const commit of runtime.journal.commits) {
      const next = applyOpenSocietyCommit(state, commit);
      for (const event of commit.worldEvents ?? []) {
        if (event.type !== 'ResidentDepartedForTown' && event.type !== 'ResidentArrivedFromTown')
          continue;
        const journey = event.payload.journey;
        const before = state.world.agents[journey.actorId]?.balance ?? 0;
        rows.push({
          town,
          type: event.type,
          actorId: journey.actorId,
          cashCents: journey.cashCents,
          fareCents: journey.fareCents,
          balanceDelta: Math.round((next.world.agents[journey.actorId]!.balance - before) * 100),
          m0Delta: Math.round((next.world.moneySupply - state.world.moneySupply) * 100),
        });
      }
      state = next;
    }
  }
  return rows;
}

const results: Record<string, unknown> = {};

beforeAll(() => {
  civRoot = mkdtempSync(join(tmpdir(), 'w5-civ-migration-'));
  // Beiling's voted ceiling is its present population: any newcomer is turned back.
  fed = openGoldenFederation(civRoot, {
    immigration: { beiling: { maxArrivalsPerInterval: 1, maxPopulation: 8 } },
  });
  const m0Before = { qingshui: m0(fed, 'qingshui') };
  const liQiBefore = cash(fed, 'qingshui', LI_QI);

  // Named refusals first (nothing commits).
  // A refused act may leave turn bookkeeping, never a world fact.
  const worldSequence = fed.runtimes.qingshui.state.worldSequence;
  results['notAtStation'] = fed.feature('qingshui', ZHOU, 'migrate.depart', {
    toTown: 'dongdu',
    mode: 'settle',
    cashCents: 100,
  }).error;
  results['officeHeld'] = fed.feature('qingshui', OFFICER, 'migrate.depart', {
    toTown: 'dongdu',
    mode: 'settle',
    cashCents: 100,
  }).error;
  results['noRoute'] = fed.feature('qingshui', LI_QI, 'migrate.depart', {
    toTown: 'nowhere',
    mode: 'settle',
    cashCents: 100,
  }).error;
  results['fareShort'] = fed.feature('qingshui', LI_QI, 'migrate.depart', {
    toTown: 'dongdu',
    mode: 'settle',
    cashCents: 10_000_000,
  }).error;
  results['notAway'] = fed.feature('qingshui', LI_QI, 'migrate.return', { cashCents: 0 }).error;
  // A statutory guardianship (life-course register) on the live state: read-only probe.
  const live = fed.runtimes.qingshui;
  const guarded = {
    ...live.state,
    lifeCourse: {
      guardianships: {
        version: 'guardianship-v1',
        records: { 'qs:r-zhou-xiaoman': { guardianId: ZHOU, wardId: 'qs:r-zhou-xiaoman' } },
      },
    },
  } as unknown as typeof live.state;
  const dependents = runRegisteredFeatureOperation('migrate.depart', {
    state: guarded,
    manifest: live.manifest,
    definition: verifiedTownDefinition(live.manifest),
    actorId: ZHOU,
    requestId: 'probe-dependents',
    payload: { toTown: 'dongdu', mode: 'settle', cashCents: 0 },
  });
  results['dependents'] = dependents?.kind === 'refused' ? dependents.reason : dependents?.kind;
  results['refusalsCommitted'] = fed.runtimes.qingshui.state.worldSequence - worldSequence;

  // Three departures from Qingshui at 00:00, all on the 07:30 passenger departures.
  const settle = fed.feature('qingshui', LI_QI, 'migrate.depart', {
    toTown: 'dongdu',
    mode: 'settle',
    cashCents: 50_000,
  });
  results['settle'] = settle.data;
  results['settleM0Delta'] = m0(fed, 'qingshui') - m0Before.qingshui;
  results['settleCashDelta'] = cash(fed, 'qingshui', LI_QI) - liQiBefore;
  results['inJourney'] = fed.feature('qingshui', LI_QI, 'migrate.depart', {
    toTown: 'beiling',
    mode: 'settle',
    cashCents: 0,
  }).error;
  results['sojourn'] = fed.feature('qingshui', WANG_YAO, 'migrate.depart', {
    toTown: 'dongdu',
    mode: 'sojourn',
    cashCents: 20_000,
  }).data;
  results['turnedBack'] = fed.feature('qingshui', WANG_XIU, 'migrate.depart', {
    toTown: 'beiling',
    mode: 'settle',
    cashCents: 30_000,
  }).data;

  // Day 0 → 23:00: arrivals at 08:37:30 (Dongdu) and the refusal at 09:45 (Beiling).
  fed.runUntil(4 * HOUR);
  results['yaoPhysiologyAway'] = fed.runtimes.qingshui.state.world.agents[WANG_YAO]!.physiology;
  results['zhouPhysiologyEarly'] = fed.runtimes.qingshui.state.world.agents[ZHOU]!.physiology;
  fed.runUntil(23 * HOUR);
  results['yaoPhysiologyLater'] = fed.runtimes.qingshui.state.world.agents[WANG_YAO]!.physiology;
  results['zhouPhysiologyLater'] = fed.runtimes.qingshui.state.world.agents[ZHOU]!.physiology;
  results['gazetteBefore'] = fed.feature('dongdu', 'dd:r-li-qi', 'civ.gazette', {
    townId: 'qingshui',
  }).error;
  fed.runUntil(26 * HOUR);
  results['gazetteAfter'] = fed.feature('dongdu', 'dd:r-li-qi', 'civ.gazette', {
    townId: 'qingshui',
  }).data;
  results['plan'] = fed.feature('dongdu', 'dd:r-li-qi', 'migrate.plan', {
    toTown: 'qingshui',
    mode: 'settle',
  }).data;
  results['return'] = fed.feature('dongdu', WANG_YAO, 'migrate.return', { cashCents: 10_000 }).data;
  fed.runUntil(40 * HOUR);
  results['deltas'] = migrationCommitDeltas(fed);
}, 170_000);

afterAll(() => {
  fed?.close();
  if (civRoot !== undefined) rmSync(civRoot, { recursive: true, force: true });
});

describe('W5 block Ⅱ: inter-town migration (CV4)', () => {
  test('departures are refused by name and commit nothing', () => {
    expect(results).toMatchObject({
      notAtStation: 'migration:not-at-station',
      officeHeld: 'migration:office-held',
      noRoute: 'migration:no-route',
      fareShort: 'migration:fare-short',
      notAway: 'migration:not-away',
      dependents: 'migration:dependents',
      refusalsCommitted: 0,
      inJourney: 'migration:in-journey',
    });
  });

  test('settle: the record stays home as departed; Dongdu credits exactly the carried cash', () => {
    const settle = results['settle'] as { cashCents: number; fareCents: number; arrivesAt: number };
    // 45 km at 0.4 yuan/km; the 07:30 departure, 45 km at 40 km/h.
    expect(settle.fareCents).toBe(1_800);
    expect(settle.arrivesAt).toBe(7.5 * HOUR + 1.125 * HOUR);
    expect(results['settleCashDelta']).toBe(-(50_000 + 1_800));
    expect(results['settleM0Delta']).toBe(-(50_000 + 1_800));
    const qs = fed.runtimes.qingshui.state.world;
    expect(presenceIn(qs, LI_QI)).toBe('departed');
    expect(qs.agents[LI_QI]).toBeDefined();
    expect(passiveResidentIds(qs).has(LI_QI)).toBe(false);
    const dd = fed.runtimes.dongdu;
    expect(isResidentPresent(dd.state.world, LI_QI)).toBe(true);
    expect(dd.state.residents[LI_QI]).toBeDefined();
    expect(readCivMigration(dd.state.world)?.sojourners[LI_QI]).toBeUndefined();
  });

  test('sojourn: settlement stops at home while away, the return credits the cash at home', () => {
    // Away: home settlement stops for him, while someone present at home keeps living.
    expect(results['yaoPhysiologyLater']).toEqual(results['yaoPhysiologyAway']);
    expect(results['zhouPhysiologyLater']).not.toEqual(results['zhouPhysiologyEarly']);
    expect(presenceIn(fed.runtimes.dongdu.state.world, WANG_YAO)).toBe('departed');
    expect(isResidentPresent(fed.runtimes.qingshui.state.world, WANG_YAO)).toBe(true);
    expect(readCivMigration(fed.runtimes.dongdu.state.world)?.sojourners[WANG_YAO]).toBeUndefined();
  });

  test('the voted ceiling turns a traveller back with every cent', () => {
    const turned = results['turnedBack'] as { fareCents: number };
    expect(turned.fareCents).toBe(3_600);
    const bl = fed.runtimes.beiling.state.world;
    expect(bl.agents[WANG_XIU]).toBeUndefined();
    const refused = Object.values(readCivMigration(bl)?.journeys ?? {}).find(
      (record) => record.status === 'refused',
    );
    expect(refused?.reason).toBe('migration:quota-full');
    // Home again with every cent: the return credits exactly what left.
    const rows = (results['deltas'] as ReturnType<typeof migrationCommitDeltas>).filter(
      (row) => row.actorId === WANG_XIU,
    );
    expect(rows.map((row) => [row.town, row.type, row.balanceDelta])).toEqual([
      ['qingshui', 'ResidentDepartedForTown', -(30_000 + 3_600)],
      ['qingshui', 'ResidentArrivedFromTown', 30_000],
    ]);
    expect(isResidentPresent(fed.runtimes.qingshui.state.world, WANG_XIU)).toBe(true);
  });

  test('CV4 at every epoch: one place each, 24 people, travel cash = what journeys carry', () => {
    expect(fed.epochs.length).toBe(40);
    for (const epoch of fed.epochs) {
      const failures = civPopulationFailures({
        towns: Object.entries(epoch.present).map(([townId, present]) => ({ townId, present })),
        inJourney: epoch.inJourney,
        expectedTotal: 24,
      });
      expect(failures, `epoch ${epoch.epoch}`).toEqual([]);
    }
    // In flight at 08:00 (all three on the road), nobody at the end.
    expect(fed.epochs[7]!.inJourney).toEqual([LI_QI, WANG_XIU, WANG_YAO]);
    expect(fed.epochs[7]!.travelCents).toBe(100_000);
    expect(fed.epochs.at(-1)!.inJourney).toEqual([]);
    expect(migrationCustodyAt(fed.ledger, 8 * HOUR).travelCents).toBe(100_000);
    const { departures, credits, fares } = journeyFacts(fed);
    // A return after a refusal credits the outbound journey it reverses.
    expect(journeyCashFailures({ departures, credits })).toEqual([]);
    expect(credits).toHaveLength(departures.length);
    // CV1 for migration: each departure takes cash + fare out of the town's M0 and the traveller's
    // purse; each arrival adds exactly the carried cash. Nothing else moves in those commits.
    const rows = results['deltas'] as ReturnType<typeof migrationCommitDeltas>;
    expect(rows).toHaveLength(8);
    for (const row of rows) {
      const expected =
        row.type === 'ResidentDepartedForTown' ? -(row.cashCents + row.fareCents) : row.cashCents;
      expect([row.actorId, row.type, row.balanceDelta, row.m0Delta]).toEqual([
        row.actorId,
        row.type,
        expected,
        expected,
      ]);
    }
    expect(fares.reduce((sum, fare) => sum + fare, 0)).toBe(1_800 + 1_800 + 3_600 + 1_800);
  });

  test('the gazette crosses only as an envelope, one day late (CV5b)', () => {
    expect(results['gazetteBefore']).toBe('gazette-not-received');
    const { gazette } = results['gazetteAfter'] as {
      gazette: { townId: string; day: number; asOf: number; values: Record<string, number> };
    };
    expect(gazette).toMatchObject({ townId: 'qingshui', day: 0 });
    const plan = results['plan'] as { destinationGazette: { values: Record<string, number> } };
    expect(plan.destinationGazette.values['medianWageCents']).toBe(
      gazette.values['medianWageCents'],
    );
    // Every received gazette was committed at its delivery instant, at least a day after it was sent.
    for (const runtime of Object.values(fed.runtimes))
      for (const commit of runtime.journal.commits)
        for (const event of commit.worldEvents ?? [])
          if (event.type === 'TownGazetteReceived')
            expect(commit.at - event.payload.gazette.asOf).toBeGreaterThanOrEqual(DAY);
  });

  test('exactly once (CA3), and each town replays alone from genesis (CV5a)', () => {
    const envelope = fed.ledger.find(
      (record) => record.kind === 'envelope' && record.envelope.toTown === 'dongdu',
    );
    if (envelope?.kind !== 'envelope') throw new Error('no envelope');
    const before = fed.runtimes.dongdu.state.revision;
    expect(fed.redeliver(envelope.envelope).error).toBe('civ-envelope-duplicate');
    expect(fed.runtimes.dongdu.state.revision).toBe(before);
    const live = Object.fromEntries(
      Object.entries(fed.runtimes).map(([townId, runtime]) => [townId, digest(runtime.state)]),
    );
    fed.close();
    for (const townId of Object.keys(live)) {
      const copy = mkdtempSync(join(tmpdir(), `w5-civ-alone-${townId}-`));
      try {
        cpSync(goldenTownRoot(civRoot, townId), copy, { recursive: true });
        expect(verifyOpenSocietyJournal(copy).stateDigest, townId).toBe(live[townId]);
      } finally {
        rmSync(copy, { recursive: true, force: true });
      }
    }
  });
});
