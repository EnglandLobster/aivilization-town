/**
 * The W2a 24-person scripted event set and its observation fixture (Track O).
 *
 * The event set is data, not a live town: it names every frozen `W2A_EVENT_TYPES` entry once, plus
 * the W1/v1 facts the metrics need, so the v3 ACL and the hand-computed indicators can be checked
 * exactly. It is scheduled in one simulated day; it claims nothing about scale or a model run.
 */
import type {
  ObservationFactV3,
  ObservationFactStreamV3,
  SocietyObservationDocument,
  SocietyPlaceObservation,
  SocietyW2aLayer,
  EnterprisePnlView,
  HouseholdLedgerView,
} from '@aivilization/observability';
import { buildW2aLayer } from './w2aView';
import { translateW2aEvent } from './v3';
import { w2aCountyFixture } from '../../goldenTown/w2aCountyFixture';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const CURRENCY = 'CNY';
const SEED = 'county-2024-v2-seed-1';

export type W2aScriptedEvent = {
  readonly type: string;
  readonly at: number;
  readonly payload: Record<string, unknown>;
};

/** All 33 frozen W2a event types, one scripted payload each. */
export function w2aScriptedEvents(): readonly W2aScriptedEvent[] {
  return [
    {
      type: 'AttributeBatchProduced',
      at: 1 * HOUR,
      payload: {
        batchId: 'batch-noodles-1',
        commodity: 'noodles',
        processId: 'cook',
        ownerId: 'e-noodle',
        quantity: 20,
        placeId: 'noodle-shop',
        key: { commodity: 'noodles', attributes: { savor: 4 }, qualityTier: 2 },
      },
    },
    {
      type: 'AttributeRevealed',
      at: 2 * HOUR,
      payload: {
        batchId: 'batch-noodles-1',
        commodity: 'noodles',
        revealedTiming: 'on-inspection',
        revealedToId: 'r-wu-tang',
        key: { commodity: 'noodles', attributes: { savor: 4 }, qualityTier: 2 },
      },
    },
    {
      type: 'AttributeRevealed',
      at: 3 * HOUR,
      payload: {
        batchId: 'batch-noodles-1',
        commodity: 'noodles',
        revealedTiming: 'on-use',
        revealedToId: 'r-zhou-xiaoman',
        key: { commodity: 'noodles', attributes: { savor: 4 }, qualityTier: 2 },
      },
    },
    {
      type: 'CharterGrantIssued',
      at: 1 * HOUR,
      payload: {
        grantId: 'g-noodle-manager',
        revision: 1,
        at: 1 * HOUR,
        grant: { subjectId: 'e-noodle', source: 'charter-grant', status: 'active' },
      },
    },
    {
      type: 'CharterGrantSuspended',
      at: 2 * HOUR,
      payload: {
        grantId: 'g-noodle-manager',
        revision: 2,
        at: 2 * HOUR,
        grant: { subjectId: 'e-noodle', source: 'charter-grant', status: 'suspended' },
      },
    },
    {
      type: 'CharterAmended',
      at: 3 * HOUR,
      payload: {
        grantId: 'g-noodle-manager',
        revision: 3,
        at: 3 * HOUR,
        grant: { subjectId: 'e-noodle', source: 'charter-grant', status: 'active' },
      },
    },
    {
      type: 'DirectiveIssued',
      at: 9 * HOUR,
      payload: {
        directiveId: 'd-1',
        managerId: 'r-zhou-mianxiang',
        workerId: 'r-wu-tang',
        agreementId: 'a-1',
        at: 9 * HOUR,
        withinScope: true,
      },
    },
    {
      type: 'DirectiveReturned',
      at: 10 * HOUR,
      payload: {
        directiveId: 'd-2',
        managerId: 'r-zhou-mianxiang',
        workerId: 'r-zhou-xiaoman',
        agreementId: 'a-2',
        at: 10 * HOUR,
        withinScope: false,
        reason: 'overtime-above-scope',
      },
    },
    {
      type: 'BuiltStockCompleted',
      at: 4 * HOUR,
      payload: {
        buildingId: 'b-noodle',
        parcelId: 'parcel-1',
        at: 4 * HOUR,
        change: 'completed',
        floors: [{ level: 1, areaM2: 120, use: 'commercial' }],
        condition: 1,
        use: 'commercial',
      },
    },
    {
      type: 'BuiltStockRenovated',
      at: 5 * HOUR,
      payload: {
        buildingId: 'b-tea',
        parcelId: 'parcel-2',
        at: 5 * HOUR,
        change: 'renovated',
        areaM2: 80,
        condition: 0.98,
        use: 'commercial',
      },
    },
    {
      type: 'BuiltStockDemolished',
      at: 6 * HOUR,
      payload: {
        buildingId: 'b-old',
        parcelId: 'parcel-3',
        at: 6 * HOUR,
        change: 'demolished',
        areaM2: 40,
        condition: 0,
      },
    },
    {
      type: 'ResidentBorn',
      at: 2 * DAY,
      payload: { residentId: 'r-chen-ya', at: 2 * DAY, change: 'born', stage: 'infant' },
    },
    {
      type: 'ResidentReachedBrainThreshold',
      at: 3 * DAY,
      payload: {
        residentId: 'r-chen-xiaoman',
        at: 3 * DAY,
        change: 'brain-threshold',
        profile: 'light',
      },
    },
    {
      type: 'ResidentLifeStageChanged',
      at: 3 * DAY + HOUR,
      payload: {
        residentId: 'r-zhou-xiaoman',
        at: 3 * DAY + HOUR,
        change: 'stage-changed',
        stage: 'adult',
      },
    },
    {
      type: 'ResidentRetired',
      at: 4 * DAY,
      payload: { residentId: 'r-chen-gusheng', at: 4 * DAY, change: 'retired' },
    },
    {
      type: 'GuardianshipEstablished',
      at: 4 * DAY + HOUR,
      payload: {
        residentId: 'r-li-guo',
        at: 4 * DAY + HOUR,
        change: 'guardianship-established',
        guardianId: 'r-chen-dashan',
        wardId: 'r-li-guo',
      },
    },
    {
      type: 'GuardianshipCustodyRecorded',
      at: 5 * DAY,
      payload: {
        wardId: 'r-li-guo',
        guardianId: 'r-chen-dashan',
        at: 5 * DAY,
        amount: 300,
        sourceEventId: 'estate-1',
        source: 'statutory',
      },
    },
    {
      type: 'PregnancyStarted',
      at: 1 * DAY,
      payload: {
        pregnancyId: 'p-1',
        householdId: 'hh-chen',
        partnerIds: ['r-chen-dashan', 'r-lin-xiu'],
        carryingPartnerId: 'r-lin-xiu',
        at: 1 * DAY,
        dueAt: 281 * DAY,
        gestationDays: 280,
        dailyCost: 4,
        laborCapacityMultiplier: 0.7,
      },
    },
    {
      type: 'PartnershipFormed',
      at: 2 * HOUR,
      payload: {
        enterpriseId: 'e-noodle',
        partnershipId: 'part-1',
        at: 2 * HOUR,
        members: [{ memberId: 'r-zhou-mianxiang' }, { memberId: 'r-wu-tang' }],
      },
    },
    {
      type: 'GuaranteeGiven',
      at: 3 * HOUR,
      payload: {
        guaranteeId: 'g-noodle-flour',
        contractId: 'loan-1',
        at: 3 * HOUR,
        change: 'given',
        amount: 300,
      },
    },
    {
      type: 'GuaranteeRecourseTaken',
      at: 9 * DAY,
      payload: {
        guaranteeId: 'g-noodle-flour',
        contractId: 'loan-1',
        at: 9 * DAY,
        change: 'recourse',
        amount: 300,
      },
    },
    {
      type: 'PresenceServiceReserved',
      at: 11 * HOUR,
      payload: {
        reservationId: 'res-1',
        serviceId: 'tea-seat',
        slotKind: 'seat-slot',
        customerId: 'v-traveler-b',
        at: 11 * HOUR,
        change: 'reserved',
        slotIndex: 3,
      },
    },
    {
      type: 'PresenceServiceReleased',
      at: 12 * HOUR,
      payload: {
        reservationId: 'res-1',
        serviceId: 'tea-seat',
        slotKind: 'seat-slot',
        customerId: 'v-traveler-b',
        at: 12 * HOUR,
        change: 'released',
        slotIndex: 3,
        releasedBecause: 'completed',
      },
    },
    {
      type: 'VisitorArrived',
      at: 10 * HOUR,
      payload: {
        visitorId: 'v-traveler-a',
        at: 10 * HOUR,
        change: 'arrived',
        walletId: 'wallet-visitor-a',
      },
    },
    {
      type: 'VisitorDeparted',
      at: 18 * HOUR,
      payload: {
        visitorId: 'v-traveler-b',
        at: 18 * HOUR,
        change: 'departed',
        walletId: 'wallet-visitor-b',
        leftover: 20,
      },
    },
    {
      type: 'NetworkConnectionOpened',
      at: 7 * HOUR,
      payload: {
        connectionId: 'conn-chen-water-meter',
        at: 7 * HOUR,
        change: 'connection-opened',
        carrier: 'water',
        mode: 'metered',
      },
    },
    {
      type: 'NetworkUsageBilled',
      at: 8 * HOUR,
      payload: {
        connectionId: 'conn-chen-water-meter',
        at: 8 * HOUR,
        change: 'billed',
        carrier: 'water',
        mode: 'metered',
        quantity: 3,
        amount: 12,
      },
    },
    {
      type: 'NetworkRationed',
      at: 7 * DAY,
      payload: {
        connectionId: 'conn-zhou-electric-flat',
        at: 7 * DAY,
        change: 'rationed',
        carrier: 'electricity',
        mode: 'flat-rate',
        ruleId: 'ration-electricity-peak',
      },
    },
    {
      type: 'WasteCollected',
      at: 13 * HOUR,
      payload: {
        locationId: 'market',
        at: 13 * HOUR,
        change: 'collected',
        commodity: 'household-waste',
        quantity: 2,
      },
    },
    {
      type: 'EnvironmentFieldSettled',
      at: 14 * HOUR,
      payload: {
        locationId: 'near-market',
        at: 14 * HOUR,
        kind: 'noise',
        reading: 2,
        exposedResidentId: 'r-sun-jiaoli',
        effect: 0.1,
      },
    },
    {
      type: 'SectorSubsidyPaid',
      at: 8 * DAY,
      payload: {
        industryTag: 'retail',
        period: '2024-01',
        amount: 120,
        budgetAccountId: 'budget-affairs',
        recipientId: 'e-grocery',
        at: 8 * DAY,
      },
    },
    {
      type: 'LowCashReminded',
      at: 10 * DAY,
      payload: { enterpriseId: 'e-repair', at: 10 * DAY, balance: 400, threshold: 500 },
    },
    {
      type: 'InterruptBatchDelivered',
      at: 11 * DAY + 2 * HOUR,
      payload: {
        residentId: 'r-chen-dashan',
        at: 11 * DAY + 2 * HOUR,
        change: 'batched',
        messageIds: ['m-1', 'm-2', 'm-3'],
      },
    },
    {
      type: 'InterruptExceptionWoken',
      at: 12 * DAY + 2 * HOUR,
      payload: {
        residentId: 'r-chen-dashan',
        at: 12 * DAY + 2 * HOUR,
        change: 'woken',
        category: 'ward-in-danger',
        senderId: 'r-lin-xiu',
      },
    },
  ];
}

