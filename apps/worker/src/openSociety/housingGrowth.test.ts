import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { residentDwellingVacancies } from '@aivilization/world';
import { digest, forEachCommittedRecord, verifyOpenSocietyJournal } from './journal';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import { openPremisesFixture } from './testFixtures/openPremises';

const DAY = 86_400_000;
const MINUTE = 60_000;
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});
const residence = (capacity: number) => ({
  primaryUse: 'residence',
  floorArea: 4 * capacity,
  capacity,
  workstations: 0,
  careStations: 0,
  teachingStations: 0,
  storageUnits: 0,
});

/**
 * A town whose blocks have no free place grows only by what residents build. Mechanism evidence
 * from a scripted run through the resident command surface; it says nothing about whether model
 * residents choose to build.
 */
function growingTown(open = true) {
  const root = mkdtempSync(join(tmpdir(), 'housing-growth-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createTownManifest({
    count: 3,
    seed: 'growth',
    initialization: 'newcomers',
    residenceCapacity: 3,
    ...(open ? { openResidence: true } : {}),
    immigration: { maxArrivalsPerInterval: 10, maxPopulation: 50 },
  });
  const storage = { snapshotBytes: 1 };
  let r = new OpenSocietyRuntime(root, manifest, storage);
  cleanup.push(() => r.close());
  let n = 0;
  const commands: Record<string, number> = {};
  const call = (actor: string, name: string, args: Record<string, unknown>) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `g-${++n}` });
    r.finishTurn(actor, { summary: 'scripted' });
    commands[actor] = (commands[actor] ?? 0) + 1;
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown>) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown>;
  };
  /** Until the latest activity of the given residents is over. */
  const waitFor = (...actors: string[]) => {
    const w = r.state.world;
    const end = Math.max(
      ...actors.map(
        (a) => w.transitByAgent?.[a]?.arrivesAt ?? w.activityTimeByAgent[a]?.availableAt ?? 0,
      ),
    );
    if (end > w.clock.now) expect(r.advanceTime(end - w.clock.now, `wait-${++n}`).ok).toBe(true);
  };
  const toDay = (day: number) =>
    expect(r.advanceTime(day * DAY - r.state.world.clock.now, `day-${day}`).ok).toBe(true);
  return {
    root,
    manifest,
    commands,
    get r() {
      return r;
    },
    call,
    ok,
    waitFor,
    toDay,
    reopen() {
      r.close();
      r = new OpenSocietyRuntime(root, undefined, storage);
      return r;
    },
  };
}
const evaluations = (r: OpenSocietyRuntime) =>
  r.journal.commits
    .filter((c) => c.capability === 'system.immigration')
    .map((c) => c.result.data as Record<string, unknown>);

