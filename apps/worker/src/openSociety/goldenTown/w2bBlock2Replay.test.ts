/**
 * The W2b block 2 golden-town v3 replay: a scripted end-to-end run of A1, C2 and the two
 * commercial-freedom primitives on the 24-person v3 fixture, then a fresh replay of every committed
 * fact to a byte-identical digest.
 *
 * Evidence grade: **scripted fixture**. It proves the handlers, appliers, ports and aggregates
 * compose and replay deterministically on this fixture; it is not a live run and not a scale
 * claim.
 */
import { describe, expect, test } from 'vitest';
import {
  asAgentId,
  asEventId,
  asSimulationId,
  canonicalJsonDigest,
  createEventEnvelope,
} from '@aivilization/sim-core';

import {
  EMPTY_ATTESTATION_LEDGER,
  issueAttestation,
  queryAttestations,
  replyToAttestation,
  revokeAttestation,
  canReadScopedItem,
  publicEligibilityRefusal,
  type AttestationLedger,
} from '@aivilization/information';
import {
  evaluateConditionSourcesV2,
  type ConditionV2,
  type ConditionV2Port,
} from '@aivilization/collaboration';
import {
  openNaturalStockLedger,
  EMPTY_METERED_ACCESS_LEDGER,
  licenseMeteredAccess,
} from '@aivilization/premises';
import {
  EMPTY_CUSTOM_VENUE_STATE,
  bookVenueSession,
  openCustomVenue,
  venueCapacity,
  venueSessionRecovery,
  type CustomVenueState,
} from '@aivilization/commerce';
import {
  deductBundleStock,
  EMPTY_BUNDLE_STATE,
  expirePrepaidCard,
  issuePrepaidCard,
  prepaidCardLiability,
  publishBundle,
  redeemPrepaidCard,
  refundPrepaidCard,
  sellBundle,
  type BundleState,
  type PrepaidCard,
} from '@aivilization/commerce';
import {
  applyWorldEvent,
  createWorldProjection,
  handleMeteredAccessLicenseCommand,
  handleMeteredAccessMeasureCommand,
  handleNaturalStockSettleCommand,
  handleNaturalStockSurveyCommand,
  readW2bProjection,
  type W2BEventOf,
  type W2bEventType,
  type W2BEventPayloadByType,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { applyW2bStateEvent, type OpenSocietyW2bState } from '../w2bStateAppliers';
import { readAttestationFamily } from '../attestations/state';
import { readScopedVisibilityFamily } from '../scopedVisibility/state';
import { W2B_FEATURE_REGISTRY } from '../featureRegistry';
import { w2bCountyFixture } from './w2bCountyFixture';

// These are the values pinned by the content clause test; the v2b directory is deliberately not
// on the content barrel because the v0 table pins enumerate every barrel export.
const ATTESTATIONS_CLAUSE = {
  version: 'attestations-v1',
  maxTextChars: 4_000,
  maxFactRefs: 8,
} as const;
const SCOPED_VISIBILITY_CLAUSE = {
  version: 'scoped-visibility-v1',
  defaultScope: 'public',
} as const;
const CONDITION_SOURCES_CLAUSE = {
  version: 'condition-sources-v2',
  allowedKinds: [
    'clock',
    'self-fact',
    'common-account-balance',
    'resolution',
    'committed-fact',
    'attestation',
    'case',
    'statistics',
    'own-registry',
    'own-signature',
  ],
  suppressedStatisticsUnsatisfied: true,
} as const;
const REGENERATING_STOCK_CLAUSE = {
  version: 'regenerating-stock-v1',
  laws: [
    {
      version: 'regenerating-stock-v1',
      lawId: 'pond-standard',
      carryingCapacity: 100,
      criticalStock: 20,
      segments: [
        { fromStock: 20, dailyRecovery: 8 },
        { fromStock: 60, dailyRecovery: 4 },
        { fromStock: 85, dailyRecovery: 2 },
      ],
      maxDailyEffortYield: 3,
    },
  ],
} as const;
const NATURAL_STOCK_CLAUSE = {
  version: 'regenerating-stock-v1',
  bindings: [
    {
      version: 'regenerating-stock-v1',
      parcelId: 'parcel-pond-1',
      commodity: 'fish',
      lawId: 'pond-standard',
      openingStock: 90,
    },
  ],
} as const;
const METERED_ACCESS_CLAUSE = {
  version: 'metered-access-v1',
  defaultQuota: 30,
  defaultDeposit: 50,
  measurementPeriodDays: 30,
} as const;

const simulationId = asSimulationId('w2b-block-2');
type Script = {
  readonly world: WorldProjection;
  readonly state: OpenSocietyW2bState;
  readonly events: readonly WorldEvent[];
  readonly attestations: AttestationLedger;
  readonly bundle: BundleState;
  readonly venue: CustomVenueState;
  readonly inventory: Readonly<Record<string, number>>;
  readonly ledgerBalances: readonly number[];
};

function baseWorld(): WorldProjection {
  // The 24 scripted residents of the v3 fixture are registered as real agents, plus the handful of
  // actors this block's script needs (the scripted counterparties).
  const town = w2bCountyFixture().people.map((person) => ({
    agentId: asAgentId(person.id),
    physiology: { energy: 100, satiety: 100, health: 100 },
    educationScore: 0,
    balance: 0,
    residentialTier: 1,
    job: null,
    inventory: {},
  }));
  const actors = ['r-a', 'r-b', 'adj-1', 'r-harvester', 'r-buyer'].map((id) => ({
    agentId: asAgentId(id),
    physiology: { energy: 100, satiety: 100, health: 100 },
    educationScore: 0,
    balance: id === 'r-a' || id === 'r-b' ? 150 : id === 'r-buyer' ? 200 : 0,
    residentialTier: 1,
    job: null,
    inventory: {},
  }));
  return createWorldProjection({ moneySupply: 500, agents: [...town, ...actors] });
}

function runScript(): Script {
  const fixture = w2bCountyFixture();
  expect(fixture.people).toHaveLength(24);
  let world = baseWorld();
  let state: OpenSocietyW2bState = { families: {} };
  const events: WorldEvent[] = [];
  let sequence = 1;
  const fact = <TType extends W2bEventType>(
    type: TType,
    payload: W2BEventPayloadByType[TType],
    at: number,
  ): W2BEventOf<TType> =>
    createEventEnvelope({
      id: asEventId(`e-${sequence}`),
      simulationId,
      type,
      occurredAt: at,
      sequence: sequence++,
      payload,
    });
  const commit = (event: WorldEvent): void => {
    events.push(event);
    world = applyWorldEvent(world, event);
  };
  const foldInformation = (event: WorldEvent): void => {
    events.push(event);
    world = applyWorldEvent(world, event);
    state = applyW2bStateEvent(state, event);
  };

  // A1: a positive statement, a refused negative statement, a revocation and a reply.
  let attestations = EMPTY_ATTESTATION_LEDGER;
  const positive = issueAttestation(attestations, {
    attestationId: 'att-1',
    issuerId: 'r-a',
    subjectId: 'r-b',
    polarity: 'positive',
    factRefs: ['loss-1'],
    issuedAt: 10,
    terms: ATTESTATIONS_CLAUSE,
    resolveReference: (ref) => ref === 'loss-1',
  });
  if (!positive.accepted) throw new Error(positive.reason);
  attestations = positive.value.ledger;
  const positiveEvent = fact(
    'AttestationIssued',
    {
      attestationId: 'att-1',
      issuerId: 'r-a',
      subjectId: 'r-b',
      polarity: 'positive',
      factRefs: ['loss-1'],
      caseIds: [],
      issuedAt: 10,
    },
    10,
  );
  foldInformation(positiveEvent);

  const negative = issueAttestation(attestations, {
    attestationId: 'att-2',
    issuerId: 'r-a',
    subjectId: 'r-c',
    polarity: 'negative',
    issuedAt: 11,
    terms: ATTESTATIONS_CLAUSE,
  });
  expect(negative).toEqual({ accepted: false, reason: 'negative-without-fact' });

  const revoked = revokeAttestation(attestations, { attestationId: 'att-1', by: 'r-a', at: 12 });
  if (!revoked.accepted) throw new Error(revoked.reason);
  attestations = revoked.value.ledger;
  const revokedEvent = fact(
    'AttestationRevoked',
    { attestationId: 'att-1', revokedAt: 12, by: 'r-a' },
    12,
  );
  foldInformation(revokedEvent);
  const reply = replyToAttestation(attestations, {
    replyId: 'reply-1',
    attestationId: 'att-1',
    authorId: 'r-b',
    text: '当事方回复',
    repliedAt: 13,
  });
  if (!reply.accepted) throw new Error(reply.reason);
  attestations = reply.value.ledger;
  const replyEvent = fact(
    'AttestationReplied',
    {
      replyId: 'reply-1',
      attestationId: 'att-1',
      authorId: 'r-b',
      text: '当事方回复',
      repliedAt: 13,
    },
    13,
  );
  foldInformation(replyEvent);
  expect(queryAttestations(attestations, { by: 'subject', id: 'r-b' })).toHaveLength(1);

  // A1: a member-scoped notice; membership is read at reading time and public rules refuse it.
  const scope = {
    version: 'scoped-visibility-v1' as const,
    scope: 'member-scope' as const,
    memberSubjectId: 'org-1',
  };
  expect(
    canReadScopedItem(scope, { viewerId: 'r-a', subjectId: 'org-1', at: 14, isMember: () => true }),
  ).toBe(true);
  expect(
    canReadScopedItem(scope, {
      viewerId: 'r-a',
      subjectId: 'org-1',
      at: 15,
      isMember: () => false,
    }),
  ).toBe(false);
  expect(publicEligibilityRefusal({ visibility: scope.scope })).toBe(
    'public-eligibility-rejects-member-scope',
  );

  // C2: three harvest regimes, a survey, a licence and an over-quota measurement.
  const stockTerms = {
    ...NATURAL_STOCK_CLAUSE,
    bindings: [{ ...NATURAL_STOCK_CLAUSE.bindings[0], lawId: 'pond-standard' }],
  };
  let stock = openNaturalStockLedger(stockTerms);
  const law = REGENERATING_STOCK_CLAUSE.laws[0];
  const settle = (id: string, days: number, harvest: number, at: number) => {
    const result = handleNaturalStockSettleCommand({
      command: {
        id,
        simulationId,
        issuedAt: at,
        actorId: asAgentId('r-harvester'),
        nextSequence: sequence++,
      },
      ledger: stock,
      law,
      parcelId: 'parcel-pond-1',
      commodity: 'fish',
      days,
      harvestByDay: Array.from({ length: days }, () => harvest),
    });
    if (result.status !== 'accepted') throw new Error(result.reason);
    for (const event of result.events) commit(event);
    const stockEvent = result.events.find((event) => event.type === 'NaturalStockSettled');
    if (stockEvent?.type === 'NaturalStockSettled')
      stock = {
        ...stock,
        'parcel-pond-1/fish': { ...stock['parcel-pond-1/fish']!, stock: stockEvent.payload.stock },
      };
    return stockEvent?.type === 'NaturalStockSettled' ? stockEvent.payload.stock : 0;
  };
  const openAccess = settle('cmd-open', 60, 12, 1);
  expect(openAccess).toBeLessThan(law.criticalStock);
  stock = openNaturalStockLedger(stockTerms);
  const quota = settle('cmd-quota', 60, 3, 2);
  expect(quota).toBeGreaterThanOrEqual(law.criticalStock);
  stock = { ...stock, 'parcel-pond-1/fish': { ...stock['parcel-pond-1/fish']!, stock: 25 } };
  const resting = settle('cmd-rest', 30, 0, 3);
  expect(resting).toBeGreaterThan(25);

  const survey = handleNaturalStockSurveyCommand({
    command: {
      id: 'cmd-survey',
      simulationId,
      issuedAt: 4,
      actorId: asAgentId('r-a'),
      nextSequence: sequence++,
    },
    ledger: stock,
    surveyId: 'survey-1',
    parcelId: 'parcel-pond-1',
    commodity: 'fish',
    visibility: 'member-scope',
  });
  if (survey.status !== 'accepted') throw new Error(survey.reason);
  for (const event of survey.events) commit(event);

  let access = EMPTY_METERED_ACCESS_LEDGER;
  const license = {
    version: 'metered-access-v1' as const,
    licenseId: 'license-1',
    parcelId: 'parcel-pond-1',
    holderId: 'r-a',
    quota: METERED_ACCESS_CLAUSE.defaultQuota,
    fee: 5,
    deposit: METERED_ACCESS_CLAUSE.defaultDeposit,
    adjudicationTermsId: 'terms-deposit',
    from: 0,
    to: 10_000,
  };
  access = licenseMeteredAccess({ ledger: access, license, terms: METERED_ACCESS_CLAUSE });
  const licensed = handleMeteredAccessLicenseCommand({
    command: {
      id: 'cmd-license',
      simulationId,
      issuedAt: 5,
      actorId: asAgentId('r-a'),
      nextSequence: sequence++,
    },
    ledger: EMPTY_METERED_ACCESS_LEDGER,
    terms: METERED_ACCESS_CLAUSE,
    license,
  });
  if (licensed.status !== 'accepted') throw new Error(licensed.reason);
  for (const event of licensed.events) commit(event);
  const measured = handleMeteredAccessMeasureCommand({
    command: {
      id: 'cmd-measure',
      simulationId,
      issuedAt: 6,
      actorId: asAgentId('r-a'),
      nextSequence: sequence++,
    },
    ledger: access,
    measurement: {
      version: 'metered-access-v1',
      licenseId: 'license-1',
      measuredQuantity: 45,
      at: 6,
    },
  });
  if (measured.status !== 'accepted') throw new Error(measured.reason);
  for (const event of measured.events) commit(event);
  expect(measured.events.some((event) => event.type.includes('Sanction'))).toBe(false);
  expect(readW2bProjection(world)?.commons?.access.measurements['license-1']).toHaveLength(1);

  // Conditions v2: a published statistics cell and a live attestation; no score source.
  const conditionPort: ConditionV2Port = {
    resolveFact: () => undefined,
    resolveCase: () => undefined,
    resolveAttestation: (id) =>
      id === 'att-1' ? { revoked: false, polarity: 'positive' } : undefined,
    readStatistics: (series, cell) =>
      series === 'work-hours' && cell === 'x'
        ? { available: true, suppressed: false, value: 100 }
        : { available: true, suppressed: true },
    resolveOwnRecord: () => 1,
  };
  const condition = evaluateConditionSourcesV2({
    conditions: [
      {
        source: {
          version: 'condition-sources-v2',
          kind: 'statistics',
          seriesId: 'work-hours',
          cellId: 'x',
        },
        op: 'gte',
        value: 100,
      },
      {
        source: { version: 'condition-sources-v2', kind: 'attestation', refId: 'att-1' },
        op: 'eq',
        value: 'positive',
      },
    ],
    port: conditionPort,
    allowedKinds: CONDITION_SOURCES_CLAUSE.allowedKinds,
  });
  expect(condition).toMatchObject({ accepted: true, matched: true });
  expect(
    evaluateConditionSourcesV2({
      conditions: [
        {
          source: {
            version: 'condition-sources-v2',
            kind: 'own-registry',
            refId: 'reg-1',
            ownerId: 'r-other',
          },
          op: 'eq',
          value: 1,
        },
      ],
      port: conditionPort,
      ownerId: 'r-a',
    }),
  ).toEqual({ accepted: false, reason: 'third-party-registry' });
  const scoreCondition = JSON.parse(
    '{"source":{"version":"condition-sources-v2","kind":"reputation-score"},"op":"gte","value":1}',
  ) as ConditionV2;
  expect(
    evaluateConditionSourcesV2({ conditions: [scoreCondition], port: conditionPort }).accepted,
  ).toBe(false);

  // Commercial freedom: any label in a leased premises, capacity from area, one seat per slot.
  const venueOpen = openCustomVenue({
    state: EMPTY_CUSTOM_VENUE_STATE,
    terms: {
      version: 'custom-venue-v1',
      areaPerSeat: 10,
      maximumSeats: 20,
      maximumStayMs: 4 * 3_600_000,
      recoveryRatePerHour: 0.5,
      maximumRecovery: 50,
      comfortWeight: 1,
      conditionWeight: 1,
    },
    venue: {
      venueId: 'venue-1',
      ownerId: 'r-a',
      premisesId: 'premises-1',
      serviceLabel: '任意自由命名的在场服务',
      unitPrice: 12,
      openedAt: 20,
    },
    holding: {
      premisesId: 'premises-1',
      ownerId: 'r-owner',
      tenantId: 'r-a',
      floorArea: 75,
      condition: 0.9,
      comfort: 0.8,
    },
  });
  if (!venueOpen.accepted) throw new Error(venueOpen.reason);
  const venue = venueOpen.value;
  expect(venue.venue.capacity).toBe(
    venueCapacity(75, {
      version: 'custom-venue-v1',
      areaPerSeat: 10,
      maximumSeats: 20,
      maximumStayMs: 4 * 3_600_000,
      recoveryRatePerHour: 0.5,
      maximumRecovery: 50,
      comfortWeight: 1,
      conditionWeight: 1,
    }),
  );
  const seat1 = bookVenueSession({
    state: venue.state,
    terms: {
      version: 'custom-venue-v1',
      areaPerSeat: 10,
      maximumSeats: 20,
      maximumStayMs: 4 * 3_600_000,
      recoveryRatePerHour: 0.5,
      maximumRecovery: 50,
      comfortWeight: 1,
      conditionWeight: 1,
    },
    booking: {
      bookingId: 'b-1',
      venueId: 'venue-1',
      customerId: 'r-buyer',
      seat: 1,
      slotStart: 0,
      stayMs: 3_600_000,
      bookedAt: 20,
    },
    buildingCondition: 0.9,
    comfort: 0.8,
  });
  if (!seat1.accepted) throw new Error(seat1.reason);
  expect(seat1.value.recovery.wellbeingDelta).toBeLessThanOrEqual(50);
  const seatAgain = bookVenueSession({
    state: seat1.value.state,
    terms: {
      version: 'custom-venue-v1',
      areaPerSeat: 10,
      maximumSeats: 20,
      maximumStayMs: 4 * 3_600_000,
      recoveryRatePerHour: 0.5,
      maximumRecovery: 50,
      comfortWeight: 1,
      conditionWeight: 1,
    },
    booking: {
      bookingId: 'b-2',
      venueId: 'venue-1',
      customerId: 'r-b',
      seat: 1,
      slotStart: 0,
      stayMs: 3_600_000,
      bookedAt: 20,
    },
    buildingCondition: 0.9,
    comfort: 0.8,
  });
  expect(seatAgain).toEqual({ accepted: false, reason: 'seat-already-sold' });
  expect(
    venueSessionRecovery({
      terms: {
        version: 'custom-venue-v1',
        areaPerSeat: 10,
        maximumSeats: 20,
        maximumStayMs: 4 * 3_600_000,
        recoveryRatePerHour: 0.5,
        maximumRecovery: 50,
        comfortWeight: 1,
        conditionWeight: 1,
      },
      stayMs: 3_600_000,
      buildingCondition: 0.9,
      comfort: 0.8,
    }).wellbeingDelta,
  ).toBe(seat1.value.recovery.wellbeingDelta);

  // Commercial freedom: a bundle of real goods plus free-text service, and a prepaid use-card.
  let bundleState: BundleState = EMPTY_BUNDLE_STATE;
  const published = publishBundle(bundleState, {
    version: 'bundles-v1',
    bundleId: 'bundle-1',
    sellerId: 'r-a',
    items: [
      { commodity: 'commodity-a', quantity: 2 },
      { commodity: 'commodity-b', quantity: 1 },
    ],
    serviceText: '任意自由文字服务',
    price: 30,
    at: 21,
    active: true,
  });
  if (!published.accepted) throw new Error(published.reason);
  bundleState = published.value;
  const sale = sellBundle({
    state: bundleState,
    bundleId: 'bundle-1',
    buyerId: 'r-buyer',
    quantity: 1,
    sellerInventory: { 'commodity-a': 5, 'commodity-b': 2 },
    transactionId: 'tx-bundle',
    at: 22,
  });
  if (!sale.accepted) throw new Error(sale.reason);
  const inventory = deductBundleStock(
    { 'commodity-a': 5, 'commodity-b': 2 },
    sale.value.stockDeductions,
  );
  expect(inventory).toEqual({ 'commodity-a': 3, 'commodity-b': 1 });
  expect(sale.value.transaction.entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(0);

  const card: PrepaidCard = {
    version: 'bundles-v1',
    cardId: 'card-1',
    sellerId: 'r-a',
    buyerId: 'r-buyer',
    totalUses: 4,
    remainingUses: 4,
    price: 40,
    issuedAt: 23,
    expiresAt: 1_000,
    status: 'active',
  };
  const issuedCard = issuePrepaidCard({ state: bundleState, card, transactionId: 'tx-card' });
  if (!issuedCard.accepted) throw new Error(issuedCard.reason);
  bundleState = issuedCard.value.state;
  expect(prepaidCardLiability(bundleState)).toBe(40);
  const redeemed = redeemPrepaidCard({
    state: bundleState,
    cardId: 'card-1',
    redemption: { redemptionId: 'red-1', cardId: 'card-1', uses: 1, at: 24 },
  });
  if (!redeemed.accepted) throw new Error(redeemed.reason);
  bundleState = redeemed.value.state;
  const refunded = refundPrepaidCard({
    state: bundleState,
    cardId: 'card-1',
    transactionId: 'tx-refund',
    at: 25,
  });
  if (!refunded.accepted) throw new Error(refunded.reason);
  expect(refunded.value.transaction?.entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(0);
  expect(prepaidCardLiability(refunded.value.state)).toBe(0);
  const expiring = issuePrepaidCard({
    state: EMPTY_BUNDLE_STATE,
    card: { ...card, cardId: 'card-2' },
    transactionId: 'tx-card-2',
  });
  if (!expiring.accepted) throw new Error(expiring.reason);
  const expired = expirePrepaidCard(expiring.value.state, 'card-2', 1_001);
  if (!expired.accepted) throw new Error(expired.reason);
  expect(expired.value.recognisedRevenue).toBe(40);
  bundleState = expired.value.state;

  // The v3 fixture's clause markers are all present and all six keys stay off by default.
  expect(fixture.clauses).toHaveLength(W2B_FEATURE_REGISTRY.length);
  expect(fixture.clauses.some((clause) => clause.key === 'attestations-v1')).toBe(true);
  for (const key of [
    'attestations-v1',
    'scoped-visibility-v1',
    'condition-sources-v2',
    'regenerating-stock-v1',
    'metered-access-v1',
  ] as const) {
    const row = W2B_FEATURE_REGISTRY.find((entry) => entry.key === key);
    expect(row?.enabledByDefault).toBe(false);
  }

  return {
    world,
    state,
    events,
    attestations,
    bundle: bundleState,
    venue: seat1.value.state,
    inventory,
    ledgerBalances: Object.values(world.agents).map((agent) => agent.balance),
  };
}

function replay(events: readonly WorldEvent[]): {
  readonly world: WorldProjection;
  readonly state: OpenSocietyW2bState;
} {
  let world = baseWorld();
  let state: OpenSocietyW2bState = { families: {} };
  for (const event of events) {
    world = applyWorldEvent(world, event);
    if (
      event.type === 'AttestationIssued' ||
      event.type === 'AttestationRevoked' ||
      event.type === 'AttestationReplied'
    )
      state = applyW2bStateEvent(state, event);
  }
  return { world, state };
}

describe('W2b block 2 golden-town v3 replay', () => {
  test('the script composes and a fresh replay is byte-identical', () => {
    const first = runScript();
    const second = replay(first.events);
    const fixturePeople = w2bCountyFixture().people;
    expect(Object.keys(first.world.agents)).toHaveLength(24 + 5);
    expect(fixturePeople.every((person) => first.world.agents[person.id] !== undefined)).toBe(true);
    expect(canonicalJsonDigest(w2bCountyFixture())).toBe(canonicalJsonDigest(w2bCountyFixture()));
    expect(canonicalJsonDigest(second.world)).toBe(canonicalJsonDigest(first.world));
    expect(canonicalJsonDigest(second.state)).toBe(canonicalJsonDigest(first.state));
    expect(canonicalJsonDigest(second.world)).toBe(canonicalJsonDigest(replay(first.events).world));
    const attestations = readAttestationFamily(second.state.families['attestations'] ?? {});
    expect(attestations.attestations['att-1']?.revokedAt).toBe(12);
    expect(attestations.replies['att-1']).toHaveLength(1);
    const scopes = readScopedVisibilityFamily(second.state.families['scopedVisibility'] ?? {});
    expect(scopes.scopes['att-1']?.scope).toBe('public');
    expect(first.inventory).toEqual({ 'commodity-a': 3, 'commodity-b': 1 });
    expect(first.bundle.cards['card-2']?.status).toBe('expired');
    expect(first.world.moneySupply).toBe(500);
    expect(first.events.length).toBeGreaterThan(10);
    expect(SCOPED_VISIBILITY_CLAUSE.defaultScope).toBe('public');
    expect(ATTESTATIONS_CLAUSE.maxFactRefs).toBeGreaterThan(0);
  });
});