function baseFact(index: number, at: number, eventType: string) {
  return {
    factId: `w2a-fact-${String(index).padStart(4, '0')}`,
    simulationTime: Math.max(0, Math.round(at)),
    origin: { commit: 1, eventIndex: index, eventType },
  } as const;
}

function legacyFacts(startIndex: number): ObservationFactV3[] {
  const facts: ObservationFactV3[] = [];
  let index = startIndex;
  const add = (fact: Record<string, unknown>, at: number, type: string) => {
    facts.push({ ...fact, ...baseFact(index, at, type) } as ObservationFactV3);
    index += 1;
  };
  add(
    {
      kind: 'enterprise-lifecycle',
      change: 'founded',
      enterpriseId: 'e-noodle',
      ownerIds: ['r-zhou-mianxiang'],
    },
    1 * HOUR,
    'EnterpriseFounded',
  );
  add(
    {
      kind: 'enterprise-lifecycle',
      change: 'founded',
      enterpriseId: 'e-tea',
      ownerIds: ['r-qian-zhanggui'],
    },
    1 * HOUR,
    'EnterpriseFounded',
  );
  add(
    {
      kind: 'employment-change',
      change: 'joined',
      residentId: 'r-wu-tang',
      enterpriseId: 'e-noodle',
      role: '厨师',
    },
    2 * HOUR,
    'EnterpriseMemberJoined',
  );
  add(
    {
      kind: 'trade',
      buyer: { sector: 'household', id: 'v-traveler-a' },
      seller: { sector: 'enterprise', id: 'e-inn' },
      commodity: 'bed-night',
      quantity: 1,
      total: 30,
      currency: CURRENCY,
      insideTown: false,
    },
    10 * HOUR,
    'TradeExecuted',
  );
  for (let i = 0; i < 4; i += 1)
    add(
      {
        kind: 'in-person-speech',
        speakerId: 'r-zhou-mianxiang',
        recipientIds: ['r-wu-tang'],
        originalWords: `当面 ${i}`,
      },
      11 * HOUR + i,
      'InPersonStatement',
    );
  for (let i = 0; i < 2; i += 1)
    add(
      {
        kind: 'direct-message',
        speakerId: 'r-lin-xiu',
        recipientIds: ['r-chen-dashan'],
        originalWords: `私信 ${i}`,
      },
      12 * HOUR + i,
      'MessageSent',
    );
  add(
    {
      kind: 'proposal',
      proposalId: 'prop-1',
      topic: 'night-market',
      phase: 'opened',
      proposerId: 'r-zhao-gongzhi',
    },
    13 * HOUR,
    'PublicProposalOpened',
  );
  add(
    {
      kind: 'vote',
      proposalId: 'prop-1',
      voterId: 'r-zheng-xiaopu',
      choice: 'for',
    },
    13 * HOUR + 1,
    'PublicVoteRecorded',
  );
  const stages: [number, string, string][] = [
    [0, 'sleeping', 'home-chen'],
    [8 * HOUR, 'working', 'noodle-shop'],
    [14 * HOUR, 'fetching', 'grocery'],
    [16 * HOUR, 'trading', 'market'],
    [17 * HOUR, 'idle', 'tea-house'],
    [20 * HOUR, 'walking', 'street'],
  ];
  for (const [at, stage, locationId] of stages)
    add(
      { kind: 'activity-stage', residentId: 'r-chen-dashan', stage, since: at, locationId },
      at,
      'BodyActivityStage',
    );
  return facts;
}

