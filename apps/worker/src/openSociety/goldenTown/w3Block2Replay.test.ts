/**
 * The W3 block Ⅱ golden-town v4 replay: a scripted end-to-end run of the six block Ⅱ keys and the
 * three absorbed base debts on the 24-person v4 fixture with the real `county-town-2024-v3`
 * definition, driven through the block's own `feature.invoke` operations (consent gates included)
 * and its live cadences, then a fresh replay of every committed fact to a byte-identical digest.
 *
 * Covered: T11/T12 founding audit positive and negative; a cross-family composite registration, a
 * duplicate refusal and a T11 re-check refusal (a fact, no fee); a patent, a per-unit licence paid
 * with each run, an unlicensed run (committed, not blocked), a suit and a judge's award, expiry to
 * the public domain by cadence; a format, a franchise with a fee and a royalty on committed takings,
 * the sign coming down by cadence; a permit applied for, refused by name and granted, a
 * construction booked and completed with every unit of material accounted for; the three land
 * grant methods paying into the land fund; an atomic sale; a mortgage with a cadence instalment, a
 * default, an enforcement and a judicial-auction sale whose surplus goes to the owner; hazard and
 * mastery cadences equal in one advance and in segments; malformed and unauthorised calls refused
 * by name with nothing committed; the key-off teardown drill.
 *
 * Evidence grade: **scripted fixture**. It proves the decisions, handlers, appliers, operations and
 * cadences compose and replay deterministically on this fixture; it is not a live run and not a
 * scale claim.
 */
