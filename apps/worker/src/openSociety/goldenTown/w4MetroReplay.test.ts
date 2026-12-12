/**
 * The W4 block Ⅱ golden-town v5 replay: a scripted end-to-end run of the four block Ⅱ keys on the
 * 30-person v5 fixture, with a test definition derived from block Ⅱ's `metro-town-2024-v4`
 * (its tax, service, branch and district clauses over the fixture's places), founded by the block's
 * own founding slice and driven through the real `feature.invoke` dispatch and the block's cadence
 * advance, then a fresh replay of every committed fact from genesis to a byte-identical digest.
 *
 * Covered (the beats of `w4MetroBeats.ts`): monthly assessment → a voluntary payment by the
 * enterprise's owner → statutory withholding → an arrears fact → the TaxClaimPort's tax-tier claim;
 * the month-end roll replacing the static opening revenue the public-debt ceiling reads; a referral
 * → admission (seat, doctor on shift, real medicine, fee) → discharge, an admission without referral
 * refused and an objective emergency admitted; a school completion at the term boundary and the
 * promotion to the next level, an enrolment without the prior completion refused; a branch
 * transfer that takes its route time (goods on the road neither at the source nor the destination),
 * the LocatedStockPort answering the branch holder, a manager's scope, premises control; district
 * appropriations, an act inside the district paid from the budget, an act out of scope and a tax
 * refused; a key-off call refused by name with nothing committed (R3); money conserved at every
 * commit; every metro event observed by the v6 translator.
 *
 * Evidence grade: **scripted fixture**. It proves the decisions, handlers, applier, operations and
 * cadences compose and replay deterministically on this fixture; it is not a live run.
 */
