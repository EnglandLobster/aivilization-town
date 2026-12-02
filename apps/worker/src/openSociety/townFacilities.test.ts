import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asLocationId, createCommandEnvelope } from '@aivilization/sim-core';
import { applyWorldEvent, facilityChargeEvent, type WorldProjection } from '@aivilization/world';
import { afterEach, expect, test } from 'vitest';
import { digest, forEachCommittedRecord, verifyOpenSocietyJournal } from './journal';
import { serializableWorldPolicy } from './manifest';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';

const DAY = 86_400_000;
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});

/**
 * A town-v1 town with town-facilities-v1 on. Mechanism evidence through the resident command
 * surface only: scripted residents, no model. The builder `a` starts with the materials for one
 * building; `d` starts nearly broke. The seeded workshop keeps one workstation in this fixture
 * (instead of its 15) so that "all in use" is reachable with four residents.
 */
function facilitiesTown() {
  const root = mkdtempSync(join(tmpdir(), 'town-facilities-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({
    count: 4,
    seed: 'facilities',
    initialization: 'newcomers',
    townFacilities: true,
  });
  const [a, b, c, d] = m.residents.map((x) => x.id) as [string, string, string, string];
  const premises = m.initialWorld.premises!;
  const initialWorld = {
    ...m.initialWorld,
    premises: {
      ...premises,
      serviceFacilityEndowments: {
        ...premises.serviceFacilityEndowments,
        workshop: { ...premises.serviceFacilityEndowments!.workshop!, workstations: 1 },
      },
    },
    agents: Object.fromEntries(
      Object.entries(m.initialWorld.agents).map(([id, agent]) => [
        id,
        {
          ...agent,
          locationId: asLocationId('town-square'),
          physiology: { energy: 100, satiety: 100, health: 50 },
          ...(id === a
            ? {
                inventory: {
                  ...agent.inventory,
                  Wood: 30,
                  'Iron Ingot': 3,
                  'Copper Ingot': 2,
                  Book: 2,
                  Wheat: 10,
                },
              }
            : {}),
          ...(id === d ? { balance: 0.5 } : {}),
        },
      ]),
    ),
  };
  const manifest = {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  };
  const storage = { snapshotBytes: 1 };
  let r = new OpenSocietyRuntime(root, manifest, storage);
  cleanup.push(() => r.close());
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown>) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `f-${++n}` });
    r.finishTurn(actor, { summary: 'scripted' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown>) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown>;
  };
  const refused = (actor: string, name: string, args: Record<string, unknown>) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name} should be refused`).toBe(false);
    return v.error ?? '';
  };
  const waitFor = (...actors: string[]) => {
    const w = r.state.world;
    const end = Math.max(
      ...actors.map(
        (x) => w.transitByAgent?.[x]?.arrivesAt ?? w.activityTimeByAgent[x]?.availableAt ?? 0,
      ),
    );
    if (end > w.clock.now) expect(r.advanceTime(end - w.clock.now, `wait-${++n}`).ok).toBe(true);
  };
  const go = (target: string, ...actors: string[]) => {
    for (const actor of actors) ok(actor, 'world.move', { targetLocationId: target });
    waitFor(...actors);
  };
  const balance = (id: string) => r.state.world.agents[id]!.balance;
  return {
    root,
    manifest,
    a,
    b,
    c,
    d,
    get r() {
      return r;
    },
    call,
    ok,
    refused,
    waitFor,
    go,
    balance,
    reopen() {
      r.close();
      r = new OpenSocietyRuntime(root, undefined, storage);
      return r;
    },
  };
}
/** A builds `id` on the town-square site with these fixtures; A controls it. */
function build(
  t: ReturnType<typeof facilitiesTown>,
  id: string,
  fixtures: { careStations: number; teachingStations: number; workstations: number },
) {
  // Room for four people besides the stations, so the residents of a test fit in.
  const capacity = fixtures.careStations + fixtures.teachingStations + fixtures.workstations + 4;
  const blueprint = {
    primaryUse: 'social',
    floorArea: 4 * capacity,
    capacity,
    ...fixtures,
    storageUnits: fixtures.workstations ? 10 : 0,
  };
  const plan = t.ok(t.a, 'construction.plan', { kind: 'build', ...blueprint }).plan as {
    materials: Record<string, number>;
    workMs: number;
  };
  t.ok(t.a, 'stocks.create', { id: `${id}-materials`, title: '建材', locationId: 'town-square' });
  t.ok(t.a, 'stocks.deposit', {
    id: `${id}-materials`,
    expectedRevision: 1,
    items: plan.materials,
  });
  const stock = t.r.state.world.materials!.stocks[`${id}-materials`]!;
  t.ok(t.a, 'materials.reserve', {
    id: `${id}-reservation`,
    stockId: stock.id,
    expectedStockRevision: stock.revision,
    beneficiaryKind: 'resident',
    beneficiaryId: t.a,
    consumerDomain: 'premises',
    consumerId: `${id}-project`,
    items: plan.materials,
    terms: '自建',
    expiresAt: t.r.state.world.clock.now + DAY,
  });
  const site = Object.values(t.r.state.world.premises!.sites).find(
    (s) => s.parentLocationId === 'town-square',
  )!;
  t.ok(t.a, 'construction.create', {
    id: `${id}-project`,
    kind: 'build',
    buildingId: id,
    siteId: site.id,
    expectedSiteRevision: site.revision,
    controllerKind: 'resident',
    controllerId: t.a,
    title: '随便起的名字',
    description: '名字不带来任何效果',
    workers: [t.a],
    reservationRefs: [`${id}-reservation@1`],
    ...blueprint,
  });
  t.ok(t.a, 'construction.start', {
    id: `${id}-project`,
    expectedRevision: t.r.state.world.premises!.projects[`${id}-project`]!.revision,
    until: t.r.state.world.clock.now + plan.workMs,
  });
  t.waitFor(t.a);
  expect(t.r.state.world.premises!.buildings[id]).toMatchObject({ status: 'operational' });
  return plan;
}
const configure = (
  t: ReturnType<typeof facilitiesTown>,
  id: string,
  extra: Record<string, unknown> = {},
) =>
  t.ok(t.a, 'premises.configure', {
    id,
    expectedRevision: t.r.state.world.premises!.buildings[id]!.revision,
    title: '随便起的名字',
    entry: 'public',
    visitors: [],
    operators: [],
    residents: [],
    ...extra,
  });

test('seeded endowments, provenance, and reads residents see before walking', () => {
  const t = facilitiesTown();
  expect(t.manifest.provenance).toMatchObject({ townFacilities: 'town-facilities-v1' });
  const endowments = t.r.manifest.initialWorld.premises!.serviceFacilityEndowments!;
  const stations = (placeKind: string) => {
    const { placeKind: _kind, ...counts } = TOWN_DEFINITION_V0.premises.facilities.find(
      (f) => f.placeKind === placeKind,
    )!;
    void _kind;
    return counts;
  };
  expect(endowments.clinic).toMatchObject({
    ...stations('healthcare'),
    source: 'scenario-seed',
  });
  expect(endowments.school).toMatchObject(stations('education'));
  const locations = t.ok(t.a, 'world.observe', { view: 'locations', limit: 20 }) as {
    items: { locationId: string; facilities?: unknown }[];
  };
  const by = Object.fromEntries(locations.items.map((l) => [l.locationId, l.facilities]));
  expect(by).toMatchObject({
    clinic: { careStations: { capacity: 5, inUse: 0 } },
    school: { teachingStations: { capacity: 20, inUse: 0 } },
    workshop: { workstations: { capacity: 1, inUse: 0 } },
    market: { outsideMarket: true },
  });
  expect(by['town-square']).toBeUndefined();
});

test('treatment needs a free care station: refused away from one and when all are busy, accepted at the clinic and in a resident building, at its posted price', () => {
  const t = facilitiesTown();
  const { a, b, c, d } = t;
  // Away from a care station: refused, with the nearest one named.
  expect(t.refused(b, 'world.doctor', { durationSeconds: 600 })).toMatch(
    /^treatment-requires-care-station: no care station at town-square; nearest free care station at clinic$/,
  );
  // At the seeded clinic, with its seeded fee to the outside medical service.
  t.go('clinic', b);
  const before = t.balance(b);
  t.ok(b, 'world.doctor', { durationSeconds: 600 });
  expect(t.r.state.world.agents[b]!.physiology.health).toBeGreaterThan(50);
  expect(t.balance(b)).toBeLessThan(before);

  // A builds one care station and one teaching station; the name says nothing.
  build(t, 'aid', { careStations: 1, teachingStations: 1, workstations: 0 });
  configure(t, 'aid', { usePricePerHour: 12 });
  const read = t.ok(c, 'premises.read', { id: 'aid' });
  expect(read).toMatchObject({
    usePricePerHour: 12,
    facilityUse: { careStations: 1, careStationsInUse: 0, usePricePerHour: 12 },
  });
  t.go('premises-aid', c, d);
  const location = t.ok(c, 'world.observe', { view: 'location' }) as {
    location: { facilities: unknown };
  };
  expect(location.location.facilities).toMatchObject({
    careStations: { capacity: 1, inUse: 0 },
    teachingStations: { capacity: 1, inUse: 0 },
    usePricePerHour: 12,
    youPay: true,
  });

  // C pays exactly the posted price to A, and the seeded fee as everywhere.
  const [aBefore, cBefore] = [t.balance(a), t.balance(c)];
  const fee = t.manifest.rhythm!.treatmentCurrencyPerSecond * 1800;
  t.ok(c, 'world.doctor', { durationSeconds: 1800 });
  expect(t.balance(a) - aBefore).toBeCloseTo(6, 9);
  expect(cBefore - t.balance(c)).toBeCloseTo(6 + fee, 9);
  // The one care station is held for C's treatment.
  expect(t.refused(d, 'world.doctor', { durationSeconds: 60 })).toMatch(
    /^treatment-requires-care-station: all care stations at premises-aid are in use; nearest free care station at clinic$/,
  );
  t.waitFor(c);
  // D cannot afford the price: refused by the same affordability rule as the seeded fee.
  expect(t.refused(d, 'world.doctor', { durationSeconds: 3600 })).toMatch(
    /^facility-price-unaffordable/,
  );
  // The controller treats herself free of the price.
  t.go('premises-aid', a);
  const aNow = t.balance(a);
  t.ok(a, 'world.doctor', { durationSeconds: 1800 });
  expect(aNow - t.balance(a)).toBeCloseTo(fee, 9);
});

test('study needs a free teaching station: the seeded school or a resident building, same course everywhere', () => {
  const t = facilitiesTown();
  const { a, b, c } = t;
  expect(t.refused(b, 'world.study', { durationSeconds: 1800 })).toMatch(
    /^study-requires-teaching-station: no teaching station at town-square; nearest free teaching station at /,
  );
  t.go('school', b);
  t.ok(b, 'world.study', { durationSeconds: 1800 });
  expect(t.r.state.world.residentStudy!.process.activeByActor[b]).toBeDefined();

  build(t, 'class', { careStations: 0, teachingStations: 1, workstations: 0 });
  configure(t, 'class', { usePricePerHour: 2 });
  t.go('premises-class', c, a);
  const [aBefore, cBefore] = [t.balance(a), t.balance(c)];
  t.ok(c, 'world.study', { durationSeconds: 1800 });
  const session =
    t.r.state.world.residentStudy!.process.sessions[
      t.r.state.world.residentStudy!.process.activeByActor[c]!
    ]!;
  expect(session.locationId).toBe('premises-class');
  expect(session.terms.sourceId).toBe('scenario-education-system');
  const tuition = session.terms.allocation.residentMicros / 1e6;
  expect(t.balance(a) - aBefore).toBeCloseTo(1, 9);
  expect(cBefore - t.balance(c)).toBeCloseTo(1 + tuition, 9);
  expect(t.refused(a, 'world.study', { durationSeconds: 600 })).toMatch(
    /all teaching stations at premises-class are in use/,
  );
  t.waitFor(b, c);
  // Learning is the same physics in both places.
  expect(
    t.r.state.world.agents[c]!.educationScore - t.manifest.initialWorld.agents[c]!.educationScore,
  ).toBeCloseTo(
    t.r.state.world.agents[b]!.educationScore - t.manifest.initialWorld.agents[b]!.educationScore,
    6,
  );
});

test('processing is capped by workstations: the seeded workshop refuses beyond its endowment, a resident workshop adds one', () => {
  const t = facilitiesTown();
  const { a, b } = t;
  const recipe = t.r.state.world.materials!.policy.recipes.find((x) =>
    Object.hasOwn(x.inputs, 'Wheat'),
  )!;
  const prepare = (actor: string, id: string, location: string) => {
    t.ok(actor, 'stocks.create', { id: `${id}-stock`, title: '原料', locationId: location });
    t.ok(actor, 'stocks.deposit', { id: `${id}-stock`, expectedRevision: 1, items: { Wheat: 2 } });
    t.ok(actor, 'production.create', {
      id,
      stockId: `${id}-stock`,
      expectedRevision: t.r.state.world.materials!.stocks[`${id}-stock`]!.revision,
      recipeId: recipe.id,
      quantity: 1,
      productName: '面粉',
      description: '自己吃',
      workers: [actor],
    });
  };
  const start = (actor: string, id: string) =>
    t.call(actor, 'production.start', {
      id,
      expectedRevision: t.r.state.world.materials!.productions[id]!.revision,
      until: t.r.state.world.clock.now + recipe.workMs,
    });
  // At the town square there is no workstation.
  t.ok(a, 'world.give', { commodityName: 'Wheat', quantity: 2, targetAgentId: b });
  prepare(a, 'square-job', 'town-square');
  const away = start(a, 'square-job');
  expect(away.error).toMatch(
    /^production-workstation-unavailable: nearest free workstation at workshop$/,
  );
  // The seeded workshop's one workstation (this fixture) is taken by B; A is refused there.
  t.go('workshop', a, b);
  prepare(b, 'b-job', 'workshop');
  const bStart = start(b, 'b-job');
  expect(bStart.ok, bStart.error).toBe(true);
  prepare(a, 'a-job', 'workshop');
  expect(start(a, 'a-job').error).toMatch(/^production-workstation-unavailable/);
  // A resident workshop adds a workstation.
  t.go('town-square', a);
  build(t, 'mill', { careStations: 0, teachingStations: 0, workstations: 1 });
  t.go('premises-mill', a);
  prepare(a, 'mill-job', 'premises-mill');
  expect(start(a, 'mill-job').ok).toBe(true);
});

test('outside-market trade and import happen only at a market place', () => {
  const t = facilitiesTown();
  const { b } = t;
  expect(t.refused(b, 'world.trade', { side: 'buy', commodityName: 'Apple', quantity: 1 })).toBe(
    'outside-market-requires-market-place: nearest market at market',
  );
  expect(t.refused(b, 'world.import', { commodityName: 'Apple', quantity: 1 })).toMatch(
    /^outside-market-requires-market-place/,
  );
  t.go('market', b);
  t.ok(b, 'world.trade', { side: 'buy', commodityName: 'Apple', quantity: 1 });
});

test('enterprise time-work may happen in a building its controller controls, holding a workstation', () => {
  const t = facilitiesTown();
  const { a, b, c } = t;
  build(t, 'shop', { careStations: 0, teachingStations: 0, workstations: 1 });
  configure(t, 'shop');
  t.ok(a, 'world.found_enterprise', {
    enterpriseId: 'firm',
    name: 'A 的店',
    occupationName: 'Maker',
    initialCapital: 100,
    maxEmployees: 3,
  });
  t.ok(a, 'world.post_job', { enterpriseId: 'firm', wageOffer: 10, openSlots: 3 });
  t.ok(b, 'world.join_enterprise', { enterpriseId: 'firm' });
  t.ok(c, 'world.join_enterprise', { enterpriseId: 'firm' });
  expect(t.refused(b, 'world.work', { occupationName: 'Maker', laborSeconds: 1800 })).toMatch(
    /^actual-initial-workplace-required: nearest workplace at premises-shop$/,
  );
  t.go('premises-shop', b, c);
  t.ok(b, 'world.work', { occupationName: 'Maker', laborSeconds: 1800 });
  expect(t.r.state.world.residentLabor!.process.activeByActor[b]).toBeDefined();
  expect(t.refused(c, 'world.work', { occupationName: 'Maker', laborSeconds: 1800 })).toMatch(
    /^enterprise-work-requires-workstation: all workstations at premises-shop are in use/,
  );
});

test('access lists gate use; replay and reopening from a snapshot reach the same state; money reconciles', () => {
  const t = facilitiesTown();
  const { a, c, d } = t;
  build(t, 'aid', { careStations: 1, teachingStations: 0, workstations: 0 });
  configure(t, 'aid', { entry: 'listed', visitors: [c], usePricePerHour: 12 });
  expect(t.refused(d, 'world.move', { targetLocationId: 'premises-aid' })).toBe(
    'premises-entry-not-authorized',
  );
  t.go('premises-aid', c);
  t.ok(c, 'world.doctor', { durationSeconds: 600 });
  t.waitFor(c);
  // A posted price may be removed again; then visitors use the station free.
  configure(t, 'aid', { entry: 'listed', visitors: [c] });
  const cBefore = t.balance(c);
  t.ok(c, 'world.doctor', { durationSeconds: 600 });
  const fee = t.manifest.rhythm!.treatmentCurrencyPerSecond * 600;
  expect(cBefore - t.balance(c)).toBeCloseTo(fee, 9);
  void a;

  const metrics = createSocietyMetrics(t.r.manifest);
  forEachCommittedRecord(t.root, (commit) => metrics.add(commit));
  const result = metrics.result();
  expect(result.coverage, JSON.stringify(result.coverage)).toMatchObject({
    balancesReconciled: true,
  });
  expect(result.coverage.unattributedMoney).toEqual({});

  const before = digest(t.r.state);
  const reopened = t.reopen();
  expect(reopened.journal.openedFromSnapshot).toBeGreaterThan(0);
  expect(digest(reopened.state)).toBe(before);
  reopened.close();
  const verified = verifyOpenSocietyJournal(t.root);
  expect(verified.stateDigest).toBe(before);
  expect(verified.snapshots.every((s) => s.status === 'equal')).toBe(true);
  t.reopen();
});

test('the posted price goes to whatever controls the building, by its own account', () => {
  const t = facilitiesTown();
  const { a, c } = t;
  build(t, 'aid', { careStations: 1, teachingStations: 0, workstations: 0 });
  t.ok(a, 'world.found_enterprise', {
    enterpriseId: 'firm',
    name: 'A 的店',
    occupationName: 'Maker',
    initialCapital: 100,
    maxEmployees: 3,
  });
  configure(t, 'aid', { usePricePerHour: 12 });
  t.go('premises-aid', c);
  // Synthetic projections: the same building under other controllers. Through the command surface
  // control passes by offer and acceptance; here only the payment mapping is checked.
  const base = t.r.state.world;
  const under = (
    controller: { kind: 'enterprise' | 'collective' | 'public'; id: string },
    extra: Partial<WorldProjection> = {},
    accountId?: string,
  ): WorldProjection => {
    const b = base.premises!.buildings.aid!;
    return {
      ...base,
      ...extra,
      premises: {
        ...base.premises!,
        buildings: {
          aid: {
            ...b,
            control: { ...b.control, controller } as typeof b.control,
            access: { ...b.access, ...(accountId ? { usePriceAccountId: accountId } : {}) },
          },
        },
      },
    };
  };
  const pay = (w: WorldProjection) => {
    const command = createCommandEnvelope({
      id: 'pay-1',
      simulationId: t.manifest.simulationId,
      actorId: c,
      type: 'AgentSeeDoctor',
      payload: { durationSeconds: 1800 },
      issuedAt: w.clock.now,
    });
    const d = facilityChargeEvent({ command, projection: w, nextSequence: 1 }, 0, {
      building: w.premises!.buildings.aid!,
      userId: c,
      kind: 'careStations',
      durationSeconds: 1800,
      amount: 6,
    });
    expect(d.accepted, d.accepted ? '' : d.reason).toBe(true);
    if (!d.accepted) throw Error(d.reason);
    return { event: d.event, after: applyWorldEvent(w, d.event) };
  };
  const enterprise = pay(under({ kind: 'enterprise', id: 'firm' }));
  expect(enterprise.event.type).toBe('PremisesFacilityUsePaid');
  expect(enterprise.after.enterprises.firm!.balance - base.enterprises.firm!.balance).toBe(6);
  expect(enterprise.after.enterprises.firm!.cumulativeSales).toBe(6);
  expect(base.agents[c]!.balance - enterprise.after.agents[c]!.balance).toBe(6);
  const treasury = pay(under({ kind: 'public', id: 'town' }));
  expect(treasury.after.treasury! - base.treasury!).toBe(6);
  const account = {
    id: 'club-fund',
    collectiveId: 'club',
    title: '会费',
    balance: 0,
    revision: 1,
    controlVersion: 1,
    status: 'open' as const,
    createdBy: a,
    at: 0,
  };
  const collective = pay(
    under(
      { kind: 'collective', id: 'club' },
      { commonAccounts: { ...base.commonAccounts!, accounts: { 'club-fund': account } } },
      'club-fund',
    ),
  );
  expect(collective.event.type).toBe('ResidentCommonAccountsCommitted');
  expect(collective.after.commonAccounts!.accounts['club-fund']!.balance).toBe(6);
  expect(base.agents[c]!.balance - collective.after.agents[c]!.balance).toBe(6);
  // Money supply is unchanged by any of these transfers.
  for (const x of [enterprise, treasury, collective])
    expect(x.after.moneySupply).toBeCloseTo(base.moneySupply, 9);
});
