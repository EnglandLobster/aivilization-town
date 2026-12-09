/**
 * The deterministic mini county fixture (W1.3): twelve people running two material chains in a
 * 2024 county slice. It is a scripted fixture, never a live town and never a claim about scale.
 *
 * The generator is pure and clock-free: the same bytes come out on every run. The committed JSON
 * in `apps/web/test/fixtures/` and `specs/data/w1-county/` is compared with it by
 * `w1CountyFixture.test.ts`. No real town directory, credential or model output is included.
 */
import type {
  ObservationFactStreamV2,
  ObservationFactV2,
  SocietyObservationDocument,
  SocietyW1Enterprise,
  SocietyW1Flow,
  SocietyW1Layer,
} from '@aivilization/observability';

export const W1_COUNTY_FIXTURE_VERSION = 'w1-county-fixture-v1' as const;
const CURRENCY = 'CNY';
const SEED = 'county-2024-seed-1';
const MANIFEST_DIGEST = '1'.repeat(64);
const DEFINITION_DIGEST = '2'.repeat(64);
const DAY_MS = 24 * 60 * 60 * 1_000;

type Person = {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly locationId: string;
  readonly stage:
    | 'working'
    | 'trading'
    | 'eating'
    | 'producing'
    | 'walking'
    | 'delivering'
    | 'idle'
    | 'sleeping';
};

const PEOPLE: readonly Person[] = [
  { id: 'r-farmer', name: '陈谷生', role: '农户', locationId: 'field-north', stage: 'working' },
  { id: 'r-miller', name: '周面香', role: '磨坊主', locationId: 'mill', stage: 'producing' },
  { id: 'r-noodle', name: '吴汤', role: '面馆老板', locationId: 'noodle-shop', stage: 'producing' },
  { id: 'r-grocer', name: '郑小铺', role: '小卖部', locationId: 'grocery', stage: 'trading' },
  { id: 'r-brick', name: '王窑', role: '砖瓦作坊', locationId: 'kiln', stage: 'working' },
  { id: 'r-house-a1', name: '陈家人', role: '家庭', locationId: 'home-chen', stage: 'eating' },
  { id: 'r-house-a2', name: '陈小禾', role: '家庭', locationId: 'noodle-shop', stage: 'eating' },
  { id: 'r-house-b1', name: '周家人', role: '家庭', locationId: 'home-zhou', stage: 'idle' },
  { id: 'r-house-b2', name: '周小满', role: '家庭', locationId: 'grocery', stage: 'trading' },
  { id: 'r-mason', name: '李砌', role: '泥瓦匠', locationId: 'kiln', stage: 'working' },
  { id: 'r-clerk', name: '赵公职', role: '公职', locationId: 'town-hall', stage: 'working' },
  { id: 'r-porter', name: '孙脚力', role: '搬运', locationId: 'market', stage: 'delivering' },
];

const PLACES = [
  { locationId: 'town-hall', displayName: '镇政府', kind: 'social', residential: false },
  { locationId: 'market', displayName: '集市', kind: 'market', residential: false },
  { locationId: 'field-north', displayName: '北田', kind: 'production', residential: false },
  { locationId: 'mill', displayName: '磨坊', kind: 'production', residential: false },
  { locationId: 'noodle-shop', displayName: '面馆', kind: 'food', residential: false },
  { locationId: 'grocery', displayName: '小卖部', kind: 'market', residential: false },
  { locationId: 'kiln', displayName: '砖瓦作坊', kind: 'production', residential: false },
  { locationId: 'home-chen', displayName: '陈家', kind: 'residence', residential: true },
  { locationId: 'home-zhou', displayName: '周家', kind: 'residence', residential: true },
] as const;

const origin = (commit: number, eventType: string) => ({ commit, eventIndex: 0, eventType });

const fact = (index: number, commit: number, eventType: string, body: Record<string, unknown>) =>
  ({
    factId: `county-fact-${String(index).padStart(3, '0')}`,
    simulationTime: commit * 600_000,
    origin: origin(commit, eventType),
    ...body,
  }) as ObservationFactV2;

