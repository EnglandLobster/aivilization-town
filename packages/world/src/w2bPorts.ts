/**
 * The W2b cross-context port bindings (integration point, RFC W2b §7 W2b.2).
 *
 * Eleven questions a later track must not answer itself:
 * - what hazard rate does committed state imply (`premises`)?
 * - what loss entries does a cause and a subject produce (`materials`/`premises`/`society`)?
 * - what does a published statistics series or cell say (`economy`)?
 * - what is a private adjudication's decision and is its escrow frozen (`authority`)?
 * - does an attestation exist, who signed it and was it revoked (`information`)?
 * - is this resident a member of that subject now (`authority`/`information`)?
 * - is this artifact content already registered (`knowledge`)?
 * - does this holder know this artifact (`knowledge`)?
 * - what is a resident's mastery reading (`society`)?
 * - may this sender reach this recipient through this channel (`information`)?
 * - what natural stock and law live on this parcel (`economy`/`premises`)?
 *
 * The interfaces are frozen here, with deterministic test doubles. Each Wave 2 track supplies its
 * real binding without editing another track's handler. The doubles take only construction data
 * and each call's arguments: no clock, no randomness, no I/O.
 */
import type { AdjudicationDecision } from '@aivilization/authority';
import type { LossFact } from '@aivilization/materials';
import type { LossCause } from '@aivilization/materials';
import type { HazardKind, HazardSeverityBand } from '@aivilization/premises';
import type { MasteryReading } from '@aivilization/society';

export type HazardRateRequest = {
  readonly entityId: string;
  readonly kind: HazardKind;
  readonly condition: number;
  readonly density: number;
  readonly protection: number;
  readonly equipment: number;
  readonly skillTier: string;
  readonly overtimeMs: number;
};

export type HazardRate = {
  readonly ratePpm: number;
  readonly severityBand: HazardSeverityBand;
};

export type HazardRatePort = {
  rateFor(request: HazardRateRequest): HazardRate;
};

export type LossEntryRequest = {
  readonly cause: LossCause;
  readonly subjectId: string;
  readonly replacementValue: number;
  readonly at: number;
};

export type LossEntryPort = {
  /** The conserved entries for this subject, or `undefined` when nothing is lost. */
  entriesFor(request: LossEntryRequest): LossFact | undefined;
};

export type StatisticsReadRequest = {
  readonly seriesId: string;
  readonly period: string;
  readonly cellId?: string;
};

export type StatisticsReadResult = {
  readonly available: boolean;
  readonly suppressed: boolean;
  readonly value?: number;
};

export type StatisticsReadPort = {
  read(request: StatisticsReadRequest): StatisticsReadResult;
};

export type AdjudicationPort = {
  decisionFor(adjudicationId: string): AdjudicationDecision | undefined;
  /** True while a public court has taken the case and the escrow is frozen. */
  isFrozen(adjudicationId: string): boolean;
};

export type AttestationResolution = {
  readonly exists: boolean;
  readonly revoked: boolean;
  readonly issuerId: string;
  readonly subjectId: string;
  readonly polarity: 'positive' | 'negative' | 'neutral';
};

export type AttestationPort = {
  resolve(attestationId: string): AttestationResolution | undefined;
};

export type MemberScopeRequest = {
  readonly subjectId: string;
  readonly residentId: string;
  readonly at: number;
};

export type MemberScopePort = {
  /** Membership is read at the moment of reading; leaving loses later reads. */
  isMember(request: MemberScopeRequest): boolean;
};

export type ArtifactRegistryPort = {
  findByContent(contentHash: string): string | undefined;
  parentOf(artifactId: string): string | undefined;
};

export type KnowledgeHoldingPort = {
  holds(holderId: string, artifactId: string): boolean;
  holderCount(artifactId: string): number;
};

export type MasteryReadRequest = {
  readonly residentId: string;
  readonly occupation: string;
};

export type MasteryReadPort = {
  readingFor(request: MasteryReadRequest): MasteryReading | undefined;
};

export type ContactReachabilityRequest = {
  readonly senderId: string;
  readonly recipientId: string;
  readonly channel: 'direct' | 'counter' | 'public';
};

export type ContactReachabilityPort = {
  /** A direct message needs a contact; a counter and a public path never do. */
  canReach(request: ContactReachabilityRequest): boolean;
};

export type NaturalStockPort = {
  stockAt(parcelId: string, commodity: string): number;
  lawFor(parcelId: string, commodity: string): string | undefined;
};

