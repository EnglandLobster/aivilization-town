/**
 * The W2b half of the world-facts anti-corruption layer: the frozen `w2bEvents.ts` vocabulary in,
 * `observation-facts-v4` facts out (Track M1, RFC W2b §4 D4).
 *
 * `translate.ts` treats this module as the one place that knows the W2b event shapes. It is pure:
 * it reads the payload and the simulation instant and returns neutral facts. It never decides
 * anything, never writes and never invents a number the payload did not record. Every type in
 * `W2B_EVENT_TYPES` is translated (some into several facts); a payload that cannot support its
 * fact reports `untranslated` and the caller counts it under the write-side type.
 */
import type { ObservationW2bFact } from '@aivilization/observability';
import { INDUSTRY_EVENT_TYPES, W2B_EVENT_TYPES } from '@aivilization/world';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A fact without its derived identity/origin: `FactWriter.emit` adds those. */
export type W2bFactInput = DistributiveOmit<
  ObservationW2bFact,
  'factId' | 'simulationTime' | 'origin'
> & {
  readonly origin?: { readonly eventIndex?: number; readonly eventType?: string };
};

export type W2bTranslateInput = {
  readonly type: string;
  readonly payload: Record<string, unknown>;
  readonly at: number;
  readonly eventIndex: number;
};

export type W2bTranslateResult = {
  readonly recognized: boolean;
  readonly facts: readonly W2bFactInput[];
  readonly untranslated?: true;
};

export const W2B_OBSERVED_EVENT_TYPES: ReadonlySet<string> = new Set([
  ...W2B_EVENT_TYPES,
  ...INDUSTRY_EVENT_TYPES,
]);

/**
 * W2b types understood but carrying no fact of their own. Today every frozen type maps to at
 * least one fact; the set exists so a later additive event is declared rather than silently lost.
 */
export const W2B_KNOWN_IGNORED_EVENT_TYPES: ReadonlySet<string> = new Set([]);