/** The v3 fact stream for the scripted 24-person set, with every fact observed once. */
export function w2aCountyFactsFixture(): ObservationFactStreamV3 {
  const translated: ObservationFactV3[] = [];
  let index = 1;
  for (const event of w2aScriptedEvents()) {
    const result = translateW2aEvent({
      type: event.type,
      payload: event.payload,
      at: event.at,
      eventIndex: index,
    });
    if (!result.recognized) throw new Error(`scripted-event-not-recognized:${event.type}`);
    if (result.untranslated === true) throw new Error(`scripted-event-untranslated:${event.type}`);
    for (const fact of result.facts) {
      translated.push({
        ...fact,
        ...baseFact(index, event.at, event.type),
      });
      index += 1;
    }
  }
  const legacy = legacyFacts(index);
  return {
    contract: 'observation-facts-v3',
    source: {
      simulationId: 'w2a-county-fixture',
      seed: SEED,
      manifestDigest: '1'.repeat(64),
      definitionId: 'county-town-2024-v2',
      definitionDigest: '2'.repeat(64),
    },
    window: { from: 0, to: DAY },
    facts: [...translated, ...legacy].sort(
      (left, right) =>
        left.origin.commit - right.origin.commit ||
        (left.origin.eventIndex ?? 0) - (right.origin.eventIndex ?? 0) ||
        left.factId.localeCompare(right.factId),
    ),
    untranslated: { total: 0, byEventType: {} },
  };
}