import { residentFeaturePayload, residentMoneyView } from '../units/residentMoney';
import { beforeAll, describe, expect, test } from 'vitest';
import {
  METRO_V4_CHAIN_OPENING,
  metroTownV4BlockIIDefinitionFor,
} from '@aivilization/content/metro2024V4';
import { asAgentId, canonicalJsonDigest, createEventEnvelope } from '@aivilization/sim-core';
import { branchStockHolderId } from '@aivilization/enterprise';
import { openingPropertyHoldingYield } from '@aivilization/governance';
import {
  applyWorldEvent,
  createW4PortBindings,
  createWorldProjection,
  readW4MetroState,
  trailingOwnRevenue,
  W4_METRO_EVENT_TYPES,
  type TownDefinition,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import type { FeatureOperationOutcome } from '../featureOperations';
import { foundW4MetroWorldSlice } from '../metro/founding';
import { advanceW4MetroCadences } from '../metro/cadenceEntries';
import { translateW4MetroFact } from '../observation/facts/w4Metro';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { runW4FeatureOperation } from '../w4FeatureOperations';
import { enabledW4FeaturesOfDefinition } from '../w4FeatureSelection';
import { moneyGap } from './w3Block1Harness';
import { W4_METRO_BEATS } from './w4MetroBeats';
import { w4MetroFixture } from './w4MetroFixture';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const METRO_KEYS = [
  'tax-collection-v1',
  'tiered-public-services-v1',
  'multi-branch-enterprise-v1',
  'district-administration-v1',
] as const;

// --- the derived test definition (names come from the metro's own data) -------------------------

const base = metroTownV4BlockIIDefinitionFor(500);
const baseSpatial = base.spatial;
if (baseSpatial.layout !== 'explicit-areas') throw new Error('explicit layout expected');
const typeOf = (id: string): string => {
  const place = baseSpatial.places.find((entry) => entry.locationId === id);
  if (place === undefined) throw new Error(`fixture-place-missing:${id}`);
  return place.type;
};
const services = base.w4!.metro!.publicServices!;
const tier = (id: string) => services.tiers.find((entry) => entry.tierId === id)!;
const MEDICINE = Object.keys(tier('care-clinic').consumables)[0]!;
const CHAIN_GOOD = Object.keys(METRO_V4_CHAIN_OPENING.stock)[0]!;
const DOCTOR = tier('care-hospital').staffOccupations[0]!;
const NURSE = tier('care-clinic').staffOccupations[1]!;
const TEACHER = tier('school-primary').staffOccupations[0]!;
const VOCATIONAL_TEACHER = tier('school-vocational').staffOccupations[0]!;

const fixture = w4MetroFixture();
type GoldenPlace = { readonly id: string; readonly type: string; readonly districtId: string };
const PLACES: readonly GoldenPlace[] = [
  { id: 'noodle-shop', type: typeOf('old-002'), districtId: 'district-old-core' },
  { id: 'school', type: tier('school-primary').placeTypes[0]!, districtId: 'district-old-core' },
  { id: 'old-core-town-bank', type: typeOf('old-town-bank'), districtId: 'district-old-core' },
  { id: 'home-old', type: typeOf('old-001'), districtId: 'district-old-core' },
  { id: 'cbd-district-office', type: typeOf('cbd-hub'), districtId: 'district-cbd' },
  { id: 'cbd-bank-a-head', type: typeOf('cbd-bank-1'), districtId: 'district-cbd' },
  { id: 'cbd-bank-b-head', type: typeOf('cbd-bank-2'), districtId: 'district-cbd' },
  { id: 'cbd-noodle-branch', type: typeOf('old-002'), districtId: 'district-cbd' },
  { id: 'home-cbd', type: typeOf('old-001'), districtId: 'district-cbd' },
  { id: 'west-district-office', type: typeOf('cbd-hub'), districtId: 'district-west-residential' },
  { id: 'west-bank-a-branch', type: typeOf('cbd-bank-1'), districtId: 'district-west-residential' },
  { id: 'west-noodle-branch', type: typeOf('old-002'), districtId: 'district-west-residential' },
  {
    id: 'west-clinic',
    type: tier('care-clinic').placeTypes[0]!,
    districtId: 'district-west-residential',
  },
  {
    id: 'west-middle-school',
    type: tier('school-middle').placeTypes[0]!,
    districtId: 'district-west-residential',
  },
  { id: 'home-west', type: typeOf('old-001'), districtId: 'district-west-residential' },
  { id: 'east-shop', type: typeOf('old-004'), districtId: 'district-east-industrial-logistics' },
  { id: 'home-east', type: typeOf('old-001'), districtId: 'district-east-industrial-logistics' },
  {
    id: 'south-hospital',
    type: tier('care-hospital').placeTypes[0]!,
    districtId: 'district-south-science-education',
  },
  {
    id: 'south-vocational',
    type: tier('school-vocational').placeTypes[0]!,
    districtId: 'district-south-science-education',
  },
  { id: 'home-south', type: typeOf('old-001'), districtId: 'district-south-science-education' },
];
const HUBS: Readonly<Record<string, string>> = {
  'district-old-core': 'noodle-shop',
  'district-cbd': 'cbd-district-office',
  'district-west-residential': 'west-district-office',
  'district-east-industrial-logistics': 'east-shop',
  'district-south-science-education': 'south-hospital',
};
const HOMES: Readonly<Record<string, string>> = {
  'district-old-core': 'home-old',
  'district-cbd': 'home-cbd',
  'district-west-residential': 'home-west',
  'district-east-industrial-logistics': 'home-east',
  'district-south-science-education': 'home-south',
};
const links: { from: string; to: string; travelDurationSeconds: number }[] = [];
for (const place of PLACES)
  if (HUBS[place.districtId] !== place.id)
    links.push({ from: HUBS[place.districtId]!, to: place.id, travelDurationSeconds: 180 });
const hubIds = Object.values(HUBS);
for (let a = 0; a < hubIds.length; a += 1)
  for (let b = a + 1; b < hubIds.length; b += 1)
    links.push({ from: hubIds[a]!, to: hubIds[b]!, travelDurationSeconds: 600 });

/** The fixture is written in 元; the world holds cents. */
const CENTS = 100;
const holding = (holderId: string, placeId: string, value: number, suffix = '') => ({
  holdingId: `holding:${holderId}${suffix}`,
  holderId,
  placeId,
  residential: false,
  value: value * CENTS,
  valueFactId: `opening-registration:holding:${holderId}${suffix}`,
});
const REGISTER = [
  holding('e-noodle', 'noodle-shop', 1_040_000),
  holding('e-noodle', 'west-noodle-branch', 800_000, '@west'),
  holding('e-noodle', 'cbd-noodle-branch', 1_440_000, '@cbd'),
  holding('e-grocery', 'east-shop', 600_000),
];
const network = fixture.institutions.multiBranchEnterprise;
const baseTax = base.w4!.metro!.tax!;
const tax = { ...baseTax, openingRegister: REGISTER, openingAnnualRevenue: 0 };
const definition: TownDefinition = {
  ...base,
  spatial: {
    ...baseSpatial,
    places: PLACES.map((place) => ({
      locationId: place.id,
      name: place.id,
      type: place.type,
      areaId: 'metro-city',
      capacity: 40,
    })),
    links,
  },
  w3: {
    ...base.w3!,
    districts: {
      ...base.w3!.districts!,
      districts: base.w3!.districts!.districts.map((district) => ({
        ...district,
        gatewayPlaceId: HUBS[district.districtId]!,
        placeIds: PLACES.filter((place) => place.districtId === district.districtId).map(
          (place) => place.id,
        ),
      })),
    },
  },
  w4: {
    metro: {
      tax: { ...tax, openingAnnualRevenue: openingPropertyHoldingYield(tax) },
      publicServices: services,
      branches: { ...base.w4!.metro!.branches!, openingNetworks: [network] },
      districtAdmin: {
        ...base.w4!.metro!.districtAdmin!,
        offices: fixture.institutions.districtOffices.map((office) => ({
          officeId: office.officeId,
          componentId: office.componentId,
          districtId: office.districtId,
          acts: ['plot-permit', 'service-roster', 'service-fee', 'bus-stop'],
          seats: 3,
          openingHolderIds: [office.holderId],
        })),
      },
    },
  },
};

function manifestWith(w4: readonly string[]): OpenSocietyManifest {
  return {
    simulationId: 'w4-block-2',
    seed: fixture.seed,
    enabledW3Features: ['live-cadences-v1', 'constitution-grammar-v1', 'functional-districts-v1'],
    ...(w4.length === 0 ? {} : { enabledW4Features: w4 }),
    townDefinition: definition,
  } as unknown as OpenSocietyManifest;
}

// --- the opening world -------------------------------------------------------------------------

const districtOf = new Map(
  fixture.districts.flatMap((district) =>
    district.memberIds.map((id) => [id, district.districtId]),
  ),
);
const AT: Readonly<Record<string, string>> = {
  'r-wang-qi': 'west-clinic',
  'r-chen-dashan': 'west-clinic',
  'r-xu-yisheng': 'south-hospital',
  'r-li-qi': 'south-hospital',
  'r-sun-jiaoli': 'south-hospital',
  'r-zhou-mianxiang': 'noodle-shop',
};
const JOBS: Readonly<Record<string, string>> = {
  'r-wang-qi': NURSE,
  'r-xu-yisheng': DOCTOR,
  'r-lin-xiu': TEACHER,
  'r-lu-jiaoshi': VOCATIONAL_TEACHER,
};
const HEALTH: Readonly<Record<string, number>> = {
  'r-chen-dashan': 60,
  'r-li-qi': 60,
  'r-sun-jiaoli': 10,
};
const BALANCE: Readonly<Record<string, number>> = {
  'r-chen-dashan': 2_000,
  'r-li-qi': 1_000,
  'r-sun-jiaoli': 500,
};

function enterprise(
  id: string,
  owner: string,
  balance: number,
  inventory: Record<string, number>,
  employees: readonly string[],
) {
  return {
    enterpriseId: id,
    name: id,
    ownerAgentId: asAgentId(owner),
    occupationName: JOBS[owner] ?? DOCTOR,
    balance: balance * CENTS,
    inventory,
    maxEmployees: 8,
    employeeAgentIds: employees.map((employee) => asAgentId(employee)),
    status: 'active' as const,
    foundedAt: 0,
    cumulativeSales: 1_000 * CENTS,
    cumulativePurchases: 400 * CENTS,
    cumulativeWages: 200 * CENTS,
    ownershipShares: { [owner]: 1 },
  };
}

function openingWorld(): WorldProjection {
  const agents = fixture.people.map((person) => {
    const home = HOMES[districtOf.get(person.id)!]!;
    return {
      agentId: asAgentId(person.id),
      physiology: { energy: 100, satiety: 100, health: HEALTH[person.id] ?? 100 },
      educationScore: 50,
      balance: (BALANCE[person.id] ?? 5_000) * CENTS,
      residentialTier: 1,
      job: JOBS[person.id] ?? null,
      inventory: {},
      locationId: asAgentId(AT[person.id] ?? home) as unknown as never,
      residenceLocationId: home as unknown as never,
    };
  });
  const enterprises = [
    enterprise('e-noodle', 'r-zhou-mianxiang', 50_000, { [CHAIN_GOOD]: 100 }, [
      'r-wu-tang',
      'r-zhou-xiaoman',
      'r-ma-dian',
    ]),
    enterprise('e-grocery', 'r-zheng-xiaopu', 300, {}, ['r-zheng-xiaopu']),
    enterprise('e-hospital', 'r-xu-yisheng', 10_000, { [MEDICINE]: 50 }, ['r-xu-yisheng']),
    enterprise('e-clinic', 'r-wang-qi', 5_000, { [MEDICINE]: 20 }, ['r-wang-qi']),
  ];
  const treasury = 200_000 * CENTS;
  const supply =
    agents.reduce((sum, agent) => sum + agent.balance, 0) +
    enterprises.reduce((sum, firm) => sum + firm.balance, 0) +
    treasury;
  const kindOf = (type: string) =>
    (baseSpatial as { placeTypes: Record<string, { role: string }> }).placeTypes[type]?.role ??
    'social';
  const connections = (id: string) =>
    links
      .filter((link) => link.from === id || link.to === id)
      .map((link) => ({
        targetLocationId: (link.from === id ? link.to : link.from) as never,
        travelDurationSeconds: link.travelDurationSeconds,
      }));
  return createWorldProjection({
    agents: agents,
    enterprises: enterprises,
    clock: { now: 0, tickDurationMs: HOUR },
    treasury,
    moneySupply: supply,
    locations: PLACES.map((place) => ({
      locationId: place.id as never,
      name: place.id,
      kind: kindOf(place.type) as never,
      activityAffinities: [],
      capacity: 40,
      connections: connections(place.id),
    })),
  });
}

// --- the run -----------------------------------------------------------------------------------

type Run = {
  state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly events: WorldEvent[];
  readonly gaps: number[];
  n: number;
};

function applyEvents(run: Run, events: readonly WorldEvent[]): void {
  let world = run.state.world;
  for (const event of events) {
    world = applyWorldEvent(world, event);
    run.events.push(event);
  }
  run.state = {
    ...run.state,
    world,
    worldSequence: run.state.worldSequence + events.length,
    revision: run.state.revision + 1,
  };
  run.gaps.push(moneyGap(run.state));
}

function invoke(
  run: Run,
  actorId: string,
  operation: string,
  payload: Record<string, unknown> = {},
  manifest: OpenSocietyManifest = run.manifest,
): FeatureOperationOutcome {
  const before = run.state.worldSequence;
  const outcome = runW4FeatureOperation(operation, {
    state: run.state,
    manifest,
    definition,
    actorId,
    requestId: `req-${++run.n}`,
    payload: residentFeaturePayload(payload), // written in 元, as a resident does
  })!;
  if (outcome.kind === 'commit') applyEvents(run, outcome.effects.worldEvents ?? []);
  else expect(run.state.worldSequence).toBe(before);
  return outcome;
}

const ok = (outcome: FeatureOperationOutcome) => {
  if (outcome.kind === 'refused') throw new Error(`unexpected refusal: ${outcome.reason}`);
  // What the resident reads: the result's world amounts in 元.
  return residentMoneyView(outcome.data, { kind: 'number' }) as Record<string, unknown>;
};
const refusal = (outcome: FeatureOperationOutcome): string =>
  outcome.kind === 'refused' ? outcome.reason : `not-refused:${outcome.kind}`;

function fact(run: Run, type: string, payload: unknown): void {
  applyEvents(run, [
    createEventEnvelope({
      id: `fact-${run.state.worldSequence + 1}`,
      simulationId: run.manifest.simulationId,
      type,
      occurredAt: run.state.world.clock.now,
      sequence: run.state.worldSequence + 1,
      payload,
    }) as unknown as WorldEvent,
  ]);
}

function advance(run: Run, ms: number): void {
  const from = run.state.world.clock.now;
  fact(run, 'SimulationTimeAdvanced', {
    previous: run.state.world.clock,
    next: { ...run.state.world.clock, now: from + ms },
    deltaMs: ms,
    socialRelationDecayPolicyVersion: 'social-relation-decay-v1',
  });
  const produced = advanceW4MetroCadences({
    state: run.state,
    manifest: run.manifest,
    requestId: `advance-${++run.n}`,
    from,
    now: run.state.world.clock.now,
  });
  if (produced.length > 0) applyEvents(run, produced);
}

function moveTo(run: Run, agentId: string, placeId: string): void {
  fact(run, 'AgentLocationChanged', {
    agentId,
    previousLocationId: run.state.world.agents[agentId]!.locationId,
    nextLocationId: placeId,
    reason: 'scripted-walk',
  });
}

describe('W4 block Ⅱ golden-town v5 replay', () => {
  let run: Run;
  let genesis: WorldProjection;
  const seen = new Map<string, string>();
  const beat = (id: string, outcome: string) => seen.set(id, outcome);

  beforeAll(() => {
    // C3: one founding per file; the founding slice is the block's own.
    genesis = foundW4MetroWorldSlice(openingWorld(), definition, METRO_KEYS);
    run = {
      state: { world: genesis, worldSequence: 0, revision: 0 } as unknown as OpenSocietyState,
      manifest: manifestWith(METRO_KEYS),
      events: [],
      gaps: [moneyGap({ world: genesis } as unknown as OpenSocietyState)],
      n: 0,
    };
  });

  test('founding: ledger, offices with resident holders, the three-branch network', () => {
    const metro = readW4MetroState(genesis)!;
    expect(metro.fiscal?.firstIndex).toBe(0);
    expect(metro.offices?.['office-district-cbd']?.holderIds).toEqual(['r-ma-dian']);
    expect(metro.offices?.['office-district-west']?.holderIds).toEqual(['r-zhao-gongzhi']);
    expect(Object.keys(metro.branches!['e-noodle']!.branches)).toEqual(
      network.branches.map((branch) => branch.branchId),
    );
    expect(run.gaps[0]).toBeCloseTo(0, 6);
  });

  test('R3 and malformed calls are refused by name and commit nothing', () => {
    expect(refusal(invoke(run, 'r-zhou-mianxiang', 'tax.ledger', {}, manifestWith([])))).toBe(
      'feature-not-enabled',
    );
    expect(refusal(invoke(run, 'r-zhou-mianxiang', 'tax.pay', {}))).toBe('tax:assessmentId');
    expect(
      refusal(invoke(run, 'r-zhou-mianxiang', 'branch.transfer', { enterpriseId: 'e-noodle' })),
    ).toBe('branch:fromBranchId');
    expect(
      refusal(invoke(run, 'r-ma-dian', 'district.act', { officeId: 'office-district-cbd' })),
    ).toBe('district:act');
    expect(run.events).toHaveLength(0);
  });

  test('care: referral → admission → discharge; no referral refused; emergency admitted', () => {
    const referral = ok(
      invoke(run, 'r-wang-qi', 'service.refer', {
        residentId: 'r-chen-dashan',
        toTierId: 'care-hospital',
      }),
    );
    beat('service-referred', 'ok');
    expect(
      refusal(
        invoke(run, 'r-chen-gusheng', 'service.refer', {
          residentId: 'r-chen-dashan',
          toTierId: 'care-hospital',
        }),
      ),
    ).toBe('service:wrong-place');
    const noReferral = refusal(
      invoke(run, 'r-xu-yisheng', 'service.admit', {
        residentId: 'r-li-qi',
        tierId: 'care-hospital',
      }),
    );
    expect(noReferral).toBe('service:no-referral');
    beat('service-admit-without-referral', noReferral);
    moveTo(run, 'r-chen-dashan', 'south-hospital');
    const stockBefore = run.state.world.enterprises['e-hospital']!.inventory[MEDICINE]!;
    const admitted = ok(
      invoke(run, 'r-xu-yisheng', 'service.admit', {
        residentId: 'r-chen-dashan',
        tierId: 'care-hospital',
        referralId: referral.referralId,
      }),
    );
    const world = run.state.world;
    expect(world.enterprises['e-hospital']!.inventory[MEDICINE]).toBe(
      stockBefore - tier('care-hospital').consumables[MEDICINE]!,
    );
    expect(world.agents['r-chen-dashan']!.physiology.health).toBe(100);
    expect(world.agents['r-chen-dashan']!.balance).toBe(
      2_000 * CENTS - tier('care-hospital').feePerService,
    );
    // The referral is spent: a second admission on it is refused.
    ok(invoke(run, 'r-xu-yisheng', 'service.discharge', { episodeId: admitted.episodeId }));
    expect(
      refusal(invoke(run, 'r-xu-yisheng', 'service.discharge', { episodeId: admitted.episodeId })),
    ).toBe('service:not-admitted');
    expect(
      refusal(
        invoke(run, 'r-xu-yisheng', 'service.admit', {
          residentId: 'r-chen-dashan',
          tierId: 'care-hospital',
          referralId: referral.referralId,
        }),
      ),
    ).toBe('service:referral-used');
    beat('service-admitted-and-discharged', 'ok');
    const emergency = ok(
      invoke(run, 'r-xu-yisheng', 'service.admit', {
        residentId: 'r-sun-jiaoli',
        tierId: 'care-hospital',
      }),
    );
    expect(emergency.emergency).toBe(true);
    beat('service-emergency-admission', 'ok');
    expect(run.gaps.every((gap) => Math.abs(gap) < 1e-6)).toBe(true);
  });

  test('schooling: enrolment, a missing completion refused', () => {
    ok(
      invoke(run, 'r-chen-xiaohe', 'school.enroll', {
        tierId: 'school-primary',
        placeId: 'school',
      }),
    );
    const missing = refusal(
      invoke(run, 'r-tang-xuesheng', 'school.enroll', {
        tierId: 'school-vocational',
        placeId: 'south-vocational',
      }),
    );
    expect(missing).toBe('service:no-prior-completion');
    beat('school-enrol-without-completion', missing);
    expect(
      refusal(
        invoke(run, 'r-chen-xiaohe', 'school.enroll', {
          tierId: 'school-primary',
          placeId: 'school',
        }),
      ),
    ).toBe('service:already-enrolled');
  });

  test('branches: a transfer takes its route time; goods on the road are nowhere to sell', () => {
    const [head, west, cbd] = network.branches;
    const sent = ok(
      invoke(run, 'r-zhou-mianxiang', 'branch.transfer', {
        enterpriseId: 'e-noodle',
        fromBranchId: head!.branchId,
        toBranchId: west!.branchId,
        lines: [{ commodity: CHAIN_GOOD, quantity: 30 }],
      }),
    );
    // noodle-shop is the old core's hub: hub → west hub (600 s) → west branch (180 s).
    expect(sent.arrivesAt).toBe(run.state.world.clock.now + 780_000);
    beat('branch-transfer-dispatched', 'ok');
    expect(run.state.world.enterprises['e-noodle']!.inventory[CHAIN_GOOD]).toBe(70);
    const onRoad = refusal(
      invoke(run, 'r-zhou-mianxiang', 'branch.transfer', {
        enterpriseId: 'e-noodle',
        fromBranchId: head!.branchId,
        toBranchId: cbd!.branchId,
        lines: [{ commodity: CHAIN_GOOD, quantity: 80 }],
      }),
    );
    expect(onRoad).toBe('branch:insufficient-stock');
    expect(
      refusal(
        invoke(run, 'r-zhou-mianxiang', 'branch.transfer', {
          enterpriseId: 'e-noodle',
          fromBranchId: west!.branchId,
          toBranchId: cbd!.branchId,
          lines: [{ commodity: CHAIN_GOOD, quantity: 10 }],
        }),
      ),
    ).toBe('branch:insufficient-stock');
    beat('branch-in-transit-not-sellable', onRoad);
    const ports = createW4PortBindings(run.state.world, definition);
    expect(ports.locatedStock.stockHolderOf('e-noodle', 'west-noodle-branch')).toBe(
      branchStockHolderId('e-noodle', west!.branchId),
    );
    expect(ports.locatedStock.stockHolderOf('e-grocery', 'east-shop')).toBe('enterprise:e-grocery');

    ok(
      invoke(run, 'r-zhou-mianxiang', 'branch.manager', {
        enterpriseId: 'e-noodle',
        branchId: cbd!.branchId,
        managerId: 'r-ma-dian',
      }),
    );
    expect(
      refusal(
        invoke(run, 'r-ma-dian', 'branch.manager', {
          enterpriseId: 'e-noodle',
          branchId: west!.branchId,
          managerId: 'r-ma-dian',
        }),
      ),
    ).toBe('branch:not-the-owner');
    const scope = refusal(
      invoke(run, 'r-ma-dian', 'branch.transfer', {
        enterpriseId: 'e-noodle',
        fromBranchId: west!.branchId,
        toBranchId: cbd!.branchId,
        lines: [{ commodity: CHAIN_GOOD, quantity: 1 }],
      }),
    );
    expect(scope).toBe('branch:not-a-branch-manager');
    beat('branch-manager-scope', scope);
    const control = refusal(
      invoke(run, 'r-zhou-mianxiang', 'branch.open', {
        enterpriseId: 'e-noodle',
        premisesId: 'east-shop',
      }),
    );
    expect(control).toBe('branch:premises-not-controlled');
    beat('branch-premises-not-controlled', control);
    expect(
      refusal(
        invoke(run, 'r-zhou-mianxiang', 'branch.close', {
          enterpriseId: 'e-noodle',
          branchId: head!.branchId,
        }),
      ),
    ).toBe('branch:head-branch');

    // The route time passes: the cadence receives the transfer at its own arrival instant.
    advance(run, HOUR);
    const received = run.events.filter((event) => event.type === 'BranchTransferReceived');
    expect(received).toHaveLength(1);
    expect(received[0]!.occurredAt).toBe(sent.arrivesAt);
    expect(
      readW4MetroState(run.state.world)!.branches!['e-noodle']!.located?.[west!.branchId],
    ).toEqual({
      [CHAIN_GOOD]: 30,
    });
    const report = ok(
      invoke(run, 'r-zhou-mianxiang', 'branch.report', { enterpriseId: 'e-noodle' }),
    ) as {
      consolidated: { revenue: number; costs: number; stock: Record<string, number> };
    };
    expect(report.consolidated.stock[CHAIN_GOOD]).toBe(100);
    expect(report.consolidated.revenue).toBe(1_000);
    expect(report.consolidated.costs).toBe(600);
    expect(refusal(invoke(run, 'r-li-qi', 'branch.report', { enterpriseId: 'e-noodle' }))).toBe(
      'branch:not-a-branch-manager',
    );
  });

  test('district offices: acts inside the district, out of scope and tax refused', () => {
    ok(
      invoke(run, 'r-ma-dian', 'district.act', {
        officeId: 'office-district-cbd',
        act: 'bus-stop',
        subjectId: 'cbd-noodle-branch',
        detail: 'stop at the branch',
      }),
    );
    expect(
      refusal(
        invoke(run, 'r-ma-dian', 'district.act', {
          officeId: 'office-district-cbd',
          act: 'bus-stop',
          subjectId: 'cbd-noodle-branch',
          payeeId: 'r-sun-chengyi',
          amount: 500,
        }),
      ),
    ).toBe('district:budget-exhausted');
    const scope = refusal(
      invoke(run, 'r-ma-dian', 'district.act', {
        officeId: 'office-district-cbd',
        act: 'service-roster',
        subjectId: 'west-clinic',
      }),
    );
    expect(scope).toBe('district:out-of-scope');
    beat('district-act-out-of-scope', scope);
    const taxing = refusal(
      invoke(run, 'r-ma-dian', 'district.act', { officeId: 'office-district-cbd', act: 'set-tax' }),
    );
    expect(taxing).toBe('district:no-tax-power');
    beat('district-no-tax-power', taxing);
    expect(
      refusal(
        invoke(run, 'r-zhou-mianxiang', 'district.act', {
          officeId: 'office-district-cbd',
          act: 'bus-stop',
          subjectId: 'cbd-noodle-branch',
        }),
      ),
    ).toBe('district:not-an-office-holder');
  });

  test('month start: assessment, appropriation and the roll; payment by the owner', () => {
    const terms = definition.w3!.publicDebt!;
    expect(trailingOwnRevenue(terms, run.state.world)).toBe(terms.openingTrailingRevenue);
    advance(run, 30 * DAY - run.state.world.clock.now);
    const metro = readW4MetroState(run.state.world)!;
    const assessments = Object.values(metro.fiscal!.assessments);
    expect(assessments).toHaveLength(4);
    beat('tax-assessed-month-start', 'ok');
    // Closing January with no committed revenue: the ceiling reads 11/12 of the calibration.
    const opening = definition.w4!.metro!.tax!.openingAnnualRevenue;
    expect(metro.fiscal!.lastRolledPeriod).toBe('2024-01');
    expect(trailingOwnRevenue(terms, run.state.world)).toBeCloseTo((opening * 11) / 12, 2);
    expect(metro.offices!['office-district-cbd']!.appropriated['2024-02']).toBeGreaterThan(0);

    const head = assessments.find((entry) => entry.assessmentId.includes('holding:e-noodle:'))!;
    expect(refusal(invoke(run, 'r-wu-tang', 'tax.pay', { assessmentId: head.assessmentId }))).toBe(
      'tax:not-the-taxpayer',
    );
    beat('tax-pay-not-the-taxpayer', 'tax:not-the-taxpayer');
    const cashBefore = run.state.world.enterprises['e-noodle']!.balance;
    ok(invoke(run, 'r-zhou-mianxiang', 'tax.pay', { assessmentId: head.assessmentId }));
    expect(run.state.world.enterprises['e-noodle']!.balance).toBeCloseTo(
      cashBefore - head.amount,
      6,
    );
    beat('tax-paid-by-owner', 'ok');
    const statement = ok(invoke(run, 'r-zhou-mianxiang', 'tax.statement', {})) as Record<
      string,
      { assessments: readonly { outstanding: number }[] }
    >;
    expect(statement['e-noodle']!.assessments).toHaveLength(3);

    // The appropriation pays a bus stop inside the CBD from the budget.
    const payeeBefore = run.state.world.agents['r-sun-chengyi']!.balance;
    ok(
      invoke(run, 'r-ma-dian', 'district.act', {
        officeId: 'office-district-cbd',
        act: 'bus-stop',
        subjectId: 'cbd-noodle-branch',
        payeeId: 'r-sun-chengyi',
        amount: 500,
      }),
    );
    expect(run.state.world.agents['r-sun-chengyi']!.balance).toBe(payeeBefore + 500 * CENTS);
    const budget = ok(invoke(run, 'r-li-qi', 'district.budget', { districtId: 'district-cbd' }));
    expect(budget.spent).toBe(500);
    beat('district-budget-and-act', 'ok');
  });

  test('due date: withholding, arrears and the tax-tier claim through the port', () => {
    advance(run, 10 * DAY);
    const fiscal = readW4MetroState(run.state.world)!.fiscal!;
    const arrears = Object.entries(fiscal.arrears);
    expect(arrears).toHaveLength(1);
    expect(arrears[0]![1]).toBe(120 * CENTS);
    expect(run.state.world.enterprises['e-grocery']!.balance).toBe(0);
    beat('tax-withheld-and-arrears', 'ok');
    const claims = createW4PortBindings(run.state.world, definition).taxClaims.outstandingTaxClaims(
      'e-grocery',
      run.state.world.clock.now,
    );
    expect(claims).toEqual([
      {
        claimId: `tax-claim:${arrears[0]![0]}`,
        cents: 12_000,
        factId: `tax-arrears:${arrears[0]![0]}`,
      },
    ]);
    beat('tax-claim-port-tax-tier', 'ok');
  });

  test('second month start: the roll moves the ceiling; a completed pupil moves up', () => {
    advance(run, 20 * DAY);
    const fiscal = readW4MetroState(run.state.world)!.fiscal!;
    expect(fiscal.lastRolledPeriod).toBe('2024-02');
    const february = Object.values(fiscal.revenueByMonth['2024-02'] ?? {}).reduce(
      (sum, amount) => sum + amount,
      0,
    );
    expect(february).toBe((728 + 560 + 1_008 + 300) * CENTS);
    const opening = definition.w4!.metro!.tax!.openingAnnualRevenue;
    expect(fiscal.trailingRevenue).toBeCloseTo(february + (opening * 10) / 12, 2);
    expect(trailingOwnRevenue(definition.w3!.publicDebt!, run.state.world)).toBe(
      fiscal.trailingRevenue,
    );
    beat('fiscal-roll-moves-debt-ceiling', 'ok');
    const completed = run.events.filter((event) => event.type === 'SchoolLevelCompleted');
    expect(completed).toHaveLength(1);
    ok(
      invoke(run, 'r-chen-xiaohe', 'school.enroll', {
        tierId: 'school-middle',
        placeId: 'west-middle-school',
      }),
    );
    beat('school-completed-and-promoted', 'ok');
  });

  test('every beat ran as scripted, money held at every commit, every metro type observed', () => {
    for (const scripted of W4_METRO_BEATS) {
      const outcome = seen.get(scripted.beat);
      expect(outcome, scripted.beat).toBeDefined();
      if (scripted.kind === 'refusal') expect(outcome, scripted.beat).toBe(scripted.refusal);
      else expect(outcome, scripted.beat).toBe('ok');
    }
    for (const gap of run.gaps) expect(Math.abs(gap)).toBeLessThan(1e-6);
    const types = new Set(run.events.map((event) => event.type));
    const metroTypes = W4_METRO_EVENT_TYPES.filter((type) => types.has(type));
    // BranchOpened and BranchClosed are founding data and a refusal here; the rest all occurred.
    expect(metroTypes.length).toBeGreaterThanOrEqual(13);
    run.events.forEach((event, eventIndex) => {
      if (!(W4_METRO_EVENT_TYPES as readonly string[]).includes(event.type)) return;
      const result = translateW4MetroFact({
        type: event.type,
        payload: event.payload,
        at: event.occurredAt,
        eventIndex,
      });
      expect(result?.recognized, event.type).toBe(true);
      expect(result?.untranslated, event.type).toBeUndefined();
      expect(result?.facts, event.type).toHaveLength(1);
    });
  });

  test('a fresh replay of every committed fact from genesis is byte-identical', () => {
    let world = genesis;
    for (const event of run.events)
      world = applyWorldEvent(world, JSON.parse(JSON.stringify(event)) as WorldEvent);
    expect(canonicalJsonDigest(world)).toBe(canonicalJsonDigest(run.state.world));
  });

  test('R4: the derived definition without the district clause still founds; the rest runs', () => {
    const { districtAdmin: _districtAdmin, ...metro } = definition.w4!.metro!;
    void _districtAdmin;
    const reduced: TownDefinition = { ...definition, w4: { metro } };
    expect(enabledW4FeaturesOfDefinition(reduced)).toEqual([
      'tax-collection-v1',
      'tiered-public-services-v1',
      'multi-branch-enterprise-v1',
    ]);
    const keys = METRO_KEYS.filter((key) => key !== 'district-administration-v1');
    const world = foundW4MetroWorldSlice(openingWorld(), reduced, keys);
    expect(readW4MetroState(world)!.offices).toBeUndefined();
    const manifest = {
      ...manifestWith(keys),
      townDefinition: reduced,
    } as unknown as OpenSocietyManifest;
    const events = advanceW4MetroCadences({
      state: { world, worldSequence: 0 } as unknown as OpenSocietyState,
      manifest,
      requestId: 'r4',
      from: 0,
      now: 30 * DAY,
    });
    const types = new Set(events.map((event) => event.type));
    expect(types.has('TaxAssessed')).toBe(true);
    expect(types.has('DistrictBudgetAppropriated')).toBe(false);
    expect(
      refusal(
        runW4FeatureOperation('district.budget', {
          state: { world, worldSequence: 0 } as unknown as OpenSocietyState,
          manifest,
          definition: reduced,
          actorId: 'r-ma-dian',
          requestId: 'r4-op',
          payload: { districtId: 'district-cbd' },
        })!,
      ),
    ).toBe('feature-not-enabled');
  });
});