export function isW2bObservedType(type: string): boolean {
  return W2B_OBSERVED_EVENT_TYPES.has(type);
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** A numeric spread that keeps an absent optional field out of the fact. */
function optionalNumber<K extends string>(key: K, value: unknown): Partial<Record<K, number>> {
  return (typeof value === 'number' && Number.isFinite(value) ? { [key]: value } : {}) as Partial<
    Record<K, number>
  >;
}

/** A spread that keeps an absent optional field out of the fact (exactOptionalPropertyTypes). */
function optionalField<K extends string>(key: K, value: unknown): Partial<Record<K, string>> {
  return (typeof value === 'string' && value !== '' ? { [key]: value } : {}) as Partial<
    Record<K, string>
  >;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function array(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

const missing = (recognized: boolean): W2bTranslateResult => ({
  recognized,
  facts: [],
  untranslated: true,
});

const empty = (recognized: boolean): W2bTranslateResult => ({ recognized, facts: [] });

const one = (fact: W2bFactInput): W2bTranslateResult => ({ recognized: true, facts: [fact] });

export function translateW2bEvent(input: W2bTranslateInput): W2bTranslateResult {
  const { payload, type } = input;
  const origin = { eventIndex: input.eventIndex, eventType: type };
  const emit = (fact: W2bFactInput): W2bFactInput => ({ ...fact, origin });
  switch (type) {
    case 'StatisticsPublished': {
      const publication = record(payload.publication);
      if (publication === undefined) return missing(true);
      const releaseId = str(publication.releaseId);
      const period = str(publication.period);
      if (releaseId === undefined || period === undefined) return missing(true);
      return one(
        emit({
          kind: 'statistics-publication',
          period,
          change: 'published',
          status: releaseId,
          ...optionalNumber('amount', publication.priceIndex),
          quantity: array(publication.rows).length,
        }),
      );
    }
    case 'HazardSettled': {
      const observations = array(payload.observations);
      if (observations.length === 0) return empty(true);
      const facts: W2bFactInput[] = [];
      for (const raw of observations) {
        const observation = record(raw);
        const entityId = str(observation?.entityId);
        const kind = str(observation?.kind);
        if (observation === undefined || entityId === undefined || kind === undefined)
          return missing(true);
        const severity = str(observation.severityBand);
        facts.push(
          emit({
            kind: 'hazard',
            entityId,
            change: kind,
            ...optionalNumber('ratePpm', observation.ratePpm),
            ...(severity === undefined ? {} : { status: severity }),
          }),
        );
      }
      return { recognized: true, facts };
    }
    case 'LossRecorded': {
      const loss = record(payload.loss);
      if (loss === undefined) return missing(true);
      const subjectId = str(loss.subjectId);
      const cause = str(loss.cause);
      if (subjectId === undefined || cause === undefined) return missing(true);
      const inventory = array(loss.inventory);
      const quantity = inventory.reduce<number>(
        (sum, entry) => sum + (num(record(entry)?.quantity) ?? 0),
        0,
      );
      const parcel = str(record(array(loss.premises)[0])?.parcelId);
      return one(
        emit({
          kind: 'loss',
          subjectId,
          entityId: subjectId,
          change: cause,
          ...optionalNumber('amount', loss.replacementValue),
          quantity,
          ...(parcel === undefined ? {} : { parcelId: parcel }),
        }),
      );
    }
    case 'InsurancePolicyIssued': {
      const subjectId = str(payload.subjectId);
      const kind = str(payload.kind);
      if (subjectId === undefined || kind === undefined) return missing(true);
      return one(
        emit({
          kind: 'insurance',
          subjectId,
          change: 'policy-issued',
          status: kind,
          ...optionalNumber('amount', payload.premium),
        }),
      );
    }
    case 'InsuranceClaimSettled': {
      const claimantId = str(payload.claimantId);
      const policyId = str(payload.policyId);
      if (claimantId === undefined || policyId === undefined) return missing(true);
      return one(
        emit({
          kind: 'insurance',
          subjectId: claimantId,
          change: 'claim-settled',
          status: policyId,
          ...optionalNumber('amount', payload.amount),
          quantity: array(payload.lossFactIds).length,
        }),
      );
    }
    case 'InsuranceClaimRefused': {
      const policyId = str(payload.policyId);
      const reason = str(payload.reason);
      if (policyId === undefined || reason === undefined) return missing(true);
      return one(
        emit({
          kind: 'insurance',
          subjectId: policyId,
          change: 'claim-refused',
          status: reason,
        }),
      );
    }
    case 'AttestationIssued': {
      const subjectId = str(payload.subjectId);
      const issuerId = str(payload.issuerId);
      const polarity = str(payload.polarity);
      if (subjectId === undefined || issuerId === undefined || polarity === undefined)
        return missing(true);
      return one(
        emit({
          kind: 'attestation',
          subjectId,
          residentId: issuerId,
          change: 'issued',
          status: polarity,
          quantity: array(payload.factRefs).length + array(payload.caseIds).length,
        }),
      );
    }
    case 'AttestationRevoked': {
      const attestationId = str(payload.attestationId);
      const by = str(payload.by);
      if (attestationId === undefined || by === undefined) return missing(true);
      return one(
        emit({
          kind: 'attestation',
          subjectId: attestationId,
          residentId: by,
          change: 'revoked',
        }),
      );
    }
    case 'AttestationReplied': {
      const attestationId = str(payload.attestationId);
      const authorId = str(payload.authorId);
      if (attestationId === undefined || authorId === undefined) return missing(true);
      return one(
        emit({
          kind: 'attestation',
          subjectId: attestationId,
          residentId: authorId,
          change: 'replied',
        }),
      );
    }
    case 'ResearchTrialStarted': {
      const setting = record(payload.setting);
      const trialId = str(setting?.trialId);
      const researcherId = str(setting?.researcherId);
      if (trialId === undefined || researcherId === undefined) return missing(true);
      return one(
        emit({
          kind: 'research-trial',
          subjectId: trialId,
          residentId: researcherId,
          change: 'started',
          ...optionalField('artifactId', setting?.parentArtifactId),
        }),
      );
    }
    case 'ResearchTrialCompleted': {
      const trialId = str(payload.trialId);
      const researcherId = str(payload.researcherId);
      if (trialId === undefined || researcherId === undefined) return missing(true);
      return one(
        emit({
          kind: 'research-trial',
          subjectId: trialId,
          residentId: researcherId,
          change: 'completed',
          ...optionalNumber('quantity', payload.quantity),
          ...optionalField('artifactId', payload.parentArtifactId),
          ...optionalField('status', payload.outputCommodity),
        }),
      );
    }
    case 'InventionRegistered': {
      const invention = record(payload.record);
      const artifactId = str(invention?.artifactId);
      if (artifactId === undefined) return missing(true);
      return one(
        emit({
          kind: 'invention',
          artifactId,
          subjectId: artifactId,
          ...optionalField('residentId', invention?.registrantId),
          change: 'registered',
          ...optionalField('status', invention?.secrecy),
        }),
      );
    }
    case 'InventionRegistrationRefused': {
      const contentHash = str(payload.contentHash);
      const registrantId = str(payload.registrantId);
      const reason = str(payload.reason);
      if (contentHash === undefined || registrantId === undefined || reason === undefined)
        return missing(true);
      return one(
        emit({
          kind: 'invention',
          subjectId: contentHash,
          residentId: registrantId,
          change: 'registration-refused',
          status: reason,
        }),
      );
    }
    case 'MasterySettled': {
      const readings = array(payload.readings);
      const period = str(payload.period);
      const facts: W2bFactInput[] = readings.flatMap((raw) => {
        const reading = record(raw);
        const residentId = str(reading?.residentId);
        if (reading === undefined || residentId === undefined) return [];
        return [
          emit({
            kind: 'mastery',
            residentId,
            ...optionalField('subjectId', reading.occupation),
            change: 'settled',
            ...optionalNumber('amount', reading.mastery),
            ...optionalField('status', reading.tier),
            ...(period === undefined ? {} : { period }),
          }),
        ];
      });
      if (facts.length === 0)
        return one(
          emit({
            kind: 'mastery',
            change: 'settled',
            quantity: 0,
            ...(period === undefined ? {} : { period }),
          }),
        );
      return { recognized: true, facts };
    }
    case 'MasteryTierAdvanced': {
      const residentId = str(payload.residentId);
      if (residentId === undefined) return missing(true);
      return one(
        emit({
          kind: 'mastery',
          residentId,
          change: 'tier-advanced',
          ...optionalNumber('amount', payload.mastery),
          ...optionalField('status', payload.toTier),
          ...optionalField('subjectId', payload.occupation),
        }),
      );
    }
    case 'KnowledgeTransferred': {
      const copy = record(payload.copy);
      const artifactId = str(copy?.artifactId);
      if (artifactId === undefined) return missing(true);
      return one(
        emit({
          kind: 'knowledge-transfer',
          artifactId,
          change: 'transferred',
          ...optionalField('residentId', copy?.holderId),
          ...optionalField('subjectId', copy?.copyId),
          ...optionalField('status', copy?.channel),
        }),
      );
    }
    case 'KnowledgeLicenseGranted': {
      const artifactId = str(payload.artifactId);
      if (artifactId === undefined) return missing(true);
      return one(
        emit({
          kind: 'knowledge-transfer',
          artifactId,
          change: 'licensed',
          ...optionalNumber('amount', payload.fee),
          ...optionalField('residentId', payload.holderId),
          ...optionalField('subjectId', payload.licenseId),
        }),
      );
    }
    case 'TransformationTrialCommitted': {
      const trialId = str(payload.trialId);
      const actorId = str(payload.actorId);
      if (trialId === undefined || actorId === undefined) return missing(true);
      const evaluation = record(payload.evaluation);
      const output = record(evaluation?.output);
      const outcome = str(evaluation?.outcome) ?? 'success';
      return one(
        emit({
          kind: 'research-trial',
          subjectId: trialId,
          residentId: actorId,
          change: 'completed',
          ...optionalField('artifactId', payload.definitionId),
          ...optionalNumber('quantity', output?.quantity),
          status: outcome,
        }),
      );
    }
    case 'ProductDefinitionRegistered': {
      const recordValue = record(payload.record);
      const definitionId = str(recordValue?.definitionId);
      if (definitionId === undefined) return missing(true);
      return one(
        emit({
          kind: 'invention',
          artifactId: definitionId,
          subjectId: definitionId,
          ...optionalField('residentId', recordValue?.registrantId),
          change: 'registered',
          ...optionalField('status', recordValue?.displayName),
        }),
      );
    }
    case 'ProductDefinitionRegistrationRefused': {
      const definitionId = str(payload.definitionId);
      const registrantId = str(payload.registrantId);
      if (definitionId === undefined || registrantId === undefined) return missing(true);
      return one(
        emit({
          kind: 'invention',
          artifactId: definitionId,
          subjectId: definitionId,
          residentId: registrantId,
          change: 'registration-refused',
          ...optionalField('status', payload.reason),
        }),
      );
    }
    case 'ProductDefinitionLabelChanged': {
      const definitionId = str(payload.definitionId);
      if (definitionId === undefined) return missing(true);
      return one(
        emit({
          kind: 'invention',
          artifactId: definitionId,
          subjectId: definitionId,
          ...optionalField('residentId', payload.by),
          change: 'relabeled',
          ...optionalField('status', payload.displayName),
        }),
      );
    }
    case 'NaturalStockSettled': {
      const parcelId = str(payload.parcelId);
      if (parcelId === undefined) return missing(true);
      return one(
        emit({
          kind: 'natural-stock',
          parcelId,
          change: 'settled',
          ...optionalNumber('quantity', payload.stock),
          ...optionalField('status', payload.commodity),
        }),
      );
    }
    case 'NaturalStockSurveyed': {
      const survey = record(payload.survey);
      const parcelId = str(survey?.parcelId);
      if (parcelId === undefined) return missing(true);
      return one(
        emit({
          kind: 'natural-stock',
          parcelId,
          change: 'surveyed',
          ...optionalNumber('quantity', survey?.stock),
          ...optionalField('status', survey?.commodity),
          ...optionalField('residentId', survey?.surveyedBy),
        }),
      );
    }
    case 'MeteredAccessLicensed': {
      const license = record(payload.license);
      const parcelId = str(license?.parcelId);
      if (parcelId === undefined) return missing(true);
      return one(
        emit({
          kind: 'metered-access',
          parcelId,
          change: 'licensed',
          ...optionalNumber('quantity', license?.quota),
          ...optionalNumber('amount', license?.fee),
          ...optionalField('residentId', license?.holderId),
          ...optionalField('subjectId', license?.licenseId),
        }),
      );
    }
    case 'MeteredAccessMeasured': {
      const measurement = record(payload.measurement);
      const licenseId = str(measurement?.licenseId);
      if (licenseId === undefined) return missing(true);
      return one(
        emit({
          kind: 'metered-access',
          subjectId: licenseId,
          change: 'measured',
          ...optionalNumber('quantity', measurement?.measuredQuantity),
          status: payload.overQuota === true ? 'over-quota' : 'within-quota',
        }),
      );
    }
    case 'ContactAdded': {
      const ownerId = str(payload.ownerId);
      const contactId = str(payload.contactId);
      if (ownerId === undefined || contactId === undefined) return missing(true);
      return one(
        emit({
          kind: 'contact',
          residentId: ownerId,
          subjectId: contactId,
          change: 'added',
          ...optionalField('status', payload.source),
        }),
      );
    }
    case 'ContactRemoved': {
      const ownerId = str(payload.ownerId);
      const contactId = str(payload.contactId);
      if (ownerId === undefined || contactId === undefined) return missing(true);
      return one(
        emit({
          kind: 'contact',
          residentId: ownerId,
          subjectId: contactId,
          change: 'removed',
        }),
      );
    }
    case 'IntroductionProposed': {
      const introductionId = str(payload.introductionId);
      const introducerId = str(payload.introducerId);
      if (introductionId === undefined || introducerId === undefined) return missing(true);
      return one(
        emit({
          kind: 'introduction',
          subjectId: introductionId,
          residentId: introducerId,
          change: 'proposed',
          quantity: array(payload.factRefs).length,
        }),
      );
    }
    case 'IntroductionAccepted': {
      const introductionId = str(payload.introductionId);
      if (introductionId === undefined) return missing(true);
      return one(emit({ kind: 'introduction', subjectId: introductionId, change: 'accepted' }));
    }
    case 'PlaceNoticePosted': {
      const noticeId = str(payload.noticeId);
      const placeId = str(payload.placeId);
      if (noticeId === undefined || placeId === undefined) return missing(true);
      return one(
        emit({
          kind: 'place-notice',
          subjectId: noticeId,
          placeId,
          change: 'posted',
          ...optionalField('residentId', payload.authorId),
        }),
      );
    }
    case 'PlaceNoticeWithdrawn': {
      const noticeId = str(payload.noticeId);
      if (noticeId === undefined) return missing(true);
      return one(
        emit({
          kind: 'place-notice',
          subjectId: noticeId,
          change: 'withdrawn',
          ...optionalField('residentId', payload.withdrawnBy),
        }),
      );
    }
    case 'EncounterRecorded': {
      const residentId = str(payload.residentId);
      const otherId = str(payload.otherId);
      if (residentId === undefined || otherId === undefined) return missing(true);
      return one(
        emit({
          kind: 'encounter',
          residentId,
          subjectId: otherId,
          change: 'recorded',
          ...optionalField('placeId', payload.placeId),
        }),
      );
    }
    default:
      return { recognized: false, facts: [] };
  }
}