/** The places the fixture uses; `tea-house`/`inn` are the recorded third places. */
export function w2aCountyPlaces(): readonly SocietyPlaceObservation[] {
  const kinds: Record<string, string> = {
    'home-chen': 'residence',
    'noodle-shop': 'commerce',
    'tea-house': 'social',
    inn: 'commerce',
    'tailor-shop': 'commerce',
    'repair-shop': 'commerce',
    grocery: 'commerce',
    'field-north': 'production',
    kiln: 'production',
    school: 'education',
    'town-hall': 'civic',
    'home-li': 'residence',
    'home-zhao': 'residence',
    'home-wang': 'residence',
  };
  return w2aCountyFixture().nameTables.places.map((locationId, index) => ({
    locationId,
    displayName: locationId,
    kind: kinds[locationId] ?? 'other',
    present: index % 3,
    traffic: [
      { at: 0, arrivals: 0, present: 0 },
      { at: DAY, arrivals: index % 4, present: index % 3 },
    ],
    residential: (kinds[locationId] ?? 'other') === 'residence',
  }));
}

/** The synthetic operations metadata the fixture uses; it is data, not a model run. */
function fixtureBrains() {
  const perResident = [
    { residentId: 'r-wu-tang', category: 'resident' as const, wakes: 4, requests: 12 },
    { residentId: 'r-zhou-xiaoman', category: 'resident' as const, wakes: 2, requests: 6 },
    { residentId: 'r-qian-zhanggui', category: 'resident' as const, wakes: 3, requests: 9 },
  ];
  return {
    available: true,
    window: { from: 0, to: DAY },
    residentDays: 16,
    wakes: {
      total: 8,
      byReason: [
        { reason: 'activity-completed', count: 4 },
        { reason: 'free-activity', count: 2 },
        { reason: 'interrupt', count: 2 },
      ],
      perResidentDay: 0.5,
    },
    requests: { total: 27, perResidentDay: 1.6875, rejected: 0, rejectionReasons: [] },
    byCategory: [{ category: 'resident' as const, residentDays: 16, wakes: 8, requests: 27 }],
    tokens: { prompt: 900, completion: 100, cacheHit: 600 },
    extrapolated: false,
    perResident,
  };
}

