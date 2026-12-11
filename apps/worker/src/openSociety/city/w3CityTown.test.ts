/**
 * Golden town v4 (`county-town-2024-v3`) end to end for W3 block Ⅲ, evidence `脚本 / scripted
 * fixture`: a founded county-v3 town runs every city act through `runW3CityFeatureOperation`
 * against the live runtime state, commits each outcome exactly as the `feature.invoke` entry does
 * (one journal commit), lets the live cadences run inside `advanceTime`, keeps money and goods
 * conserved act by act, translates every city fact into the v5 vocabulary, and replays from
 * genesis to the live state byte for byte.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import {
  COUNTY_TOWN_2024_V3_DEFINITION,
  countyV3OpeningOfDefinition,
} from '@aivilization/content/countyTown2024V3';
import { parseObservationFactStreamV5 } from '@aivilization/observability';
import { diffusionTotals, FIELD_DIFFUSION_SCALE } from '@aivilization/premises';
import {
  assertTownDefinition,
  planFieldDiffusion,
  readW3CityProjection,
  townDefinitionReference,
  utilityNetworkLedgerOf,
  writeW3CityProjection,
  type TownDefinition,
  type WorldEvent,
} from '@aivilization/world';
import { forEachCommittedRecord, digest, verifyOpenSocietyJournal } from '../journal';
import type { FeatureOperationOutcome } from '../featureOperations';
import { translateW3Fact } from '../observation/facts/w3';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { initialOpenSocietyState } from '../state';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { runW3CityFeatureOperation, W3_CITY_OPERATION_NAMES } from '../w3CityOperations';
import { W3_CITY_EVENT_TYPES } from '@aivilization/world';
import { readCityLedgerFamily, transactionsOf } from './cityState';
import { advanceW3CityCadences } from './cadences';
import { foundW3CityWorldSlices, w3CityFoundingInput } from './founding';
import { enabledW3FeaturesOfDefinition } from '../w3FeatureSelection';
import {
  sweepW3Operations,
  sweepW3RecordValidators,
  sweepW3Translators,
} from '../goldenTown/w3ContractSweep';
import { W3_FEATURE_OPERATIONS } from '../w3OperationCatalog';

const CITY_KEYS = [
  'functional-districts-v1',
  'cross-district-transit-v1',
  'field-diffusion-v1',
  'private-carriage-v1',
  'migrant-labor-v1',
  'naturalization-v1',
  'subscriptions-v1',
] as const;
import { CITY_DAY_MS } from './founding';

const HOUR = 3_600_000;
const DAY = CITY_DAY_MS;
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** Money the town holds against the recorded supply (residents, firms, treasury). */
function moneyGap(state: OpenSocietyState): number {
  const world = state.world;
  const held =
    Object.values(world.agents).reduce((sum, agent) => sum + agent.balance, 0) +
    Object.values(world.enterprises).reduce((sum, enterprise) => sum + enterprise.balance, 0) +
    (world.treasury ?? 0);
  return held - world.moneySupply;
}

function stockOf(state: OpenSocietyState, commodity: string): number {
  return Object.values(state.world.agents).reduce(
    (sum, agent) => sum + (agent.inventory[commodity] ?? 0),
    0,
  );
}

type Systemic = {
  systemCommit(
    actorId: string,
    requestId: string,
    capability: string,
    effects: unknown,
    data: unknown,
  ): { ok: boolean; error?: string };
};