const facts = (): readonly ObservationFactV2[] => [
  fact(1, 1, 'ProcessSessionCompleted', {
    kind: 'process-output',
    processId: 'grow-grain',
    actorId: 'r-farmer',
    locationId: 'field-north',
    outputs: { grain: 40 },
  }),
  fact(2, 2, 'ProcessSessionCompleted', {
    kind: 'process-output',
    processId: 'mill-flour',
    actorId: 'r-miller',
    locationId: 'mill',
    outputs: { flour: 30 },
    byproducts: { bran: 6 },
  }),
  fact(3, 3, 'ProcessSessionCompleted', {
    kind: 'process-output',
    processId: 'cook-noodles',
    actorId: 'r-noodle',
    locationId: 'noodle-shop',
    outputs: { noodles: 20 },
  }),
  fact(4, 4, 'ProcessSessionCompleted', {
    kind: 'process-output',
    processId: 'fire-bricks',
    actorId: 'r-brick',
    locationId: 'kiln',
    outputs: { bricks: 100 },
    byproducts: { ash: 5 },
  }),
  fact(5, 4, 'ProcessSessionCompleted', {
    kind: 'process-output',
    processId: 'mill-lumber',
    actorId: 'r-brick',
    locationId: 'kiln',
    outputs: { planks: 20 },
  }),
  fact(6, 5, 'BatchSpoiled', {
    kind: 'spoilage',
    commodity: 'flour',
    quantity: 1,
    batchId: 'batch-flour-1',
    processId: 'mill-flour',
  }),
  fact(7, 6, 'StandingOrderExecuted', {
    kind: 'standing-order',
    orderId: 'order-flour',
    buyerId: 'r-noodle',
    sellerId: 'r-miller',
    change: 'executed',
    commodity: 'flour',
    quantity: 5,
    unitPrice: 6,
    total: 30,
  }),
  fact(8, 7, 'StandingOrderStopped', {
    kind: 'standing-order',
    orderId: 'order-grain',
    buyerId: 'r-miller',
    sellerId: 'r-grocer',
    change: 'stopped',
    commodity: 'grain',
    reason: 'price-above-limit',
  }),
  fact(9, 8, 'LeaseSigned', {
    kind: 'lease',
    leaseId: 'lease-noodle',
    parcelId: 'parcel-market-1',
    change: 'signed',
    lessorId: 'town',
    lesseeId: 'r-noodle',
    use: 'food',
    rent: 300,
  }),
  fact(10, 9, 'PledgeRegistered', {
    kind: 'pledge',
    pledgeId: 'pledge-oven',
    assetId: 'batch-oven-1',
    assetKind: 'durable-batch',
    debtorId: 'r-noodle',
    lenderId: 'bank',
    change: 'registered',
    value: 2_000,
  }),
  fact(11, 10, 'PledgeDefaultTransferred', {
    kind: 'default-transfer',
    contractId: 'loan-oven',
    pledgeId: 'pledge-oven',
    assetId: 'batch-oven-1',
    fromId: 'r-noodle',
    toId: 'bank',
  }),
  fact(12, 11, 'PortTradeSettledV3', {
    kind: 'port-trade-v3',
    commodity: 'flour',
    direction: 'import',
    quantity: 10,
    referencePrice: 6,
    unitPrice: 7.5,
    freight: 0.5,
    total: 75,
    insideTown: false,
  }),
  fact(13, 12, 'PortTradeSettledV3', {
    kind: 'port-trade-v3',
    commodity: 'bricks',
    direction: 'export',
    quantity: 20,
    referencePrice: 3,
    unitPrice: 2.6,
    freight: 0.2,
    total: 52,
    insideTown: false,
  }),
  fact(14, 13, 'DefinitionTransferPosted', {
    kind: 'transfer-posting',
    ruleId: 'grant-per-capita',
    transferKind: 'superior-grant',
    period: '2026-12',
    amount: 2_000,
    accountId: 'treasury',
  }),
  fact(15, 13, 'DefinitionTransferPosted', {
    kind: 'transfer-posting',
    ruleId: 'remittance-chen',
    transferKind: 'remittance',
    period: '2026-12',
    amount: 800,
    accountId: 'household-chen-cash',
    householdId: 'household-chen',
  }),
  fact(16, 14, 'ReportPeriodClosed', {
    kind: 'report-period',
    period: '2026-12',
    from: 0,
    to: DAY_MS * 30,
    enterpriseIds: ['e-mill', 'e-noodle', 'e-kiln', 'e-grocery'],
    householdIds: ['household-chen', 'household-zhou'],
  }),
];