function fixturePnL(): Readonly<Record<string, EnterprisePnlView>> {
  return {
    'e-noodle': {
      contract: 'enterprise-pnl-v1' as const,
      convention:
        'tool wear is amortised at purchase cost; spoilage is a loss; tax is the amount recorded as paid',
      enterpriseId: 'e-noodle',
      from: 0,
      to: DAY,
      currency: CURRENCY,
      revenue: 1000,
      inputCost: [{ commodity: 'flour', amount: 600 }],
      wages: 100,
      rent: 50,
      interest: 0,
      tax: 20,
      toolWear: 10,
      spoilage: 0,
      net: 220,
    },
    'e-tea': {
      contract: 'enterprise-pnl-v1' as const,
      convention:
        'tool wear is amortised at purchase cost; spoilage is a loss; tax is the amount recorded as paid',
      enterpriseId: 'e-tea',
      from: 0,
      to: DAY,
      currency: CURRENCY,
      revenue: 500,
      inputCost: [{ commodity: 'tea', amount: 300 }],
      wages: 50,
      rent: 20,
      interest: 0,
      tax: 10,
      toolWear: 5,
      spoilage: 0,
      net: 115,
    },
  };
}

function fixtureLedgers(): readonly HouseholdLedgerView[] {
  return [
    {
      contract: 'household-ledger-v1' as const,
      convention:
        "the ledger folds only this household's committed entries; transfers between members are shown, not netted away",
      householdId: 'hh-chen',
      from: 0,
      to: DAY,
      currency: CURRENCY,
      income: [
        { category: 'wages' as const, amount: 520 },
        { category: 'business-income' as const, amount: 200 },
        { category: 'grant' as const, amount: 120 },
        { category: 'remittance' as const, amount: 80 },
        { category: 'interest' as const, amount: 80 },
      ],
      expense: [
        { category: 'consumption' as const, amount: 600 },
        { category: 'rent' as const, amount: 100 },
        { category: 'tax' as const, amount: 50 },
      ],
      net: 250,
    },
  ];
}

function fixturePopulation() {
  return w2aCountyFixture()
    .people.filter((person) => person.visitor !== true)
    .map((person) => ({
      residentId: person.id,
      stage: person.lifeStage,
      category: 'resident' as const,
      brain: person.brain,
    }));
}