function town(seed: string, adjust?: (definition: TownDefinition) => TownDefinition) {
  const root = mkdtempSync(join(tmpdir(), 'county-v3-city-'));
  roots.push(root);
  let manifest: OpenSocietyManifest = createTownManifest({
    profile: 'county-v3',
    count: 150,
    seed,
  });
  if (adjust !== undefined) {
    // A data-only variant: the same founded town, a definition whose clock clauses are shorter.
    const definition = adjust(manifest.townDefinition!);
    manifest = {
      ...manifest,
      townDefinition: definition,
      provenance: { ...manifest.provenance, townDefinition: townDefinitionReference(definition) },
    };
  }
  const runtime = new OpenSocietyRuntime(root, manifest);
  let n = 0;
  const context = (actorId: string, payload: Record<string, unknown>) => ({
    state: runtime.state,
    manifest: runtime.manifest,
    definition: runtime.townDefinition,
    actorId,
    requestId: `w3-city-${seed}-${++n}`,
    payload,
  });
  /** One operation: a refusal or read changes nothing; a commit is one journal record. */
  const op = (actorId: string, operation: string, payload: Record<string, unknown> = {}) => {
    const revision = runtime.state.revision;
    const ctx = context(actorId, payload);
    const outcome = runW3CityFeatureOperation(operation, ctx) as FeatureOperationOutcome;
    expect(outcome, operation).toBeDefined();
    if (outcome.kind !== 'commit') {
      expect(runtime.state.revision).toBe(revision);
      return outcome;
    }
    const gap = moneyGap(runtime.state);
    const committed = (runtime as unknown as Systemic).systemCommit(
      actorId,
      ctx.requestId,
      outcome.capability,
      outcome.effects,
      outcome.data,
    );
    expect(committed.ok, `${operation}: ${committed.error}`).toBe(true);
    // Every city act keeps held money equal to the supply: nothing is minted or burned.
    expect(moneyGap(runtime.state)).toBeCloseTo(gap, 6);
    return outcome;
  };
  const ok = (actorId: string, operation: string, payload: Record<string, unknown> = {}) => {
    const outcome = op(actorId, operation, payload);
    expect(
      outcome.kind,
      `${operation}: ${outcome.kind === 'refused' ? outcome.reason : ''}`,
    ).not.toBe('refused');
    return outcome as Exclude<FeatureOperationOutcome, { kind: 'refused' }>;
  };
  const refused = (
    actorId: string,
    operation: string,
    payload: Record<string, unknown>,
    reason: string,
  ) => {
    const outcome = op(actorId, operation, payload);
    expect(outcome).toEqual({ kind: 'refused', reason });
  };
  /** A two-party act: the first call records consent, the second performs. */
  const both = (
    first: string,
    second: string,
    operation: string,
    payload: Record<string, unknown>,
  ) => {
    const consent = ok(first, operation, payload);
    expect(consent.kind).toBe('commit');
    expect((consent as { data: { status?: string } }).data.status).toBe('awaiting-counterparty');
    return ok(second, operation, payload);
  };
  const feature = (actorId: string, operation: string, payload: Record<string, unknown>) => {
    runtime.beginTurn(actorId);
    const result = runtime.invoke(actorId, {
      name: 'feature.invoke',
      arguments: { operation, payload: JSON.stringify(payload) },
      requestId: `w3-city-${seed}-entry-${++n}`,
    });
    runtime.finishTurn(actorId, { summary: 'w3 city scripted test' });
    return result;
  };
  const advance = (ms: number) => {
    let left = ms;
    while (left > 0) {
      const slice = Math.min(left, DAY);
      // The base town moves money between budget accounts this check does not hold while time
      // passes; the city cadences commit no money at all (departures, diffusion, statistics,
      // series and encounters carry no transaction), which the journal scan below pins.
      expect(runtime.advanceTime(slice, `w3-city-${seed}-advance-${++n}`).ok).toBe(true);
      left -= slice;
    }
  };
  const city = () => readW3CityProjection(runtime.state.world)!;
  return { root, manifest, runtime, op, ok, refused, both, feature, advance, city };
}

/** Every committed world event of a town, in sequence order. */
function committedEvents(root: string): WorldEvent[] {
  const events: WorldEvent[] = [];
  forEachCommittedRecord(root, (commit) => {
    for (const event of commit.worldEvents ?? []) events.push(event);
  });
  return events;
}

/** The v5 facts of the city events, parsed by the frozen v5 reader; none may be untranslated. */
function cityFacts(events: readonly WorldEvent[]) {
  const city = events.filter((event) =>
    (W3_CITY_EVENT_TYPES as readonly string[]).includes(event.type),
  );
  const facts = city.flatMap((event, index) => {
    const result = translateW3Fact({
      type: event.type,
      payload: event.payload,
      at: event.occurredAt,
      eventIndex: index,
    });
    expect(result?.recognized, event.type).toBe(true);
    expect(result?.untranslated, event.type).toBeUndefined();
    expect(result?.facts.length, event.type).toBeGreaterThan(0);
    return (result?.facts ?? []).map((fact, n) => ({
      ...fact,
      factId: `${event.id}:${n}`,
      simulationTime: event.occurredAt,
      origin: { commit: 1, eventIndex: index, eventType: event.type },
    }));
  });
  const stream = parseObservationFactStreamV5({
    contract: 'observation-facts-v5',
    source: { simulationId: 'w3-city', seed: 'w3-city', manifestDigest: 'w3-city' },
    window: { from: 0, to: Math.max(0, ...city.map((event) => event.occurredAt)) },
    facts,
    untranslated: { total: 0, byEventType: {} },
  });
  return { stream, types: new Set(city.map((event) => event.type)) };
}

