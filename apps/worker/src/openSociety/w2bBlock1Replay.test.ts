/**
 * W2b block-1 golden-town scripted replay (Track R1/I1/S1/M1).
 *
 * Evidence grade: **scripted fixture**. A fresh county-v2 opening (150 residents, 24 firms) is
 * extended with a built-stock ledger and a W2b script; the script is written as committed journal
 * records, replayed twice through the same `applyOpenSocietyCommit` path a live town uses, and read
 * back under `observation-facts-v4`. The risk, loss, insurance and statistics beats are the ones
 * the golden-town v3 fixture names; the seven-section report is checked for shape and zero
 * untranslated facts, with the per-figure hand computation pinned in `societyReport.test.ts`.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { canonicalJsonDigest, createEventEnvelope } from '@aivilization/sim-core';
import {
  accumulatorOf,
  applyBopV3Flow,
  emptyBopV3Totals,
  type BopV3Flow,
  type BoundaryFlow,
  type StatisticsFlow,
} from '@aivilization/economy';
import type { BuiltBuilding, BuiltStockLaw } from '@aivilization/premises';
import {
  applyWorldEvent,
  fireLossFact,
  issueDirectPolicy,
  issueStopLossPolicy,
  publishStatistics,
  requestInsuranceClaim,
  workInjuryLossFact,
  type WorldEvent,
} from '@aivilization/world';
import { buildSocietyReport } from '@aivilization/observability';
import { createTownManifest } from './runProfile';
import { applyOpenSocietyCommit, initialOpenSocietyState } from './state';
import type { OpenSocietyCommit, OpenSocietyManifest } from './types';
import { W2B_FEATURE_KEYS, W2B_FEATURE_REGISTRY } from './featureRegistry';
import { committedWorldEventFlows } from './moneyBoundaryFlows';
import { readObservationFactsV4 } from './observation/facts/translate';

const DAY = 86_400_000;
const SEED = 'w2b-block1-replay-seed-1';

const law: BuiltStockLaw = {
  version: 'built-stock-v1',
  specs: [
    {
      specId: 'county-brick',
      materialCosts: { brick: 2 },
      maxFloors: 3,
      maxFloorAreaM2: 120,
      designLifeMs: 50 * 365 * DAY,
    },
  ],
};

const building: BuiltBuilding = {
  version: 'built-stock-v1',
  buildingId: 'w2b-building-1',
  parcelId: 'w2b-parcel-1',
  specId: 'county-brick',
  floors: [
    { level: 0, areaM2: 60, use: 'commercial' },
    { level: 1, areaM2: 40, use: 'residential' },
  ],
  state: {
    condition: 1,
    conditionUnits: 1_000_000,
    builtAt: 0,
    settledAt: 0,
    decayCarry: 0,
    lastChangedAt: 0,
  },
};

const lossTerms = {
  version: 'loss-facts-v1' as const,
  replacementPriceByCommodity: { grain: 10 },
  ashCommodity: 'ash',
  scrapCommodity: 'scrap',
};

const insuranceTerms = {
  version: 'outside-insurance-v1' as const,
  directLoadingBps: 2_000,
  stopLossLoadingBps: 2_500,
  fixedFee: 50,
  maxExposureItems: 20,
  defaultDeductible: 100,
  coverageLimitRatioBps: 10_000,
  auditRules: ['IN1', 'IN2', 'IN3'] as const,
};

const statisticsTerms = {
  version: 'public-statistics-v1' as const,
  methodId: 'county-monthly',
  methodVersion: 'method-1',
  periodDays: 30,
  lagDays: 5,
  suppression: {
    version: 'public-statistics-v1' as const,
    thresholdK: 3,
    secondarySuppression: true,
  },
  priceBasket: {
    version: 'public-statistics-v1' as const,
    basePeriod: '2024-01',
    items: [
      { commodity: 'grain', weight: 0.6 },
      { commodity: 'flour', weight: 0.4 },
    ],
  },
};

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function directoryDigest(root: string): string {
  const hash = createHash('sha256');
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const path = join(directory, entry.name);
      hash.update(`${relative(root, path)}\0`);
      if (entry.isDirectory()) walk(path);
      else hash.update(readFileSync(path));
    }
  };
  walk(root);
  return hash.digest('hex');
}

function withBuiltStock(manifest: OpenSocietyManifest): OpenSocietyManifest {
  const premises = manifest.initialWorld.premises;
  if (premises === undefined) throw new Error('county-v2-opening-lacks-premises');
  const extended = {
    ...manifest,
    initialWorld: {
      ...manifest.initialWorld,
      premises: {
        ...premises,
        builtStock: {
          version: 'built-stock-v1' as const,
          law,
          parcelAreaM2: { 'w2b-parcel-1': 500 },
          buildings: { [building.buildingId]: building },
          completedProcessIds: [],
          recoveredGoods: {},
          wasteGoods: {},
        },
      },
    },
  };
  return extended;
}

/** One journal-commit builder; sequences are the only state, so the script is deterministic. */
function scriptBuilder() {
  const commits: OpenSocietyCommit[] = [];
  let worldSequence = 0;
  /** Reserves the next world-event sequence; a handler that emits uses exactly this number. */
  const takeSequence = (): number => {
    worldSequence += 1;
    return worldSequence;
  };
  const add = (at: number, events: readonly WorldEvent[]): void => {
    for (const [index, event] of events.entries()) {
      const expected = worldSequence - events.length + index + 1;
      if (event.sequence !== expected) throw new Error('script-world-sequence-gap');
    }
    commits.push({
      sequence: commits.length + 1,
      at,
      capability: 'w2b.block1.script',
      actorId: 'script-runner',
      worldEvents: [...events],
    } as unknown as OpenSocietyCommit);
  };
  return { commits, add, takeSequence };
}