export function w2aCountyLayerFixture(): SocietyW2aLayer {
  const layer = buildW2aLayer({
    facts: w2aCountyFactsFixture().facts,
    window: { from: 0, to: DAY },
    dayLengthMs: DAY,
    places: w2aCountyPlaces(),
    enterprises: [
      { enterpriseId: 'e-noodle', employeeIds: ['r-wu-tang', 'r-zhou-xiaoman'] },
      { enterpriseId: 'e-tea', employeeIds: ['r-qian-zhanggui'] },
      { enterpriseId: 'e-inn', employeeIds: [] },
    ],
    brains: fixtureBrains(),
    filterOffBrains: {
      ...fixtureBrains(),
      wakes: {
        total: 8,
        byReason: [
          { reason: 'activity-completed', count: 3 },
          { reason: 'free-activity', count: 1 },
          { reason: 'interrupt', count: 4 },
        ],
        perResidentDay: 0.5,
      },
    },
    population: fixturePopulation(),
    pnlByEnterprise: fixturePnL(),
    householdLedgers: fixtureLedgers(),
  });
  if (layer === undefined) throw new Error('w2a-fixture-layer-missing');
  return layer;
}

/** The whole `society-observation-v1` document the front-end renders for the W2a fixture. */
export function w2aCountyObservationFixture(): SocietyObservationDocument {
  const fixture = w2aCountyFixture();
  const people = fixture.people;
  const places = w2aCountyPlaces();
  const names = new Map(people.map((person) => [person.id, person.displayName]));
  return {
    version: { contract: 'society-observation-v1', facts: 'observation-facts-v3', schema: 1 },
    meta: {
      townId: 'w2a-county-fixture',
      seed: SEED,
      manifestDigest: '1'.repeat(64),
      definitionId: 'county-town-2024-v2',
      definitionDigest: '2'.repeat(64),
      policyVersions: { 'built-stock-v1': 'built-stock-v1', 'life-course-v2': 'life-course-v2' },
      evidence: 'scripted-fixture',
      mode: 'replay',
      simulationTime: DAY,
      revision: 1,
      generatedWith: { driver: 'deterministic-fixture-generator' },
    },
    overview: {
      population: {
        residents: people.filter((person) => person.visitor !== true).length,
        visitors: fixture.visitors.length,
      },
      enterprises: { open: fixture.enterprises.length, founded: 2, closed: 0, bankrupt: 0 },
      moneySupply: 30_000,
      currency: CURRENCY,
      trades: { total: 1, insideTown: 0 },
      speech: { inPerson: 4, directMessages: 2 },
    },
    frames: [
      {
        at: DAY,
        commit: 1,
        people: people.map((person) => ({
          residentId: person.id,
          ...(names.get(person.id) === undefined ? {} : { displayName: names.get(person.id)! }),
          category: person.visitor === true ? ('visitor' as const) : ('resident' as const),
          locationId: person.placeId,
          activity: { stage: 'idle' as const, since: 0 },
        })),
        places: places.map((place) => ({
          locationId: place.locationId,
          present: place.present,
          arrivals: 0,
        })),
      },
    ],
    places,
    moneyFlow: {
      currency: CURRENCY,
      window: { from: 0, to: DAY },
      sectors: [
        { sector: 'household', balance: 12_000, inflow: 2_000, outflow: 1_000 },
        { sector: 'enterprise', balance: 9_000, inflow: 1_000, outflow: 800 },
        { sector: 'treasury', balance: 8_000, inflow: 2_000, outflow: 0 },
        { sector: 'bank', balance: 1_000, inflow: 200, outflow: 0 },
        { sector: 'outside', balance: 0, inflow: 30, outflow: 0 },
      ],
      flows: [],
      monetaryAuthority: { injections: 0, withdrawals: 0, net: 0 },
      residual: { amount: 0, accounts: [] },
      conservation: {
        moneySupply: 30_000,
        circulatingAccounts: 30_000,
        boundaryNet: 0,
        monetaryAuthorityNet: 0,
        reconciled: true,
      },
    },
    brains: fixtureBrains(),
    residents: people.map((person) => ({
      residentId: person.id,
      displayName: person.displayName,
      category: person.visitor === true ? ('visitor' as const) : ('resident' as const),
      day: { from: 0, to: DAY, timeline: [], ledger: [], relationships: [], quotes: [] },
    })),
    w2a: w2aCountyLayerFixture(),
  };
}