test('residents build a home, open it, and the next day newcomers arrive up to its capacity', () => {
  const t = growingTown();
  const [a, b] = t.manifest.residents.map((x) => x.id) as [string, string, string];
  // Zero pre-built slack: the block holds exactly the residents it was generated with.
  expect(t.r.state.world.locations['residential-block']!.capacity).toBe(3);
  expect(t.manifest.provenance).toMatchObject({
    townResidenceCapacity: '3',
    openResidence: 'premises-open-residence-v1',
  });
  expect(residentDwellingVacancies(t.r.state.world)).toEqual([
    { locationId: 'residential-block', vacant: 0 },
  ]);

  // Two residents gather 12 Wood at the workshop: real source, real labor, real bodies.
  for (const actor of [a, b]) t.ok(actor, 'world.move', { targetLocationId: 'workshop' });
  t.waitFor(a, b);
  t.ok(a, 'stocks.create', { id: 'timber', title: '木料', locationId: 'workshop' });
  const sources = t.ok(a, 'sources.list', {}) as { items: { id: string; revision: number }[] };
  const wood = sources.items.find((s) => s.id === 'source-wood')!;
  t.ok(a, 'production.gather', {
    id: 'felling',
    stockId: 'timber',
    expectedRevision: t.ok(a, 'stocks.read', { id: 'timber' }).revision,
    sourceId: wood.id,
    sourceRevision: wood.revision,
    quantity: 12,
    productName: '木头',
    description: '盖房用',
    workers: [a, b],
  });
  // One worker at a time on an order: A fells six, then B carries on with the rest.
  for (const actor of [a, b]) {
    t.ok(actor, 'production.start', {
      id: 'felling',
      expectedRevision: t.ok(actor, 'production.read', { id: 'felling' }).revision,
      until: t.r.state.world.clock.now + 6 * MINUTE,
    });
    t.waitFor(actor);
  }
  expect(t.r.state.world.materials!.stocks.timber!.inventory).toEqual({ Wood: 12 });

  // A offers the wood to her own project and builds a three-person home on public land.
  const sites = t.ok(a, 'sites.list', {}) as {
    items: { id: string; revision: number; parentLocationId: string }[];
  };
  const site = sites.items.find((s) => s.parentLocationId === 'workshop')!;
  const plan = t.ok(a, 'construction.plan', { kind: 'build', ...residence(3) }).plan as {
    materials: Record<string, number>;
    workMs: number;
  };
  expect(plan).toMatchObject({ materials: { Wood: 12 }, workMs: 12 * MINUTE });
  t.ok(a, 'materials.reserve', {
    id: 'lumber',
    stockId: 'timber',
    expectedStockRevision: t.ok(a, 'stocks.read', { id: 'timber' }).revision,
    beneficiaryKind: 'resident',
    beneficiaryId: a,
    consumerDomain: 'premises',
    consumerId: 'build-home',
    items: plan.materials,
    terms: '自己的房子',
    expiresAt: t.r.state.world.clock.now + DAY,
  });
  t.ok(a, 'construction.create', {
    id: 'build-home',
    kind: 'build',
    buildingId: 'home',
    siteId: site.id,
    expectedSiteRevision: site.revision,
    controllerKind: 'resident',
    controllerId: a,
    title: '木屋',
    description: '三个人住',
    workers: [a],
    reservationRefs: ['lumber@1'],
    ...residence(3),
  });
  t.ok(a, 'construction.start', {
    id: 'build-home',
    expectedRevision: (t.ok(a, 'construction.read', { id: 'build-home' }) as { revision: number })
      .revision,
    until: t.r.state.world.clock.now + plan.workMs,
  });
  t.waitFor(a);
  const home = t.r.state.world.premises!.buildings.home!;
  expect(home).toMatchObject({ status: 'operational', embodied: { Wood: 12 } });
  expect(home.access).toEqual({ entry: 'listed', visitors: [], operators: [], residents: [] });

  // Built but not open: it is A's to grant, so no newcomer can take it.
  t.toDay(1);
  expect(evaluations(t.r)[0]).toMatchObject({ vacancy: 0, limitedBy: 'vacancy', arrived: [] });
  expect(Object.keys(t.r.state.residents)).toHaveLength(3);

  // A opens residence to anyone; B moves in without being named, which frees B's block place.
  const read = t.ok(a, 'premises.read', { id: 'home' }) as { revision: number };
  t.ok(a, 'premises.configure', {
    id: 'home',
    expectedRevision: read.revision,
    title: '木屋',
    entry: 'listed',
    visitors: [],
    operators: [],
    residents: [],
    residence: 'open',
  });
  expect(t.ok(b, 'premises.read', { id: 'home' })).toMatchObject({ residence: 'open' });
  t.ok(b, 'world.move', { targetLocationId: 'premises-home' });
  t.waitFor(b);
  t.ok(b, 'world.choose_residence', { locationId: 'premises-home' });
  expect(t.r.state.world.agents[b]!.residenceLocationId).toBe('premises-home');
  expect(residentDwellingVacancies(t.r.state.world)).toEqual([
    { locationId: 'premises-home', vacant: 2 },
    { locationId: 'residential-block', vacant: 1 },
  ]);

  // The next evaluation admits exactly the new capacity: two into the home, one into B's old place.
  t.toDay(2);
  expect(evaluations(t.r)[1]).toMatchObject({
    population: 3,
    vacancy: 3,
    limitedBy: 'vacancy',
    arrived: ['resident-0004', 'resident-0005', 'resident-0006'],
  });
  const homes = ['resident-0004', 'resident-0005', 'resident-0006'].map(
    (id) => t.r.state.world.agents[id]!.residenceLocationId,
  );
  expect(homes).toEqual(['premises-home', 'premises-home', 'residential-block']);
  expect(residentDwellingVacancies(t.r.state.world).every((d) => d.vacant === 0)).toBe(true);
  // Arrivals are public facts in an existing read; B sees the newcomers in her home.
  const listing = t.ok(b, 'housing.list', {}) as { items: { id: string }[] };
  expect(listing.items.find((i) => i.id === 'premises-home')).toMatchObject({
    occupied: 3,
    capacity: 3,
    residence: 'open',
  });
  expect(listing).toMatchObject({
    newcomers: { latestEvaluation: { at: 2 * DAY, arrivals: 3, limitedBy: 'vacancy' } },
  });
  t.toDay(3);
  expect(evaluations(t.r)[2]).toMatchObject({ vacancy: 0, arrived: [] });
  expect(Object.keys(t.r.state.residents)).toHaveLength(6);

  // Materials and work reconcile: the wood left its source, passed through the stock and is now
  // the building; the work is the plan's.
  const w = t.r.state.world;
  expect(w.materials!.extraction!.sources['source-wood']!.remaining).toBe(100 - 12);
  expect(w.materials!.stocks.timber!.inventory).toEqual({});
  expect(w.materials!.reservations!.records.lumber).toMatchObject({ status: 'settled' });
  expect(w.premises!.projects['build-home']).toMatchObject({
    status: 'completed',
    progressMs: plan.workMs,
  });
  // Money reconciles: newcomers' cash is the attributed outside inflow, nothing else appeared.
  const metrics = createSocietyMetrics(t.r.manifest);
  forEachCommittedRecord(t.root, (commit) => metrics.add(commit));
  const result = metrics.result();
  expect(result.coverage.balancesReconciled).toBe(true);
  expect(result.coverage.unattributedMoney).toEqual({});
  expect(result.immigration).toEqual({ initialPopulation: 3, arrivals: 3, evaluations: 3 });

  // Replay from genesis and reopening from a snapshot reach the same town.
  const before = digest(t.r.state);
  const reopened = t.reopen();
  expect(reopened.journal.openedFromSnapshot).toBeGreaterThan(0);
  expect(digest(reopened.state)).toBe(before);
  reopened.close();
  const verified = verifyOpenSocietyJournal(t.root);
  expect(verified.stateDigest).toBe(before);
  expect(verified.snapshots.every((s) => s.status === 'equal')).toBe(true);
  t.reopen();

  // What this home cost in commands: A 16 (8 changes, 8 reads for IDs, revisions and the plan),
  // B 7 (4 changes; 3 reads, two of them only this test's checks). Two residents, because one order
  // takes one worker at a time and twelve Wood is most of one body's energy.
  expect(t.commands).toEqual({ [a]: 16, [b]: 7 });
});

