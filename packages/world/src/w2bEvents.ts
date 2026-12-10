/**
 * The W2b event payloads, frozen in Wave 0 (RFC W2b §7 W2b.1).
 *
 * Every W2b fact is a world event. Projection-side families (statistics, hazard, loss, insurance,
 * adjudication, research, registry, mastery, transfer, commons) register empty appliers in
 * `worldAppliers.ts`; the information-side families (attestations, visibility, contacts,
 * introductions, notices) are folded by the worker in `w2bStateAppliers.ts`, so their payloads
 * here are ordinary data shapes and `world` never imports `@aivilization/information`.
 *
 * Every field a replay can derive from an earlier fact is optional with an explicit normalization
 * default, so an old snapshot reading a newer journal never has to guess (AGENTS.md §4).
 */
import type { EventEnvelope } from '@aivilization/sim-core';
import type { AccountingTransaction } from '@aivilization/economy';
import type { BopV3Flow, InsurancePolicy, StatisticsPublication } from '@aivilization/economy';
import type { HazardKind, HazardSeverityBand } from '@aivilization/premises';
import type { NaturalStockSurvey } from '@aivilization/economy';
import type { MeteredAccessLicense, MeteredAccessMeasurement } from '@aivilization/premises';
import type { ResearchSubstitution, ResearchTrialSetting } from '@aivilization/materials';
import type { LossFact } from '@aivilization/materials';
import type { MasteryReading } from '@aivilization/society';
import type { AdjudicationDecision, AdjudicationRecord } from '@aivilization/authority';
import type { InventionRecord, KnowledgeCopy } from '@aivilization/knowledge';

/** One publication of a method's monthly statistics. */
export type StatisticsPublishedPayload = {
  readonly publication: StatisticsPublication;
};

/** One hazard evaluation: the committed inputs, the bounded rate and the deterministic draw. */
export type HazardSettledPayload = {
  readonly settlementId: string;
  readonly at: number;
  readonly observations: readonly {
    readonly entityId: string;
    readonly kind: HazardKind;
    readonly ratePpm: number;
    readonly drawPpm: number;
    readonly severityBand?: HazardSeverityBand;
  }[];
};

/** A loss is one conserved fact with its cause, valuation and every booked entry. */
export type LossRecordedPayload = {
  readonly loss: LossFact;
};

/** A direct or stop-loss policy was issued; premiums enter through the boundary. */
export type InsurancePolicyIssuedPayload = {
  readonly policyId: string;
  readonly quoteId: string;
  readonly subjectId: string;
  readonly kind: 'direct' | 'stop-loss';
  readonly premium: number;
  readonly bopFlow: BopV3Flow;
  readonly at: number;
  /** The issued policy's terms, so a claim can be decided from committed facts (additive). */
  readonly policy?: InsurancePolicy;
};

/** A claim was paid from the port, with the boundary flow that moved the money. */
export type InsuranceClaimSettledPayload = {
  readonly claimId: string;
  readonly policyId: string;
  readonly claimantId: string;
  readonly lossFactIds: readonly string[];
  readonly amount: number;
  readonly bopFlow: BopV3Flow;
  readonly at: number;
};

/** A claim was refused; the reason is a stable code, never a text judgement. */
export type InsuranceClaimRefusedPayload = {
  readonly claimId: string;
  readonly policyId: string;
  readonly reason: string;
  readonly at: number;
};

/** A private adjudication moved through its states. */
export type AdjudicationEventPayload = {
  readonly adjudicationId: string;
  readonly termsId: string;
  /** The adjudicator who may receive the agreed fee; additive and optional for old payloads. */
  readonly adjudicatorId?: string;
  readonly at: number;
  readonly status: string;
  readonly decision?: AdjudicationDecision;
  readonly courtCaseId?: string;
  readonly reason?: string;
  /** The procedure's record after this fact, so the next decision reads committed state (additive). */
  readonly record?: AdjudicationRecord;
  /**
   * On opening only: who funded the escrow and how much. The amount leaves circulation here and
   * returns exactly once at enforcement (additive; absent means funded before this fact).
   */
  readonly escrowFunding?: readonly { readonly partyId: string; readonly amount: number }[];
  /**
   * W3 `court-custody-v1` (additive): the escrow sits in a domestic custody account and the
   * enforcement's payouts are the custody facts of the same commit, so this fact moves no money.
   */
  readonly settledByCustody?: true;
};