function eventAt<TType extends WorldEvent['type']>(
  type: TType,
  payload: Extract<WorldEvent, { type: TType }>['payload'],
  sequence: number,
  at: number,
  simulationId: string,
): WorldEvent {
  return createEventEnvelope({
    id: `w2b-block1:${sequence}`,
    simulationId,
    commandId: `w2b-block1-command-${sequence}`,
    type,
    payload,
    occurredAt: at,
    sequence,
  }) as WorldEvent;
}

type ReplayResult = {
  readonly root: string;
  readonly manifest: OpenSocietyManifest;
  readonly commits: readonly OpenSocietyCommit[];
  readonly state: ReturnType<typeof replayCommits>;
  readonly v3Flows: readonly BopV3Flow[];
  readonly openingMoneySupply: number;
  readonly premiums: readonly number[];
  readonly claims: readonly number[];
  readonly lossValues: readonly number[];
  readonly destroyedQuantity: number;
};

function replayCommits(manifest: OpenSocietyManifest, commits: readonly OpenSocietyCommit[]) {
  let state = initialOpenSocietyState(manifest);
  for (const commit of commits) state = applyOpenSocietyCommit(state, commit);
  return state;
}

function buildScenario(): ReplayResult {
  const manifest = withBuiltStock(
    createTownManifest({ profile: 'county-v2', count: 150, seed: SEED }),
  );
  const agentId = Object.keys(manifest.initialWorld.agents).sort()[0]!;
  const enterpriseId = Object.keys(manifest.initialWorld.enterprises).sort()[0]!;
  const enterprise = manifest.initialWorld.enterprises[enterpriseId]!;
  const commodity = Object.keys(enterprise.inventory).sort()[0] ?? 'grain';
  const inventoryQuantity = enterprise.inventory[commodity] ?? 0;
  const scenarioLossTerms = {
    ...lossTerms,
    replacementPriceByCommodity: { [commodity]: 10 },
  };
  const openingMoneySupply = manifest.initialWorld.moneySupply;
  const builder = scriptBuilder();
  const at = (day: number) => day * DAY;

  // Beat 1: hazard and two conserved losses (fire and work injury).
  const fireLoss = fireLossFact({
    lossId: 'w2b-loss-fire',
    terms: scenarioLossTerms,
    building,
    severityBand: 'moderate',
    replacementValue: 10_000,
    at: at(2),
    ...(inventoryQuantity > 0
      ? { inventory: [{ locationId: enterpriseId, commodity, quantity: inventoryQuantity }] }
      : {}),
  });
  const injuryLoss = workInjuryLossFact({
    lossId: 'w2b-loss-injury',
    terms: scenarioLossTerms,
    residentId: agentId,
    employerId: enterpriseId,
    severityBand: 'moderate',
    at: at(2),
  });
  builder.add(at(2), [
    eventAt(
      'HazardSettled',
      {
        settlementId: 'w2b-hazard/2',
        at: at(2),
        observations: [
          {
            entityId: building.buildingId,
            kind: 'fire',
            ratePpm: 120,
            drawPpm: 0,
            severityBand: 'moderate',
          },
        ],
      },
      builder.takeSequence(),
      at(2),
      manifest.simulationId,
    ),
    eventAt(
      'LossRecorded',
      { loss: fireLoss },
      builder.takeSequence(),
      at(2),
      manifest.simulationId,
    ),
    eventAt(
      'LossRecorded',
      { loss: injuryLoss },
      builder.takeSequence(),
      at(2),
      manifest.simulationId,
    ),
  ]);

  // Beat 2: direct cover on the building and a stop-loss layer for the firm.
  const policyContext = {
    simulationId: manifest.simulationId,
    commandId: 'w2b-policy',
    issuedAt: at(1),
    nextSequence: builder.takeSequence(),
  };
  const direct = issueDirectPolicy({
    terms: insuranceTerms,
    existingPolicies: [],
    quote: {
      terms: insuranceTerms,
      quoteId: 'w2b-q-direct',
      subjectId: building.buildingId,
      coverageId: 'fire',
      termStart: 0,
      termEnd: 30 * DAY,
      replacementValue: 10_000,
      worstStateRatePpm: 120,
      severity: [
        { band: 'minor', weightPpm: 500_000, damageSharePpm: 50_000 },
        { band: 'moderate', weightPpm: 300_000, damageSharePpm: 200_000 },
        { band: 'severe', weightPpm: 150_000, damageSharePpm: 500_000 },
        { band: 'catastrophic', weightPpm: 50_000, damageSharePpm: 1_000_000 },
      ],
    },
    ownerAccountId: `agent:${agentId}`,
    context: policyContext,
  });
  if (direct.status !== 'issued') throw new Error(direct.reason);
  const stopLoss = issueStopLossPolicy({
    terms: insuranceTerms,
    existingPolicies: [],
    quote: {
      terms: insuranceTerms,
      quoteId: 'w2b-q-layer',
      cedentId: enterpriseId,
      attachment: 500,
      limit: 5_000,
      exposure: [
        { subjectId: building.buildingId, coverageLimit: 3_000, replacementValue: 10_000 },
      ],
      termDays: 30,
      worstStateRatePpmBySubject: { [building.buildingId]: 120 },
      severity: [
        { band: 'minor', weightPpm: 500_000, damageSharePpm: 50_000 },
        { band: 'moderate', weightPpm: 300_000, damageSharePpm: 200_000 },
        { band: 'severe', weightPpm: 150_000, damageSharePpm: 500_000 },
        { band: 'catastrophic', weightPpm: 50_000, damageSharePpm: 1_000_000 },
      ],
    },
    termStart: 0,
    cedentAccountId: `enterprise:${enterpriseId}`,
    context: {
      ...policyContext,
      commandId: 'w2b-policy-layer',
      nextSequence: builder.takeSequence(),
    },
  });
  if (stopLoss.status !== 'issued') throw new Error(stopLoss.reason);
  builder.add(at(1), [direct.event, stopLoss.event]);

  // Beat 3: a claim with its fact pays; a claim with no fact is refused; the layer pays only above
  // its attachment.
  const claimContext = {
    simulationId: manifest.simulationId,
    commandId: 'w2b-claim',
    issuedAt: at(3),
    nextSequence: builder.takeSequence(),
  };
  const lossFacts = {
    [fireLoss.lossId]: {
      lossId: fireLoss.lossId,
      subjectId: fireLoss.subjectId,
      at: fireLoss.at,
      replacementValue: fireLoss.replacementValue,
    },
  };
  const paid = requestInsuranceClaim({
    policy: direct.policy,
    request: {
      version: 'outside-insurance-v1',
      claimId: 'w2b-claim-1',
      quoteId: 'w2b-q-direct',
      claimantId: agentId,
      lossFactIds: [fireLoss.lossId],
      claimedAmount: fireLoss.replacementValue,
    },
    lossFacts,
    claimantAccountId: `agent:${agentId}`,
    context: claimContext,
  });
  if (paid.status !== 'paid') throw new Error(paid.reason);
  const refused = requestInsuranceClaim({
    policy: direct.policy,
    request: {
      version: 'outside-insurance-v1',
      claimId: 'w2b-claim-no-fact',
      quoteId: 'w2b-q-direct',
      claimantId: agentId,
      lossFactIds: [],
      claimedAmount: 100,
    },
    lossFacts,
    claimantAccountId: `agent:${agentId}`,
    context: {
      ...claimContext,
      commandId: 'w2b-claim-no-fact',
      nextSequence: builder.takeSequence(),
    },
  });
  if (refused.status !== 'rejected') throw new Error('no-fact-claim-was-not-refused');
  const layerLoss = {
    'w2b-layer-loss': {
      lossId: 'w2b-layer-loss',
      subjectId: enterpriseId,
      at: at(2),
      replacementValue: fireLoss.replacementValue,
    },
  };
  const below = requestInsuranceClaim({
    policy: stopLoss.policy,
    request: {
      version: 'outside-insurance-v1',
      claimId: 'w2b-layer-below',
      quoteId: 'w2b-q-layer',
      claimantId: enterpriseId,
      lossFactIds: ['w2b-layer-loss'],
      claimedAmount: 1_200,
    },
    lossFacts: layerLoss,
    priorAggregateLoss: 400,
    claimantAccountId: `enterprise:${enterpriseId}`,
    context: {
      ...claimContext,
      commandId: 'w2b-layer-below',
      nextSequence: builder.takeSequence(),
    },
  });
  if (below.status !== 'rejected' || below.reason !== 'below-attachment')
    throw new Error('layer-paid-below-attachment');
  const above = requestInsuranceClaim({
    policy: stopLoss.policy,
    request: {
      version: 'outside-insurance-v1',
      claimId: 'w2b-layer-above',
      quoteId: 'w2b-q-layer',
      claimantId: enterpriseId,
      lossFactIds: ['w2b-layer-loss'],
      claimedAmount: 1_200,
    },
    lossFacts: layerLoss,
    priorAggregateLoss: 1_200,
    claimantAccountId: `enterprise:${enterpriseId}`,
    context: {
      ...claimContext,
      commandId: 'w2b-layer-above',
      nextSequence: builder.takeSequence(),
    },
  });
  if (above.status !== 'paid') throw new Error(above.reason);
  builder.add(at(3), [paid.event, refused.event, below.event, above.event]);

  // Beat 4: one monthly statistics publication with one suppressed cell and its secondary.
  const flows: StatisticsFlow[] = [
    ...[1, 2, 3].map((index) => ({
      id: `stat-wage-${index}`,
      period: '2024-01',
      amount: 100,
      from: { sector: 'households' as const, accountId: 'wage' },
      to: { sector: 'nonfinancial-corporations' as const, accountId: 'payroll' },
    })),
    {
      id: 'stat-benefit',
      period: '2024-01',
      amount: 50,
      from: { sector: 'government' as const, accountId: 'benefit' },
      to: { sector: 'households' as const, accountId: 'benefit' },
    },
  ];
  const accumulator = accumulatorOf(flows);
  const publication = publishStatistics({
    terms: statisticsTerms,
    period: '2024-01',
    periodStart: 0,
    publishedAt: 35 * DAY,
    releaseId: 'w2b-release-2024-01',
    accumulator,
    prices: [
      { commodity: 'grain', basePrice: 10, currentPrice: 11 },
      { commodity: 'flour', basePrice: 5, currentPrice: 5 },
    ],
    book: { releases: {}, revisions: {} },
    context: {
      simulationId: manifest.simulationId,
      commandId: 'w2b-statistics',
      issuedAt: 35 * DAY,
      nextSequence: builder.takeSequence(),
    },
  });
  if (publication.status !== 'published') throw new Error(publication.reason);
  builder.add(35 * DAY, [publication.event]);

  const state = replayCommits(manifest, builder.commits);
  const root = mkdtempSync(join(tmpdir(), 'w2b-block1-replay-'));
  roots.push(root);
  writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest));
  writeFileSync(
    join(root, 'journal.jsonl'),
    `${builder.commits.map((commit) => JSON.stringify(commit)).join('\n')}\n`,
  );

  const v3Flows = [
    direct.event.payload.bopFlow,
    stopLoss.event.payload.bopFlow,
    paid.event.payload.bopFlow,
    above.event.payload.bopFlow,
  ];
  return {
    root,
    manifest,
    commits: builder.commits,
    state,
    v3Flows,
    openingMoneySupply,
    premiums: [direct.quote.premium, stopLoss.quote.premium],
    claims: [paid.amount, above.amount],
    lossValues: [fireLoss.replacementValue, injuryLoss.replacementValue],
    destroyedQuantity: inventoryQuantity,
  };
}