export type W2bPorts = {
  readonly hazard: HazardRatePort;
  readonly loss: LossEntryPort;
  readonly statistics: StatisticsReadPort;
  readonly adjudication: AdjudicationPort;
  readonly attestation: AttestationPort;
  readonly memberScope: MemberScopePort;
  readonly artifacts: ArtifactRegistryPort;
  readonly holdings: KnowledgeHoldingPort;
  readonly mastery: MasteryReadPort;
  readonly contacts: ContactReachabilityPort;
  readonly naturalStock: NaturalStockPort;
};

/** Construction data for the deterministic doubles; every value is explicit. */
export type W2bPortDoubleOptions = {
  readonly hazardRates?: Readonly<Record<string, HazardRate>>;
  readonly losses?: Readonly<Record<string, LossFact>>;
  readonly statistics?: Readonly<Record<string, StatisticsReadResult>>;
  readonly adjudications?: Readonly<Record<string, AdjudicationDecision>>;
  readonly frozenAdjudications?: readonly string[];
  readonly attestations?: Readonly<Record<string, AttestationResolution>>;
  readonly members?: Readonly<Record<string, readonly string[]>>;
  readonly artifactByContent?: Readonly<Record<string, string>>;
  readonly artifactParents?: Readonly<Record<string, string>>;
  readonly holdings?: Readonly<Record<string, readonly string[]>>;
  readonly mastery?: Readonly<Record<string, MasteryReading>>;
  readonly contacts?: Readonly<Record<string, readonly string[]>>;
  readonly counters?: readonly string[];
  readonly naturalStock?: Readonly<Record<string, number>>;
  readonly naturalStockLaws?: Readonly<Record<string, string>>;
};

const key = (...parts: readonly string[]): string => parts.join('/');

/**
 * Deterministic doubles for the eleven W2b ports. They answer from the construction data only, so
 * a seam test can pin every branch without a clock, a random draw or a ledger.
 */
export function createW2bPortDoubles(options: W2bPortDoubleOptions = {}): W2bPorts {
  const hazardRates = options.hazardRates ?? {};
  const losses = options.losses ?? {};
  const statistics = options.statistics ?? {};
  const adjudications = options.adjudications ?? {};
  const frozen = new Set(options.frozenAdjudications ?? []);
  const attestations = options.attestations ?? {};
  const members = options.members ?? {};
  const artifactByContent = options.artifactByContent ?? {};
  const artifactParents = options.artifactParents ?? {};
  const holdings = options.holdings ?? {};
  const mastery = options.mastery ?? {};
  const contacts = options.contacts ?? {};
  const counters = new Set(options.counters ?? []);
  const naturalStock = options.naturalStock ?? {};
  const naturalStockLaws = options.naturalStockLaws ?? {};

  return {
    hazard: {
      rateFor: (request) =>
        hazardRates[key(request.entityId, request.kind)] ?? { ratePpm: 0, severityBand: 'minor' },
    },
    loss: {
      entriesFor: (request) => losses[key(request.cause, request.subjectId)],
    },
    statistics: {
      read: (request) =>
        statistics[key(request.seriesId, request.period, request.cellId ?? '')] ?? {
          available: false,
          suppressed: false,
        },
    },
    adjudication: {
      decisionFor: (adjudicationId) => adjudications[adjudicationId],
      isFrozen: (adjudicationId) => frozen.has(adjudicationId),
    },
    attestation: {
      resolve: (attestationId) => attestations[attestationId],
    },
    memberScope: {
      isMember: (request) => (members[request.subjectId] ?? []).includes(request.residentId),
    },
    artifacts: {
      findByContent: (contentHash) => artifactByContent[contentHash],
      parentOf: (artifactId) => artifactParents[artifactId],
    },
    holdings: {
      holds: (holderId, artifactId) => (holdings[holderId] ?? []).includes(artifactId),
      holderCount: (artifactId) =>
        Object.values(holdings).filter((known) => known.includes(artifactId)).length,
    },
    mastery: {
      readingFor: (request) => mastery[key(request.residentId, request.occupation)],
    },
    contacts: {
      canReach: (request) => {
        if (request.channel === 'public') return true;
        if (request.channel === 'counter') return counters.has(request.recipientId);
        return (contacts[request.senderId] ?? []).includes(request.recipientId);
      },
    },
    naturalStock: {
      stockAt: (parcelId, commodity) => Math.max(0, naturalStock[key(parcelId, commodity)] ?? 0),
      lawFor: (parcelId, commodity) => naturalStockLaws[key(parcelId, commodity)],
    },
  };
}