/** The facts file the observer ACL would publish for this fixture. */
export const countyFactsFixture = (): ObservationFactStreamV2 => ({
  contract: 'observation-facts-v2',
  source: {
    simulationId: 'w1-county-fixture',
    seed: SEED,
    manifestDigest: MANIFEST_DIGEST,
    definitionId: 'county-town-2024-v1',
    definitionDigest: DEFINITION_DIGEST,
  },
  window: { from: 0, to: DAY_MS * 30 },
  facts: facts(),
  untranslated: { total: 0, byEventType: {} },
});

const timeline = (person: Person) => [
  {
    at: 0,
    until: 8 * 3_600_000,
    kind: 'activity' as const,
    label: '睡觉',
    locationId: person.locationId,
  },
  {
    at: 8 * 3_600_000,
    until: 12 * 3_600_000,
    kind: 'activity' as const,
    label: person.role,
    locationId: person.locationId,
  },
  {
    at: 12 * 3_600_000,
    kind: 'fact' as const,
    label: '午饭',
    locationId: 'noodle-shop',
    factId: 'county-fact-003',
  },
];

const cards = () =>
  PEOPLE.map((person) => ({
    residentId: person.id,
    displayName: person.name,
    category: 'resident' as const,
    day: {
      from: 0,
      to: DAY_MS,
      timeline: timeline(person),
      ledger:
        person.id === 'r-noodle'
          ? [
              {
                at: 12 * 3_600_000,
                direction: 'out' as const,
                amount: 12,
                currency: CURRENCY,
                counterparty: { sector: 'enterprise' as const, id: 'e-noodle' },
                description: '一碗面',
                factId: 'county-fact-007',
              },
            ]
          : [],
      relationships:
        person.id === 'r-noodle'
          ? [
              {
                otherId: 'r-miller',
                kind: 'counterparty' as const,
                count: 1,
                factIds: ['county-fact-007'],
              },
            ]
          : [],
      quotes: [],
    },
  }));

/** The W1 section of the observation document: the scripted fixture's own recorded values. */
const w1Section = (): SocietyW1Layer => {
  const extension = countyW1Fixture();
  const stream = countyFactsFixture();
  const facts = stream.facts;
  const localProduction = new Map<string, number>();
  const flows: SocietyW1Flow[] = extension.chains.flatMap((chain) =>
    chain.flows.map((flow) => ({
      from: flow.from,
      to: flow.to,
      commodity: flow.commodity,
      quantity: flow.quantity,
      direction: 'local' as const,
    })),
  );
  for (const fact of facts) {
    if (fact.kind === 'process-output') {
      for (const [commodity, quantity] of Object.entries(fact.outputs))
        localProduction.set(commodity, (localProduction.get(commodity) ?? 0) + quantity);
    } else if (fact.kind === 'port-trade-v3') {
      flows.push({
        from: fact.direction === 'import' ? 'outside' : 'town-port',
        to: fact.direction === 'import' ? 'town-port' : 'outside',
        commodity: fact.commodity,
        quantity: fact.quantity,
        direction: fact.direction,
      });
    }
  }
  const pnlById = new Map(extension.enterprisePnl.map((pnl) => [pnl.enterpriseId, pnl]));
  const members: Record<string, readonly string[]> = {
    'e-mill': ['r-miller'],
    'e-noodle': ['r-noodle'],
    'e-kiln': ['r-brick'],
    'e-grocery': ['r-grocer'],
  };
  const enterprises: SocietyW1Enterprise[] = ['e-mill', 'e-noodle', 'e-kiln', 'e-grocery'].map(
    (enterpriseId) => {
      const pnl = pnlById.get(enterpriseId) as SocietyW1Enterprise['pnl'];
      return {
        enterpriseId,
        status: 'active' as const,
        memberIds: members[enterpriseId] ?? [],
        ...(pnl === undefined ? {} : { pnl }),
        standingOrderIds: extension.standingOrders
          .filter(
            (order) =>
              order.buyerId === enterpriseId ||
              order.sellerId === enterpriseId ||
              (members[enterpriseId] ?? []).includes(order.buyerId) ||
              (members[enterpriseId] ?? []).includes(order.sellerId),
          )
          .map((order) => order.orderId),
      };
    },
  );
  return {
    chains: extension.chains.map((chain) => ({
      id: chain.id,
      commodities: chain.flows.map((flow) => flow.commodity),
    })),
    flows,
    enterprises,
    standingOrders: extension.standingOrders.map((order) => ({
      orderId: order.orderId,
      buyerId: order.buyerId,
      sellerId: order.sellerId,
      ...(order.commodity === undefined ? {} : { commodity: order.commodity }),
      status: order.status,
      ...('stopReason' in order && order.stopReason !== undefined
        ? { stopReason: order.stopReason }
        : {}),
      ...('lastExecution' in order && order.lastExecution !== undefined
        ? { lastExecution: order.lastExecution }
        : {}),
    })),
    importSubstitution: extension.importSubstitution,
    transfers: facts
      .filter(
        (fact): fact is Extract<ObservationFactV2, { kind: 'transfer-posting' }> =>
          fact.kind === 'transfer-posting',
      )
      .map((fact) => ({
        ruleId: fact.ruleId,
        transferKind: fact.transferKind,
        period: fact.period,
        amount: fact.amount,
        accountId: fact.accountId,
        ...(fact.householdId === undefined ? {} : { householdId: fact.householdId }),
      })),
    reportPeriods: facts
      .filter(
        (fact): fact is Extract<ObservationFactV2, { kind: 'report-period' }> =>
          fact.kind === 'report-period',
      )
      .map((fact) => ({
        period: fact.period,
        from: fact.from,
        to: fact.to,
        ...(fact.enterpriseIds === undefined ? {} : { enterpriseIds: fact.enterpriseIds }),
        ...(fact.householdIds === undefined ? {} : { householdIds: fact.householdIds }),
      })),
    localProduction: [...localProduction.entries()]
      .map(([commodity, quantity]) => ({ commodity, quantity }))
      .sort((a, b) => a.commodity.localeCompare(b.commodity)),
  };
};