describe('golden town v4 (county-town-2024-v3): W3 block Ⅲ city acts', () => {
  test('founds three districts, the opening rent gradient and the district network law', () => {
    const t = town('w3-city-founding');
    try {
      const city = t.city();
      expect(city.districts?.districtIds).toEqual([
        'district-old-town-center',
        'district-west-residential',
        'district-east-industrial-logistics',
      ]);
      // Every place of the county belongs to exactly one district; districts are not walls.
      expect(Object.keys(city.districts!.placeDistricts).sort()).toEqual(
        Object.keys(t.runtime.state.world.locations).sort(),
      );
      // The gradient exists only as opening-slice rent facts: centre > west > east per m².
      const median = (districtId: string) => {
        const values = Object.values(city.rents ?? {})
          .filter((fact) => fact.districtId === districtId)
          .map((fact) => fact.monthlyRent / fact.floorAreaM2)
          .sort((a, b) => a - b);
        return values[Math.floor(values.length / 2)]!;
      };
      expect(median('district-old-town-center')).toBeGreaterThan(
        median('district-west-residential'),
      );
      expect(median('district-west-residential')).toBeGreaterThan(
        median('district-east-industrial-logistics'),
      );
      expect(Object.values(city.rents ?? {}).every((fact) => fact.source === 'opening-slice')).toBe(
        true,
      );
      // Base debt utility-network-law-not-defined: the ledger opens with the district law.
      expect(utilityNetworkLedgerOf(t.runtime.state.world)?.law.periodDays).toBe(30);
      expect(Object.keys(city.networks ?? {})).toHaveLength(6);
      const opening = countyV3OpeningOfDefinition(t.runtime.townDefinition)!;
      const connection = t.runtime.townDefinition.w2!.utilityNetwork.connections.find(
        (entry) => entry.mode === 'flat-rate' && entry.accountId.startsWith('ctv2-h'),
      )!;
      const member = opening.residents.find(
        (resident) => resident.householdId === connection.accountId,
      )!;
      const connected = t.feature(member.id, 'utility.connect', {
        connectionId: connection.connectionId,
      });
      expect(connected.ok, connected.error).toBe(true);
      expect(
        utilityNetworkLedgerOf(t.runtime.state.world)?.connections[connection.connectionId]
          ?.activeAt,
      ).toBe(0);
      const map = t.ok(member.id, 'district.map', { placeId: 'county-gate' });
      expect(map).toMatchObject({
        kind: 'read',
        data: { districtId: 'district-east-industrial-logistics' },
      });
      const homeDistrict = city.districts!.placeDistricts[member.residenceLocationId]!;
      const ration = t.ok(member.id, 'utility.ration', {
        districtId: homeDistrict,
        carrier: connection.carrier,
      });
      expect(ration).toMatchObject({ kind: 'read', data: { rule: 'proportional', unmet: 0 } });
      expect((ration as { data: { allocations: unknown[] } }).data.allocations.length).toBe(1);
    } finally {
      t.runtime.close();
    }
  }, 120_000);

  test('transit, carriage, migrants, subscriptions, diffusion and encounters commit, conserve and replay', () => {
    const t = town('w3-city-acts');
    const world = () => t.runtime.state.world;
    const opening = countyV3OpeningOfDefinition(t.runtime.townDefinition)!;
    const officials = opening.publicEmployers.find(
      (employer) => employer.id === 'public-office',
    )!.employeeIds;
    const official = officials[0]!;
    const vehicle = Object.values(t.city().carriage!.vehicles)[0]!;
    const carrier = vehicle.ownerId;
    const residents = t.manifest.residents.map((resident) => resident.id);
    const adults = residents
      .filter((id) => !officials.includes(id) && id !== carrier)
      .filter((id) => (world().agents[id]?.balance ?? 0) > 8_000)
      .sort((a, b) => a.localeCompare(b));
    const [shipper, shipper2, consignee, employer, landlord, publisher, subscriber, contractor] =
      adults as [string, string, string, string, string, string, string, string];
    expect(contractor).toBeDefined();
    try {
      // --- network expansion: the official commissions, the contractor agrees and builds ----------
      expect(
        t.feature(contractor, 'port.trade', { commodity: '钢材', direction: 'import', quantity: 2 })
          .ok,
      ).toBe(true);
      t.refused(
        shipper,
        'utility.expand',
        { districtId: 'district-west-residential', carrier: '电', contractorId: contractor },
        'utility:expand-not-authorized',
      );
      const steelBefore = stockOf(t.runtime.state, '钢材');
      const treasuryBefore = world().treasury ?? 0;
      t.both(official, contractor, 'utility.expand', {
        districtId: 'district-west-residential',
        carrier: '电',
        contractorId: contractor,
        commissionedBy: official,
      });
      expect(t.city().networks?.['district-west-residential/电']?.capacityPerDay).toBe(7_000);
      expect(stockOf(t.runtime.state, '钢材')).toBeCloseTo(steelBefore - 2, 6);
      expect(world().treasury).toBeCloseTo(treasuryBefore - 60_000, 6);

      // --- cross-district transit ------------------------------------------------------------------
      const rider = residents.find(
        (id) =>
          world().agents[id]?.locationId === 'county-school' &&
          (world().agents[id]?.balance ?? 0) > 10,
      )!;
      expect(rider).toBeDefined();
      t.refused(rider, 'transit-line.board', {}, 'transit:lineId');
      t.refused(
        shipper,
        'transit-line.set',
        { lineId: 'line-centre-west', farePerSegment: 3 },
        'transit:not-a-public-official',
      );
      t.refused(
        official,
        'transit-line.set',
        { lineId: 'line-centre-west', headwayMs: -5 },
        'transit:headwayMs',
      );
      const treasuryBeforeFare = world().treasury ?? 0;
      const booked = t.ok(rider, 'transit-line.board', { lineId: 'line-centre-west' });
      expect(booked).toMatchObject({ kind: 'commit', data: { fare: 1, departureAt: 20 * 60_000 } });
      expect(world().treasury).toBeCloseTo(treasuryBeforeFare + 1, 6);
      t.refused(
        rider,
        'transit-line.board',
        { lineId: 'line-centre-west' },
        'transit:ride-already-booked',
      );
      // The official publishes a new headway and fare; later bookings see them.
      t.ok(official, 'transit-line.set', {
        lineId: 'line-centre-west',
        headwayMs: 10 * 60_000,
        farePerSegment: 1.5,
      });
      expect(t.city().transit!.lines['line-centre-west']).toMatchObject({
        headwayMs: 600_000,
        farePerSegment: 1.5,
      });

      // --- private carriage with consolidation -----------------------------------------------------
      expect(
        t.feature(carrier, 'port.trade', { commodity: '柴油', direction: 'import', quantity: 5 })
          .ok,
      ).toBe(true);
      expect(
        t.feature(shipper, 'port.trade', { commodity: '大米', direction: 'import', quantity: 50 })
          .ok,
      ).toBe(true);
      expect(
        t.feature(shipper2, 'port.trade', { commodity: '面粉', direction: 'import', quantity: 30 })
          .ok,
      ).toBe(true);
      t.refused(
        shipper,
        'carriage.quote',
        {
          quoteId: 'trip-1',
          vehicleId: vehicle.vehicleId,
          fromDistrictId: 'district-east-industrial-logistics',
          toDistrictId: 'district-old-town-center',
          pricePerTrip: 300,
          capacityKg: 3_000,
          departAt: HOUR,
        },
        'carriage:vehicle-not-yours',
      );
      t.ok(carrier, 'carriage.quote', {
        quoteId: 'trip-1',
        vehicleId: vehicle.vehicleId,
        fromDistrictId: 'district-east-industrial-logistics',
        toDistrictId: 'district-old-town-center',
        pricePerTrip: 300,
        capacityKg: 3_000,
        departAt: HOUR,
      });
      const riceBefore = stockOf(t.runtime.state, '大米');
      const ownRice = world().agents[shipper]!.inventory['大米'] ?? 0;
      const agreed = t.both(shipper, carrier, 'carriage.agree', {
        quoteId: 'trip-1',
        shipperId: shipper,
        consigneeId: consignee,
        cargo: [{ commodity: '大米', quantity: 50 }],
      });
      expect(agreed).toMatchObject({ data: { weightKg: 50, price: 5 } });
      // Consolidation: a second shipper's goods ride the same trip and pay their own weight share.
      t.both(carrier, shipper2, 'carriage.agree', {
        quoteId: 'trip-1',
        shipperId: shipper2,
        consigneeId: consignee,
        cargo: [{ commodity: '面粉', quantity: 30 }],
      });
      // Goods in transit can be neither sold nor shipped twice.
      expect(world().agents[shipper]!.inventory['大米'] ?? 0).toBeCloseTo(ownRice - 50, 6);
      expect(
        t.feature(shipper, 'port.trade', { commodity: '大米', direction: 'export', quantity: 50 })
          .ok,
      ).toBe(false);
      t.ok(shipper, 'carriage.agree', {
        quoteId: 'trip-1',
        shipperId: shipper,
        consigneeId: consignee,
        cargo: [{ commodity: '大米', quantity: 50 }],
      });
      t.refused(
        carrier,
        'carriage.agree',
        {
          quoteId: 'trip-1',
          shipperId: shipper,
          consigneeId: consignee,
          cargo: [{ commodity: '大米', quantity: 50 }],
        },
        'carriage:cargo-not-held:大米',
      );
      t.refused(carrier, 'carriage.deliver', { quoteId: 'trip-1' }, 'carriage:trip-not-arrived');

      // --- migrant labour: the light session answers, the cap holds ---------------------------------
      const cohort = t.runtime.townDefinition.w3!.migrantLabor!;
      const [m1, m2, m3] = [1, 2, 3].map(
        (k) => `${cohort.cohortId}-${String(k).padStart(4, '0')}`,
      ) as [string, string, string];
      t.refused(shipper, 'migrant.consider', { decision: 'come' }, 'migrant:actor-not-a-candidate');
      t.refused(m1, 'migrant.consider', { decision: 'maybe' }, 'migrant:decision');
      const supplyBeforeArrival = world().moneySupply;
      t.ok(m1, 'migrant.consider', { decision: 'come' });
      t.ok(m2, 'migrant.consider', { decision: 'stay-away' });
      t.refused(m3, 'migrant.consider', { decision: 'come' }, 'migrant:daily-consideration-cap');
      // The boundary wallet stays outside circulation: an arrival moves no domestic money.
      expect(world().moneySupply).toBe(supplyBeforeArrival);
      const wallet = () => t.city().migrants![m1]!.walletBalance;
      const savings = wallet();
      expect(savings).toBeGreaterThan(0);
      t.both(employer, m1, 'migrant.hire', {
        visitorId: m1,
        employerId: employer,
        wagePerDay: 120,
      });
      const supplyBeforeWage = world().moneySupply;
      t.ok(employer, 'migrant.pay', { visitorId: m1, days: 1 });
      expect(world().moneySupply).toBeCloseTo(supplyBeforeWage - 120, 6);
      expect(wallet()).toBeCloseTo(savings + 120, 6);
      t.refused(shipper, 'migrant.pay', { visitorId: m1, days: 1 }, 'migrant:not-your-employee');
      const supplyBeforeRent = world().moneySupply;
      t.both(m1, landlord, 'migrant.rent', {
        visitorId: m1,
        landlordId: landlord,
        placeId: 'county-home-6',
        monthlyRent: 400,
        floorAreaM2: 30,
      });
      expect(world().moneySupply).toBeCloseTo(supplyBeforeRent + 400, 6);
      const supplyBeforeRemit = world().moneySupply;
      t.ok(m1, 'migrant.remit', { amount: 50 });
      expect(world().moneySupply).toBe(supplyBeforeRemit);
      expect(wallet()).toBeCloseTo(savings + 120 - 400 - 50, 6);
      // The canonical rule needs a year in town: the claim is refused by name and commits nothing.
      t.refused(
        m1,
        'naturalization.claim',
        {},
        'naturalization:conditions-not-met:resident-days,employed-days',
      );
      t.refused(
        m1,
        'naturalization.claim',
        { attestationId: 'a1' },
        'naturalization:private-proof-not-accepted:attestationId',
      );
      t.refused(m2, 'naturalization.claim', {}, 'naturalization:not-an-in-town-nonresident');
      // A non-resident does not count: the population is still the founded residents.
      expect(Object.keys(world().agents)).not.toContain(m1);

      // --- subscriptions: the fourth visibility -----------------------------------------------------
      t.ok(publisher, 'subscription.post', { body: '本周菜价与招工信息（订户版）' });
      t.refused(
        subscriber,
        'subscription.read',
        { publisherId: publisher },
        'subscription:not-subscribed',
      );
      t.both(subscriber, publisher, 'subscription.open', {
        publisherId: publisher,
        subscriberId: subscriber,
        feePerPeriod: 6,
        periodMs: DAY,
        periods: 1,
      });
      const readable = t.ok(subscriber, 'subscription.read', { publisherId: publisher });
      expect((readable as { data: { posts: unknown[] } }).data.posts).toHaveLength(1);
      t.refused(
        shipper,
        'subscription.read',
        { publisherId: publisher },
        'subscription:not-subscribed',
      );

      // --- time passes: departures, delivery, diffusion, encounters --------------------------------
      t.advance(30 * 60_000);
      const departed =
        t.city().transit!.rides[`${(booked as { data: { rideId: string } }).data.rideId}`];
      expect(departed?.status).toBe('departed');
      // The ride is a real journey: the rider is on the bus, then arrives at the centre stop.
      expect(world().transitByAgent?.[rider]?.toLocationId).toBe('county-market');
      t.advance(10 * 60_000);
      expect(world().agents[rider]!.locationId).toBe('county-market');
      t.advance(3 * HOUR - 40 * 60_000);
      const delivered = t.ok(carrier, 'carriage.deliver', { quoteId: 'trip-1' });
      expect(delivered).toMatchObject({
        data: { deliveries: 2, fuel: { commodity: '柴油', quantity: 0.216 } },
      });
      expect(world().agents[consignee]!.inventory['大米']).toBeGreaterThanOrEqual(50);
      expect(world().agents[consignee]!.inventory['面粉']).toBeGreaterThanOrEqual(30);
      // Goods only changed holder; the fuel burned left the carrier's stock.
      expect(stockOf(t.runtime.state, '大米')).toBeCloseTo(riceBefore, 6);
      expect(world().agents[carrier]!.inventory['柴油']).toBeCloseTo(5 - 0.216, 6);
      t.advance(DAY);
      t.refused(
        subscriber,
        'subscription.read',
        { publisherId: publisher },
        'subscription:expired',
      );
      const diffusion = t.city().diffusion!;
      expect(diffusion.settledThrough).toBeGreaterThanOrEqual(DAY);
      const totals = diffusionTotals(diffusion);
      expect(totals.readings).toBeLessThanOrEqual(totals.sources);
      expect(totals.sources).toBeGreaterThan(0);
      const read = t.ok(shipper, 'diffusion.read', {});
      expect(
        (read as { data: { totals: { readings: number; sources: number } } }).data.totals.readings,
      ).toBeLessThanOrEqual(totals.sources / FIELD_DIFFUSION_SCALE);

      // W3.F: every operation, called with the town's real ids and wrong values, refuses by name.
      {
        const state = t.runtime.state;
        const before = digest(state.world);
        const c = t.city();
        const ids = [
          ...Object.keys(c.migrants ?? {}),
          ...Object.keys(c.carriage?.quotes ?? {}),
          ...Object.keys(c.carriage?.vehicles ?? {}),
          ...Object.keys(c.transit?.lines ?? {}),
          ...(c.districts?.districtIds ?? []),
          shipper,
          consignee,
          carrier,
          employer,
          landlord,
          'county-home-6',
          '大米',
        ];
        const swept = sweepW3Operations({
          operations: W3_FEATURE_OPERATIONS.filter((entry) =>
            W3_CITY_OPERATION_NAMES.includes(entry.name),
          ),
          actors: [shipper, carrier, employer, m1],
          ids,
          call: (actorId, operation, payload) =>
            runW3CityFeatureOperation(operation, {
              state,
              manifest: t.runtime.manifest,
              definition: t.runtime.townDefinition,
              actorId,
              requestId: `sweep-${operation}`,
              payload,
            }),
        });
        expect(swept.throws).toEqual([]);
        expect(digest(state.world)).toBe(before);
      }
      const live = digest(t.runtime.state);
      t.runtime.close();
      // Replay from genesis rebuilds exactly the live state.
      expect(verifyOpenSocietyJournal(t.root).stateDigest).toBe(live);
      const events = committedEvents(t.root);
      // W3.F: every record a W3 validator accepts here survives a one-field corruption sweep.
      const sweep = sweepW3RecordValidators(events.map((event) => event.payload));
      expect(sweep.crashes).toEqual([]);
      const translators = sweepW3Translators(events, translateW3Fact);
      expect(translators.throws).toEqual([]);
      expect(translators.types).toBeGreaterThanOrEqual(8);
      expect(sweep.matched.length).toBeGreaterThanOrEqual(3);
      // Encounters are real facts from the bounded look at shared places.
      const encounters = events.filter((event) => event.type === 'EncounterRecorded');
      expect(encounters.length).toBeGreaterThan(0);
      const perPairDay = new Set(
        encounters.map((event) => {
          const p = event.payload as {
            residentId: string;
            otherId: string;
            placeId: string;
            at: number;
          };
          return `${p.residentId}/${p.otherId}/${p.placeId}/${Math.floor(p.at / DAY)}`;
        }),
      );
      expect(perPairDay.size).toBe(encounters.length);
      // The cadences only enumerate boundaries: none of their facts moves money.
      for (const event of events)
        if (
          [
            'TransitDeparted',
            'FieldDiffused',
            'DistrictSeriesPublished',
            'EncounterRecorded',
          ].includes(event.type)
        )
          expect(transactionsOf(event.payload), event.type).toEqual([]);
      const { stream, types } = cityFacts(events);
      expect(stream.untranslated.total).toBe(0);
      for (const type of [
        'UtilityNetworkExpanded',
        'TransitRideBooked',
        'TransitLineOpened',
        'TransitDeparted',
        'FieldDiffused',
        'CarrierQuotePosted',
        'CarriageAgreed',
        'CarriageDelivered',
        'MigrantConsidered',
        'MigrantAccessGranted',
        'MigrantEmployed',
        'MigrantWagePaid',
        'MigrantHoused',
        'MigrantRemitted',
        'SubscriptionOpened',
        'SubscriberPostPublished',
      ])
        expect(types, type).toContain(type);
      // The subscriber-only body never reaches the read side.
      expect(JSON.stringify(stream.facts)).not.toContain('订户版');
    } finally {
      t.runtime.close();
    }
  }, 300_000);

  test('short-clock variant: a migrant who meets the rule is registered; monthly series publish with zero error', () => {
    // Same code, different data: naturalization after 2 days in town and 1 employed day, and a
    // one-day statistics period without lag, so the live cadence publishes within the test.
    const t = town('w3-city-variant', (definition) => ({
      ...definition,
      w2b: {
        ...definition.w2b!,
        statistics: { ...definition.w2b!.statistics!, periodDays: 1, lagDays: 0 },
      },
      w3: {
        ...definition.w3!,
        naturalization: {
          ...definition.w3!.naturalization!,
          minimumResidentDays: 2,
          minimumEmployedDays: 1,
        },
      },
    }));
    const world = () => t.runtime.state.world;
    const residents = t.manifest.residents.map((resident) => resident.id);
    const rich = residents
      .filter((id) => (world().agents[id]?.balance ?? 0) > 8_000)
      .sort((a, b) => a.localeCompare(b));
    const [employer, landlord] = rich as [string, string];
    const cohort = t.runtime.townDefinition.w3!.migrantLabor!;
    const m1 = `${cohort.cohortId}-0001`;
    try {
      t.ok(m1, 'migrant.consider', { decision: 'come' });
      t.both(employer, m1, 'migrant.hire', {
        visitorId: m1,
        employerId: employer,
        wagePerDay: 150,
      });
      t.both(landlord, m1, 'migrant.rent', {
        visitorId: m1,
        landlordId: landlord,
        placeId: 'county-home-6',
        monthlyRent: 420,
        floorAreaM2: 30,
      });
      t.ok(employer, 'migrant.pay', { visitorId: m1, days: 1 });
      t.advance(DAY);
      t.refused(m1, 'naturalization.claim', {}, 'naturalization:conditions-not-met:resident-days');
      t.advance(DAY + HOUR);
      const supplyBefore = world().moneySupply;
      const walletBefore = t.city().migrants![m1]!.walletBalance;
      const claimed = t.ok(m1, 'naturalization.claim', {});
      expect(claimed).toMatchObject({ data: { residentId: m1 } });
      // The boundary wallet became a domestic account: a capital transfer in, by exactly its balance.
      expect(world().agents[m1]!.balance).toBeCloseTo(walletBefore, 6);
      expect(world().moneySupply).toBeCloseTo(supplyBefore + walletBefore, 6);
      expect(world().agents[m1]!.residenceLocationId).toBe('county-home-6');
      expect(t.city().migrants![m1]!.walletBalance).toBeCloseTo(0, 6);
      t.refused(m1, 'naturalization.claim', {}, 'naturalization:not-an-in-town-nonresident');
      // The town keeps running with its new resident.
      t.advance(DAY);
      const ledger = readCityLedgerFamily(t.runtime.state.w3?.families.cityLedger);
      const releases = Object.values(ledger.book.releases);
      expect(releases.length).toBeGreaterThanOrEqual(2);
      // The five-sector two-book identity holds: every statement's rows sum to zero.
      for (const release of releases)
        for (const statement of ['real', 'financial'] as const) {
          const total = release.rows
            .filter((row) => row.statement === statement)
            .reduce((sum, row) => sum + row.netLending, 0);
          expect(Math.abs(total)).toBeLessThan(1e-6);
        }
      const live = digest(t.runtime.state);
      t.runtime.close();
      expect(verifyOpenSocietyJournal(t.root).stateDigest).toBe(live);
      const events = committedEvents(t.root);
      const series = events.filter((event) => event.type === 'DistrictSeriesPublished');
      expect(series.length).toBeGreaterThanOrEqual(2);
      const frames = series.flatMap((event) =>
        event.type === 'DistrictSeriesPublished' ? event.payload.publication.frames : [],
      );
      expect(new Set(frames.map((frame) => frame.districtId)).size).toBe(3);
      // k suppression: every cell below k carries no value.
      for (const frame of frames)
        if (frame.sampleSize < 3) expect(frame).toMatchObject({ suppressed: true, value: 0 });
      expect(
        frames.some((frame) => frame.seriesId === 'district-rent-median' && !frame.suppressed),
      ).toBe(true);
      expect(events.some((event) => event.type === 'StatisticsPublished')).toBe(true);
      const { types } = cityFacts(events);
      expect(types).toContain('NaturalizationRegistered');
      expect(types).toContain('DistrictSeriesPublished');
    } finally {
      t.runtime.close();
    }
  }, 300_000);

  test('removal drill: a v3 definition without the city clauses selects no city key, founds no city state and refuses every act', () => {
    const canonical = createTownManifest({
      profile: 'county-v3',
      count: 150,
      seed: 'w3-city-removed',
    });
    const definition = canonical.townDefinition!;
    const {
      districts: _d,
      transit: _t,
      diffusion: _f,
      carriage: _c,
      migrantLabor: _m,
      naturalization: _n,
      subscriptions: _s,
      ...rest
    } = definition.w3!;
    void [_d, _t, _f, _c, _m, _n, _s];
    const removed: TownDefinition = { ...definition, w3: rest };
    expect(() => assertTownDefinition(removed)).not.toThrow();
    const enabled = enabledW3FeaturesOfDefinition(removed);
    for (const key of CITY_KEYS) expect(enabled).not.toContain(key);
    // Blocks Ⅰ and Ⅱ keep their keys: the city keys pull out without touching them.
    expect(enabled).toContain('insolvency-procedure-v1');
    expect(enabled).toContain('mortgage-v1');
    expect(w3CityFoundingInput(removed, enabled)).toBeUndefined();
    const opening = initialOpenSocietyState(canonical).world;
    const bare = { ...opening } as Record<string, unknown>;
    delete bare['w3City'];
    const bareWorld = bare as unknown as typeof opening;
    expect(foundW3CityWorldSlices(bareWorld, removed, enabled)).toBe(bareWorld);
    const manifest = { ...canonical, enabledW3Features: enabled };
    for (const operation of W3_CITY_OPERATION_NAMES)
      expect(
        runW3CityFeatureOperation(operation, {
          state: initialOpenSocietyState(canonical),
          manifest,
          definition: removed,
          actorId: canonical.residents[0]!.id,
          requestId: `drill-${operation}`,
          payload: {},
        }),
      ).toEqual({ kind: 'refused', reason: 'feature-not-enabled' });
    expect(
      advanceW3CityCadences({
        state: { ...initialOpenSocietyState(canonical), world: bareWorld },
        manifest,
        requestId: 'drill-cadence',
        from: 0,
        now: 2 * DAY,
        definition: removed,
      }),
    ).toBeUndefined();
  }, 120_000);

  test('diffusion: one whole-day settlement equals segment settlements on the founded town; DF1 gates founding', () => {
    const manifest = createTownManifest({ profile: 'county-v3', count: 150, seed: 'w3-city-df' });
    const definition = manifest.townDefinition!;
    const terms = definition.w3!.diffusion!;
    const start = initialOpenSocietyState(manifest).world;
    const whole = planFieldDiffusion({ projection: start, terms, to: 2 * DAY, dayMs: DAY })!;
    let projection = start;
    for (const to of [HOUR, 7 * HOUR, DAY, DAY + 5 * HOUR, 2 * DAY]) {
      const step = planFieldDiffusion({ projection, terms, to, dayMs: DAY });
      if (step === undefined) continue;
      const city = readW3CityProjection(projection)!;
      projection = writeW3CityProjection(projection, {
        ...city,
        diffusion: {
          readings: step.readings!,
          daySources: step.daySources!,
          settledThrough: step.settledThrough!,
        },
      });
    }
    const segmented = readW3CityProjection(projection)!.diffusion!;
    expect(JSON.stringify(segmented)).toBe(
      JSON.stringify({
        readings: whole.readings,
        daySources: whole.daySources,
        settledThrough: whole.settledThrough,
      }),
    );
    const totals = diffusionTotals(segmented);
    expect(totals.readings).toBeLessThanOrEqual(totals.sources);
    expect(() => assertTownDefinition(COUNTY_TOWN_2024_V3_DEFINITION)).not.toThrow();
    const unstable: TownDefinition = {
      ...definition,
      w3: {
        ...definition.w3!,
        diffusion: {
          ...terms,
          edges: [
            ...terms.edges,
            {
              fromLocationId: 'area-old-town-center',
              toLocationId: 'county-brickworks',
              coefficient: 0.7,
              distanceM: 1_900,
            },
          ],
        },
      },
    };
    expect(() => assertTownDefinition(unstable)).toThrow('df1:area-old-town-center');
  }, 120_000);
});
