/**
 * Golden-town v2 end-to-end attribute scenario (W2a Track K, RFC §10).
 *
 * The 24-person scripted county produces hidden-quality batches, reveals one on site and one on
 * use, refuses a remote inspection, prices an export by the batch's real attributes, and then
 * replays the whole event list from a fresh projection. The two projections must be byte-identical:
 * this is the "end-to-end run and replay" gate every W2a track owes (RFC §7, §10), not a live town.
 *
 * Evidence: scripted fixture on a deterministic projection. It proves the wiring and replay, not a
 * mature run.
 */
import {
  createMoneyTransfer,
  economicAccount,
  type AttributePortQuote,
} from '@aivilization/economy';
import {
  attributeBatchCardinality,
  attributeBatchEntry,
  emptyMaterialsState,
  type MaterialsPolicy,
} from '@aivilization/materials';
import {
  asAgentId,
  asLocationId,
  canonicalJsonDigest,
  createEventEnvelope,
} from '@aivilization/sim-core';
import {
  applyWorldEvent,
  createWorldProjection,
  deriveAttributeHiddenParameter,
  handleAttributeBatchProducedCommand,
  handleAttributeRevealCommand,
  quoteAttributeBatchExport,
  type W1EventOf,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { quoteAttributeExport } from '@aivilization/economy';
import { w2aCountyFixture } from '../goldenTown/w2aCountyFixture';
import {
  countyV2AttributeDefinition,
  type CountyV2AttributeDefinition,
} from './countyV2AttributeDefinition';

const DAY_MS = 24 * 60 * 60 * 1_000;
const SIMULATION_ID = 'golden-town-v2-attribute-sim';
const SEED = 'county-2024-v2-seed-1';
const PRODUCER = 'r-zhou-mianxiang';
const INSPECTOR = 'r-wu-tang';
const USE_CONSUMER = 'v-traveler-a';
const BATCH_PLACE = 'noodle-shop';

export type GoldenTownV2AttributeScenario = {
  readonly evidence: 'scripted-fixture';
  readonly definitionVersion: string;
  readonly eventCount: number;
  readonly liveDigest: string;
  readonly replayDigest: string;
  readonly byteIdentical: boolean;
  readonly eventTypes: readonly string[];
  readonly mergedNoodleQuantity: number;
  readonly ledgerCardinality: number;
  readonly hiddenTierCount: number;
  readonly inspectionRevealedTo: string;
  readonly useRevealedTo: string;
  readonly remoteInspectionRejected: string;
  readonly exportQuote: AttributePortQuote;
  readonly nominalExportQuote: AttributePortQuote;
  readonly liveProjection: WorldProjection;
  readonly replayProjection: WorldProjection;
  readonly events: readonly WorldEvent[];
};

const materialsPolicy = (): MaterialsPolicy => ({
  version: 'resident-materials-v2',
  control: {
    version: 'resource-control-v1',
    maxOfferHorizonMs: 30 * 86_400_000,
    maxTermsChars: 2_000,
  },
  maxStocksPerController: 8,
  maxStocks: 64,
  maxJobsPerStock: 8,
  maxJobs: 64,
  maxKinds: 16,
  maxQuantity: 100_000,
  maxBatch: 1_000,
  maxWorkers: 8,
  maxShiftMs: 8 * 60 * 60 * 1_000,
  settlementIntervalMs: 60 * 1_000,
  recipes: [
    {
      id: 'golden-noodle-recipe',
      version: 'recipe-v1',
      inputs: { flour: 1 },
      outputs: { noodles: 1 },
      workMs: 1_000,
      energyCost: 0,
      satietyCost: 0,
      minResidentialTier: 1,
    },
  ],
});

/** Build the deterministic starting projection the fixture describes. */
export function createGoldenTownV2Projection(): WorldProjection {
  const fixture = w2aCountyFixture();
  const placeIds = [
    ...new Set([
      ...fixture.nameTables.places,
      ...fixture.people.map((person) => person.placeId),
      ...fixture.waste.stops,
    ]),
  ].sort();
  const locations = placeIds.map((locationId) => ({
    locationId: asLocationId(locationId),
    name: locationId,
    kind: 'production' as const,
    activityAffinities: [],
    capacity: null,
  }));
  // `asAgentId`/`asLocationId` brand the two id spaces; the fixture uses one string table for both.
  const agents = fixture.people.map((person) => {
    const isProducer = person.id === PRODUCER;
    return {
      agentId: asAgentId(person.id),
      locationId: asLocationId(person.placeId),
      physiology: { energy: 100, satiety: 100, health: 100 },
      educationScore: 0,
      balance: isProducer ? 1_000 : 100,
      residentialTier: 1,
      job: person.role,
      inventory: isProducer ? { noodles: 11 } : {},
    };
  });
  const projection = createWorldProjection({
    agents,
    locations,
    moneySupply: 1_000 + 100 * (fixture.people.length - 1),
    clock: { now: 0, tickDurationMs: 1_000 },
  });
  return { ...projection, materials: emptyMaterialsState(materialsPolicy()) };
}

function requireAccepted<
  T extends { readonly status: 'accepted' } | { readonly status: 'rejected' },
>(result: T): Extract<T, { readonly status: 'accepted' }> {
  if (result.status !== 'accepted')
    throw new Error(
      `golden-town-v2-attribute-rejected:${String((result as { reason?: string }).reason)}`,
    );
  return result as Extract<T, { readonly status: 'accepted' }>;
}

/** Run the scenario once and replay it from the same start; return both projections. */
export function runGoldenTownV2AttributeScenario(
  definition: CountyV2AttributeDefinition = countyV2AttributeDefinition(),
): GoldenTownV2AttributeScenario {
  const start = createGoldenTownV2Projection();
  let live = start;
  const events: WorldEvent[] = [];
  let sequence = 1;
  const record = (event: WorldEvent): void => {
    events.push(event);
    live = applyWorldEvent(live, event);
    sequence += 1;
  };

  const { attributeSpace, combinationLaws, hedonicPricing, qualityTiers } = definition;
  const produce = (
    id: string,
    at: number,
    quantity: number,
    qualityTier: number,
    processId: string,
  ) => {
    const result = requireAccepted(
      handleAttributeBatchProducedCommand({
        command: {
          id,
          simulationId: SIMULATION_ID,
          issuedAt: at,
          actorId: PRODUCER,
          payload: {
            ownerId: PRODUCER,
            commodity: 'noodles',
            quantity,
            lawId: 'cook-noodles',
            inputs: [
              { commodity: 'flour', quantity: 9 },
              { commodity: 'water', quantity: 1 },
            ],
            placeId: BATCH_PLACE,
            processId,
            techniqueValue: 0.5,
            hiddenParameter: deriveAttributeHiddenParameter(SEED, 'cook-noodles'),
            mastery: 1,
            qualityTier,
          },
        },
        terms: attributeSpace,
        laws: combinationLaws,
        nextSequence: sequence,
      }),
    );
    record(result.event);
    return result;
  };

  const first = produce('cmd-produce-a', 6 * DAY_MS, 9, 1, 'proc-noodle-a');
  produce('cmd-produce-b', 6 * DAY_MS + 1, 3, qualityTiers - 1, 'proc-noodle-b');
  // Same law, same slot, same tier: this merges into the first entry by quantized key.
  produce('cmd-produce-c', 6 * DAY_MS + 2, 2, 1, 'proc-noodle-c');

  const inspection = requireAccepted(
    handleAttributeRevealCommand({
      command: {
        id: 'cmd-inspect',
        simulationId: SIMULATION_ID,
        issuedAt: 6 * DAY_MS + 1_800_000,
        actorId: INSPECTOR,
        payload: { batchId: first.batchId, timing: 'on-inspection', remoteOrder: false },
      },
      projection: live,
      nextSequence: sequence,
    }),
  );
  record(inspection.event);

  const remote = handleAttributeRevealCommand({
    command: {
      id: 'cmd-remote-inspect',
      simulationId: SIMULATION_ID,
      issuedAt: 6 * DAY_MS + 1_900_000,
      actorId: USE_CONSUMER,
      payload: { batchId: first.batchId, timing: 'on-inspection', remoteOrder: true },
    },
    projection: live,
    nextSequence: sequence,
  });
  if (remote.status !== 'rejected') throw new Error('remote-inspection-should-not-reveal');

  const use = requireAccepted(
    handleAttributeRevealCommand({
      command: {
        id: 'cmd-use',
        simulationId: SIMULATION_ID,
        issuedAt: 6 * DAY_MS + 2_000_000,
        actorId: USE_CONSUMER,
        payload: { batchId: first.batchId, timing: 'on-use' },
      },
      projection: live,
      nextSequence: sequence,
    }),
  );
  record(use.event);

  const ledger = live.materials?.attributeBatches;
  if (ledger === undefined) throw new Error('golden-town-v2-attribute-ledger-missing');
  const entry = attributeBatchEntry(ledger, first.batchId);
  if (entry === undefined) throw new Error('golden-town-v2-attribute-batch-missing');

  const exportQuote = quoteAttributeBatchExport({
    entry,
    quantity: entry.quantity,
    terms: attributeSpace,
    pricing: hedonicPricing,
  });
  const nominalPoint = attributeSpace.points.find((point) => point.commodity === 'noodles');
  if (nominalPoint === undefined) throw new Error('golden-town-v2-attribute-nominal-point-missing');
  const nominalExportQuote = quoteAttributeExport({
    commodity: 'noodles',
    quantity: entry.quantity,
    pricing: hedonicPricing,
    terms: attributeSpace,
    attributes: nominalPoint.coordinates,
  });

  const exportEvent: W1EventOf<'PortTradeSettledV3'> = createEventEnvelope({
    id: 'cmd-export:noodles:event:0',
    simulationId: SIMULATION_ID,
    commandId: 'cmd-export',
    type: 'PortTradeSettledV3',
    occurredAt: 7 * DAY_MS,
    sequence,
    payload: {
      actorId: PRODUCER,
      commodity: 'noodles',
      direction: 'export',
      quantity: entry.quantity,
      referencePrice: exportQuote.nominalUnitValue,
      unitPrice: exportQuote.unitPrice,
      freight: 0,
      total: exportQuote.total,
      at: 7 * DAY_MS,
      counterparty: 'outside',
      transaction: createMoneyTransfer({
        transactionId: 'cmd-export:noodles:port',
        reason: 'external-trade-export',
        from: economicAccount('external', 'port'),
        to: economicAccount('agent', PRODUCER),
        amount: exportQuote.total,
      }),
    },
  });
  record(exportEvent);

  // Replay everything from the same start.
  let replay = createGoldenTownV2Projection();
  for (const event of events) replay = applyWorldEvent(replay, event);

  const liveDigest = canonicalJsonDigest(live);
  const replayDigest = canonicalJsonDigest(replay);
  const liveLedger = live.materials?.attributeBatches;

  return {
    evidence: 'scripted-fixture',
    definitionVersion: definition.version,
    eventCount: events.length,
    liveDigest,
    replayDigest,
    byteIdentical: JSON.stringify(live) === JSON.stringify(replay),
    eventTypes: events.map((event) => event.type),
    mergedNoodleQuantity: entry.quantity,
    ledgerCardinality: liveLedger === undefined ? 0 : attributeBatchCardinality(liveLedger),
    hiddenTierCount: qualityTiers,
    inspectionRevealedTo: inspection.event.payload.revealedToId ?? '',
    useRevealedTo: use.event.payload.revealedToId ?? '',
    remoteInspectionRejected:
      remote.status === 'rejected' ? remote.reason : 'unexpectedly-accepted',
    exportQuote,
    nominalExportQuote,
    liveProjection: live,
    replayProjection: replay,
    events,
  };
}
