import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { TOWN_DEFINITION_V0, TOWN_DISTRICTS_POLICY, townLocations } from '@aivilization/content';
import { asLocationId } from '@aivilization/sim-core';
import {
  minimumTownSettlements,
  townDistrictLocationId,
  travelSecondsFrom,
  type WorldProjection,
} from '@aivilization/world';
import { digest } from './journal';
import { OPEN_SOCIETY_MAX_RESIDENTS, createOpenSocietyManifest } from './manifest';
import { TOWN_INTERDEPENDENT_PROFILE, TOWN_PROFILE, createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});
function open(manifest: ReturnType<typeof createTownManifest>) {
  const root = mkdtempSync(join(tmpdir(), 'town-world-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const runtime = new OpenSocietyRuntime(root, manifest);
  cleanup.push(() => runtime.close());
  return runtime;
}
const districtOf = (id: string) => Number(/-d(\d+)$/.exec(id)?.[1] ?? 1);
/** Every place kind the current mechanics use: sleep, food, care, study, trade, work and gather, meet. */
const NEEDS = ['residence', 'food', 'healthcare', 'education', 'market', 'production', 'social'];

function perCapita(world: WorldProjection, residents: number) {
  const capacity = (kind: string) =>
    Object.values(world.locations)
      .filter((l) => l.kind === kind)
      .reduce((sum, l) => sum + l.capacity!, 0);
  const sources = Object.values(world.materials!.extraction!.sources);
  const pools = Object.values(world.marketPools);
  const hiring = world.publicEmployment!.revisions[0]!.terms;
  return Object.fromEntries(
    Object.entries({
      housing: capacity('residence'),
      study: capacity('education'),
      care: capacity('healthcare'),
      sourceStock: sources.reduce((sum, s) => sum + s.initialQuantity, 0),
      sourceLaborSlots: sources.reduce((sum, s) => sum + s.capacity, 0),
      siteFloorArea: Object.values(world.premises!.sites).reduce(
        (sum, s) => sum + s.usableFloorArea,
        0,
      ),
      publicHiresPerCycle: hiring.defaultOccupationCapacity,
      publicWorkPlaces: world.publicLabor!.configuration.locationIds.length,
      marketCurrencyDepth: pools.reduce((sum, p) => sum + p.currencyReserve, 0),
      marketGoodsDepth: pools.reduce((sum, p) => sum + p.commodityReserve, 0),
      treasury: world.treasury!,
      bankReserves: world.bank!.balance,
    }).map(([key, value]) => [key, value / residents]),
  );
}

test.each([TOWN_PROFILE, TOWN_INTERDEPENDENT_PROFILE] as const)(
  '%s: towns of 8, 300 and 1,000 open consistent, conserve money and fit every resident',
  (profile) => {
    for (const count of [8, 300, 1000])
      for (const initialization of ['settled', 'newcomers'] as const) {
        const manifest = createTownManifest({ profile, count, initialization });
        const runtime = open(manifest);
        const world = runtime.state.world;
        expect(manifest.provenance).toMatchObject({
          townWorld: TOWN_DISTRICTS_POLICY.version,
          townDistricts: String(minimumTownSettlements(TOWN_DEFINITION_V0.spatial, count)),
        });
        expect(Object.keys(world.agents)).toHaveLength(count);
        expect(world.moneySupply).toBe(
          world.treasury! +
            world.bank!.balance +
            Object.values(world.agents).reduce((sum, a) => sum + a.balance, 0),
        );
        const present = new Map<string, number>(),
          homes = new Map<string, number>();
        for (const a of Object.values(world.agents)) {
          present.set(a.locationId!, (present.get(a.locationId!) ?? 0) + 1);
          homes.set(a.residenceLocationId!, (homes.get(a.residenceLocationId!) ?? 0) + 1);
        }
        for (const [id, n] of [...present, ...homes])
          expect(n).toBeLessThanOrEqual(world.locations[id]!.capacity!);
        // Each district's residents reach a place of every needed kind inside their own district.
        for (const home of homes.keys()) {
          const district = districtOf(home);
          const travel = travelSecondsFrom(world.locations, asLocationId(home));
          for (const kind of NEEDS) {
            const nearest = [...travel]
              .filter(([id]) => world.locations[id]!.kind === kind)
              .sort((a, b) => a[1] - b[1])[0];
            expect(nearest && districtOf(nearest[0]), `${home} ${kind}`).toBe(district);
            expect(nearest![1]).toBeLessThan(TOWN_DISTRICTS_POLICY.linkTravelDurationSeconds);
          }
          const workshop = townDistrictLocationId('workshop', district);
          expect(world.residentStudy!.configuration.locationIds).toContain(
            townDistrictLocationId('school', district),
          );
          expect(world.publicLabor!.configuration.locationIds).toContain(workshop);
          expect(
            Object.values(world.materials!.extraction!.sources).filter(
              (s) => s.locationId === workshop,
            ),
          ).toHaveLength(8);
          expect(
            Object.values(world.premises!.sites).filter(
              (s) => districtOf(s.parentLocationId) === district,
            ),
          ).toHaveLength(2);
        }
        for (const resident of manifest.residents.slice(0, 60))
          for (const other of resident.acquaintances ?? [])
            expect(world.agents[other]!.residenceLocationId).toBe(
              world.agents[resident.id]!.residenceLocationId,
            );
      }
  },
  120_000,
);

test('per-capita world stays that of a full district at any size', () => {
  const town = (count: number) =>
    perCapita(createTownManifest({ count, initialization: 'settled' }).initialWorld, count);
  const district = town(TOWN_DISTRICTS_POLICY.residentsPerDistrict);
  // Whole districts match exactly; otherwise the last district is partly empty, which can only add
  // headroom: at most residentsPerDistrict / count more per resident.
  for (const count of [400, 1000, 2000]) expect(town(count)).toEqual(district);
  for (const count of [300, 999]) {
    const ratio = TOWN_DISTRICTS_POLICY.residentsPerDistrict / count;
    for (const [key, value] of Object.entries(town(count))) {
      expect(value, key).toBeGreaterThanOrEqual(district[key]!);
      expect(value, key).toBeLessThanOrEqual(district[key]! * (1 + ratio) + 1e-9);
    }
  }
  // The town-wide accounts are per district, so the interdependent economy keeps its small purse.
  const lean = createTownManifest({ profile: TOWN_INTERDEPENDENT_PROFILE, count: 300 });
  expect(lean.initialWorld.treasury).toBe(3_000 * 8);
  expect(lean.provenance).toMatchObject({ initialTreasury: '24000' });
});

test('generation is deterministic and district k is unchanged when the town has more districts', () => {
  const a = createTownManifest({ count: 300, initialization: 'settled' });
  expect(digest(a)).toBe(digest(createTownManifest({ count: 300, initialization: 'settled' })));
  const larger = createTownManifest({ count: 1000, initialization: 'settled' });
  const content = (m: typeof a, k: number) => {
    const w = m.initialWorld,
      ids = m.residents.filter((r) => districtOf(w.agents[r.id]!.residenceLocationId!) === k);
    return {
      locations: Object.values(w.locations)
        .filter((l) => districtOf(l.locationId) === k)
        .map((l) => ({
          ...l,
          connections: l.connections?.filter((c) => districtOf(c.targetLocationId) <= k),
        })),
      sources: Object.values(w.materials!.extraction!.sources).filter(
        (s) => districtOf(s.locationId) === k,
      ),
      sites: Object.values(w.premises!.sites).filter((s) => districtOf(s.parentLocationId) === k),
      residents: ids,
      agents: ids.map((r) => w.agents[r.id]),
    };
  };
  for (const k of [1, 2, 6]) {
    expect(content(a, k).residents).toHaveLength(TOWN_DISTRICTS_POLICY.residentsPerDistrict);
    expect(content(larger, k)).toEqual(content(a, k));
  }
  expect(a.residents.map((r) => r.id)).toEqual([...a.residents.map((r) => r.id)].sort());
  expect(larger.residents.at(-1)).toMatchObject({ id: 'resident-1000', displayName: '市民 1000' });
  expect(a.residents[0]).toMatchObject({ id: 'resident-0001', displayName: '市民 0001' });
});

test('a small town keeps the historical map and its seeded places', () => {
  const m = createTownManifest({ count: 8, initialization: 'settled' });
  expect(Object.keys(m.initialWorld.locations)).toEqual(townLocations.map((l) => l.locationId));
  expect(Object.keys(m.initialWorld.premises!.sites)).toEqual(['public-site-1', 'public-site-2']);
  expect(Object.keys(m.initialWorld.materials!.extraction!.sources)).toContain('source-wheat');
  expect(m.initialWorld.treasury).toBe(50_000);
  expect(() => createOpenSocietyManifest({ count: OPEN_SOCIETY_MAX_RESIDENTS + 1 })).toThrow(
    'open-experiment-count-must-be-1-to-2000',
  );
  expect(() => createOpenSocietyManifest({ count: 0 })).toThrow();
});

test('reads stay bounded and local in a 1,000-resident town', () => {
  const runtime = open(createTownManifest({ count: 1000, initialization: 'settled' }));
  const actor = runtime.manifest.residents[700]!.id;
  const district = districtOf(runtime.state.world.agents[actor]!.residenceLocationId!);
  expect(district).toBe(18);
  let n = 0;
  const call = (name: string, args: Record<string, unknown> = {}) => {
    const result = runtime.invoke(actor, { name, arguments: args, requestId: `read-${++n}` });
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    return result.data as { items?: { [key: string]: unknown }[] };
  };
  runtime.beginTurn(actor);
  expect(JSON.stringify(runtime.context(actor)).length).toBeLessThan(16_000);
  const locations = call('world.observe', { view: 'locations', limit: townLocations.length + 1 });
  const near = locations.items!.map((l) => districtOf(String(l.locationId)));
  expect(near.slice(0, -1)).toEqual(townLocations.map(() => district));
  expect(near.at(-1)).not.toBe(district);
  expect(locations.items![0]!.travelSeconds).toBe(0);
  for (const view of ['self', 'location', 'market', 'rules', 'qualifications'])
    call('world.observe', { view });
  for (const [name, at] of [
    ['housing.list', 'id'],
    ['sources.list', 'locationId'],
    ['sites.list', 'parentLocationId'],
  ] as const)
    expect(districtOf(String(call(name).items![0]![at]))).toBe(district);
  expect(call('governance.status')).toMatchObject({
    procedure: { electorate: { count: 1000, includesYou: true, truncated: true } },
  });
  runtime.finishTurn(actor, { summary: 'read test' });
});
