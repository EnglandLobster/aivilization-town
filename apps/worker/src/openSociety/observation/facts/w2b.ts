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
import type { ObservationProcessOutputFact, ObservationW2bFact } from '@aivilization/observability';
import { INDUSTRY_EVENT_TYPES, SERVICE_EVENT_TYPES, W2B_EVENT_TYPES } from '@aivilization/world';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A fact without its derived identity/origin: `FactWriter.emit` adds those. */
export type W2bFactInput = DistributiveOmit<
  ObservationW2bFact | ObservationProcessOutputFact,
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
  ...SERVICE_EVENT_TYPES,
]);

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

function serviceAssetFields(effect: Record<string, unknown> | undefined): {
  readonly assetKind?: string;
  readonly assetId?: string;
  readonly placeId?: string;
} {
  if (effect === undefined) return {};
  if (effect['kind'] === 'relocate') {
    const to = str(effect['toLocationId']);
    return to === undefined ? {} : { placeId: to };
  }
  const asset = record(effect['asset']) ?? record(effect['target']);
  const assetKind = str(asset?.['kind']);
  const assetId = str(asset?.['id']);
  if (assetKind === undefined || assetId === undefined) return {};
  return {
    assetKind,
    assetId,
    ...(assetKind === 'room' || assetKind === 'space' || assetKind === 'building'
      ? { placeId: assetId }
      : {}),
  };
}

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
          kind: 'statistics',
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
    case 'RecipeMakingStarted':
      // Work in progress is an activity stage; its end carries what came of it.
      return { recognized: true, facts: [] };
    case 'RecipeMakingEnded': {
      const trialId = str(payload.trialId);
      const actorId = str(payload.actorId);
      if (trialId === undefined || actorId === undefined) return missing(true);
      const made = record(payload.made) as Readonly<Record<string, number>> | undefined;
      // Making a registered recipe again is work like any other.
      if (payload.repeated === true)
        return one(
          emit({ kind: 'process-output', processId: trialId, actorId, outputs: { ...made } }),
        );
      return one(
        emit({
          kind: 'research-trial',
          subjectId: trialId,
          residentId: actorId,
          change: 'completed',
          ...optionalField('artifactId', payload.definitionId),
          ...optionalNumber(
            'quantity',
            Object.values(made ?? {}).reduce((sum, quantity) => sum + quantity, 0),
          ),
          status: str(payload.outcome) ?? 'interrupted',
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
    case 'ServiceOrderChanged': {
      const order = record(payload.order);
      const orderId = str(order?.orderId);
      if (order === undefined || orderId === undefined) return missing(true);
      const effect = record(order.effect);
      const assetFields = serviceAssetFields(effect);
      const priceTerms = record(order.priceTerms);
      return one(
        emit({
          kind: 'service-order',
          subjectId: orderId,
          orderId,
          change: str(payload.change) ?? 'changed',
          ...optionalField('residentId', order.customerId),
          ...optionalField('entityId', order.providerId),
          ...optionalField('status', order.status ?? effect?.kind),
          ...optionalNumber('amount', priceTerms?.priceCents),
          ...(assetFields.assetKind === undefined ? {} : { assetKind: assetFields.assetKind }),
          ...(assetFields.assetId === undefined ? {} : { assetId: assetFields.assetId }),
          ...(assetFields.placeId === undefined ? {} : { placeId: assetFields.placeId }),
        }),
      );
    }
    case 'ServiceUseRightGranted': {
      const grant = record(payload.grant);
      const grantId = str(grant?.grantId);
      if (grant === undefined || grantId === undefined) return missing(true);
      const asset = record(grant.asset);
      return one(
        emit({
          kind: 'service-order',
          subjectId: grantId,
          ...optionalField('orderId', grant.orderId),
          change: 'use-right-granted',
          ...optionalField('residentId', grant.customerId),
          ...optionalField('entityId', grant.providerId),
          ...optionalField('assetKind', asset?.kind),
          ...optionalField('assetId', asset?.id),
          ...optionalField('placeId', grant.locationId),
          ...optionalField('status', grant.status),
        }),
      );
    }
    case 'ServiceUseRightExpired': {
      const grantId = str(payload.grantId);
      if (grantId === undefined) return missing(true);
      return one(
        emit({
          kind: 'service-order',
          subjectId: grantId,
          change: 'use-right-expired',
          status: 'expired',
        }),
      );
    }
    case 'ServiceOccupancyRecorded': {
      const occupancy = record(payload.occupancy);
      const occupancyId = str(occupancy?.occupancyId);
      if (occupancy === undefined || occupancyId === undefined) return missing(true);
      return one(
        emit({
          kind: 'service-order',
          subjectId: occupancyId,
          ...optionalField('orderId', occupancy.orderId),
          change: 'occupied',
          ...optionalField('residentId', occupancy.providerId),
          ...optionalField('placeId', occupancy.venueId),
          status: 'occupied',
        }),
      );
    }
    case 'ServiceShipmentStarted': {
      const shipment = record(payload.shipment);
      const shipmentId = str(shipment?.shipmentId);
      if (shipment === undefined || shipmentId === undefined) return missing(true);
      const quantity = array(shipment.goods).reduce<number>(
        (sum, entry) => sum + (num(record(entry)?.quantity) ?? 0),
        0,
      );
      return one(
        emit({
          kind: 'service-order',
          subjectId: shipmentId,
          ...optionalField('orderId', shipment.orderId),
          change: 'shipment-started',
          ...optionalField('residentId', shipment.customerId),
          ...optionalField('entityId', shipment.carrierId),
          ...optionalField('placeId', shipment.fromLocationId),
          ...optionalField('status', shipment.status),
          quantity,
        }),
      );
    }
    case 'ServiceShipmentDelivered': {
      const shipmentId = str(payload.shipmentId);
      if (shipmentId === undefined) return missing(true);
      return one(
        emit({
          kind: 'service-order',
          subjectId: shipmentId,
          change: 'shipment-delivered',
          status: 'delivered',
        }),
      );
    }
    case 'ServiceEquipmentRestored': {
      const batchId = str(payload.batchId);
      if (batchId === undefined) return missing(true);
      return one(
        emit({
          kind: 'service-order',
          subjectId: batchId,
          change: 'equipment-restored',
          ...optionalNumber('amount', payload.restored),
          status: 'restored',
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