/** The `society-observation-v1` document the front-end renders. */
export const countyObservationFixture = (): SocietyObservationDocument => ({
  version: {
    contract: 'society-observation-v1',
    facts: 'observation-facts-v2',
    schema: 1,
  },
  meta: {
    townId: 'w1-county-fixture',
    seed: SEED,
    manifestDigest: MANIFEST_DIGEST,
    definitionId: 'county-town-2024-v1',
    definitionDigest: DEFINITION_DIGEST,
    policyVersions: {
      'production-process-v2': 'production-process-v2',
      'outside-port-v3': 'outside-port-v3',
      'standing-orders-v1': 'standing-orders-v1',
      'secured-credit-v1': 'secured-credit-v1',
    },
    evidence: 'scripted-fixture',
    mode: 'replay',
    simulationTime: DAY_MS * 14,
    revision: 14,
    generatedWith: { driver: 'deterministic-fixture-generator' },
  },
  overview: {
    population: { residents: PEOPLE.length, visitors: 0 },
    enterprises: { open: 4, founded: 4, closed: 0, bankrupt: 0 },
    moneySupply: 30_000,
    currency: CURRENCY,
    trades: { total: 8, insideTown: 6 },
    speech: { inPerson: 2, directMessages: 0 },
  },
  frames: [
    {
      at: DAY_MS * 14,
      commit: 14,
      people: PEOPLE.map((person) => ({
        residentId: person.id,
        displayName: person.name,
        category: 'resident' as const,
        locationId: person.locationId,
        activity: { stage: person.stage, since: DAY_MS * 14 },
        physiology: { energy: 70, satiety: 60, health: 100 },
      })),
      places: PLACES.map((place) => ({
        locationId: place.locationId,
        present: PEOPLE.filter((person) => person.locationId === place.locationId).length,
        arrivals: 1,
      })),
    },
  ],
  places: PLACES.map((place) => ({
    locationId: place.locationId,
    displayName: place.displayName,
    kind: place.kind,
    present: PEOPLE.filter((person) => person.locationId === place.locationId).length,
    traffic: [{ at: DAY_MS * 14, arrivals: 1, present: 1 }],
    residential: place.residential,
  })),
  moneyFlow: {
    currency: CURRENCY,
    window: { from: 0, to: DAY_MS * 14 },
    sectors: [
      { sector: 'household', balance: 12_000, inflow: 2_000, outflow: 1_000 },
      { sector: 'enterprise', balance: 9_000, inflow: 1_000, outflow: 800 },
      { sector: 'treasury', balance: 8_000, inflow: 2_000, outflow: 0 },
      { sector: 'bank', balance: 1_000, inflow: 200, outflow: 0 },
      { sector: 'outside', balance: 0, inflow: 52, outflow: 75 },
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
  brains: {
    available: false,
    window: { from: 0, to: DAY_MS * 14 },
    residentDays: 0,
    wakes: { total: 0, byReason: [], perResidentDay: null },
    requests: { total: 0, perResidentDay: null, rejected: 0, rejectionReasons: [] },
    byCategory: [],
  },
  residents: cards(),
  w1: w1Section(),
});

/** The W1-only fields the observer contract does not carry yet (Track O reads them). */
export const countyW1Fixture = () => ({
  version: W1_COUNTY_FIXTURE_VERSION,
  evidence: 'scripted-fixture' as const,
  chains: [
    {
      id: 'field-to-noodle',
      flows: [
        { from: 'r-farmer', to: 'r-miller', commodity: 'grain', quantity: 40 },
        { from: 'r-miller', to: 'r-noodle', commodity: 'flour', quantity: 30 },
        { from: 'r-noodle', to: 'r-house-a2', commodity: 'noodles', quantity: 1 },
      ],
    },
    {
      id: 'forest-to-house',
      flows: [
        { from: 'r-brick', to: 'r-mason', commodity: 'bricks', quantity: 100 },
        { from: 'r-brick', to: 'r-mason', commodity: 'planks', quantity: 20 },
        { from: 'r-mason', to: 'r-house-a1', commodity: 'repair', quantity: 1 },
      ],
    },
  ],
  enterprisePnl: [
    {
      contract: 'enterprise-pnl-v1' as const,
      convention:
        'tool wear is amortised at purchase cost; spoilage is a loss; tax is the amount recorded as paid',
      enterpriseId: 'e-mill',
      from: 0,
      to: DAY_MS * 30,
      currency: CURRENCY,
      revenue: 1_800,
      inputCost: [{ commodity: 'grain', amount: 600 }],
      wages: 300,
      rent: 100,
      interest: 0,
      tax: 54,
      toolWear: 20,
      spoilage: 12,
      net: 714,
    },
    {
      contract: 'enterprise-pnl-v1' as const,
      convention:
        'tool wear is amortised at purchase cost; spoilage is a loss; tax is the amount recorded as paid',
      enterpriseId: 'e-noodle',
      from: 0,
      to: DAY_MS * 30,
      currency: CURRENCY,
      revenue: 3_000,
      inputCost: [
        { commodity: 'flour', amount: 900 },
        { commodity: 'fuel', amount: 200 },
      ],
      wages: 600,
      rent: 300,
      interest: 40,
      tax: 90,
      toolWear: 30,
      spoilage: 10,
      net: 830,
    },
  ],
  householdLedger: [
    {
      contract: 'household-ledger-v1' as const,
      convention:
        "the ledger folds only this household's committed entries; transfers between members are shown, not netted away",
      householdId: 'household-chen',
      from: 0,
      to: DAY_MS * 30,
      currency: CURRENCY,
      income: [
        { category: 'wages' as const, amount: 1_200 },
        { category: 'remittance' as const, amount: 800 },
      ],
      expense: [
        { category: 'consumption' as const, amount: 700 },
        { category: 'rent' as const, amount: 300 },
      ],
      net: 1_000,
    },
  ],
  standingOrders: [
    {
      orderId: 'order-flour',
      buyerId: 'r-noodle',
      sellerId: 'r-miller',
      commodity: 'flour',
      status: 'executed' as const,
      lastExecution: { quantity: 5, unitPrice: 6, total: 30 },
    },
    {
      orderId: 'order-grain',
      buyerId: 'r-miller',
      sellerId: 'r-grocer',
      commodity: 'grain',
      status: 'stopped' as const,
      stopReason: 'price-above-limit',
    },
  ],
  importSubstitution: [
    {
      commodity: 'flour',
      windows: [
        { period: '2026-10', imported: 60, domestic: 20, importShare: 0.75 },
        { period: '2026-11', imported: 45, domestic: 40, importShare: 0.529 },
        { period: '2026-12', imported: 20, domestic: 70, importShare: 0.222 },
      ],
    },
    {
      commodity: 'bricks',
      windows: [
        { period: '2026-10', imported: 0, domestic: 80, importShare: 0 },
        { period: '2026-11', imported: 0, domestic: 90, importShare: 0 },
        { period: '2026-12', imported: 0, domestic: 100, importShare: 0 },
      ],
    },
  ],
});