describe('W2b block-1 golden scripted replay', () => {
  const scenario = buildScenario();

  test('the seven golden beats commit and replay deterministically', () => {
    const first = scenario.state;
    const second = replayCommits(scenario.manifest, scenario.commits);
    expect(canonicalJsonDigest(first.world)).toBe(canonicalJsonDigest(second.world));
    expect(scenario.commits.length).toBe(4);
    // The fire kept the building and booked ash and scrap into the waste ledger.
    const kept = first.world.premises!.builtStock!.buildings[building.buildingId]!;
    expect(kept.state.condition).toBeLessThan(1);
    const waste = first.world.premises!.wasteStock!;
    expect(
      waste.totals[Object.keys(scenario.manifest.initialWorld.enterprises).sort()[0]!]!['ash']!
        .generated,
    ).toBeGreaterThan(0);
    // The injury booked a body consequence, not a death.
    const agentId = Object.keys(scenario.manifest.initialWorld.agents).sort()[0]!;
    expect(first.world.agents[agentId]!.physiology.health).toBe(80);
  });

  test('the boundary reconciles: every premium and claim is classified, none unclassified', () => {
    let flows: BoundaryFlow[] = [];
    let projection = initialOpenSocietyState(scenario.manifest).world;
    for (const commit of scenario.commits)
      for (const raw of commit.worldEvents ?? []) {
        const next = applyWorldEvent(projection, raw);
        if (next === undefined) throw new Error(`unapplied:${raw.type}`);
        flows = [
          ...flows,
          ...committedWorldEventFlows({ event: raw, before: projection, after: next }),
        ];
        projection = next;
      }
    const credits = flows
      .filter((flow) => flow.direction === 'in')
      .reduce((sum, flow) => sum + flow.amount, 0);
    const debits = flows
      .filter((flow) => flow.direction === 'out')
      .reduce((sum, flow) => sum + flow.amount, 0);
    const unclassified = flows.filter((flow) => flow.category === 'unclassified');
    expect(unclassified).toEqual([]);
    let totals = emptyBopV3Totals();
    for (const flow of scenario.v3Flows) totals = applyBopV3Flow(totals, flow);
    expect(totals.premiumsOut).toBe(scenario.premiums[0]! + scenario.premiums[1]!);
    expect(totals.claimsIn).toBe(scenario.claims[0]! + scenario.claims[1]!);
    const moneyChange = scenario.state.world.moneySupply - scenario.openingMoneySupply;
    expect(moneyChange).toBeCloseTo(credits - debits, 6);
  });

  test('observation-facts-v4 translates the whole script with zero untranslated facts', () => {
    const before = directoryDigest(scenario.root);
    const v4 = readObservationFactsV4(scenario.root);
    expect(directoryDigest(scenario.root)).toBe(before);
    expect(v4.stream.contract).toBe('observation-facts-v4');
    expect(v4.stream.untranslated.total).toBe(0);
    const kinds = new Set(v4.stream.facts.map((fact) => fact.kind));
    expect(kinds.has('hazard')).toBe(true);
    expect(kinds.has('loss')).toBe(true);
    expect(kinds.has('insurance')).toBe(true);
    expect(kinds.has('statistics-publication')).toBe(true);
  });

  test('the seven-section report builds from the committed facts, figure by figure', () => {
    const v4 = readObservationFactsV4(scenario.root);
    const report = buildSocietyReport({
      period: '2024-01',
      generatedAt: 36 * DAY,
      window: { from: 0, to: 36 * DAY },
      facts: v4.stream.facts,
      enabledFeatures: [...W2B_FEATURE_KEYS],
    });
    expect(report.sections.map((section) => section.id)).toEqual([
      'sources-and-uses',
      'production-and-destruction',
      'knowledge',
      'organization',
      'niches',
      'attention',
      'institutions',
    ]);
    const production = report.sections[1]!;
    expect(production.available).toBe(true);
    expect(production.figures!['loss-count']).toBe(2);
    const lossValue = scenario.lossValues.reduce((sum, value) => sum + value, 0);
    expect(production.figures!['loss-value']).toBeCloseTo(lossValue, 6);
    expect(report.sections[6]!.figures!['publications']).toBe(1);
    expect(report.sections[2]!.figures).toEqual({
      registrations: 0,
      artifacts: 0,
      transfers: 0,
      trials: 0,
    });
  });

  test('every W2b feature stays off by default: this script is not a live claim', () => {
    expect(W2B_FEATURE_REGISTRY).toHaveLength(W2B_FEATURE_KEYS.length);
    for (const row of W2B_FEATURE_REGISTRY) expect(row.enabledByDefault).toBe(false);
    expect(scenario.manifest.enabledW2aFeatures).toContain('built-stock-v1');
  });
});