test('only open, usable, non-full homes count; named or closed homes never take a newcomer', () => {
  const t = openPremisesFixture(
    true,
    true,
    {},
    {
      manifest: {
        count: 4,
        initialization: 'newcomers',
        residenceCapacity: 4,
        openResidence: true,
        immigration: { maxArrivalsPerInterval: 10, maxPopulation: 50 },
      },
    },
  );
  // Builders carry their own wood in this fixture; the end-to-end test above gathers it.
  const build = (actor: string, id: string, capacity: number) => {
    t.ok(actor, 'stocks.create', { id: `s-${id}`, title: '材料', locationId: t.location });
    t.ok(actor, 'stocks.deposit', {
      id: `s-${id}`,
      expectedRevision: 1,
      items: { Wood: 4 * capacity },
    });
    t.ok(actor, 'materials.reserve', {
      id: `r-${id}`,
      stockId: `s-${id}`,
      expectedStockRevision: t.r.state.world.materials!.stocks[`s-${id}`]!.revision,
      beneficiaryKind: 'resident',
      beneficiaryId: actor,
      consumerDomain: 'premises',
      consumerId: `p-${id}`,
      items: { Wood: 4 * capacity },
      terms: '房子',
      expiresAt: t.r.state.world.clock.now + DAY,
    });
    t.ok(actor, 'construction.create', {
      id: `p-${id}`,
      kind: 'build',
      buildingId: id,
      siteId: t.site!.id,
      expectedSiteRevision: t.r.state.world.premises!.sites[t.site!.id]!.revision,
      controllerKind: 'resident',
      controllerId: actor,
      title: id,
      description: '房子',
      workers: [actor],
      reservationRefs: [`r-${id}@1`],
      ...residence(capacity),
    });
    t.ok(actor, 'construction.start', {
      id: `p-${id}`,
      expectedRevision: 1,
      until: t.r.state.world.clock.now + 4 * capacity * MINUTE,
    });
    t.time(4 * capacity * MINUTE);
    expect(t.r.state.world.premises!.buildings[id]!.status).toBe('operational');
  };
  const configure = (actor: string, id: string, extra: Record<string, unknown>) =>
    t.ok(actor, 'premises.configure', {
      id,
      expectedRevision: t.r.state.world.premises!.buildings[id]!.revision,
      title: id,
      entry: 'listed',
      visitors: [],
      operators: [],
      residents: [],
      ...extra,
    });
  build(t.a, 'named', 2);
  build(t.b, 'small', 1);
  // Room in a home whose controller names who may live there needs that consent: never vacancy.
  configure(t.a, 'named', { residents: [t.b] });
  configure(t.b, 'small', { residence: 'open' });
  const vacancy = () =>
    Object.fromEntries(
      residentDwellingVacancies(t.r.state.world).map((d) => [d.locationId, d.vacant]),
    );
  // The fixture places everyone at the site, so the block has room for bodies but not registrations.
  expect(vacancy()).toEqual({ 'premises-small': 1, 'residential-block': 0 });
  // C takes the open home: it is full, and C's block place is free instead.
  t.ok(t.c, 'world.move', { targetLocationId: 'premises-small' });
  t.time(t.r.state.world.transitByAgent![t.c]!.arrivesAt - t.r.state.world.clock.now);
  t.ok(t.c, 'world.choose_residence', { locationId: 'premises-small' });
  expect(vacancy()).toEqual({ 'premises-small': 0, 'residential-block': 1 });
  // Somebody else cannot even get in: the full home has no room for another body.
  expect(t.call(t.d, 'world.move', { targetLocationId: 'premises-small' }).error).toContain(
    'at capacity',
  );
  // An open home that is closed counts for nothing; one that is listed again neither.
  configure(t.a, 'named', { residence: 'open' });
  expect(vacancy()['premises-named']).toBe(2);
  t.ok(t.a, 'premises.close', {
    id: 'named',
    expectedRevision: t.r.state.world.premises!.buildings.named!.revision,
  });
  expect(vacancy()).not.toHaveProperty('premises-named');
  configure(t.b, 'small', { residence: 'listed' });
  expect(t.r.state.world.premises!.buildings.small!.access).not.toHaveProperty('residence');
  expect(vacancy()).toEqual({ 'residential-block': 1 });
  // The day's newcomer takes the one place nobody has to agree to.
  t.time(DAY - t.r.state.world.clock.now);
  const arrived = Object.keys(t.r.state.world.agents).filter(
    (id) => !t.manifest.residents.some((r) => r.id === id),
  );
  expect(arrived.map((id) => t.r.state.world.agents[id]!.residenceLocationId)).toEqual([
    'residential-block',
  ]);
  // C keeps the registration already made; the controller's change does not evict anyone.
  expect(t.r.state.world.agents[t.c]!.residenceLocationId).toBe('premises-small');
});

