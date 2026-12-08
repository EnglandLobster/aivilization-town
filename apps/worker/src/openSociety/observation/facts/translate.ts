/**
 * The world-facts anti-corruption layer: committed journal records -> `observation-facts-v1`.
 *
 * It reads with `forEachCommittedRecord` (no writer lock, nothing written), replays the pure
 * applier to derive body activity stages and the opening/closing balances, and translates every
 * event it recognises into the neutral fact families. Write-side event shapes end here.
 *
 * Nothing is dropped silently. Events with no observation meaning are listed in an explicit
 * `ignored` set (body physiology, clocks, bookkeeping); an event that is neither translated nor
 * known-ignored is counted under `untranslated`, by write-side type. A zero total is then a claim
 * that the ACL knows the journal's vocabulary, not a hidden gap.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { calculateCirculatingMoneyDelta, type EconomicAccountSector } from '@aivilization/economy';
import {
  type BopFlowCategory,
  type ObservationActivityStage,
  type ObservationFact,
  type ObservationFactSource,
  type ObservationFactStream,
  type ObservationParty,
  type ObservationReviewedFactKind,
  type ObservationSector,
  OBSERVATION_FACTS_VERSION,
  type SocietyMoneyFlowMatrix,
  type VitalityEmploymentPoint,
  type VitalityWealthPoint,
} from '@aivilization/observability';
import { createEconomicCompositionPayload } from '../../../marketMetrics';
import { residentActivityStage } from '../../body/activityStage';
import { digest } from '../../jsonCommitments';
import { forEachCommittedRecord } from '../../journal';
import { accountingTransactions } from '../../moneyTrace';
import { applyOpenSocietyCommit, initialOpenSocietyState } from '../../state';
import type { OpenSocietyCommit, OpenSocietyManifest, OpenSocietyState } from '../../types';
import {
  compositionOf,
  createMoneyFlowMatrix,
  observationSectorOf,
  type MoneyMovement,
} from './moneyFlow';

type Bag = Record<string, number>;

/** The read-only snapshot the vitality analysis and a live observer both need. */
export type ObservationTownContext = {
  readonly currency: string;
  readonly manifestDigest: string;
  readonly population: number;
  readonly initialMoneySupply: number;
  readonly finalMoneySupply: number;
  readonly moneyFlow: SocietyMoneyFlowMatrix;
  readonly wealth: {
    readonly start: readonly VitalityWealthPoint[];
    readonly end: readonly VitalityWealthPoint[];
  };
  readonly employment: {
    readonly initial: readonly VitalityEmploymentPoint[];
  };
  readonly residentialLocationIds: readonly string[];
  readonly publicOccupationNames: readonly string[];
  readonly ignored: {
    readonly total: number;
    readonly byEventType: Readonly<Record<string, number>>;
  };
  /** Money-supply changes the ACL could not attribute, with the commit that produced them. */
  readonly unattributed: readonly {
    readonly commit: number;
    readonly capability: string;
    readonly amount: number;
    readonly eventTypes: readonly string[];
  }[];
};

export type ObservationFactsResult = {
  readonly stream: ObservationFactStream;
  readonly context: ObservationTownContext;
};

export type ReadObservationFactsOptions = {
  /** Simulation-clock start (inclusive); default 0. */
  readonly from?: number;
  /** Simulation-clock end (inclusive); default the last committed record. */
  readonly to?: number;
};

/**
 * Write-side event families that carry no observation fact. They are understood, not skipped:
 * a new type not in this set is reported as untranslated instead of silently disappearing.
 */
const IGNORED_WORLD_EVENTS = new Set([
  'AgentActivityTimeCommitted',
  'AgentAged',
  // A departure is not an arrival: the body's derived activity stage ('walking'/'riding')
  // carries it, and AgentLocationChanged carries the arrival fact.
  'AgentTravelStarted',
  'AgentDied',
  'AgentEmigrated',
  'AgentResidenceChanged',
  'AgentRetired',
  'CommodityConsumed',
  'CommodityProduced',
  'DocumentCreated',
  'DocumentDeleted',
  'DocumentUpdated',
  'DurableGoodExpired',
  'EconomicCompositionRecorded',
  'EducationChanged',
  'EducationCompulsoryFeeCovered',
  'EducationExamApplicationSubmitted',
  'EducationExamCycleCompleted',
  'EducationExamResolved',
  'EducationInvestmentPaid',
  'EducationLevelChanged',
  'ExternalMarketRebalanced',
  'ExternalTradeBalancesDecayed',
  'HousingCapacityExpanded',
  'IncomeTaxCharged',
  'InventoryChanged',
  'JobApplicationResolved',
  'JobApplicationSubmitted',
  'LocationObserved',
  'MarketPriceIndexRecorded',
  'MedicalTreatmentCharged',
  'MoodChanged',
  'OutsideMarketSettled',
  'PersonalCognitionUpdated',
  'PetitionExpired',
  'PetitionRaised',
  'PetitionSigned',
  'PetitionThresholdReached',
  'PhysiologicalDistressChanged',
  'PhysiologyChanged',
  'PublicBudgetSpent',
  'PublicCareCharged',
  'PublicOfficesSettled',
  'PublicReliefSettled',
  'PublicTransitDeparturesSettled',
  'PublicTransitRideBooked',
  'PublicTransitRideCancelled',
  'RecruitmentCycleCompleted',
  'RegionalLandValueUpdated',
  'RegionalServiceQualityUpdated',
  'RenewableResourceExtracted',
  'RenewableResourceRegenerated',
  'ResidentCourtCommitted',
  'ResidentEstateSettled',
  // A gift moves goods, not money or a trade; no observation fact family covers it yet.
  'ResourceTransferred',
  'ResidentIllnessChanged',
  'ResidentMaterialsCommitted',
  'ResidentMealRecorded',
  'ResidentPremisesCommitted',
  'ResidentStudyCommitted',
  'ResidentTimeSettled',
  'ResidentialTierDowngraded',
  'ResidentialTierUpgraded',
  'ResidentialUpkeepArrearsUpdated',
  'ResidentialUpkeepCharged',
  'SafetyNetGranted',
  'ShortTermMemoryRecorded',
  'SimulationTimeAdvanced',
  'SocialInteractionCompleted',
  'SubsidyPaid',
  'TownDayPhaseChanged',
  'TradeTaxCharged',
  'WeatherChanged',
  'WagePaid',
  'PensionPaid',
  'PublicLaborCommitted',
  'PublicLaborEnabled',
  'ResidentLaborCommitted',
  'ResidentLaborEnabled',
  'ResidentProductiveWagePaid',
  'ResidentCommerceCommitted',
  'ResidentLogisticsCommitted',
  'ResidentRestSessionChanged',
  'ResidentStudyEnabled',
  'ResidentHousingChoiceEnabled',
  'ResidentHousingStandardChosen',
  'ResidentHousingOccupancyEnabled',
  'ResidentHousingVacated',
  'ResidentImmigrationEnabled',
  'ResidentArrivalsEvaluated',
  'ResidentPhysicalHousingRestEnabled',
  'ResidentPublicHousingEnabled',
  'ResidentPublicEmploymentEnabled',
  'ResidentOpenLaborEnabled',
  'ResidentPublicGovernanceEnabled',
  'ResidentPremisesResourcePrincipalsEnabled',
  'ResidentResourcePrincipalsEnabled',
  'ResidentResourcePrincipalControlCommitted',
  'ResidentEnterpriseControlCommitted',
  'ResidentEstateCreditCommitted',
  'ResidentSuccessionCommitted',
  'ResidentAdmissionEnabled',
  'ResidentCommonAccountsCommitted',
  'ResidentExtractionEnabled',
  'ResidentVitalityEnabled',
  'ResidentRestEnabled',
  'ResidentEducationAuthorityEnabled',
  'ResidentProductiveEmploymentEnabled',
  'ResidentStudyCommitted',
  'ResidentExtractionEnabled',
  'ResidentCommerceCommitted',
  'ResidentLogisticsCommitted',
  'ResidentMaterialsCommitted',
  'ResidentPremisesCommitted',
  'ResidentCourtCommitted',
  'ResidentRestSessionChanged',
  'ResidentPublicGovernanceCommitted',
  'AgentRegistrationRejected',
  'ActionRejected',
  'BulletinScheduled',
  'BulletinPosted',
  'MatterRaised',
  'MatterResponded',
  'MatterAssigned',
  'MatterProgressed',
  'MatterClosed',
  'ConfrontationRecorded',
  'AttackRecorded',
  'InterventionRecorded',
  'AgentOwnershipDeparted',
  'AgentOwnershipArrived',
]);

