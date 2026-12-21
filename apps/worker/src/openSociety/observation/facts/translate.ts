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
import { classifyBoundaryAccount, type BoundaryFlow } from '@aivilization/economy';
import {
  applyWorldEvent,
  factoryStateOf,
  LEISURE_EVENT_TYPES,
  leisureRulesOf,
  readLeisureState,
  W2B_COMMERCE_EVENT_TYPES,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import {
  type BopFlowCategory,
  OBSERVATION_FACTS_VERSION,
  OBSERVATION_FACTS_VERSION_V2,
  OBSERVATION_FACTS_VERSION_V3,
  OBSERVATION_FACTS_VERSION_V4,
  OBSERVATION_FACTS_VERSION_V5,
  OBSERVATION_FACTS_VERSION_V6,
  OBSERVATION_FACTS_VERSION_V7,
  type ObservationActivityStage,
  type ObservationFact,
  type ObservationFactSource,
  type ObservationFactStream,
  type ObservationFactStreamV2,
  type ObservationFactStreamV3,
  type ObservationFactStreamV4,
  type ObservationFactStreamV5,
  type ObservationFactStreamV6,
  type ObservationFactStreamV7,
  type ObservationFactV2,
  type ObservationFactV3,
  type ObservationFactV4,
  type ObservationFactV5,
  type ObservationFactV7,
  type ObservationReviewedFactKind,
  type ObservationSector,
  type SocietyMoneyFlowMatrix,
} from '@aivilization/observability';
import type {
  VitalityEmploymentPoint,
  VitalityWealthPoint,
} from '@aivilization/observability/vitality';
import { createEconomicCompositionPayload } from '../../../marketMetrics';
import { committedWorldEventFlows } from '../../moneyBoundaryFlows';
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
  financialAccountOfFlows,
  type FinancialAccountV6,
} from './moneyFlow';
import { partyOf, sectorOfId } from './parties';
import { isW1ObservedType, translateW1Event, type W1FactInput } from './w1';
import { isW2aObservedType, translateW2aEvent, type W2aFactInput } from './w2a';
import { isW2bObservedType, translateW2bEvent, type W2bFactInput } from './w2b';
import { isW3ObservedType, translateW3Fact, type W3FactInput } from './w3';
import { isW4ObservedType, translateW4Fact, type W4FactInput } from './w4';
import {
  isInterTownObservedType,
  translateInterTownFact,
  type InterTownFactInput,
} from './interTown';
import { orderTradeInsideTown } from '../live/trades';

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
  /** Cash + bank deposits by resident; the liquid denominator, separate from net worth. */
  readonly liquidity: {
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
  /**
   * Actual local production by good, folded from committed process-output facts. Absent when the
   * journal records no process output: a town without production data must not report "0 produced".
   */
  readonly localProduction?: readonly {
    readonly commodity: string;
    readonly quantity: number;
  }[];
  /**
   * `gathering-v1`: read-only leisure facts for the fishbowl (scheduled/held activities and card
   * results). Present on W2b+ reads only when the town has the leisure sidecar; never a rule
   * input. Hourly venue offers and orders live in the generic `service-orders-v1` read model.
   */
  readonly leisure?: {
    readonly activities: readonly {
      readonly gatheringId: string;
      readonly hostId: string;
      readonly title: string;
      readonly placeId: string;
      readonly startsAt: number;
      readonly endsAt: number;
      readonly visibility: string;
      readonly status: string;
      readonly attendees: readonly string[];
      readonly stakeCents?: number;
      readonly winnerId?: string;
      readonly deltas?: Readonly<Record<string, number>>;
    }[];
    readonly gameHours: Readonly<Record<string, number>>;
    readonly rule?: {
      readonly mode: string;
      readonly maxStakeCents: number;
    };
  };
  /**
   * `observation-facts-v6` only: the boundary flows read as financial-account subjects (BoP v4).
   * Absent in v1–v5 reads, whose context bytes stay as they were.
   */
  readonly financialAccount?: FinancialAccountV6;
};

export type ObservationFactsResult = {
  readonly stream: ObservationFactStream;
  readonly context: ObservationTownContext;
};

/** The same snapshot and context under the W1 fact contract, which also accepts every v1 fact. */
export type ObservationFactsV2Result = {
  readonly stream: ObservationFactStreamV2;
  readonly context: ObservationTownContext;
};

/** The same snapshot under the W2a fact contract, which also accepts every v1 and v2 fact. */
export type ObservationFactsV3Result = {
  readonly stream: ObservationFactStreamV3;
  readonly context: ObservationTownContext;
};

/** The W2b fact contract: every v1–v3 fact unchanged, plus the W2b families. */
export type ObservationFactsV4Result = {
  readonly stream: ObservationFactStreamV4;
  readonly context: ObservationTownContext;
};

/** The W3 fact contract: every v1–v4 fact unchanged, plus the W3 families and the bank loan. */
export type ObservationFactsV5Result = {
  readonly stream: ObservationFactStreamV5;
  readonly context: ObservationTownContext;
};

/** The W4 fact contract: every v1–v5 fact unchanged, plus the W4 families (Wave 0 seam). */
export type ObservationFactsV6Result = {
  readonly stream: ObservationFactStreamV6;
  readonly context: ObservationTownContext;
};