test('without premises-open-residence-v1 a home cannot be opened and towns are unchanged', () => {
  const t = openPremisesFixture(true, true, {}, { manifest: { count: 4 } });
  t.reserve();
  t.create();
  t.ok(t.c, 'construction.start', {
    id: 'p',
    expectedRevision: 1,
    until: t.r.state.world.clock.now + 480000,
  });
  t.time(480000);
  const configure = (extra: Record<string, unknown>) =>
    t.call(t.b, 'premises.configure', {
      id: 'home',
      expectedRevision: t.r.state.world.premises!.buildings.home!.revision,
      title: '房屋',
      entry: 'listed',
      visitors: [],
      operators: [],
      residents: [],
      ...extra,
    });
  expect(configure({ residence: 'open' }).error).toBe('premises-open-residence-not-enabled');
  expect(configure({ residence: 'sometimes' }).error).toBe('invalid-string:residence');
  expect(configure({ residence: 'listed' }).ok).toBe(true);
  expect(t.r.state.world.premises!.openResidence).toBeUndefined();
  expect(t.r.state.world.premises!.buildings.home!.access).toEqual({
    entry: 'listed',
    visitors: [],
    operators: [],
    residents: [],
  });
  expect(t.ok(t.d, 'premises.read', { id: 'home' }).data).not.toHaveProperty('residence');
  // Defaults: the map's block capacity, nothing recorded.
  const plain = createTownManifest({ count: 3 });
  expect(plain.initialWorld.locations['residential-block']!.capacity).toBe(100);
  expect(plain.provenance).not.toHaveProperty('townResidenceCapacity');
  expect(plain.provenance).not.toHaveProperty('openResidence');
  expect(plain.initialWorld.premises).not.toHaveProperty('openResidence');
  expect(() => createTownManifest({ count: 3, residenceCapacity: 2 })).toThrow(
    'invalid-town-residence-capacity',
  );
  expect(
    createTownManifest({ count: 50, districts: 2, residenceCapacity: 40 }).initialWorld.locations[
      'residential-block-d02'
    ]!.capacity,
  ).toBe(40);
});