import { translateW3Fact } from '../observation/facts/w3';
import { describe, expect, test } from 'vitest';
import { COUNTY_TOWN_2024_V3_DEFINITION } from '@aivilization/content/countyTown2024V3';
import { GEN2_CLAUSES } from '@aivilization/content/countyTown2024G2';
import { canonicalJsonDigest, createEventEnvelope, asAgentId } from '@aivilization/sim-core';
import {
  artifactContentHash,
  artifactIdFor,
  type ArtifactSpec,
  type InventionRecord,
} from '@aivilization/knowledge';
import { constructionLedgerConserves } from '@aivilization/materials';
import { createPremisesPolicy, emptyPremisesState } from '@aivilization/premises';
import { hedonicPointValue } from '@aivilization/economy';
import { moneyHeldWithCustody, custodyMoneyReadings } from '@aivilization/economy';
import {
  applyWorldEvent,
  auditCompositeFounding,
  createW3CompositeExecutabilityPort,
  createW3LandFundPort,
  createW3PropertyPort,
  createWorldProjection,
  readW3PropertyProjection,
  readW3InstitutionState,
  w3PropertyHeldMoney,
  type TownDefinition,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import type { FeatureOperationOutcome } from '../featureOperations';
import { matchingAcceptance } from '../agreements/agreedActHarness';
import { applyAgreementEvents, EMPTY_AGREEMENTS_STATE } from '@aivilization/agreements';
import { advanceW3Cadences } from '../w3Cadences';
import { compositeContextOf } from '../property/context';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import {
  runW3PropertyFeatureOperation,
  W3_PROPERTY_OPERATION_NAMES,
} from '../w3PropertyOperations';
import { w3CountyFixture } from './w3CountyFixture';
import { sweepW3RecordValidators, sweepW3Translators } from './w3ContractSweep';

const DAY = 86_400_000;
const HOUR = 3_600_000;
// gen2: two-party acts are agreements, so the harness reads the agreements clause of generation 2.
const definition: TownDefinition = {
  ...COUNTY_TOWN_2024_V3_DEFINITION,
  gen2: { version: 'gen2-v1', agreements: GEN2_CLAUSES.agreements! },
};
const w2 = definition.w2!;
const w3 = definition.w3!;

const BLOCK_II_KEYS = [
  'live-cadences-v1',
  // property-transfer-v1 depends on court-custody-v1: since W3.F a mortgage auction is block Ⅰ's
  // real ladder with its own custody account.
  'court-custody-v1',
  'composite-invention-v1',
  'patents-v1',
  'franchise-v1',
  'development-permit-v1',
  'property-transfer-v1',
  'mortgage-v1',
] as const;

const lawOutput = (lawId: string) => {
  const law = w2.combinationLaws.find((entry) => entry.lawId === lawId);
  if (law === undefined) throw new Error(`fixture-law-missing:${lawId}`);
  return law.outputCommodity;
};
const pointValue = (commodity: string) => {
  const point = w2.attributeSpace.points.find((entry) => entry.commodity === commodity);
  if (point === undefined) throw new Error(`fixture-point-missing:${commodity}`);
  return hedonicPointValue(w2.hedonicPricing, point);
};

// Definition data the script reads instead of naming goods.
const NOODLES = lawOutput('make-noodles');
const BRICKS = lawOutput('fire-bricks');
const SPEC = w2.builtStock.specs.find((spec) => spec.specId === 'old-brick')!;

function manifestWith(keys: readonly string[]): OpenSocietyManifest {
  return {
    simulationId: 'w3-block-2',
    seed: 'county-2024-v3-seed-1',
    enabledW3Features: keys,
    enabledW2bFeatures: ['hazard-physics-v1', 'craft-mastery-v1'],
    townDefinition: definition,
  } as unknown as OpenSocietyManifest;
}

function premisesPolicy() {
  return createPremisesPolicy({
    maxSites: 64,
    maxProjects: 256,
    maxProjectsPerController: 16,
    maxFloorArea: 2_000,
    maxWorkers: 30,
    maxReservations: 20,
    maxShiftMs: 8 * HOUR,
    settlementIntervalMs: HOUR,
    areaPerOccupant: 4,
    maxStoragePerArea: 100,
    baseMaterialsPerArea: { 'material-a': 1 },
    fixtureMaterials: {
      workstations: { 'material-a': 1 },
      careStations: { 'material-a': 1 },
      teachingStations: { 'material-a': 1 },
      storageUnits: { 'material-a': 1 },
    },
    workMsPerArea: HOUR,
    fixtureWorkMs: {
      workstations: HOUR,
      careStations: HOUR,
      teachingStations: HOUR,
      storageUnits: 100,
    },
    energyPerWorkHour: 10,
    satietyPerWorkHour: 5,
    maintenanceFraction: 0.25,
    refitFraction: 0.1,
    demolitionWorkFraction: 0.5,
    salvageFraction: 0.5,
    wearIntervalMs: DAY,
    wearPerInterval: 1,
  });
}

const people = w3CountyFixture().people.map((person) => person.id);
const P = (index: number) => people[index]!;
const MAYOR = P(20);
const JUDGE = P(21);

/** The opening: the 24 fixture residents, a town premises aggregate (no built stock yet). */
function baseWorld(): WorldProjection {
  const balances: Record<number, number> = {
    0: 50_000, // auction buyer of the east lot
    1: 60_000, // listed centre lot, builder
    2: 33_000, // negotiated west lot, later seller
    3: 36_000, // buyer of the west lot, mortgage borrower
    4: 60_000, // mortgage lender
    5: 40_000, // auction buyer
    6: 2_000, // composite inventor and patent holder
    7: 1_000, // licensee
    8: 500, // unlicensed producer
    9: 500, // format owner, franchisor
    10: 3_000, // franchisee
    12: 500, // venue customer
  };
  const inventories: Record<number, Record<string, number>> = {
    1: Object.fromEntries(
      Object.entries(SPEC.materialCosts).map(([good, perSqm]) => [good, perSqm * 120]),
    ),
    7: { [NOODLES]: 10, [BRICKS]: 10 },
    8: { [NOODLES]: 4, [BRICKS]: 4 },
  };
  const world = createWorldProjection({
    agents: people.map((id, index) => ({
      agentId: asAgentId(id),
      physiology: { energy: 100, satiety: 100, health: 100 },
      educationScore: 0,
      balance: balances[index] ?? 0,
      residentialTier: 1,
      job: null,
      inventory: inventories[index] ?? {},
    })),
    clock: { now: 0, tickDurationMs: HOUR },
    // Reference prices above each good's hedonic value (the definition's T1 shape).
    marketPools: [NOODLES, BRICKS].map((commodity) => ({
      commodity,
      commodityReserve: 1_000,
      currencyReserve: Math.round(pointValue(commodity) * 1.5 * 1_000),
    })),
  });
  const premises = emptyPremisesState(premisesPolicy(), {
    version: 'public-construction-use-v1',
    revision: 1,
    mode: 'open-with-funded-project',
    maxActiveProjectsPerController: 5,
    provenance: 'w3-block-2-golden',
  });
  // The four opening offices, as the founding seats them; only the holder ids are read here.
  const publicGovernance = {
    authority: {
      offices: {
        seats: {
          mayor: { officeId: 'mayor', holder: { residentId: MAYOR } },
          judge: { officeId: 'judge', holder: { residentId: JUDGE } },
        },
      },
    },
  };
  return { ...world, premises, publicGovernance } as unknown as WorldProjection;
}

type Run = {
  state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly events: WorldEvent[];
  n: number;
};

function openRun(keys: readonly string[] = BLOCK_II_KEYS): Run {
  return {
    state: { world: baseWorld(), worldSequence: 0, revision: 0 } as unknown as OpenSocietyState,
    manifest: manifestWith(keys),
    events: [],
    n: 0,
  };
}

function applyEvents(run: Run, events: readonly WorldEvent[]): void {
  let world = run.state.world;
  for (const event of events) {
    world = applyWorldEvent(world, event);
    run.events.push(event);
  }
  run.state = { ...run.state, world, worldSequence: run.state.worldSequence + events.length };
}

/** A W2b fact the opening already holds (a registered recipe variant, a mastery reading, a venue). */
function seed(run: Run, type: string, payload: unknown): void {
  applyEvents(run, [
    createEventEnvelope({
      id: `seed-${run.state.worldSequence + 1}`,
      simulationId: 'w3-block-2',
      type,
      occurredAt: run.state.world.clock.now,
      sequence: run.state.worldSequence + 1,
      payload,
    }) as unknown as WorldEvent,
  ]);
}

function invoke(
  run: Run,
  actorId: string,
  operation: string,
  payload: Record<string, unknown>,
): FeatureOperationOutcome {
  // gen2: a two-party act's first call proposes an agreement; the counterparty's matching call
  // is its acceptance (the act then runs as the proposer, through the runtime's act port).
  const requestId = `req-${++run.n}`;
  if (run.state.agreements === undefined)
    run.state = { ...run.state, agreements: EMPTY_AGREEMENTS_STATE };
  const context = {
    state: run.state,
    manifest: run.manifest,
    definition,
    actorId,
    requestId,
    payload,
  };
  const outcome =
    matchingAcceptance({ ...context, operation }) ??
    runW3PropertyFeatureOperation(operation, context);
  if (outcome === undefined) throw new Error(`not-a-block-ii-operation:${operation}`);
  if (outcome.kind !== 'commit') return outcome;
  const agreed = outcome.effects.agreementEvents ?? [];
  if (agreed.length > 0)
    run.state = { ...run.state, agreements: applyAgreementEvents(run.state.agreements!, agreed) };
  applyEvents(run, outcome.effects.worldEvents ?? []);
  return outcome;
}

const ok = (outcome: FeatureOperationOutcome): Record<string, unknown> => {
  if (outcome.kind === 'refused') throw new Error(`unexpected refusal: ${outcome.reason}`);
  return (outcome.data ?? {}) as Record<string, unknown>;
};

/** Advance the clock to `to`, running the block Ⅱ cadences over the elapsed window. */
function advance(run: Run, to: number): readonly WorldEvent[] {
  const from = run.state.world.clock.now;
  // Every W3 cadence (block Ⅰ's auction ladder included), relayed in the merged order.
  const result = advanceW3Cadences({
    state: run.state,
    manifest: run.manifest,
    requestId: `advance-${to}`,
    from,
    now: to,
  });
  const events = result?.worldEvents ?? [];
  applyEvents(run, events);
  run.state = {
    ...run.state,
    world: { ...run.state.world, clock: { ...run.state.world.clock, now: to } },
  };
  return events;
}

/** Every unit of money the script can see: balances, treasury, enterprises and the land fund. */
function heldMoney(world: WorldProjection): number {
  const agents = Object.values(world.agents).reduce((sum, agent) => sum + agent.balance, 0);
  const enterprises = Object.values(world.enterprises).reduce((sum, e) => sum + e.balance, 0);
  return (
    Math.round(
      (agents +
        enterprises +
        (world.treasury ?? 0) +
        w3PropertyHeldMoney(world) +
        moneyHeldWithCustody({
          domesticHeld: 0,
          custody: custodyMoneyReadings(
            Object.fromEntries(
              Object.entries(readW3InstitutionState(world)?.custody ?? {}).map(([id, r]) => [
                id,
                r.balance,
              ]),
            ),
          ),
        })) *
        100,
    ) / 100
  );
}

function variantRecord(
  registrantId: string,
  rootId: string,
  lawId: string,
  at: number,
): InventionRecord {
  const spec: ArtifactSpec = {
    version: 'invention-registry-v1',
    parentArtifactId: rootId,
    lawId,
    technique: { technique: 0.5 },
    substitutions: [],
  };
  const contentHash = artifactContentHash(spec);
  return {
    version: 'invention-registry-v1',
    artifactId: artifactIdFor(spec),
    contentHash,
    kind: 'recipe-variant',
    spec,
    registrantId,
    trialFactId: `trial-${lawId}`,
    secrecy: 'public',
    registeredAt: at,
    publishedHash: contentHash,
  };
}

type Script = { readonly run: Run; readonly checkpoints: Readonly<Record<string, unknown>> };

function runScript(): Script {
  const run = openRun();
  const checkpoints: Record<string, unknown> = {};
  const money0 = heldMoney(run.state.world);

  // --- opening W2b facts: three recipe variants from three families, a mastery reading, a venue
  const noodles = variantRecord(P(6), 'recipe:noodles', 'make-noodles', 0);
  const bricks = variantRecord(P(6), 'recipe:bricks', 'fire-bricks', 0);
  const flour = variantRecord(P(6), 'recipe:flour', 'mill-flour', 0);
  for (const record of [noodles, bricks, flour]) seed(run, 'InventionRegistered', { record });
  seed(run, 'MasteryTierAdvanced', {
    residentId: P(11),
    occupation: 'occupation-a',
    fromTier: 'general',
    toTier: 'skilled',
    mastery: 0.7,
    floor: 0.55,
    at: 0,
  });
  seed(run, 'CustomVenueOpened', {
    venue: {
      version: 'custom-venue-v1',
      venueId: 'venue-p10',
      ownerId: P(10),
      premisesId: 'premises-p10',
      serviceLabel: 'tea room',
      unitPrice: 20,
      capacity: 4,
      openedAt: 0,
      active: true,
    },
    payee: { kind: 'agent', id: P(10) },
  });

  // --- land grants: auction (east), listed floor (centre), negotiated lease (west) -------------
  run.state = {
    ...run.state,
    world: { ...run.state.world, clock: { ...run.state.world.clock, now: 15 * DAY } },
  };
  expect(
    invoke(run, P(0), 'land.grant', { parcelId: 'parcel-grant-east-1', offer: 40_000 }),
  ).toMatchObject({
    kind: 'refused',
    reason: 'land-grant:below-ask:48600',
  });
  const east = ok(
    invoke(run, P(0), 'land.grant', { parcelId: 'parcel-grant-east-1', offer: 50_000 }),
  );
  expect(east).toMatchObject({ method: 'judicial-auction', price: 48_600 });
  expect(
    invoke(run, P(1), 'land.grant', { parcelId: 'parcel-grant-centre-1', offer: 40_000 }),
  ).toMatchObject({
    reason: 'land-grant:below-floor',
  });
  ok(invoke(run, P(1), 'land.grant', { parcelId: 'parcel-grant-centre-1', offer: 45_000 }));
  expect(
    invoke(run, P(2), 'land.grant', { parcelId: 'parcel-grant-west-1', offer: 32_000 }),
  ).toMatchObject({
    kind: 'commit',
    data: { status: 'proposed' },
  });
  ok(
    invoke(run, MAYOR, 'land.grant', {
      parcelId: 'parcel-grant-west-1',
      offer: 32_000,
      granteeId: P(2),
    }),
  );
  checkpoints['landFund'] = readW3PropertyProjection(run.state.world)?.landFunds?.['land-fund'];
  expect(checkpoints['landFund']).toBe(48_600 + 45_000 + 32_000);
  // The real land-fund binding reads the same committed balance, a dedicated public account.
  const fundPort = createW3LandFundPort(run.state.world, w3.landGrant!);
  expect(fundPort.balanceOf()).toBe(48_600 + 45_000 + 32_000);
  expect([fundPort.accountId(), fundPort.isDedicated()]).toEqual([
    'public-service:land-fund',
    true,
  ]);
  expect(heldMoney(run.state.world)).toBe(money0);

  // --- permit → construction → completion on the centre lot -----------------------------------
  const permitBase = { parcelId: 'parcel-grant-centre-1', floorAreaSqm: 120, heightM: 7 };
  expect(invoke(run, P(1), 'permit.apply', { ...permitBase, use: 'industrial' })).toMatchObject({
    reason: 'permit:industrial-outside-industrial-district',
  });
  expect(invoke(run, P(2), 'permit.apply', permitBase)).toMatchObject({
    reason: 'permit:applicant-not-holder',
  });
  const permit = ok(
    invoke(run, P(1), 'permit.apply', {
      ...permitBase,
      use: 'commercial',
      permitId: 'permit-centre',
    }),
  );
  expect(permit).toMatchObject({ status: 'applied' });
  expect(
    invoke(run, P(3), 'permit.decide', { permitId: 'permit-centre', decision: 'grant' }),
  ).toMatchObject({
    reason: 'permit:authority-not-competent',
  });
  const floors = [
    { level: 0, areaM2: 60, use: 'commercial' },
    { level: 1, areaM2: 60, use: 'residential' },
  ];
  const startPayload = {
    parcelId: 'parcel-grant-centre-1',
    specId: 'old-brick',
    floors,
    durationDays: 30,
  };
  expect(invoke(run, P(1), 'build.start', startPayload)).toMatchObject({
    reason: 'construction:permit-required',
  });
  ok(invoke(run, MAYOR, 'permit.decide', { permitId: 'permit-centre', decision: 'grant' }));
  const inventoryBefore = { ...run.state.world.agents[P(1)]!.inventory };
  const started = ok(
    invoke(run, P(1), 'build.start', {
      ...startPayload,
      permitId: 'permit-centre',
      processId: 'build-centre',
    }),
  );
  expect(invoke(run, P(1), 'build.complete', { processId: 'build-centre' })).toMatchObject({
    reason: 'construction:work-incomplete',
  });
  advance(run, 46 * DAY);
  const completed = ok(invoke(run, P(1), 'build.complete', { processId: 'build-centre' }));
  const materials = started['materials'] as Record<string, number>;
  const built = completed['built'] as Record<string, number>;
  const waste = completed['waste'] as Record<string, number>;
  for (const [good, quantity] of Object.entries(materials)) {
    expect(
      inventoryBefore[good]! - (run.state.world.agents[P(1)]!.inventory[good] ?? 0),
    ).toBeCloseTo(quantity, 9);
    expect(built[good]! + waste[good]!).toBeCloseTo(quantity, 9);
  }
  const ledger = readW3PropertyProjection(run.state.world)!.construction!.completed[
    'build-centre'
  ]!;
  expect(constructionLedgerConserves(ledger)).toBe(true);
  const buildingIds = Object.keys(run.state.world.premises?.builtStock?.buildings ?? {});
  expect(buildingIds).toHaveLength(1);
  checkpoints['building'] = completed['propertyId'];
  expect(
    invoke(run, P(1), 'build.start', { ...startPayload, permitId: 'permit-centre' }),
  ).toMatchObject({
    kind: 'refused',
  });

  // --- atomic sale of the west use right, then a mortgage, a default and an auction ------------
  const west = 'property:use-right:parcel-grant-west-1';
  invoke(run, P(2), 'property.sell', { propertyId: west, counterpartyId: P(3), price: 35_000 });
  const sale = ok(
    invoke(run, P(3), 'property.sell', { propertyId: west, counterpartyId: P(2), price: 35_000 }),
  );
  expect(sale).toMatchObject({ price: 35_000, fee: 700 });
  expect(run.state.world.agents[P(2)]!.balance).toBe(1_000 + 34_300);
  invoke(run, P(4), 'mortgage.issue', {
    propertyId: west,
    counterpartyId: P(3),
    principal: 30_000,
    annualRateBps: 1_200,
    installmentCount: 12,
    termMonths: 12,
  });
  const mortgage = ok(
    invoke(run, P(3), 'mortgage.issue', {
      propertyId: west,
      counterpartyId: P(4),
      principal: 30_000,
      annualRateBps: 1_200,
      installmentCount: 12,
      termMonths: 12,
    }),
  );
  const mortgageId = mortgage['mortgageId'] as string;
  const propertyPort = createW3PropertyPort(run.state.world);
  expect([propertyPort.holderOf(west), propertyPort.isTransferable(west)]).toEqual([P(3), false]);
  expect(
    invoke(run, P(3), 'property.sell', { propertyId: west, counterpartyId: P(5), price: 1 }),
  ).toMatchObject({
    reason: 'property:lien-blocks-transfer',
  });
  // The borrower spends the proceeds on the centre building (an ordinary second sale).
  const building = checkpoints['building'] as string;
  invoke(run, P(1), 'property.sell', { propertyId: building, counterpartyId: P(3), price: 28_000 });
  ok(
    invoke(run, P(3), 'property.sell', {
      propertyId: building,
      counterpartyId: P(1),
      price: 28_000,
    }),
  );
  expect(run.state.world.agents[P(3)]!.balance).toBe(3_000);
  const startedAt = run.state.world.clock.now;
  advance(run, startedAt + 31 * DAY);
  advance(run, startedAt + 61 * DAY);
  const ledgerAfter = readW3PropertyProjection(run.state.world)!.mortgages!.mortgages[mortgageId]!;
  expect(ledgerAfter).toMatchObject({ status: 'delinquent', paidInstallments: 1 });
  expect(invoke(run, P(5), 'mortgage.enforce', { mortgageId })).toMatchObject({
    reason: 'mortgage:not-the-lender',
  });
  ok(invoke(run, P(4), 'mortgage.enforce', { mortgageId }));
  advance(run, run.state.world.clock.now + 7 * DAY);
  const ownerBefore = run.state.world.agents[P(3)]!.balance;
  const lenderBefore = run.state.world.agents[P(4)]!.balance;
  const auction = ok(invoke(run, P(5), 'mortgage.buy', { mortgageId }));
  expect(auction['price']).toBe(31_500);
  expect((auction['toLender'] as number) + (auction['toOwner'] as number)).toBeCloseTo(31_500, 9);
  expect(auction['toOwner']).toBeGreaterThan(0);
  expect(run.state.world.agents[P(3)]!.balance - ownerBefore).toBeCloseTo(
    auction['toOwner'] as number,
    6,
  );
  expect(run.state.world.agents[P(4)]!.balance - lenderBefore).toBeCloseTo(
    auction['toLender'] as number,
    6,
  );
  const registry = readW3PropertyProjection(run.state.world)!.property!;
  expect(registry.records[west]).toMatchObject({ holderId: P(5), liens: [] });
  expect(readW3PropertyProjection(run.state.world)!.mortgages!.mortgages[mortgageId]!.status).toBe(
    'settled',
  );
  checkpoints['auction'] = auction;
  expect(heldMoney(run.state.world)).toBe(money0);

  // --- composite, patent, licence, infringement, suit, expiry -----------------------------------
  const parents = [
    { artifactId: noodles.artifactId, quantity: 1 },
    { artifactId: bricks.artifactId, quantity: 1 },
  ];
  expect(
    invoke(run, P(6), 'composite.register', {
      parents: [
        parents[0],
        { artifactId: variantRecord(P(6), 'recipe:noodles', 'make-noodles', 1).artifactId },
      ],
      outputCommodity: NOODLES,
    }),
  ).toMatchObject({ kind: 'refused' });
  const treasuryBefore = run.state.world.treasury ?? 0;
  // T11 re-check refusal: a parent without a committed reference price costs nothing from outside.
  const refused = ok(
    invoke(run, P(6), 'composite.register', {
      parents: [
        { artifactId: noodles.artifactId, quantity: 1 },
        { artifactId: flour.artifactId, quantity: 3 },
      ],
      outputCommodity: NOODLES,
    }),
  );
  expect(refused).toMatchObject({ status: 'refused', ruleId: 'T11' });
  expect(run.state.world.treasury ?? 0).toBe(treasuryBefore);
  const composite = ok(
    invoke(run, P(6), 'composite.register', { parents, outputCommodity: NOODLES, label: '砖面' }),
  );
  expect(composite['status']).toBe('registered');
  const specificationId = composite['specificationId'] as string;
  // The real composite executability binding agrees with the registry's re-check.
  const compositeContext = compositeContextOf({
    state: run.state,
    manifest: run.manifest,
    definition,
    actorId: P(6),
    requestId: 'port-check',
    payload: {},
  })!;
  const registered = readW3PropertyProjection(run.state.world)!.composites!.records[
    specificationId
  ]!;
  expect(
    createW3CompositeExecutabilityPort(
      run.state.world,
      compositeContext,
      registered.quantities,
    ).check({
      specification: registered.spec,
    }),
  ).toEqual({ executable: true });
  expect(run.state.world.treasury ?? 0).toBe(treasuryBefore + w3.composite!.registrationFee);
  expect(
    invoke(run, P(6), 'composite.register', {
      parents,
      outputCommodity: NOODLES,
      label: '换个名字',
    }),
  ).toMatchObject({ reason: 'composite:duplicate-content' });
  expect(
    invoke(run, P(7), 'patent.file', { artifactId: specificationId, termDays: 60 }),
  ).toMatchObject({
    reason: 'patent:applicant-not-registrant',
  });
  expect(
    invoke(run, P(6), 'patent.file', { artifactId: specificationId, termDays: 400 }),
  ).toMatchObject({
    reason: 'patent:term-above-cap',
  });
  const patent = ok(
    invoke(run, P(6), 'patent.file', { artifactId: specificationId, termDays: 60 }),
  );
  const patentId = patent['patentId'] as string;
  const licenseTerms = { patentId, termDays: 30, feeKind: 'per-unit', fee: 2 };
  // An offer that could not be carried out is refused, not proposed.
  expect(
    invoke(run, P(6), 'patent.license', { ...licenseTerms, counterpartyId: P(7), termDays: 90 }),
  ).toMatchObject({
    reason: 'patent:beyond-patent-term',
  });
  invoke(run, P(6), 'patent.license', { ...licenseTerms, counterpartyId: P(7) });
  ok(invoke(run, P(7), 'patent.license', { ...licenseTerms, counterpartyId: P(6) }));
  const holderBefore = run.state.world.agents[P(6)]!.balance;
  const licensed = ok(invoke(run, P(7), 'composite.produce', { specificationId, batches: 2 }));
  expect(licensed).toMatchObject({ quantity: 4, infringing: false });
  expect(run.state.world.agents[P(6)]!.balance - holderBefore).toBe(8);
  expect(run.state.world.agents[P(7)]!.inventory[NOODLES]).toBe(10 - 2 + 4);
  const infringing = ok(invoke(run, P(8), 'composite.produce', { specificationId }));
  expect(infringing).toMatchObject({ infringing: true });
  const runId = infringing['runId'] as string;
  const suit = ok(
    invoke(run, P(6), 'patent.sue', { patentId, defendantId: P(8), runIds: [runId] }),
  );
  const ceiling = suit['ceiling'] as number;
  expect(ceiling).toBeGreaterThan(0);
  expect(invoke(run, P(9), 'patent.rule', { suitId: suit['suitId'], award: 1 })).toMatchObject({
    reason: 'patent:not-a-sitting-judge',
  });
  expect(
    invoke(run, JUDGE, 'patent.rule', { suitId: suit['suitId'], award: ceiling + 1 }),
  ).toMatchObject({
    reason: 'patent:award-above-sales',
  });
  const ruling = ok(invoke(run, JUDGE, 'patent.rule', { suitId: suit['suitId'], award: ceiling }));
  expect(ruling['award']).toBe(ceiling);
  checkpoints['ruling'] = ruling;

  // --- format and franchise ----------------------------------------------------------------------
  const format = ok(
    invoke(run, P(9), 'format.register', {
      name: '茶室',
      venueFormat: 'tea room',
      priceTable: [{ itemId: 'session', price: 20 }],
    }),
  );
  const templateId = format['templateId'] as string;
  const franchiseTerms = { templateId, termDays: 40, franchiseFee: 1_000, royaltyBps: 500 };
  // An offer that could not be carried out is refused, not proposed.
  expect(
    invoke(run, P(9), 'franchise.agree', {
      ...franchiseTerms,
      counterpartyId: P(10),
      royaltyBps: 3_000,
    }),
  ).toMatchObject({ reason: 'franchise:royalty-above-cap' });
  invoke(run, P(9), 'franchise.agree', { ...franchiseTerms, counterpartyId: P(10) });
  const agreement = ok(
    invoke(run, P(10), 'franchise.agree', { ...franchiseTerms, counterpartyId: P(9) }),
  );
  const agreementId = agreement['agreementId'] as string;
  expect(
    invoke(run, P(11), 'franchise.sign', { agreementId, outletId: 'venue-p10' }),
  ).toMatchObject({
    reason: 'franchise:poster-not-franchisee',
  });
  ok(invoke(run, P(10), 'franchise.sign', { agreementId, outletId: 'venue-p10' }));
  for (let index = 0; index < 3; index += 1)
    seed(run, 'CustomVenueSessionBooked', {
      booking: {
        bookingId: `booking-${index}`,
        venueId: 'venue-p10',
        customerId: P(12),
        seat: index,
        slotStart: run.state.world.clock.now,
        stayMs: HOUR,
        bookedAt: run.state.world.clock.now,
      },
      recovery: { wellbeingDelta: 0, moodDelta: 0, fatigueRelief: 0, boundedBy: 0 },
      transaction: {
        transactionId: `booking-${index}`,
        reason: 'custom-venue-session',
        entries: [
          { account: { accountId: `agent:${P(12)}`, sector: 'agent' }, amount: -20 },
          { account: { accountId: `agent:${P(10)}`, sector: 'agent' }, amount: 20 },
        ],
      },
    });
  const royalty = ok(invoke(run, P(10), 'franchise.royalty', { agreementId }));
  expect(royalty).toMatchObject({ sales: 60, royalty: 3 });
  expect(invoke(run, P(10), 'franchise.royalty', { agreementId })).toMatchObject({
    reason: 'franchise:no-new-takings',
  });

  // --- expiries by cadence: the patent goes public, the sign comes down -------------------------
  advance(run, run.state.world.clock.now + 70 * DAY);
  const state = readW3PropertyProjection(run.state.world)!;
  expect(state.patents!.patents[patentId]!.status).toBe('public-domain');
  expect(Object.values(state.signs!.signs).every((sign) => sign.withdrawnAt !== undefined)).toBe(
    true,
  );
  expect(
    invoke(run, P(10), 'franchise.sign', { agreementId, outletId: 'venue-p10' }),
  ).toMatchObject({
    reason: 'franchise:sign-after-expiry',
  });
  const publicRun = ok(invoke(run, P(7), 'composite.produce', { specificationId }));
  expect(publicRun).toMatchObject({ infringing: false });

  expect(heldMoney(run.state.world)).toBe(money0);
  checkpoints['types'] = [...new Set(run.events.map((event) => event.type))].sort();
  return { run, checkpoints };
}

function replay(events: readonly WorldEvent[], until: number): WorldProjection {
  let world = baseWorld();
  for (const event of events) world = applyWorldEvent(world, event);
  return { ...world, clock: { ...world.clock, now: until } };
}

describe('W3 block Ⅱ golden-town v4 replay', () => {
  test('the founding T11/T12 audit passes on the v3 data and refuses a money pump', () => {
    const prices = Object.fromEntries(
      w2.attributeSpace.points.map((point) => [
        point.commodity,
        hedonicPointValue(w2.hedonicPricing, point) * 1.2,
      ]),
    );
    const input = {
      terms: w3.composite!,
      attributeSpace: w2.attributeSpace,
      hedonicPricing: w2.hedonicPricing,
      combinationLaws: w2.combinationLaws,
      prices,
    };
    const report = auditCompositeFounding(input);
    expect(report.readings).toBeGreaterThan(100);
    expect(report.findings).toEqual([]);
    // Negative: every input priced at a tenth of its hedonic value makes combinations print money.
    const cheap = auditCompositeFounding({
      ...input,
      prices: Object.fromEntries(Object.entries(prices).map(([good, price]) => [good, price / 12])),
    });
    expect(cheap.findings.some((finding) => finding.ruleId === 'T11')).toBe(true);
    // Negative: no diminishing return lets a deep chain keep its attributes, but the depth cap
    // still refuses anything past it (the audit proves the cap rather than trusting it).
    const flat = auditCompositeFounding({
      ...input,
      terms: { ...w3.composite!, depthReturnFactor: 1 },
    });
    expect(flat.findings.filter((finding) => finding.ruleId === 'T12')).toEqual([]);
  });

  test(
    'the script composes end to end and a fresh replay is byte-identical',
    { timeout: 120_000 },
    () => {
      const { run, checkpoints } = runScript();
      expect(checkpoints['types']).toEqual(
        expect.arrayContaining([
          'LandGranted',
          'PropertyRegistered',
          'DevelopmentPermitApplied',
          'DevelopmentPermitDecided',
          'ConstructionStarted',
          'ConstructionCompleted',
          'BuiltStockCompleted',
          'PropertyTransferred',
          'MortgageIssued',
          'PropertyLienRegistered',
          'MortgageInstallmentPaid',
          'MortgageDefaulted',
          'MortgageEnforced',
          'PropertyLienReleased',
          'CompositeInventionRefused',
          'CompositeInventionRegistered',
          'PatentGranted',
          'PatentLicensed',
          'CompositeProduced',
          'PatentRoyaltyPaid',
          'PatentSuitFiled',
          'PatentSuitRuled',
          'PatentExpired',
          'FormatTemplateRegistered',
          'FranchiseAgreed',
          'FranchiseSignPosted',
          'FranchiseRoyaltyPaid',
          'FranchiseSignWithdrawn',
          'HazardSettled',
          'MasterySettled',
        ]),
      );
      const live = run.state.world;
      const replayed = replay(run.events, live.clock.now);
      expect(canonicalJsonDigest(replayed)).toBe(canonicalJsonDigest(live));
      // Determinism: a second scripted run commits the same facts in the same order.
      const second = runScript();
      expect(canonicalJsonDigest(second.run.events)).toBe(canonicalJsonDigest(run.events));
      // W3.F: every record a W3 validator accepts here survives a one-field corruption sweep.
      const sweep = sweepW3RecordValidators(run.events.map((event) => event.payload));
      expect(sweep.crashes).toEqual([]);
      const read = sweepW3Translators(run.events, translateW3Fact);
      expect(read.throws).toEqual([]);
      expect(read.types).toBeGreaterThanOrEqual(8);
      expect(sweep.matched.length).toBeGreaterThanOrEqual(8);
    },
  );

  test('hazard, mastery, instalment and expiry cadences: one advance equals any segmentation', () => {
    const base = openRun();
    const record = variantRecord(P(6), 'recipe:noodles', 'make-noodles', 0);
    seed(base, 'InventionRegistered', { record });
    seed(base, 'MasteryTierAdvanced', {
      residentId: P(11),
      occupation: 'occupation-a',
      fromTier: 'general',
      toTier: 'skilled',
      mastery: 0.7,
      floor: 0.55,
      at: 0,
    });
    // A building for the fire hazard and a mortgage for the instalments.
    ok(invoke(base, P(1), 'land.grant', { parcelId: 'parcel-grant-centre-1', offer: 45_000 }));
    ok(
      invoke(base, P(1), 'permit.apply', {
        parcelId: 'parcel-grant-centre-1',
        floorAreaSqm: 60,
        heightM: 4,
        permitId: 'pm',
      }),
    );
    ok(invoke(base, MAYOR, 'permit.decide', { permitId: 'pm', decision: 'grant' }));
    ok(
      invoke(base, P(1), 'build.start', {
        parcelId: 'parcel-grant-centre-1',
        specId: 'old-brick',
        floors: [{ level: 0, areaM2: 60, use: 'commercial' }],
        permitId: 'pm',
        processId: 'b1',
        durationDays: 2,
      }),
    );
    base.state = {
      ...base.state,
      world: { ...base.state.world, clock: { ...base.state.world.clock, now: 2 * DAY } },
    };
    ok(invoke(base, P(1), 'build.complete', { processId: 'b1' }));
    const title = 'property:building-title:parcel-grant-centre-1';
    invoke(base, P(4), 'mortgage.issue', {
      propertyId: title,
      counterpartyId: P(1),
      principal: 9_000,
      installmentCount: 3,
      termMonths: 3,
      annualRateBps: 600,
    });
    ok(
      invoke(base, P(1), 'mortgage.issue', {
        propertyId: title,
        counterpartyId: P(4),
        principal: 9_000,
        installmentCount: 3,
        termMonths: 3,
        annualRateBps: 600,
      }),
    );
    const start = base.state.world.clock.now;
    const end = start + 95 * DAY;

    const whole = { ...base, events: [] as WorldEvent[] };
    whole.state = base.state;
    const wholeEvents = advance(whole, end);

    const segmented = { ...base, events: [] as WorldEvent[] };
    segmented.state = base.state;
    const segmentEvents: WorldEvent[] = [];
    for (const to of [
      start + 1,
      start + 13 * DAY + 5,
      start + 30 * DAY,
      start + 31 * DAY,
      start + 64 * DAY,
      end,
    ])
      segmentEvents.push(...advance(segmented, to));

    expect(wholeEvents.length).toBeGreaterThan(90);
    expect(wholeEvents.some((event) => event.type === 'HazardSettled')).toBe(true);
    expect(wholeEvents.filter((event) => event.type === 'MasterySettled')).toHaveLength(3);
    expect(wholeEvents.filter((event) => event.type === 'MortgageInstallmentPaid')).toHaveLength(3);
    expect(canonicalJsonDigest(segmentEvents)).toBe(canonicalJsonDigest(wholeEvents));
    expect(canonicalJsonDigest(segmented.state.world)).toBe(canonicalJsonDigest(whole.state.world));
  });

  test('malformed and unauthorised calls are refused by name and commit nothing', () => {
    const run = openRun();
    const before = canonicalJsonDigest(run.state.world);
    const cases: readonly [string, string, Record<string, unknown>, string][] = [
      [P(1), 'land.grant', { parcelId: 'no-such-parcel', offer: 1 }, 'land-grant:unknown-parcel'],
      [P(1), 'land.grant', { parcelId: 'parcel-grant-centre-1', offer: -5 }, 'land-grant:offer'],
      [
        P(1),
        'land.grant',
        { parcelId: 'parcel-grant-centre-1', offer: 45_000, granteeId: P(2) },
        'land-grant:grantee-must-be-caller',
      ],
      [
        P(1),
        'permit.apply',
        { parcelId: 'parcel-grant-centre-1', floorAreaSqm: 'big' },
        'permit:floorAreaSqm',
      ],
      [
        P(1),
        'permit.apply',
        { parcelId: 'parcel-grant-centre-1', floorAreaSqm: 10, heightM: 3 },
        'permit:parcel-not-held',
      ],
      [P(1), 'permit.decide', { permitId: 'nope', decision: 'maybe' }, 'permit:decision'],
      [
        P(1),
        'build.start',
        { parcelId: 'parcel-grant-centre-1', specId: 'old-brick', floors: 'x' },
        'construction:floors',
      ],
      [P(1), 'build.complete', { processId: 'nope' }, 'built-stock-process-not-committed:nope'],
      [
        P(1),
        'property.sell',
        { propertyId: 'nope', counterpartyId: P(2), price: 5 },
        'property:unknown-property',
      ],
      [P(1), 'property.release', { propertyId: 'nope' }, 'property:lienId'],
      [
        P(1),
        'mortgage.issue',
        { propertyId: 'nope', counterpartyId: P(2), principal: 5 },
        'mortgage:unknown-collateral',
      ],
      [P(1), 'mortgage.enforce', {}, 'mortgage:mortgageId'],
      [P(1), 'mortgage.buy', { mortgageId: 'nope' }, 'mortgage:unknown-mortgage'],
      [P(1), 'composite.register', { parents: 'x' }, 'composite:parents'],
      [
        P(1),
        'composite.register',
        { parents: [{ artifactId: 'a' }, { artifactId: 'b' }], outputCommodity: NOODLES },
        'composite:parent-not-registered:a',
      ],
      [P(1), 'composite.produce', { specificationId: 'nope' }, 'composite:unknown-specification'],
      [P(1), 'patent.file', { artifactId: 'nope' }, 'patent:unknown-artifact'],
      [P(1), 'patent.license', { patentId: 'nope' }, 'patent:unknown-patent'],
      [P(1), 'patent.sue', { patentId: 'nope', defendantId: P(2), runIds: [] }, 'patent:runIds'],
      [P(1), 'patent.rule', { suitId: 'nope', award: 1 }, 'patent:unknown-suit'],
      [
        P(1),
        'format.register',
        { name: '', venueFormat: 'x', priceTable: [] },
        'invalid-format-template',
      ],
      [P(1), 'franchise.agree', { templateId: 'nope' }, 'franchise:unknown-template'],
      [
        P(1),
        'franchise.sign',
        { agreementId: 'nope', outletId: 'v' },
        'franchise:unknown-agreement',
      ],
      [P(1), 'franchise.royalty', { agreementId: 'nope' }, 'franchise:unknown-agreement'],
    ];
    for (const [actor, operation, payload, reason] of cases) {
      const outcome = invoke(run, actor, operation, payload);
      expect(outcome.kind, `${operation} ${JSON.stringify(payload)}`).toBe('refused');
      if (outcome.kind === 'refused') expect(outcome.reason, operation).toContain(reason);
    }
    expect(canonicalJsonDigest(run.state.world)).toBe(before);
    expect(run.events).toHaveLength(0);
  });

  test('teardown drill: with the six keys off every operation is refused and nothing is attached', () => {
    const run = openRun(['live-cadences-v1']);
    const before = canonicalJsonDigest(run.state.world);
    for (const operation of W3_PROPERTY_OPERATION_NAMES)
      expect(invoke(run, P(1), operation, {})).toEqual({
        kind: 'refused',
        reason: 'feature-not-enabled',
      });
    expect(advance(run, 120 * DAY)).toEqual([]);
    expect(readW3PropertyProjection(run.state.world)).toBeUndefined();
    expect(canonicalJsonDigest({ ...run.state.world, clock: baseWorld().clock })).toBe(before);
  });
});