/** The W5 fact contract: every v1–v6 fact unchanged, plus the W5 families (Wave 0 seam). */
export type ObservationFactsV7Result = {
  readonly stream: ObservationFactStreamV7;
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
  // Book value and straight-line wear are bookkeeping facts; no money moves and there is no
  // neutral equipment-value fact family yet.
  'EnterpriseEquipmentValued',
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
  // Activities carry no money or goods by themselves; whatever they cost is linked through
  // ordinary agreements, service orders and transfers that already have observation facts.
  'GatheringOpened',
  'GatheringJoined',
  'GatheringLeft',
  'GatheringPlayed',
  'GatheringLinked',
  'GatheringCancelled',
  // The stall fee is a balanced domestic transfer (resident to treasury) already carried by its
  // accounting transaction into the money-flow matrix; no neutral stall fact family yet.
  'MarketStallOpened',
  // Outside-buyer counter sales are already external boundary flows (`passers-by-purchase`) and
  // shelf inventory leaves with the buyer; the channel/day fields don't add a money/goods fact.
  'PassersByServed',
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
  'PublicOfficeAppointed',
  'PublicReliefSettled',
  'StateOwnedSubsidySettled',
  'PublicInfraUpgraded',
  'PublicTransitDeparturesSettled',
  'PublicTransitRideBooked',
  'PublicTransitRideCancelled',
  'RecruitmentCycleCompleted',
  'RegionalLandValueUpdated',
  'RegionalServiceQualityUpdated',
  'RenewableResourceExtracted',
  'RenewableResourceRegenerated',
  'ResidentCourtCommitted',
  // Agreement steps (filing fees, obligation and court transfers) are balanced domestic transfers
  // already carried by their accounting transactions into the money-flow matrix; the v7 contract
  // has no neutral agreement-settlement fact family.
  'ResidentAgreementSettled',
  'ResidentEstateSettled',
  // Out-of-town work facts move money only through their balanced accounting transactions (fares,
  // wages, v1 remittances/savings), already read into the money-flow matrix; phases and travel are
  // internal to the resident's outside job and have no separate observation family yet.
  'ResidentOutworkDeparted',
  'ResidentOutworkArrivedOutside',
  'ResidentOutworkWageSettled',
  'ResidentOutworkRemitted',
  'ResidentOutworkReturnStarted',
  'ResidentOutworkReturned',
  'ResidentOutworkHomeLeaveStarted',
  'ResidentOutworkArrivedHome',
  'ResidentOutworkReturnToWorkStarted',
  'ResidentOutworkReturnedToWork',
  'ResidentOutworkStayedHome',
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
type FactInput = DistributiveOmit<
  ObservationFact | ObservationFactV2,
  'factId' | 'simulationTime' | 'origin'
> & {
  readonly origin?: { readonly eventIndex?: number; readonly eventType?: string };
};

function positiveQuantities(value: unknown): Record<string, number> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] > 0,
    ),
  );
}

/** `factory-lines-v1` (generation-2 production lines): completed batches become process output. */
function factoryCompletedFacts(
  context: TranslateContext,
  payload: Record<string, unknown>,
  origin: { readonly eventIndex: number; readonly eventType: string },
): readonly FactInput[] {
  const sessionId = str(payload.sessionId);
  if (sessionId === undefined) return [];
  const session = factoryStateOf(context.after.world).sessions[sessionId];
  if (session === undefined) return [];
  let outputs: Record<string, number> = {};
  let byproducts: Record<string, number> = {};
  if (session.evaluation.kind === 'recipe') {
    outputs = positiveQuantities(session.evaluation.produced);
    byproducts = positiveQuantities(session.evaluation.byproducts);
  } else if (session.source.kind === 'definition') {
    const evaluation = session.evaluation.evaluation;
    if ((evaluation.outcome ?? 'success') === 'failed') return [];
    if (evaluation.output.quantity > 0)
      outputs[session.source.definitionId] = evaluation.output.quantity;
    for (const byproduct of evaluation.byproducts)
      if (byproduct.quantity > 0)
        byproducts[`${session.source.definitionId}:byproduct:${byproduct.byproductId}`] =
          byproduct.quantity;
  }
  if (Object.keys(outputs).length === 0 && Object.keys(byproducts).length === 0) return [];
  return [
    {
      kind: 'process-output',
      processId: session.sessionId,
      actorId: session.workerId,
      locationId: session.stationId,
      outputs,
      ...(Object.keys(byproducts).length === 0 ? {} : { byproducts }),
      origin,
    },
  ];
}