/** The information-side attestation fact, as ordinary data. */
export type AttestationFactPayload = {
  readonly attestationId: string;
  readonly issuerId: string;
  readonly subjectId: string;
  readonly polarity: 'positive' | 'negative' | 'neutral';
  readonly factRefs: readonly string[];
  readonly adjudicationIds: readonly string[];
  readonly issuedAt: number;
  readonly text?: string;
};

export type AttestationRevokedPayload = {
  readonly attestationId: string;
  readonly revokedAt: number;
  readonly by: string;
};

export type AttestationReplyPayload = {
  readonly replyId: string;
  readonly attestationId: string;
  readonly authorId: string;
  readonly text: string;
  readonly repliedAt: number;
};

/** A trial's committed setting and its completed specification. */
export type ResearchTrialStartedPayload = {
  readonly setting: ResearchTrialSetting;
  readonly at: number;
};

export type ResearchTrialCompletedPayload = {
  readonly trialId: string;
  readonly researcherId: string;
  readonly parentArtifactId: string;
  readonly lawId: string;
  readonly technique: Readonly<Record<string, number>>;
  readonly substitutions: readonly ResearchSubstitution[];
  readonly outputCommodity: string;
  readonly quantity: number;
  readonly revealedToIds?: readonly string[];
  readonly at: number;
};

/** An artifact registration, or its refusal with a stable reason. */
export type InventionRegisteredPayload = {
  readonly record: InventionRecord;
  /**
   * W2b-2 additive field: the registration fee, as a balanced transfer from the registrant to the
   * treasury. Absent means no fee was charged (a refused review never reaches this payload).
   */
  readonly transaction?: AccountingTransaction;
};

export type InventionRegistrationRefusedPayload = {
  readonly contentHash: string;
  readonly registrantId: string;
  readonly reason: string;
  readonly at: number;
};

/** A monthly mastery settlement and a tier advance (the tier itself never falls). */
export type MasterySettledPayload = {
  readonly period: string;
  readonly readings: readonly MasteryReading[];
  readonly at: number;
};

export type MasteryTierAdvancedPayload = {
  readonly residentId: string;
  readonly occupation: string;
  readonly fromTier: string;
  readonly toTier: string;
  readonly mastery: number;
  /** W2b-2 additive field: the new tier's floor, so replay needs no definition lookup. */
  readonly floor?: number;
  readonly at: number;
};

/** A copy fixed by a transfer; its technique values are the committed facts replay reads. */
export type KnowledgeTransferredPayload = {
  readonly copy: KnowledgeCopy;
  /** The teaching fee, a balanced transfer; absent means the teaching was unpaid. */
  readonly transaction?: AccountingTransaction;
};

export type KnowledgeLicenseGrantedPayload = {
  readonly licenseId: string;
  readonly artifactId: string;
  readonly holderId: string;
  readonly fee: number;
  readonly at: number;
  /** The licence fee, a balanced transfer; absent means the licence was free. */
  readonly transaction?: AccountingTransaction;
};

/** Natural stock settles only by law and committed harvests; a survey is the reading fact. */
export type NaturalStockSettledPayload = {
  readonly parcelId: string;
  readonly commodity: string;
  readonly stock: number;
  readonly at: number;
};

export type NaturalStockSurveyedPayload = {
  readonly survey: NaturalStockSurvey;
};

/** A metered-access licence, and one measurement that may exceed the quota (never a sanction). */
export type MeteredAccessLicensedPayload = {
  readonly license: MeteredAccessLicense;
};

export type MeteredAccessMeasuredPayload = {
  readonly measurement: MeteredAccessMeasurement;
  readonly overQuota: boolean;
};

/** The information-side contact facts, as ordinary data. */
export type ContactAddedPayload = {
  readonly ownerId: string;
  readonly contactId: string;
  readonly source: string;
  readonly sourceFactId: string;
  readonly addedAt: number;
};

export type ContactRemovedPayload = {
  readonly ownerId: string;
  readonly contactId: string;
  readonly at: number;
};

export type IntroductionProposedPayload = {
  readonly introductionId: string;
  readonly introducerId: string;
  readonly partyIds: readonly [string, string];
  readonly factRefs: readonly string[];
  readonly proposedAt: number;
};

export type IntroductionAcceptedPayload = {
  readonly introductionId: string;
  readonly at: number;
};

/** A place notice, and its withdrawal (which leaves the original fact in place). */
export type PlaceNoticePostedPayload = {
  readonly noticeId: string;
  readonly placeId: string;
  readonly authorId: string;
  readonly postedAt: number;
  readonly expiresAt: number;
  readonly body: string;
  readonly contactId?: string;
};