const IGNORED_INFORMATION_EVENTS = new Set([
  'SpaceCreated',
  'SpaceChanged',
  'DocumentCreated',
  'DocumentUpdated',
  'DocumentDeleted',
  'MessageRead',
]);

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
function str(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function add(bag: Bag, key: string): void {
  bag[key] = (bag[key] ?? 0) + 1;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type FactInput = DistributiveOmit<ObservationFact, 'factId' | 'simulationTime' | 'origin'> & {
  readonly origin?: { readonly eventIndex?: number; readonly eventType?: string };
};

function sectorOfId(state: OpenSocietyState, id: string | undefined): ObservationSector {
  if (id === undefined) return 'unknown';
  if (state.world.agents[id] !== undefined || id.startsWith('resident-')) return 'household';
  if (state.world.enterprises[id] !== undefined) return 'enterprise';
  if (id.startsWith('enterprise-')) return 'enterprise';
  return 'unknown';
}

function partyOf(state: OpenSocietyState, id: string | undefined): ObservationParty {
  const sector = sectorOfId(state, id);
  return { sector, ...(id === undefined ? {} : { id }) };
}

function travelModeOf(reason: string | undefined): 'walk' | 'public-transit' | 'other' {
  if (reason === 'public-transit') return 'public-transit';
  if (reason === undefined) return 'other';
  return reason.includes('travel') || reason.includes('move') || reason.includes('walk')
    ? 'walk'
    : 'other';
}

function boundaryCategory(
  reason: string,
  eventType: string,
  sectors: ReadonlySet<string>,
): {
  readonly category: BopFlowCategory;
  readonly counterparty: 'outside' | 'monetary-authority';
} {
  if (sectors.has('monetary-authority'))
    return { category: 'monetary-authority', counterparty: 'monetary-authority' };
  const lower = `${reason} ${eventType}`.toLowerCase();
  if (/spread|fee|commission/.test(lower))
    return { category: 'market-spread-and-fees', counterparty: 'outside' };
  if (/medical|care|clinic|service|tuition|course|study|education/.test(lower))
    return { category: 'services', counterparty: 'outside' };
  if (/trade|goods|purchase|sale|order|market/.test(lower))
    return { category: 'goods', counterparty: 'outside' };
  if (/tax|subsid|pension|grant|relief|transfer|wage|arrival|endowment/.test(lower))
    return { category: 'transfers', counterparty: 'outside' };
  if (sectors.has('market') || sectors.has('external'))
    return { category: 'goods', counterparty: 'outside' };
  return { category: 'unclassified', counterparty: 'outside' };
}

function netBySector(entries: readonly { account: { sector: string }; amount: number }[]) {
  const net = new Map<ObservationSector, number>();
  for (const entry of entries) {
    const sector = observationSectorOf(entry.account.sector);
    net.set(sector, (net.get(sector) ?? 0) + entry.amount);
  }
  return net;
}

function pairMovements(net: ReadonlyMap<ObservationSector, number>): MoneyMovement[] {
  const negatives = [...net.entries()]
    .filter(([, amount]) => amount < -1e-9)
    .sort(([a], [b]) => a.localeCompare(b));
  const positives = [...net.entries()]
    .filter(([, amount]) => amount > 1e-9)
    .sort(([a], [b]) => a.localeCompare(b));
  const movements: MoneyMovement[] = [];
  for (const [fromSector, fromAmount] of negatives) {
    let remaining = -fromAmount;
    const usedByTo = new Map<ObservationSector, number>();
    for (const [toSector, toAmount] of positives) {
      if (remaining <= 1e-9) break;
      const available = toAmount - (usedByTo.get(toSector) ?? 0);
      if (available <= 1e-9) continue;
      const amount = Math.min(remaining, available);
      usedByTo.set(toSector, (usedByTo.get(toSector) ?? 0) + amount);
      movements.push({ from: fromSector, to: toSector, amount });
      remaining -= amount;
    }
  }
  return movements;
}

class FactWriter {
  readonly facts: ObservationFact[] = [];
  readonly untranslated: Bag = {};
  readonly ignored: Bag = {};
  private ordinal = 0;

  constructor(
    private readonly commit: OpenSocietyCommit,
    readonly time: number,
    private readonly window: { readonly from: number; readonly to: number },
    private readonly state: OpenSocietyState,
  ) {}

  inWindow(at = this.time): boolean {
    return at >= this.window.from && at <= this.window.to;
  }

  private id(prefix = ''): string {
    this.ordinal += 1;
    return `fact-${String(this.commit.sequence).padStart(12, '0')}-${prefix}${String(this.ordinal).padStart(6, '0')}`;
  }

  emit(fact: FactInput, at?: number): void {
    const base = {
      factId: this.id(),
      simulationTime: at ?? this.time,
      origin: {
        commit: this.commit.sequence,
        ...(fact.origin?.eventIndex === undefined ? {} : { eventIndex: fact.origin.eventIndex }),
        ...(fact.origin?.eventType === undefined ? {} : { eventType: fact.origin.eventType }),
      },
    };
    this.facts.push({ ...fact, ...base });
  }

  untranslatedType(type: string): void {
    add(this.untranslated, type);
  }

  ignoredType(type: string): void {
    add(this.ignored, type);
  }
}

/**
 * Read one town's committed journal and translate it. Read-only: no lock, no snapshot, no write.
 * A live writer's incomplete tail is not a fact and is left out by `forEachCommittedRecord`.
 */
export function readObservationFacts(
  root: string,
  options: ReadObservationFactsOptions = {},
): ObservationFactsResult {
  const manifest = JSON.parse(
    readFileSync(join(root, 'manifest.json'), 'utf8'),
  ) as OpenSocietyManifest;
  const manifestDigest = digest(manifest);
  const definition = str(manifest.provenance?.townDefinition);
  const definitionId = definition?.includes('@') ? definition.split('@')[0] : undefined;
  const definitionDigest = definition?.includes('@') ? definition.split('@')[1] : undefined;
  const source: ObservationFactSource = {
    simulationId: manifest.simulationId,
    seed: manifest.seed,
    manifestDigest,
    ...(definitionId === undefined ? {} : { definitionId }),
    ...(definitionDigest === undefined ? {} : { definitionDigest }),
  };
  const currency = manifest.townDefinition?.currencyUnit ?? 'unit';
  const from = options.from ?? 0;
  const to = options.to ?? Number.POSITIVE_INFINITY;

  let state = initialOpenSocietyState(manifest);
  let openingState = state;
  let closingState = state;
  let window = { from, to: from };
  const writers: FactWriter[] = [];
  const movements: MoneyMovement[] = [];
  const unattributed: {
    commit: number;
    capability: string;
    amount: number;
    eventTypes: string[];
  }[] = [];
  const seenTransactions = new Set<string>();
  const seenOrders = new Set<string>();
  const reviewById = new Map<
    string,
    { authorId: string; factKind: string; sourceId: string; subjectId?: string; stars?: number }
  >();
  const publicApplications = new Set<string>();
  const publicOccupations = publicOccupationNames(manifest);
  const lastStage = new Map<string, { stage: ObservationActivityStage; since: number }>();

  forEachCommittedRecord(root, (commit) => {
    const commitTime = commitSimulationTime(commit);
    if (commitTime < from) {
      state = applyOpenSocietyCommit(state, commit);
      openingState = state;
      closingState = state;
      // Pre-window records still feed the employment/public-application indexes.
      indexPreWindow(commit, publicApplications);
      return;
    }
    if (commitTime > to) return;
    const before = state;
    state = applyOpenSocietyCommit(state, commit);
    closingState = state;
    window = { from, to: Math.max(window.to, commitTime) };
    const writer = new FactWriter(commit, commitTime, { from, to }, state);
    writers.push(writer);
    translateCommit({
      writer,
      commit,
      before,
      after: state,
      manifest,
      currency,
      movements,
      unattributed,
      seenTransactions,
      seenOrders,
      reviewById,
      publicApplications,
      publicOccupations,
      lastStage,
    });
  });

  const facts = writers.flatMap((writer) => writer.facts).sort(compareObservationFacts);
  const untranslated: Bag = {};
  const ignored: Bag = {};
  for (const writer of writers) {
    for (const [type, count] of Object.entries(writer.untranslated))
      untranslated[type] = (untranslated[type] ?? 0) + count;
    for (const [type, count] of Object.entries(writer.ignored))
      ignored[type] = (ignored[type] ?? 0) + count;
  }
  const popEnd = Object.keys(closingState.residents).length;
  const composition = createEconomicCompositionPayload({
    projection: closingState.world,
    recordedAt: closingState.world.clock.now,
  });
  const moneyFlow = createMoneyFlowMatrix({
    currency,
    window,
    openingMoneySupply: openingState.world.moneySupply,
    closingMoneySupply: closingState.world.moneySupply,
    composition: compositionOf(composition),
    movements,
  });
  return {
    stream: {
      contract: OBSERVATION_FACTS_VERSION,
      source,
      window,
      facts,
      untranslated: {
        total: Object.values(untranslated).reduce((total, count) => total + count, 0),
        byEventType: untranslated,
      },
    },
    context: {
      currency,
      manifestDigest,
      population: popEnd,
      initialMoneySupply: openingState.world.moneySupply,
      finalMoneySupply: closingState.world.moneySupply,
      moneyFlow,
      wealth: {
        start: wealthOf(openingState),
        end: wealthOf(closingState),
      },
      employment: {
        initial: employmentOf(openingState, publicOccupations),
      },
      residentialLocationIds: Object.values(closingState.world.locations)
        .filter((location) => location.kind === 'residence')
        .map((location) => location.locationId)
        .sort(),
      publicOccupationNames: publicOccupations,
      ignored: {
        total: Object.values(ignored).reduce((total, count) => total + count, 0),
        byEventType: ignored,
      },
      unattributed,
    },
  };
}

/**
 * The simulation clock a record settled at. `commit.at` is when the request was taken; a cadence
 * commit can settle events later, so the latest recorded effect time is the commit's time.
 */
function commitSimulationTime(commit: OpenSocietyCommit): number {
  let at = commit.at;
  for (const raw of commit.worldEvents ?? []) {
    const value = record(raw);
    at = Math.max(at, num(value?.occurredAt));
    at = Math.max(at, num(record(value?.payload)?.settledAt));
    at = Math.max(at, num(record(value?.payload)?.declaredAt));
  }
  for (const raw of commit.informationEvents ?? []) {
    const value = record(raw);
    at = Math.max(at, num(record(value?.message)?.at));
  }
  for (const raw of commit.inPersonStatements ?? []) at = Math.max(at, num(record(raw)?.at));
  for (const raw of commit.turns ?? []) at = Math.max(at, num(record(raw)?.startedAt));
  return at;
}

function compareObservationFacts(a: ObservationFact, b: ObservationFact): number {
  if (a.origin.commit !== b.origin.commit) return a.origin.commit - b.origin.commit;
  const ai = a.origin.eventIndex ?? 0;
  const bi = b.origin.eventIndex ?? 0;
  if (ai !== bi) return ai - bi;
  return a.factId.localeCompare(b.factId);
}

function publicOccupationNames(manifest: OpenSocietyManifest): string[] {
  const state = manifest.initialWorld.publicEmployment;
  if (state === undefined) return [];
  const names = new Set<string>();
  for (const revision of state.revisions)
    for (const rule of revision.terms.occupations) names.add(rule.occupationName);
  return [...names].sort();
}

function indexPreWindow(commit: OpenSocietyCommit, publicApplications: Set<string>): void {
  for (const raw of commit.worldEvents ?? []) {
    const event = record(raw);
    if (event === undefined) continue;
    if (event.type === 'JobApplicationSubmitted') {
      const payload = record(event.payload);
      const applicationId = str(payload?.applicationId);
      if (applicationId !== undefined && num(payload?.publicEmploymentRevision) > 0)
        publicApplications.add(applicationId);
    }
  }
}

function wealthOf(state: OpenSocietyState): VitalityWealthPoint[] {
  const deposits = state.world.bank?.deposits ?? {};
  const debt = new Map<string, number>();
  for (const loan of Object.values(state.world.bank?.loans ?? {})) {
    if (loan.principal + loan.accruedInterest <= 0) continue;
    debt.set(
      loan.borrowerAgentId,
      (debt.get(loan.borrowerAgentId) ?? 0) + loan.principal + loan.accruedInterest,
    );
  }
  return Object.values(state.world.agents)
    .map((agent) => ({
      residentId: agent.agentId,
      netWorth: agent.balance + (deposits[agent.agentId] ?? 0) - (debt.get(agent.agentId) ?? 0),
    }))
    .sort((a, b) => a.residentId.localeCompare(b.residentId));
}

function employmentOf(
  state: OpenSocietyState,
  publicOccupations: readonly string[],
): VitalityEmploymentPoint[] {
  const known = new Set(publicOccupations);
  return Object.values(state.world.agents)
    .filter((agent) => agent.job !== null)
    .map(
      (agent): VitalityEmploymentPoint => ({
        residentId: agent.agentId,
        sector: agent.job !== null && known.has(agent.job) ? 'public' : 'private',
      }),
    )
    .sort((a, b) => a.residentId.localeCompare(b.residentId));
}

type TranslateContext = {
  readonly writer: FactWriter;
  readonly commit: OpenSocietyCommit;
  readonly before: OpenSocietyState;
  readonly after: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly currency: string;
  readonly movements: MoneyMovement[];
  readonly unattributed: {
    commit: number;
    capability: string;
    amount: number;
    eventTypes: string[];
  }[];
  readonly seenTransactions: Set<string>;
  readonly seenOrders: Set<string>;
  readonly reviewById: Map<
    string,
    { authorId: string; factKind: string; sourceId: string; subjectId?: string; stars?: number }
  >;
  readonly publicApplications: Set<string>;
  readonly publicOccupations: readonly string[];
  readonly lastStage: Map<string, { stage: ObservationActivityStage; since: number }>;
};

function translateCommit(context: TranslateContext): void {
  const { writer, commit, after } = context;
  if (!writer.inWindow()) return;
  const accounted = { total: 0 };
  for (const [index, raw] of (commit.worldEvents ?? []).entries()) {
    const event = record(raw);
    if (event === undefined) continue;
    const type = str(event.type) ?? 'unknown';
    const payload = record(event.payload) ?? {};
    translateWorldEvent(context, event, index, payload);
    // Money is independent of whether the event maps to a fact.
    processEventMoney(context, event, index, payload, accounted);
    if (!translatedWorldType(type)) {
      if (IGNORED_WORLD_EVENTS.has(type)) writer.ignoredType(type);
      else writer.untranslatedType(type);
    }
  }
  // Anything the money extraction did not account for is reported as its own finding, not folded
  // into a neighbouring category. This is what makes the reconciliation identity true by
  // construction even when a new event changes the supply in a shape the ACL does not know.
  const commitDelta = after.world.moneySupply - context.before.world.moneySupply;
  const gap = commitDelta - accounted.total;
  if (Math.abs(gap) > 1e-6) {
    context.unattributed.push({
      commit: commit.sequence,
      capability: commit.capability,
      amount: gap,
      eventTypes: (commit.worldEvents ?? []).map((raw) => str(record(raw)?.type) ?? 'unknown'),
    });
    const town = sectorOfId(after, commit.actorId);
    context.movements.push(
      gap > 0
        ? { from: 'outside', to: town, amount: gap }
        : { from: town, to: 'outside', amount: -gap },
    );
    writeBoundary(
      context,
      {
        direction: gap > 0 ? 'in' : 'out',
        ...gapClassification(commit),
        amount: Math.abs(gap),
        reason: `unattributed:${commit.capability}`,
      },
      (commit.worldEvents ?? []).length,
      'unattributed',
    );
  }
  for (const [index, raw] of (commit.informationEvents ?? []).entries()) {
    const event = record(raw);
    if (event === undefined) continue;
    const type = str(event.type) ?? 'unknown';
    if (type === 'MessageSent') translateMessage(writer, event, index);
    else if (IGNORED_INFORMATION_EVENTS.has(type)) writer.ignoredType(type);
    else writer.untranslatedType(type);
  }
  for (const [index, raw] of (commit.inPersonStatements ?? []).entries()) {
    translateInPerson(writer, record(raw), index);
  }
  for (const [index, raw] of (commit.reviewEvents ?? []).entries()) {
    translateReview(context, record(raw), index);
  }
  for (const raw of commit.communicationEvents ?? []) {
    const event = record(raw);
    const type = str(event?.type) ?? 'unknown';
    writer.untranslatedType(type);
  }
  // Body activity stages are derived from the committed state after this record. Only a change is
  // a fact; an idle stage whose `since` is recomputed every commit is not a new event.
  for (const residentId of Object.keys(after.residents).sort()) {
    const resident = after.residents[residentId];
    if (resident?.deceased !== undefined) continue;
    const stage = residentActivityStage(after, residentId);
    const previous = context.lastStage.get(residentId);
    const changed =
      previous === undefined ||
      previous.stage !== stage.stage ||
      (stage.stage !== 'idle' && previous.since !== stage.since);
    if (changed) {
      context.lastStage.set(residentId, { stage: stage.stage, since: stage.since });
      const locationId = after.world.agents[residentId]?.locationId;
      writer.emit(
        {
          kind: 'activity-stage',
          residentId,
          stage: stage.stage,
          since: stage.since,
          ...(locationId === undefined || locationId === null
            ? {}
            : { locationId: String(locationId) }),
          ...(stage.legIndex === undefined ? {} : { legIndex: stage.legIndex }),
          ...(stage.detail === undefined ? {} : { detail: stage.detail }),
          origin: { eventType: 'BodyActivityStage' },
        },
        Math.max(writer.time, stage.since),
      );
    }
  }
}

/** The best closed-set category for a money change the event-level extraction left over. */
function gapClassification(commit: OpenSocietyCommit): {
  readonly category: BopFlowCategory;
  readonly counterparty: 'outside' | 'monetary-authority';
} {
  const types = new Set((commit.worldEvents ?? []).map((raw) => str(record(raw)?.type) ?? ''));
  if (types.has('TradeExecuted') || types.has('ExternalTradeExecuted'))
    return { category: 'goods', counterparty: 'outside' };
  if (
    types.has('ResidentStudyCommitted') ||
    types.has('ResidentMaterialsCommitted') ||
    types.has('PublicCareCharged') ||
    types.has('MedicalTreatmentCharged')
  )
    return { category: 'services', counterparty: 'outside' };
  if (
    types.has('PublicLaborCommitted') ||
    types.has('WagePaid') ||
    types.has('SubsidyPaid') ||
    types.has('SafetyNetGranted') ||
    types.has('PensionPaid') ||
    types.has('ResidentialUpkeepCharged')
  )
    return { category: 'transfers', counterparty: 'outside' };
  if (types.has('AgentRegistered') || types.has('ResidentArrived'))
    return { category: 'transfers', counterparty: 'outside' };
  return { category: 'unclassified', counterparty: 'outside' };
}

function translatedWorldType(type: string): boolean {
  switch (type) {
    case 'EnterpriseFounded':
    case 'EnterpriseMemberJoined':
    case 'EnterpriseEmployeeLeft':
    case 'EnterpriseEmployeeLaidOff':
    case 'EnterpriseBankruptcyDeclared':
    case 'EnterpriseClosed':
    case 'AgentLocationChanged':
    case 'AgentRegistered':
    case 'ResidentArrived':
    case 'TradeExecuted':
    case 'ExternalTradeExecuted':
    case 'JobAssigned':
    case 'ResidentPublicGovernanceCommitted':
    case 'ResidentCommerceCommitted':
    case 'MarketReviewPosted':
    case 'MarketReviewReplied':
      return true;
    default:
      return false;
  }
}

function translateWorldEvent(
  context: TranslateContext,
  event: Record<string, unknown>,
  index: number,
  payload: Record<string, unknown>,
): void {
  const { writer, after } = context;
  const type = str(event.type) ?? 'unknown';
  const origin = { eventIndex: index, eventType: type };
  switch (type) {
    case 'EnterpriseFounded':
      writer.emit({
        kind: 'enterprise-lifecycle',
        change: 'founded',
        enterpriseId: str(payload.enterpriseId) ?? 'unknown',
        ownerIds: [str(payload.ownerAgentId) ?? ''].filter((id) => id !== ''),
        origin,
      });
      break;
    case 'EnterpriseMemberJoined': {
      const enterpriseId = str(payload.enterpriseId) ?? 'unknown';
      writer.emit({
        kind: 'employment-change',
        change: 'joined',
        residentId: str(payload.agentId) ?? 'unknown',
        enterpriseId,
        ...(str(payload.occupationName) === undefined
          ? {}
          : { role: str(payload.occupationName)! }),
        employmentSector: 'private',
        origin,
      } as FactInput);
      break;
    }
    case 'EnterpriseEmployeeLeft':
    case 'EnterpriseEmployeeLaidOff':
      writer.emit({
        kind: 'employment-change',
        change: type === 'EnterpriseEmployeeLeft' ? 'left' : 'laid-off',
        residentId: str(payload.agentId) ?? 'unknown',
        enterpriseId: str(payload.enterpriseId) ?? 'unknown',
        employmentSector: 'private',
        origin,
      } as FactInput);
      break;
    case 'EnterpriseBankruptcyDeclared':
    case 'EnterpriseClosed': {
      const enterpriseId = str(payload.enterpriseId) ?? 'unknown';
      const ownerId = str(payload.ownerAgentId);
      const owners =
        ownerId !== undefined
          ? [ownerId]
          : [after.world.enterprises[enterpriseId]?.ownerAgentId].filter(
              (id): id is NonNullable<typeof id> => id !== undefined,
            );
      writer.emit({
        kind: 'enterprise-lifecycle',
        change: type === 'EnterpriseClosed' ? 'closed' : 'bankrupt',
        enterpriseId,
        ownerIds: owners,
        origin,
      });
      break;
    }
    case 'AgentLocationChanged': {
      const residentId = str(payload.agentId);
      const to = str(payload.nextLocationId);
      if (residentId === undefined || to === undefined) break;
      writer.emit({
        kind: 'movement-arrival',
        residentId,
        toLocationId: to,
        ...(str(payload.previousLocationId) === undefined
          ? {}
          : { fromLocationId: str(payload.previousLocationId)! }),
        travelMode: travelModeOf(str(payload.reason)),
        origin,
      });
      break;
    }
    case 'AgentRegistered':
    case 'ResidentArrived': {
      const residentId = str(payload.agentId);
      const to = after.world.agents[residentId ?? '']?.locationId;
      if (residentId === undefined || to === null || to === undefined) break;
      writer.emit({
        kind: 'movement-arrival',
        residentId,
        toLocationId: to,
        travelMode: 'other',
        origin,
      });
      break;
    }
    case 'TradeExecuted':
      translateAmmTrade(context, payload, origin);
      break;
    case 'ExternalTradeExecuted':
      translateExternalTrade(context, payload, origin);
      break;
    case 'JobAssigned': {
      const applicationId = str(payload.applicationId);
      const publicJob =
        applicationId !== undefined && context.publicApplications.has(applicationId);
      const occupation = str(payload.occupationName);
      const publicByName =
        occupation !== undefined && context.publicOccupations.includes(occupation);
      writer.emit({
        kind: 'employment-change',
        change: 'joined',
        residentId: str(payload.agentId) ?? 'unknown',
        enterpriseId: publicJob || publicByName ? 'public-employment' : 'private-employment',
        ...(occupation === undefined ? {} : { role: occupation }),
        employmentSector: publicJob || publicByName ? 'public' : 'private',
        origin,
      } as FactInput);
      break;
    }
    case 'ResidentPublicGovernanceCommitted':
      translatePublicGovernance(context, payload, index);
      break;
    case 'ResidentCommerceCommitted':
      translateCommerce(context, payload, index);
      break;
    case 'MarketReviewPosted':
    case 'MarketReviewReplied':
      translateMarketReview(context, payload, origin);
      break;
    default:
      break;
  }
}

function translateAmmTrade(
  context: TranslateContext,
  payload: Record<string, unknown>,
  origin: { eventIndex: number; eventType: string },
): void {
  const agentId = str(payload.agentId);
  if (agentId === undefined) return;
  const side = str(payload.side);
  const commodity = str(payload.commodityName) ?? 'unknown';
  const quantity = num(payload.commodityQuantity);
  const total = num(payload.currencyQuantity);
  const town = partyOf(context.after, agentId);
  const buyer = side === 'sell' ? { sector: 'outside' as const } : town;
  const seller = side === 'sell' ? town : { sector: 'outside' as const };
  const locationId = context.after.world.agents[agentId]?.locationId;
  context.writer.emit({
    kind: 'trade',
    buyer,
    seller,
    commodity,
    quantity,
    total,
    currency: context.currency,
    insideTown: false,
    venue: 'market',
    ...(locationId === undefined || locationId === null ? {} : { locationId: String(locationId) }),
    origin,
  });
}

function translateExternalTrade(
  context: TranslateContext,
  payload: Record<string, unknown>,
  origin: { eventIndex: number; eventType: string },
): void {
  const trader = record(payload.trader) ?? {};
  const id = str(trader.agentId) ?? str(trader.enterpriseId);
  const town = partyOf(context.after, id);
  const direction = str(payload.direction);
  const commodity = str(payload.commodityName) ?? 'unknown';
  const buyer = direction === 'export' ? { sector: 'outside' as const } : town;
  const seller = direction === 'export' ? town : { sector: 'outside' as const };
  context.writer.emit({
    kind: 'trade',
    buyer,
    seller,
    commodity,
    quantity: num(payload.quantity),
    total: num(payload.totalCurrency),
    currency: context.currency,
    insideTown: false,
    venue: 'outside-market',
    origin,
  });
}

function translatePublicGovernance(
  context: TranslateContext,
  payload: Record<string, unknown>,
  baseIndex: number,
): void {
  const { writer } = context;
  for (const [inner, raw] of list(payload.events).entries()) {
    const event = record(raw);
    if (event === undefined) continue;
    const type = str(event.type) ?? 'unknown';
    const origin = { eventIndex: baseIndex, eventType: type };
    if (type === 'PublicProposalOpened') {
      const proposal = record(event.proposal) ?? {};
      const action = record(proposal.action) ?? {};
      writer.emit({
        kind: 'proposal',
        proposalId: str(proposal.id) ?? `proposal-${baseIndex}-${inner}`,
        topic: str(action.kind) ?? 'public-decision',
        phase: 'opened',
        ...(str(proposal.authorId) === undefined ? {} : { proposerId: str(proposal.authorId)! }),
        origin,
      });
    } else if (type === 'PublicVoteRecorded') {
      const vote = record(event.vote) ?? {};
      const choice = str(vote.choice);
      writer.emit({
        kind: 'vote',
        proposalId: str(event.proposalId) ?? 'unknown',
        voterId: str(vote.actorId) ?? 'unknown',
        choice: choice === 'yes' ? 'for' : choice === 'no' ? 'against' : 'abstain',
        origin,
      });
    } else if (type === 'PublicBallotClosed') {
      const counts = record(event.counts) ?? {};
      writer.emit({
        kind: 'proposal',
        proposalId: str(event.proposalId) ?? 'unknown',
        topic: 'public-decision',
        phase: 'decided',
        outcome: event.approved === true ? 'passed' : 'rejected',
        forVotes: num(counts.yes),
        againstVotes: num(counts.no),
        abstentions: num(counts.abstain),
        origin,
      });
    } else if (type === 'PublicDecisionExecuted') {
      writer.emit({
        kind: 'proposal',
        proposalId: str(event.proposalId) ?? 'unknown',
        topic: 'public-decision',
        phase: 'decided',
        outcome: 'executed',
        origin,
      });
    } else if (type === 'PublicProposalWithdrawn') {
      writer.emit({
        kind: 'proposal',
        proposalId: str(event.proposalId) ?? 'unknown',
        topic: 'public-decision',
        phase: 'decided',
        outcome: 'lapsed',
        origin,
      });
    } else if (type === 'PublicDecisionInvalidated') {
      writer.emit({
        kind: 'proposal',
        proposalId: str(event.proposalId) ?? 'unknown',
        topic: 'public-decision',
        phase: 'decided',
        outcome: 'invalidated',
        origin,
      });
    }
  }
}

function translateCommerce(
  context: TranslateContext,
  payload: Record<string, unknown>,
  baseIndex: number,
): void {
  for (const raw of list(payload.events)) {
    const event = record(raw);
    if (event === undefined) continue;
    const type = str(event.type) ?? 'unknown';
    if (type === 'OrderChanged') {
      const order = record(event.order) ?? {};
      const id = str(order.id);
      if (id === undefined || context.seenOrders.has(id)) continue;
      const status = str(order.status);
      if (status !== 'completed') continue;
      context.seenOrders.add(id);
      const buyerId = str(order.buyerId);
      const sellerId = str(order.sellerId);
      const insideTown =
        buyerId !== undefined &&
        sellerId !== undefined &&
        sectorOfId(context.after, buyerId) !== 'outside' &&
        sectorOfId(context.after, sellerId) !== 'outside';
      context.writer.emit({
        kind: 'trade',
        buyer: partyOf(context.after, buyerId),
        seller: partyOf(context.after, sellerId),
        commodity: str(order.commodity) ?? 'unknown',
        quantity: num(order.quantity),
        total: num(order.paid ?? order.total),
        currency: context.currency,
        insideTown,
        venue: 'order',
        ...(str(order.pickupPointId) === undefined
          ? {}
          : { locationId: str(order.pickupPointId)! }),
        origin: { eventIndex: baseIndex, eventType: type },
      });
    } else if (type === 'MarketReviewPosted' || type === 'MarketReviewReplied') {
      translateMarketReview(context, event, {
        eventIndex: baseIndex,
        eventType: type,
      });
    }
  }
}

function translateMarketReview(
  context: TranslateContext,
  eventOrPayload: Record<string, unknown>,
  origin: { eventIndex: number; eventType: string },
): void {
  const review = record(eventOrPayload.review) ?? record(eventOrPayload);
  if (review === undefined) return;
  const reviewId = str(review.id);
  if (reviewId === undefined) return;
  const reply = record(review.reply);
  const known = context.reviewById.get(reviewId);
  const authorId = str(review.reviewerId) ?? str(review.authorId) ?? known?.authorId;
  const factKind = known?.factKind ?? 'order';
  const sourceId = str(review.orderId) ?? known?.sourceId;
  const subjectId = str(review.sellerId) ?? known?.subjectId;
  const stars = num(review.stars) || known?.stars;
  if (authorId === undefined || sourceId === undefined) return;
  if (known === undefined)
    context.reviewById.set(reviewId, {
      authorId,
      factKind,
      sourceId,
      ...(subjectId === undefined ? {} : { subjectId }),
      ...(stars === undefined ? {} : { stars }),
    });
  context.writer.emit({
    kind: 'attested-review',
    reviewId,
    authorId,
    factKind: factKind as ObservationReviewedFactKind,
    sourceId,
    ...(subjectId === undefined ? {} : { subjectId }),
    ...(stars === undefined ? {} : { stars }),
    hasReply: reply !== undefined,
    origin,
  });
}

function translateMessage(writer: FactWriter, event: Record<string, unknown>, index: number): void {
  const message = record(event.message);
  if (message === undefined) {
    writer.untranslatedType('MessageSent');
    return;
  }
  const speakerId = str(message.senderId);
  const recipientId = str(message.recipientId);
  if (speakerId === undefined || recipientId === undefined) {
    writer.untranslatedType('MessageSent');
    return;
  }
  const at = num(message.at);
  writer.emit(
    {
      kind: 'direct-message',
      speakerId,
      recipientIds: [recipientId],
      ...(str(message.content) === undefined ? {} : { originalWords: str(message.content)! }),
      ...(str(message.id) === undefined ? {} : { messageId: str(message.id)! }),
      origin: { eventIndex: index, eventType: 'MessageSent' },
    },
    at > 0 ? at : undefined,
  );
}

function translateInPerson(
  writer: FactWriter,
  statement: Record<string, unknown> | undefined,
  index: number,
): void {
  if (statement === undefined) return;
  const speakerId = str(statement.speakerId);
  if (speakerId === undefined) return;
  const recipients = list(statement.recipientIds).filter(
    (id): id is string => typeof id === 'string',
  );
  writer.emit(
    {
      kind: 'in-person-speech',
      speakerId,
      recipientIds: recipients,
      ...(str(statement.content) === undefined ? {} : { originalWords: str(statement.content)! }),
      ...(str(statement.locationId) === undefined
        ? {}
        : { locationId: str(statement.locationId)! }),
      ...(str(statement.id) === undefined ? {} : { messageId: str(statement.id)! }),
      origin: { eventIndex: index, eventType: 'InPersonStatement' },
    },
    num(statement.at) > 0 ? num(statement.at) : undefined,
  );
}

function translateReview(
  context: TranslateContext,
  event: Record<string, unknown> | undefined,
  index: number,
): void {
  if (event === undefined) return;
  const type = str(event.type) ?? 'unknown';
  if (type === 'AttestedReviewPosted') {
    const review = record(event.review);
    if (review === undefined) return;
    const fact = record(review.fact) ?? {};
    const reviewId = str(review.id);
    const authorId = str(review.authorId);
    const sourceId = str(fact.sourceId);
    if (reviewId === undefined || authorId === undefined || sourceId === undefined) return;
    const subjectId = str(review.subjectId);
    const stars = num(review.stars);
    context.reviewById.set(reviewId, {
      authorId,
      factKind: str(fact.kind) ?? 'other',
      sourceId,
      ...(subjectId === undefined ? {} : { subjectId }),
      ...(stars === undefined ? {} : { stars }),
    });
    context.writer.emit({
      kind: 'attested-review',
      reviewId,
      authorId,
      factKind: (str(fact.kind) ?? 'other') as ObservationReviewedFactKind,
      sourceId,
      ...(subjectId === undefined ? {} : { subjectId }),
      ...(stars === undefined ? {} : { stars }),
      hasReply: false,
      origin: { eventIndex: index, eventType: type },
    });
  } else if (type === 'AttestedReviewReplied') {
    const reply = record(event.reply);
    const reviewId = str(reply?.reviewId);
    const known = reviewId === undefined ? undefined : context.reviewById.get(reviewId);
    if (reviewId === undefined || known === undefined) return;
    context.writer.emit({
      kind: 'attested-review',
      reviewId,
      authorId: known.authorId,
      factKind: known.factKind as ObservationReviewedFactKind,
      sourceId: known.sourceId,
      ...(known.subjectId === undefined ? {} : { subjectId: known.subjectId }),
      ...(known.stars === undefined ? {} : { stars: known.stars }),
      hasReply: true,
      origin: { eventIndex: index, eventType: type },
    });
  }
}

/** Money extraction, independent of the fact families. */
function processEventMoney(
  context: TranslateContext,
  event: Record<string, unknown>,
  index: number,
  payload: Record<string, unknown>,
  accounted: { total: number },
): void {
  const type = str(event.type) ?? 'unknown';
  const transactions = accountingTransactions(payload);
  const movementDelta = num(payload.moneySupplyDelta);
  for (const transaction of transactions) {
    if (context.seenTransactions.has(transaction.transactionId)) continue;
    context.seenTransactions.add(transaction.transactionId);
    const net = netBySector(transaction.entries);
    context.movements.push(...pairMovements(net));
    const delta = calculateCirculatingMoneyDelta({
      transactionId: transaction.transactionId,
      reason: transaction.reason,
      entries: transaction.entries.map((entry) => ({
        account: {
          accountId: entry.account.accountId,
          sector: entry.account.sector as EconomicAccountSector,
        },
        amount: entry.amount,
      })),
    });
    accounted.total += delta;
    if (Math.abs(delta) > 1e-9) {
      const sectors = new Set(net.keys());
      const classification = boundaryCategory(transaction.reason, type, sectors);
      writeBoundary(
        context,
        {
          direction: delta > 0 ? 'in' : 'out',
          category: classification.category,
          counterparty: classification.counterparty,
          amount: Math.abs(delta),
          ...(str(payload.commodityName) === undefined
            ? {}
            : { commodity: str(payload.commodityName)! }),
          ...(str(payload.agentId) === undefined
            ? {}
            : { accountId: `agent:${str(payload.agentId)!}` }),
          reason: transaction.reason,
        },
        index,
        type,
      );
    }
  }
  if (Math.abs(movementDelta) > 1e-9) {
    // TradeExecuted records the pool's share here and the outside spread as a nested transaction;
    // both are boundary flows, so the spread is not part of this delta.
    const movement = implicitMovementFor(type, payload, movementDelta, context);
    context.movements.push(movement);
    writeBoundary(
      context,
      boundaryForMovement(movement, movementDelta, type, payload, context),
      index,
      type,
    );
    accounted.total += movementDelta;
  }
  if (transactions.length === 0 && Math.abs(movementDelta) <= 1e-9) {
    const implicit = implicitEventMovement(type, payload, context);
    if (implicit !== undefined) {
      context.movements.push(implicit.movement);
      if (implicit.boundary !== undefined)
        writeBoundary(
          context,
          { ...implicit.boundary, amount: Math.abs(implicit.delta) },
          index,
          type,
        );
      accounted.total += implicit.delta;
    }
  }
}

function implicitMovementFor(
  type: string,
  payload: Record<string, unknown>,
  delta: number,
  context: TranslateContext,
): MoneyMovement {
  if (type === 'TradeExecuted') {
    const agentId = str(payload.agentId);
    const town = sectorOfId(context.after, agentId);
    return delta > 0
      ? { from: 'outside', to: town, amount: Math.abs(delta) }
      : { from: town, to: 'outside', amount: Math.abs(delta) };
  }
  const agentId = str(payload.agentId) ?? str(payload.ownerAgentId);
  const town = agentId === undefined ? 'residual' : sectorOfId(context.after, agentId);
  return delta > 0
    ? { from: 'outside', to: town, amount: Math.abs(delta) }
    : { from: town, to: 'outside', amount: Math.abs(delta) };
}

function boundaryForMovement(
  movement: MoneyMovement,
  delta: number,
  type: string,
  payload: Record<string, unknown>,
  context: TranslateContext,
): {
  direction: 'in' | 'out';
  category: BopFlowCategory;
  counterparty: 'outside' | 'monetary-authority';
  amount: number;
  commodity?: string;
  accountId?: string;
  reason?: string;
} {
  const sectors = new Set<string>([movement.from, movement.to]);
  const classification = boundaryCategory(type, type, sectors);
  const accountId =
    str(payload.agentId) ?? str(payload.ownerAgentId) ?? str(record(payload.trader)?.agentId);
  void context;
  return {
    direction: delta > 0 ? 'in' : 'out',
    category:
      type === 'TradeExecuted' || type === 'ExternalTradeExecuted'
        ? 'goods'
        : classification.category,
    counterparty: classification.counterparty,
    amount: Math.abs(delta),
    ...(str(payload.commodityName) === undefined ? {} : { commodity: str(payload.commodityName)! }),
    ...(accountId === undefined ? {} : { accountId: `agent:${accountId}` }),
    reason: type,
  };
}

function implicitEventMovement(
  type: string,
  payload: Record<string, unknown>,
  context: TranslateContext,
):
  | {
      movement: MoneyMovement;
      boundary?: Omit<NonNullable<MoneyMovement['boundary']>, 'amount'>;
      delta: number;
    }
  | undefined {
  if (type === 'ExternalTradeExecuted') {
    const trader = record(payload.trader) ?? {};
    const id = str(trader.agentId) ?? str(trader.enterpriseId);
    const town = sectorOfId(context.after, id);
    const exportTrade = str(payload.direction) === 'export';
    const amount = num(payload.totalCurrency);
    if (amount <= 0) return undefined;
    const delta = exportTrade ? amount : -amount;
    const movement: MoneyMovement = exportTrade
      ? { from: 'outside', to: town, amount }
      : { from: town, to: 'outside', amount };
    return {
      movement,
      boundary: {
        direction: exportTrade ? 'in' : 'out',
        category: 'goods',
        counterparty: 'outside',
        ...(str(payload.commodityName) === undefined
          ? {}
          : { commodity: str(payload.commodityName)! }),
        ...(id === undefined ? {} : { accountId: `agent:${id}` }),
        reason: 'external-trade',
      },
      delta,
    };
  }
  if (
    (type === 'WagePaid' ||
      type === 'SubsidyPaid' ||
      type === 'SafetyNetGranted' ||
      type === 'PensionPaid') &&
    str(payload.fundingSource) === 'mint'
  ) {
    const amount = num(payload.amount);
    const recipient = str(payload.agentId);
    const town = sectorOfId(context.after, recipient);
    if (amount <= 0) return undefined;
    return {
      movement: { from: 'monetary-authority', to: town, amount },
      boundary: {
        direction: 'in',
        category: 'monetary-authority',
        counterparty: 'monetary-authority',
        ...(recipient === undefined ? {} : { accountId: `agent:${recipient}` }),
        reason: type,
      },
      delta: amount,
    };
  }
  if (type === 'IncomeTaxCharged' || type === 'TradeTaxCharged') {
    const amount = num(payload.amount);
    if (amount <= 0) return undefined;
    return {
      movement: { from: sectorOfId(context.after, str(payload.agentId)), to: 'treasury', amount },
      delta: 0,
    };
  }
  if (type === 'ResidentTimeSettled') {
    const upkeep = record(payload.upkeep) ?? {};
    const rows = Object.entries(upkeep)
      .map(([agentId, amount]) => ({ agentId, amount: num(amount) }))
      .filter((row) => row.amount > 0);
    if (rows.length === 0) return undefined;
    const [first, ...rest] = rows;
    for (const row of rest)
      context.movements.push({ from: 'household', to: 'treasury', amount: row.amount });
    return {
      movement: { from: 'household', to: 'treasury', amount: first!.amount },
      delta: 0,
    };
  }
  if (type === 'PublicBudgetSpent') {
    const amount = num(payload.amount);
    if (amount <= 0) return undefined;
    return { movement: { from: 'treasury', to: 'residual', amount }, delta: 0 };
  }
  return undefined;
}

function writeBoundary(
  context: TranslateContext,
  boundary: {
    readonly direction: 'in' | 'out';
    readonly category: BopFlowCategory;
    readonly counterparty: 'outside' | 'monetary-authority';
    readonly amount: number;
    readonly commodity?: string;
    readonly accountId?: string;
    readonly reason?: string;
  },
  index: number,
  type: string,
): void {
  if (!(boundary.amount > 0)) return;
  context.writer.emit({
    kind: 'boundary-flow',
    direction: boundary.direction,
    category: boundary.category,
    amount: boundary.amount,
    currency: context.currency,
    counterparty: boundary.counterparty,
    ...(boundary.commodity === undefined ? {} : { commodity: boundary.commodity }),
    ...(boundary.accountId === undefined ? {} : { accountId: boundary.accountId }),
    ...(boundary.reason === undefined ? {} : { reason: boundary.reason }),
    origin: { eventIndex: index, eventType: type },
  });
}