function travelModeOf(reason: string | undefined): 'walk' | 'public-transit' | 'other' {
  if (reason === 'public-transit') return 'public-transit';
  if (reason === undefined) return 'other';
  return reason.includes('travel') || reason.includes('move') || reason.includes('walk')
    ? 'walk'
    : 'other';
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
  readonly facts: (
    | ObservationFactV2
    | ObservationFactV3
    | ObservationFactV4
    | ObservationFactV5
    | ObservationFactV7
  )[] = [];
  readonly untranslated: Bag = {};
  readonly ignored: Bag = {};
  private ordinal = 0;

  constructor(
    private readonly commit: OpenSocietyCommit,
    readonly time: number,
    private readonly window: { readonly from: number; readonly to: number },
    private readonly state: OpenSocietyState,
    readonly format: ObservationFactsFormat,
  ) {}

  inWindow(at = this.time): boolean {
    return at >= this.window.from && at <= this.window.to;
  }

  private id(prefix = ''): string {
    this.ordinal += 1;
    return `fact-${String(this.commit.sequence).padStart(12, '0')}-${prefix}${String(this.ordinal).padStart(6, '0')}`;
  }

  emit(
    fact:
      | FactInput
      | W1FactInput
      | W2aFactInput
      | W2bFactInput
      | W3FactInput
      | W4FactInput
      | InterTownFactInput,
    at?: number,
  ): void {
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

export type ObservationFactsFormat =
  | 'observation-facts-v1'
  | 'observation-facts-v2'
  | 'observation-facts-v3'
  | 'observation-facts-v4'
  | 'observation-facts-v5'
  | 'observation-facts-v6'
  | 'observation-facts-v7';

/** v6 and every later contract read the W4 families (v7 is a strict superset of v6). */
const readsW4 = (format: ObservationFactsFormat): boolean =>
  format === 'observation-facts-v6' || format === 'observation-facts-v7';
/** v5 and every later contract read the W3 families (v6 is a strict superset of v5). */
const readsW3 = (format: ObservationFactsFormat): boolean =>
  format === 'observation-facts-v5' || readsW4(format);
/** v4 and every later contract read the W2b families (v5 is a strict superset of v4). */
const readsW2b = (format: ObservationFactsFormat): boolean =>
  format === 'observation-facts-v4' || readsW3(format);
/** v3 and every later contract read the W2a families. */
const readsW2a = (format: ObservationFactsFormat): boolean =>
  format === 'observation-facts-v3' || readsW2b(format);

/**
 * Read one town's committed journal and translate it. Read-only: no lock, no snapshot, no write.
 * A live writer's incomplete tail is not a fact and is left out by `forEachCommittedRecord`.
 */
export function readObservationFacts(
  root: string,
  options: ReadObservationFactsOptions = {},
): ObservationFactsResult {
  const { manifest, commits } = readTownJournal(root);
  return observationFactsOfCommits(manifest, commits, options);
}

/** The same read under `observation-facts-v2`; v1 readers are untouched. */
export function readObservationFactsV2(
  root: string,
  options: ReadObservationFactsOptions = {},
): ObservationFactsV2Result {
  const { manifest, commits } = readTownJournal(root);
  return observationFactsV2OfCommits(manifest, commits, options);
}

/** The W2a read under `observation-facts-v3`; v1 and v2 readers are untouched. */
export function readObservationFactsV3(
  root: string,
  options: ReadObservationFactsOptions = {},
): ObservationFactsV3Result {
  const { manifest, commits } = readTownJournal(root);
  return observationFactsV3OfCommits(manifest, commits, options);
}

/** The W2b read under `observation-facts-v4`; v1, v2 and v3 readers are untouched. */
export function readObservationFactsV4(
  root: string,
  options: ReadObservationFactsOptions = {},
): ObservationFactsV4Result {
  const { manifest, commits } = readTownJournal(root);
  return observationFactsV4OfCommits(manifest, commits, options);
}

/** The W3 read under `observation-facts-v5`; v1–v4 readers are untouched. */
export function readObservationFactsV5(
  root: string,
  options: ReadObservationFactsOptions = {},
): ObservationFactsV5Result {
  const { manifest, commits } = readTownJournal(root);
  return observationFactsV5OfCommits(manifest, commits, options);
}

/** The W4 read under `observation-facts-v6`; v1–v5 readers are untouched. */
export function readObservationFactsV6(
  root: string,
  options: ReadObservationFactsOptions = {},
): ObservationFactsV6Result {
  const { manifest, commits } = readTownJournal(root);
  return observationFactsV6OfCommits(manifest, commits, options);
}

/** The W5 read under `observation-facts-v7`; v1–v6 readers are untouched. */
export function readObservationFactsV7(
  root: string,
  options: ReadObservationFactsOptions = {},
): ObservationFactsV7Result {
  const { manifest, commits } = readTownJournal(root);
  return observationFactsV7OfCommits(manifest, commits, options);
}

function readTownJournal(root: string): {
  readonly manifest: OpenSocietyManifest;
  readonly commits: OpenSocietyCommit[];
} {
  const manifest = JSON.parse(
    readFileSync(join(root, 'manifest.json'), 'utf8'),
  ) as OpenSocietyManifest;
  const commits: OpenSocietyCommit[] = [];
  forEachCommittedRecord(root, (commit) => commits.push(commit));
  return { manifest, commits };
}

/**
 * The same translation from an already-read commit list: the live observer injects the commits up
 * to its own target, so a replay at an older commit cannot include facts committed after it.
 */
export function observationFactsOfCommits(
  manifest: OpenSocietyManifest,
  commits: readonly OpenSocietyCommit[],
  options: ReadObservationFactsOptions = {},
): ObservationFactsResult {
  const result = translateJournal(manifest, commits, options, OBSERVATION_FACTS_VERSION);
  return { stream: result.stream as ObservationFactStream, context: result.context };
}

/**
 * The v2 translation: every v1 fact is still produced unchanged, and the W1 event vocabulary is
 * translated instead of counted as untranslated.
 */
export function observationFactsV2OfCommits(
  manifest: OpenSocietyManifest,
  commits: readonly OpenSocietyCommit[],
  options: ReadObservationFactsOptions = {},
): ObservationFactsV2Result {
  return translateJournal(
    manifest,
    commits,
    options,
    OBSERVATION_FACTS_VERSION_V2,
  ) as ObservationFactsV2Result;
}

/** The v3 translation: v1 and v2 facts unchanged plus every W2a family the journal records. */
export function observationFactsV3OfCommits(
  manifest: OpenSocietyManifest,
  commits: readonly OpenSocietyCommit[],
  options: ReadObservationFactsOptions = {},
): ObservationFactsV3Result {
  return translateJournal(
    manifest,
    commits,
    options,
    OBSERVATION_FACTS_VERSION_V3,
  ) as ObservationFactsV3Result;
}

export function observationFactsV4OfCommits(
  manifest: OpenSocietyManifest,
  commits: readonly OpenSocietyCommit[],
  options: ReadObservationFactsOptions = {},
): ObservationFactsV4Result {
  return translateJournal(
    manifest,
    commits,
    options,
    OBSERVATION_FACTS_VERSION_V4,
  ) as ObservationFactsV4Result;
}

/** The v5 translation: every v4 fact unchanged plus the W3 families and the bank loan. */
export function observationFactsV5OfCommits(
  manifest: OpenSocietyManifest,
  commits: readonly OpenSocietyCommit[],
  options: ReadObservationFactsOptions = {},
): ObservationFactsV5Result {
  return translateJournal(
    manifest,
    commits,
    options,
    OBSERVATION_FACTS_VERSION_V5,
  ) as ObservationFactsV5Result;
}

/**
 * The v6 translation (W4 Wave 0 seam): every v5 fact unchanged plus the W4 families. Until a block
 * observes a W4 type, its events stay counted under `untranslated`.
 */
export function observationFactsV6OfCommits(
  manifest: OpenSocietyManifest,
  commits: readonly OpenSocietyCommit[],
  options: ReadObservationFactsOptions = {},
): ObservationFactsV6Result {
  return translateJournal(
    manifest,
    commits,
    options,
    OBSERVATION_FACTS_VERSION_V6,
  ) as ObservationFactsV6Result;
}

/**
 * The v7 translation (W5 Wave 0 seam): every v6 fact unchanged plus the W5 families. Until a block
 * observes a W5 type, its events stay counted under `untranslated`.
 */
export function observationFactsV7OfCommits(
  manifest: OpenSocietyManifest,
  commits: readonly OpenSocietyCommit[],
  options: ReadObservationFactsOptions = {},
): ObservationFactsV7Result {
  return translateJournal(
    manifest,
    commits,
    options,
    OBSERVATION_FACTS_VERSION_V7,
  ) as ObservationFactsV7Result;
}

type TranslateJournalResult = {
  readonly stream:
    | ObservationFactStreamV2
    | ObservationFactStreamV3
    | ObservationFactStreamV4
    | ObservationFactStreamV5
    | ObservationFactStreamV6
    | ObservationFactStreamV7;
  readonly context: ObservationTownContext;
};

function translateJournal(
  manifest: OpenSocietyManifest,
  commits: readonly OpenSocietyCommit[],
  options: ReadObservationFactsOptions,
  format: ObservationFactsFormat,
): TranslateJournalResult {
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
  const localProduction = new Map<string, number>();

  for (const commit of commits) {
    const commitTime = commitSimulationTime(commit);
    if (commitTime < from) {
      state = applyOpenSocietyCommit(state, commit);
      openingState = state;
      closingState = state;
      // Pre-window records still feed the employment/public-application indexes.
      indexPreWindow(commit, publicApplications);
      continue;
    }
    if (commitTime > to) continue;
    const before = state;
    state = applyOpenSocietyCommit(state, commit);
    closingState = state;
    window = { from, to: Math.max(window.to, commitTime) };
    const writer = new FactWriter(commit, commitTime, { from, to }, state, format);
    writers.push(writer);
    translateCommit({
      writer,
      commit,
      before,
      after: state,
      manifest,
      currency,
      format,
      movements,
      unattributed,
      seenTransactions,
      seenOrders,
      reviewById,
      publicApplications,
      publicOccupations,
      lastStage,
      localProduction,
    });
  }

  const facts = writers.flatMap((writer) => writer.facts).sort(compareObservationFacts);
  const untranslated: Bag = {};
  const ignored: Bag = {};
  for (const writer of writers) {
    for (const [type, count] of Object.entries(writer.untranslated))
      untranslated[type] = (untranslated[type] ?? 0) + count;
    for (const [type, count] of Object.entries(writer.ignored))
      ignored[type] = (ignored[type] ?? 0) + count;
  }
  const production =
    localProduction.size === 0
      ? undefined
      : [...localProduction.entries()]
          .map(([commodity, quantity]) => ({ commodity, quantity }))
          .sort((a, b) => a.commodity.localeCompare(b.commodity));
  const leisureState = readsW2b(format) ? readLeisureState(closingState.world) : undefined;
  const leisureRule = leisureState === undefined ? undefined : leisureRulesOf(closingState.world);
  const leisureExport =
    leisureState === undefined
      ? undefined
      : {
          activities: Object.values(leisureState.gatherings)
            .sort(
              (left, right) =>
                left.startsAt - right.startsAt ||
                left.gatheringId.localeCompare(right.gatheringId, 'en'),
            )
            .map((gathering) => ({
              gatheringId: gathering.gatheringId,
              hostId: gathering.hostId,
              title: gathering.title,
              placeId: gathering.placeId,
              startsAt: gathering.startsAt,
              endsAt: gathering.endsAt,
              visibility: gathering.visibility,
              status: gathering.status,
              attendees: gathering.attendees.map((attendee) => attendee.residentId),
              ...(gathering.game === undefined ? {} : { stakeCents: gathering.game.stakeCents }),
              ...(gathering.result === undefined
                ? {}
                : {
                    winnerId: gathering.result.winnerId,
                    deltas: Object.fromEntries(
                      gathering.result.players.map((player) => [
                        player.residentId,
                        player.deltaCents,
                      ]),
                    ),
                  }),
            })),
          gameHours: { ...leisureState.gameHours },
          ...(leisureRule === undefined
            ? {}
            : { rule: { mode: leisureRule.mode, maxStakeCents: leisureRule.maxStakeCents } }),
        };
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
      contract: format,
      source,
      window,
      facts,
      untranslated: {
        total: Object.values(untranslated).reduce((total, count) => total + count, 0),
        byEventType: untranslated,
      },
    } as
      | ObservationFactStreamV2
      | ObservationFactStreamV3
      | ObservationFactStreamV4
      | ObservationFactStreamV5
      | ObservationFactStreamV6
      | ObservationFactStreamV7,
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
      liquidity: {
        start: liquidityOf(openingState),
        end: liquidityOf(closingState),
      },
      employment: {
        initial: employmentOf(openingState, publicOccupations),
      },
      residentialLocationIds: Object.values(closingState.world.locations)
        .filter((location) => location.kind === 'residence')
        .map((location) => location.locationId)
        .sort(),
      publicOccupationNames: publicOccupations,
      ...(production === undefined ? {} : { localProduction: production }),
      ...(leisureExport === undefined ? {} : { leisure: leisureExport }),
      ...(readsW4(format) ? { financialAccount: financialAccountOfFlows(facts) } : {}),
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

function compareObservationFacts(
  a:
    | ObservationFactV2
    | ObservationFactV3
    | ObservationFactV4
    | ObservationFactV5
    | ObservationFactV7,
  b:
    | ObservationFactV2
    | ObservationFactV3
    | ObservationFactV4
    | ObservationFactV5
    | ObservationFactV7,
): number {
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

function liquidityOf(state: OpenSocietyState): VitalityWealthPoint[] {
  const deposits = state.world.bank?.deposits ?? {};
  return Object.values(state.world.agents)
    .map((agent) => ({
      residentId: agent.agentId,
      netWorth: agent.balance + (deposits[agent.agentId] ?? 0),
    }))
    .sort((a, b) => a.residentId.localeCompare(b.residentId));
}

/**
 * Residents who own or work for an open enterprise. Membership is the employment contract itself,
 * so it decides the sector before any occupation name does: a county may list a private trade
 * (noodle cook, shopkeeper) in its public recruitment table, and the name alone says nothing
 * about who pays the wage (W2a county soak §6.1).
 */
function privateEnterpriseMembers(state: OpenSocietyState): ReadonlySet<string> {
  const members = new Set<string>();
  for (const enterprise of Object.values(state.world.enterprises)) {
    if (enterprise.status === 'closed') continue;
    members.add(enterprise.ownerAgentId);
    for (const id of enterprise.employeeAgentIds) members.add(id);
  }
  return members;
}

function employmentOf(
  state: OpenSocietyState,
  publicOccupations: readonly string[],
): VitalityEmploymentPoint[] {
  const known = new Set(publicOccupations);
  const privateMembers = privateEnterpriseMembers(state);
  return Object.values(state.world.agents)
    .filter((agent) => agent.job !== null)
    .map(
      (agent): VitalityEmploymentPoint => ({
        residentId: agent.agentId,
        sector:
          !privateMembers.has(agent.agentId) && agent.job !== null && known.has(agent.job)
            ? 'public'
            : 'private',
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
  readonly format: ObservationFactsFormat;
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
  readonly localProduction: Map<string, number>;
};

function translateCommit(context: TranslateContext): void {
  const { writer, commit, after } = context;
  if (!writer.inWindow()) return;
  const accounted = { total: 0 };
  let projection = context.before.world;
  for (const [index, raw] of (commit.worldEvents ?? []).entries()) {
    const event = record(raw);
    if (event === undefined) continue;
    const type = str(event.type) ?? 'unknown';
    const payload = record(event.payload) ?? {};
    const w1 = translateWorldEvent(context, event, index, payload);
    // Money is independent of whether the event maps to a fact. The pure applier gives this event
    // its own before/after projection, so Track A's closed-set boundary classifier can attribute
    // exactly the money this one event moved (including upkeep, which has no accounting entry).
    let next = projection;
    try {
      next = applyWorldEvent(projection, raw);
    } catch {
      // A step the read-side replay cannot apply alone is left to the commit-level finding below.
    }
    processEventMoney(context, raw, index, payload, projection, next, accounted);
    projection = next;
    if (w1 !== undefined) {
      if (w1.untranslated === true) writer.untranslatedType(type);
    } else if (!translatedWorldType(type, context.format)) {
      if (IGNORED_WORLD_EVENTS.has(type)) writer.ignoredType(type);
      else writer.untranslatedType(type);
    }
  }
  // Anything this ACL still cannot attribute is reported as its own finding, not folded into a
  // neighbouring category. On a journal whose events all apply, the closed-set extraction below
  // leaves this at zero.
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
    const classification = gapClassification(commit);
    writeBoundary(
      context,
      {
        direction: gap > 0 ? 'in' : 'out',
        category: classification.category,
        counterparty: classification.counterparty,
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

/**
 * The closed-set category for a money change the per-event extraction left over.
 *
 * The normal path leaves nothing here: each event's own projection is classified by the same
 * `committedWorldEventFlows` the write-side BoP fold uses. This only answers "where would the
 * closed classifier have put this?" when an event could not be applied on its own (for example a
 * collective-authority step), so an honest finding is still a category, never a silent fold.
 */
function gapClassification(commit: OpenSocietyCommit): {
  readonly category: BopFlowCategory;
  readonly counterparty: 'outside' | 'monetary-authority';
} {
  const types = new Set((commit.worldEvents ?? []).map((raw) => str(record(raw)?.type) ?? ''));
  const pick = (sector: string, reason: string) => {
    const category = classifyBoundaryAccount({
      sector,
      accountId: `${sector}:unrecorded`,
      reason,
    });
    return {
      category,
      counterparty: category === 'monetary-authority' ? 'monetary-authority' : 'outside',
    } as const;
  };
  if (types.has('TradeExecuted')) return pick('market', 'trade');
  if (types.has('ExternalTradeExecuted')) return pick('external', 'external-trade');
  if (types.has('AgentRegistered')) return pick('monetary-authority', 'runtime-agent-registration');
  if (
    types.has('WagePaid') ||
    types.has('SubsidyPaid') ||
    types.has('SafetyNetGranted') ||
    types.has('PensionPaid')
  )
    return pick('monetary-authority', 'minted-wage');
  if (types.has('ResidentialUpkeepCharged') || types.has('ResidentTimeSettled'))
    return pick('external', 'residential-upkeep');
  if (types.has('ResidentStudyCommitted')) return pick('external', 'resident-study');
  if (types.has('MedicalTreatmentCharged') || types.has('PublicCareCharged'))
    return pick('external', 'medical-treatment');
  if (types.has('AgentOwnershipArrived') || types.has('AgentOwnershipDeparted'))
    return pick('external', 'partition-arrival');
  return pick('external', `unrecorded:${[...types].sort().join(',')}`);
}

function translatedWorldType(type: string, format: ObservationFactsFormat): boolean {
  if (format !== 'observation-facts-v1' && isW1ObservedType(type)) return true;
  if (readsW2a(format) && isW2aObservedType(type)) return true;
  if (readsW2b(format) && isW2bObservedType(type)) return true;
  if (readsW2b(format) && W2B_COMMERCE_TYPES.has(type)) return true;
  if (readsW2b(format) && LEISURE_TYPES.has(type)) return true;
  if (readsW3(format) && (isW3ObservedType(type) || BANK_LOAN_TYPES.has(type))) return true;
  if (readsW4(format) && isW4ObservedType(type)) return true;
  if (format === 'observation-facts-v7' && isInterTownObservedType(type)) return true;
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
    case 'FactoryBatchStarted':
    case 'FactoryBatchCompleted':
    case 'FactoryBatchInterrupted':
    case 'GoodsSpoiled':
    case 'OnlineOrderPlaced':
    case 'OnlineOrderPickedUp':
    case 'OnlineDeliveryRequested':
    case 'OnlineDeliveryStarted':
    case 'OnlineDeliveryCompleted':
    case 'OnlineOrderReturned':
    case 'OnlineListingCreated':
    case 'OnlineListingWithdrawn':
    case 'OnlineSalesSettled':
    case 'OnlineStationConfigured':
    case 'OnlineCourierJoined':
    case 'OnlineCourierDismissed':
      return true;
    default:
      return false;
  }
}

/** The canonical bank loan events (`world.borrow`): v5 reads them as `bank-loan` facts. */
const BANK_LOAN_TYPES: ReadonlySet<string> = new Set(['LoanIssued', 'LoanRepaid']);

/** One bank-loan event as a neutral fact: who borrowed, which loan, how much moved. */
function bankLoanFacts(type: string, payload: Record<string, unknown>): readonly W3FactInput[] {
  const residentId = str(payload.borrowerAgentId);
  const entityId = str(payload.loanId);
  const base = {
    kind: 'bank-loan' as const,
    ...(residentId === undefined ? {} : { residentId }),
    ...(entityId === undefined ? {} : { entityId }),
  };
  if (type === 'LoanIssued')
    return [{ ...base, change: 'issued', amount: Math.max(0, num(payload.principal)) }];
  const status = str(payload.status);
  return [
    {
      ...base,
      change: status === 'repaid' ? 'repaid' : 'payment',
      amount: Math.max(0, num(payload.paidAmount)),
      ...(status === undefined ? {} : { status }),
    },
  ];
}

function translateWorldEvent(
  context: TranslateContext,
  event: Record<string, unknown>,
  index: number,
  payload: Record<string, unknown>,
): { readonly untranslated?: true } | undefined {
  const { writer, after } = context;
  const type = str(event.type) ?? 'unknown';
  const origin = { eventIndex: index, eventType: type };
  if (context.format !== 'observation-facts-v1' && isW1ObservedType(type)) {
    const translated = translateW1Event({
      type,
      payload,
      at: writer.time,
      state: after,
      currency: context.currency,
      eventIndex: index,
    });
    for (const fact of translated.facts) {
      writer.emit({ ...fact, origin });
      if (fact.kind === 'process-output')
        for (const [commodity, quantity] of Object.entries(fact.outputs))
          context.localProduction.set(
            commodity,
            (context.localProduction.get(commodity) ?? 0) + quantity,
          );
    }
    // A commerce commit is a W1 wrapper (it may carry nested W1 facts) and also the carrier of the
    // town's own counter orders and reviews: both readings apply, so an order is never dropped.
    if (type === 'ResidentCommerceCommitted') translateCommerce(context, payload, index);
    return translated.untranslated === true ? { untranslated: true } : {};
  }
  if (readsW2a(context.format) && isW2aObservedType(type)) {
    const translated = translateW2aEvent({
      type,
      payload,
      at: writer.time,
      eventIndex: index,
    });
    for (const fact of translated.facts) writer.emit({ ...fact, origin });
    return translated.untranslated === true ? { untranslated: true } : {};
  }
  if (readsW2b(context.format) && isW2bObservedType(type)) {
    const translated = translateW2bEvent({
      type,
      payload,
      at: writer.time,
      eventIndex: index,
    });
    for (const fact of translated.facts) writer.emit({ ...fact, origin });
    // v5 also reads a v2b escrow pair as domestic custody (read side only, W3 §4 D4).
    return translated.untranslated === true ? { untranslated: true } : {};
  }
  if (readsW3(context.format) && isW3ObservedType(type)) {
    const translated = translateW3Fact({ type, payload, at: writer.time, eventIndex: index });
    for (const fact of translated?.facts ?? []) writer.emit({ ...fact, origin });
    return translated?.untranslated === true ? { untranslated: true } : {};
  }
  if (readsW3(context.format) && BANK_LOAN_TYPES.has(type)) {
    for (const fact of bankLoanFacts(type, payload)) writer.emit({ ...fact, origin });
    return {};
  }
  // W4 (Wave 0 seam, RFC W4 §6 S12): v6 dispatches the W4 families to their block translators.
  if (readsW4(context.format) && isW4ObservedType(type)) {
    const translated = translateW4Fact({ type, payload, at: writer.time, eventIndex: index });
    for (const fact of translated?.facts ?? []) writer.emit({ ...fact, origin });
    return translated?.untranslated === true ? { untranslated: true } : {};
  }
  // W5 (Wave 0 seam, RFC W5 §6 S14): v7 dispatches the W5 families to their block translators.
  if (context.format === 'observation-facts-v7' && isInterTownObservedType(type)) {
    const translated = translateInterTownFact({
      type,
      payload,
      at: writer.time,
      eventIndex: index,
    });
    for (const fact of translated?.facts ?? []) writer.emit({ ...fact, origin });
    return translated?.untranslated === true ? { untranslated: true } : {};
  }
  if (readsW2b(context.format) && W2B_COMMERCE_TYPES.has(type)) {
    translateCommerceFreedom(context, type, payload, origin);
    return undefined;
  }
  // `gathering-v1` facts themselves move no money or ownership; card settlements arrive as ordinary
  // agreement settlements above. Recognition here keeps them out of `untranslated`.
  if (readsW2b(context.format) && LEISURE_TYPES.has(type)) return undefined;
  switch (type) {
    case 'FactoryBatchStarted':
    case 'FactoryBatchInterrupted':
      if (context.format === 'observation-facts-v1') return { untranslated: true };
      // `FactoryBatchCompleted` carries the actual output; work-in-progress is already an activity
      // stage, and an interrupted batch produced nothing.
      break;
    case 'FactoryBatchCompleted': {
      if (context.format === 'observation-facts-v1') return { untranslated: true };
      const facts = factoryCompletedFacts(context, payload, origin);
      for (const fact of facts) {
        writer.emit(fact);
        if (fact.kind === 'process-output')
          for (const [commodity, quantity] of Object.entries(fact.outputs))
            context.localProduction.set(
              commodity,
              (context.localProduction.get(commodity) ?? 0) + quantity,
            );
      }
      break;
    }
    case 'GoodsSpoiled': {
      if (context.format === 'observation-facts-v1') return { untranslated: true };
      for (const raw of list(payload.items)) {
        const item = record(raw);
        if (item === undefined) continue;
        const commodity = str(item.commodity);
        const quantity = num(item.quantity);
        if (commodity === undefined || !(quantity > 0)) continue;
        writer.emit({ kind: 'spoilage', commodity, quantity, origin });
      }
      break;
    }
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
      const agentId = str(payload.agentId);
      // An occupation name decides only for a resident no enterprise employs (§6.1).
      const publicByName =
        occupation !== undefined &&
        context.publicOccupations.includes(occupation) &&
        (agentId === undefined || !privateEnterpriseMembers(context.after).has(agentId));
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
  return undefined;
}

function translateAmmTrade(
  context: TranslateContext,
  payload: Record<string, unknown>,
  origin: { eventIndex: number; eventType: string },
): void {
  const agentId = str(payload.agentId);
  if (agentId === undefined) return;
  const enterpriseId = str(payload.enterpriseId);
  const side = str(payload.side);
  const commodity = str(payload.commodityName) ?? 'unknown';
  const quantity = num(payload.commodityQuantity);
  const total = num(payload.currencyQuantity);
  const town =
    enterpriseId === undefined
      ? partyOf(context.after, agentId)
      : { sector: 'enterprise' as const, id: enterpriseId };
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

/** The commercial-freedom facts (W2b integration) that read as v4 trades; the rest carry no fact. */
const W2B_COMMERCE_TYPES: ReadonlySet<string> = new Set(W2B_COMMERCE_EVENT_TYPES);
const LEISURE_TYPES: ReadonlySet<string> = new Set(LEISURE_EVENT_TYPES);

/** The paying and paid parties of a balanced transfer, read from its entries. */
function transferParties(
  context: TranslateContext,
  transaction: Record<string, unknown> | undefined,
): { readonly from?: string; readonly to?: string; readonly amount: number } {
  let from: string | undefined;
  let to: string | undefined;
  let amount = 0;
  for (const raw of list(transaction?.entries)) {
    const entry = record(raw);
    const account = record(entry?.account);
    const id = str(account?.accountId);
    const sector = str(account?.sector);
    const value = num(entry?.amount);
    const owner =
      id === undefined || sector === undefined ? undefined : id.slice(sector.length + 1);
    if (value < 0) from = owner;
    if (value > 0) {
      to = owner;
      amount += value;
    }
  }
  void context;
  return { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }), amount };
}

function translateCommerceFreedom(
  context: TranslateContext,
  type: string,
  payload: Record<string, unknown>,
  origin: { eventIndex: number; eventType: string },
): void {
  const trade = (commodity: string, quantity: number, transaction: unknown) => {
    const money = transferParties(context, record(transaction));
    context.writer.emit({
      kind: 'trade',
      buyer: partyOf(context.after, money.from),
      seller: partyOf(context.after, money.to),
      commodity,
      quantity,
      total: money.amount,
      currency: context.currency,
      insideTown: true,
      venue: 'counter',
      origin,
    });
  };
  if (type === 'BundleSold')
    trade(
      `bundle:${str(payload.bundleId) ?? 'unknown'}`,
      num(payload.quantity),
      payload.transaction,
    );
  else if (type === 'CustomVenueSessionBooked')
    trade(`venue:${str(record(payload.booking)?.venueId) ?? 'unknown'}`, 1, payload.transaction);
  else if (type === 'PrepaidCardIssued')
    trade(`prepaid-card:${str(payload.bundleId) ?? 'unknown'}`, 1, payload.transaction);
  // Opening a venue, publishing a bundle, redeeming and refunding a card are recognised facts with
  // no trade of their own: a redemption delivers goods already paid for, a refund returns money.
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
      const insideTown = orderTradeInsideTown(context.after, order);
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

/**
 * Money extraction, independent of the fact families.
 *
 * One source of truth: the same `committedWorldEventFlows` the write side's balance-of-payments
 * fold uses. It carries the closed-set classifier from `packages/economy`, so a boundary flow the
 * observer reports and the flow the town's own BoP reports are the same fact. Replaying the event
 * on its own projection also attributes movements that have no accounting entry (residential
 * upkeep recorded as a map), which is what used to leave an unattributed gap.
 */
function processEventMoney(
  context: TranslateContext,
  event: WorldEvent,
  index: number,
  payload: Record<string, unknown>,
  before: WorldProjection,
  after: WorldProjection,
  accounted: { total: number },
): void {
  const type = event.type;
  // Domestic transfers keep the observer's sector pairing for the five-sector map. Boundary
  // movements come from the closed-set flows below, so a paired entry that touches `outside` is
  // already represented there and is counted once.
  const transactions = accountingTransactions(payload);
  for (const transaction of transactions) {
    if (context.seenTransactions.has(transaction.transactionId)) continue;
    context.seenTransactions.add(transaction.transactionId);
    context.movements.push(...pairMovements(netBySector(transaction.entries)));
  }
  const flows =
    readsW4(context.format) && type === 'ResidentTimeSettled'
      ? exactTimeSettlementFlows(
          committedWorldEventFlows({ event, before, after }),
          payload,
          before,
        )
      : committedWorldEventFlows({ event, before, after });
  for (const flow of flows) {
    writeBoundary(context, flow, index, type);
    if (!context.seenTransactions.has(flow.transactionId))
      context.movements.push(boundaryMovementOf(context, event, payload, flow));
  }
  if (transactions.length === 0 && Math.abs(after.moneySupply - before.moneySupply) <= 1e-9)
    context.movements.push(...domesticImplicitMovements(context, type, payload));
  accounted.total += after.moneySupply - before.moneySupply;
}

/**
 * `observation-facts-v6`: `ResidentTimeSettled` read exactly (RFC W4 §5, the W3 sub-cent debt).
 *
 * The whole flow is the committed money-supply change: the exact `moneySupply` the event records in
 * `changes` minus the value before it. It is booked under the event's own category (residential
 * upkeep, services); the recorded upkeep and transactions only split it by counterparty. The
 * sub-cent remainder the per-entry sum leaves (float rounding of many small upkeep charges) goes
 * to the largest flow, so nothing is left `unclassified` and the read total equals the committed
 * change. v1–v5 keep the historical extraction, residual flow included. The write side is unchanged.
 */
export function exactTimeSettlementFlows(
  flows: readonly BoundaryFlow[],
  payload: Record<string, unknown>,
  before: WorldProjection,
): BoundaryFlow[] {
  const changes = record(payload.changes);
  const recorded = changes?.moneySupply;
  const after = typeof recorded === 'number' && Number.isFinite(recorded) ? recorded : undefined;
  const kept = flows.filter((flow) => !flow.transactionId.endsWith(':residual'));
  const embedded = kept.reduce(
    (sum, flow) => sum + (flow.direction === 'in' ? flow.amount : -flow.amount),
    0,
  );
  const whole = after === undefined ? embedded + residualOf(flows) : after - before.moneySupply;
  const remaining = whole - embedded;
  if (remaining === 0) return kept;
  if (kept.length === 0) {
    if (whole === 0) return [];
    return [
      {
        ...(flows[0] ?? {
          at: 0,
          transactionId: 'resident-time-settled:exact',
          accountId: 'external:housing-maintenance',
          sector: 'external',
          reason: 'residential-upkeep',
        }),
        transactionId: `${flows[0]?.transactionId.replace(/:residual$/, '') ?? 'resident-time-settled'}:exact`,
        direction: whole > 0 ? 'in' : 'out',
        amount: Math.abs(whole),
        category: 'services',
        accountId: 'external:housing-maintenance',
        sector: 'external',
        reason: 'residential-upkeep',
      },
    ];
  }
  // The largest flow absorbs the remainder in its own direction (never flips a sign).
  let largest = 0;
  for (let index = 1; index < kept.length; index++)
    if (kept[index]!.amount > kept[largest]!.amount) largest = index;
  return kept.map((flow, index) => {
    if (index !== largest) return flow;
    const signed = (flow.direction === 'in' ? flow.amount : -flow.amount) + remaining;
    return { ...flow, direction: signed >= 0 ? 'in' : 'out', amount: Math.abs(signed) };
  });
}

const residualOf = (flows: readonly BoundaryFlow[]): number =>
  flows
    .filter((flow) => flow.transactionId.endsWith(':residual'))
    .reduce((sum, flow) => sum + (flow.direction === 'in' ? flow.amount : -flow.amount), 0);

/** The five-sector movement for one closed-set boundary flow. */
function boundaryMovementOf(
  context: TranslateContext,
  event: WorldEvent,
  payload: Record<string, unknown>,
  flow: BoundaryFlow,
): MoneyMovement {
  const counterparty = flow.category === 'monetary-authority' ? 'monetary-authority' : 'outside';
  const town = boundaryCounterpartyOf(context, event, payload, flow);
  return flow.direction === 'in'
    ? { from: counterparty, to: town, amount: flow.amount }
    : { from: town, to: counterparty, amount: flow.amount };
}

/** Which domestic sector paid or received a boundary flow, from the event's own recorded facts. */
function boundaryCounterpartyOf(
  context: TranslateContext,
  event: WorldEvent,
  payload: Record<string, unknown>,
  flow: BoundaryFlow,
): MoneyMovement['from'] {
  const upkeepPrefix = ':upkeep:';
  if (flow.transactionId.includes(upkeepPrefix))
    return sectorOfId(context.after, flow.transactionId.split(upkeepPrefix).at(-1));
  const enterpriseId = str(payload.enterpriseId);
  if (enterpriseId !== undefined) return 'enterprise';
  const trader = record(payload.trader) ?? {};
  const id =
    str(payload.agentId) ??
    str(payload.ownerAgentId) ??
    str(trader.agentId) ??
    str(trader.enterpriseId) ??
    (event.type === 'AgentRegistered' ? str(payload.agentId) : undefined);
  if (id === undefined) return 'residual';
  return sectorOfId(context.after, id);
}

/** Which sector a committed tax debit actually comes from, mirroring the world reducer. */
export function taxDebitSectorOf(
  state: OpenSocietyState,
  payload: Record<string, unknown>,
): MoneyMovement['from'] {
  const enterpriseId = str(payload.enterpriseId);
  if (enterpriseId !== undefined) return 'enterprise';
  return sectorOfId(state, str(payload.agentId));
}

/** Domestic-only movements with no accounting entry and no money-supply change. */
function domesticImplicitMovements(
  context: TranslateContext,
  type: string,
  payload: Record<string, unknown>,
): MoneyMovement[] {
  if (type === 'IncomeTaxCharged' || type === 'TradeTaxCharged') {
    const amount = num(payload.amount);
    if (amount <= 0) return [];
    return [{ from: taxDebitSectorOf(context.after, payload), to: 'treasury', amount }];
  }
  if (type === 'PublicBudgetSpent') {
    const amount = num(payload.amount);
    if (amount <= 0) return [];
    return [{ from: 'treasury', to: 'residual', amount }];
  }
  return [];
}

function writeBoundary(
  context: TranslateContext,
  boundary: {
    readonly direction: 'in' | 'out';
    readonly category: BopFlowCategory;
    readonly counterparty?: 'outside' | 'monetary-authority';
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
    counterparty:
      boundary.counterparty ??
      (boundary.category === 'monetary-authority' ? 'monetary-authority' : 'outside'),
    ...(boundary.commodity === undefined ? {} : { commodity: boundary.commodity }),
    ...(boundary.accountId === undefined ? {} : { accountId: boundary.accountId }),
    ...(boundary.reason === undefined ? {} : { reason: boundary.reason }),
    origin: { eventIndex: index, eventType: type },
  });
}