export type PlaceNoticeWithdrawnPayload = {
  readonly noticeId: string;
  readonly withdrawnBy: string;
  readonly at: number;
};

/** One bounded encounter sighting; the fragment shows a count and a date only. */
export type EncounterRecordedPayload = {
  readonly residentId: string;
  readonly otherId: string;
  readonly placeId: string;
  readonly at: number;
};

export const W2B_EVENT_TYPES = [
  'StatisticsPublished',
  'HazardSettled',
  'LossRecorded',
  'InsurancePolicyIssued',
  'InsuranceClaimSettled',
  'InsuranceClaimRefused',
  'AdjudicationOpened',
  'AdjudicationNotified',
  'AdjudicationDecided',
  'AdjudicationAppealed',
  'AdjudicationEnforced',
  'AdjudicationSuperseded',
  'AttestationIssued',
  'AttestationRevoked',
  'AttestationReplied',
  'ResearchTrialStarted',
  'ResearchTrialCompleted',
  'InventionRegistered',
  'InventionRegistrationRefused',
  'MasterySettled',
  'MasteryTierAdvanced',
  'KnowledgeTransferred',
  'KnowledgeLicenseGranted',
  'NaturalStockSettled',
  'NaturalStockSurveyed',
  'MeteredAccessLicensed',
  'MeteredAccessMeasured',
  'ContactAdded',
  'ContactRemoved',
  'IntroductionProposed',
  'IntroductionAccepted',
  'PlaceNoticePosted',
  'PlaceNoticeWithdrawn',
  'EncounterRecorded',
] as const;
export type W2bEventType = (typeof W2B_EVENT_TYPES)[number];

export type W2BEventPayloadByType = {
  readonly StatisticsPublished: StatisticsPublishedPayload;
  readonly HazardSettled: HazardSettledPayload;
  readonly LossRecorded: LossRecordedPayload;
  readonly InsurancePolicyIssued: InsurancePolicyIssuedPayload;
  readonly InsuranceClaimSettled: InsuranceClaimSettledPayload;
  readonly InsuranceClaimRefused: InsuranceClaimRefusedPayload;
  readonly AdjudicationOpened: AdjudicationEventPayload;
  readonly AdjudicationNotified: AdjudicationEventPayload;
  readonly AdjudicationDecided: AdjudicationEventPayload;
  readonly AdjudicationAppealed: AdjudicationEventPayload;
  readonly AdjudicationEnforced: AdjudicationEventPayload;
  readonly AdjudicationSuperseded: AdjudicationEventPayload;
  readonly AttestationIssued: AttestationFactPayload;
  readonly AttestationRevoked: AttestationRevokedPayload;
  readonly AttestationReplied: AttestationReplyPayload;
  readonly ResearchTrialStarted: ResearchTrialStartedPayload;
  readonly ResearchTrialCompleted: ResearchTrialCompletedPayload;
  readonly InventionRegistered: InventionRegisteredPayload;
  readonly InventionRegistrationRefused: InventionRegistrationRefusedPayload;
  readonly MasterySettled: MasterySettledPayload;
  readonly MasteryTierAdvanced: MasteryTierAdvancedPayload;
  readonly KnowledgeTransferred: KnowledgeTransferredPayload;
  readonly KnowledgeLicenseGranted: KnowledgeLicenseGrantedPayload;
  readonly NaturalStockSettled: NaturalStockSettledPayload;
  readonly NaturalStockSurveyed: NaturalStockSurveyedPayload;
  readonly MeteredAccessLicensed: MeteredAccessLicensedPayload;
  readonly MeteredAccessMeasured: MeteredAccessMeasuredPayload;
  readonly ContactAdded: ContactAddedPayload;
  readonly ContactRemoved: ContactRemovedPayload;
  readonly IntroductionProposed: IntroductionProposedPayload;
  readonly IntroductionAccepted: IntroductionAcceptedPayload;
  readonly PlaceNoticePosted: PlaceNoticePostedPayload;
  readonly PlaceNoticeWithdrawn: PlaceNoticeWithdrawnPayload;
  readonly EncounterRecorded: EncounterRecordedPayload;
};

export type W2BEventOf<TType extends W2bEventType> = EventEnvelope<
  TType,
  W2BEventPayloadByType[TType]
>;

export type W2BEvent = {
  readonly [TType in W2bEventType]: W2BEventOf<TType>;
}[W2bEventType];
