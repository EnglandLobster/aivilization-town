/**
 * The W2a half of the world-facts anti-corruption layer: frozen W2a event shapes in,
 * `observation-facts-v3` facts out.
 *
 * `translate.ts` treats this module as the one place that knows the W2a vocabulary. It is pure: it
 * reads the event payload and the simulation instant and returns neutral facts. It never writes,
 * never decides anything, and never invents a number a payload did not record.
 *
 * Every event type in `W2A_EVENT_TYPES` is either translated or explicitly known-ignored. An event
 * whose payload cannot support its fact says so (`untranslated`), and the caller counts it under the
 * write-side type; nothing is dropped silently.
 */
import type { ObservationFactV3, ObservationLifeCourseFact } from '@aivilization/observability';
import { W2A_EVENT_TYPES } from '@aivilization/world';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A fact without its derived identity/origin: `FactWriter.emit` adds those. */
export type W2aFactInput = DistributiveOmit<
  ObservationFactV3,
  'factId' | 'simulationTime' | 'origin'
> & {
  readonly origin?: { readonly eventIndex?: number; readonly eventType?: string };
};

export type W2aTranslateInput = {
  readonly type: string;
  readonly payload: Record<string, unknown>;
  readonly at: number;
  readonly eventIndex: number;
};

export type W2aTranslateResult = {
  /** The write-side vocabulary this module owns. */
  readonly recognized: boolean;
  readonly facts: readonly W2aFactInput[];
  /** Set only when the type is ours but this payload cannot support its fact. */
  readonly untranslated?: true;
};

export const W2A_OBSERVED_EVENT_TYPES: ReadonlySet<string> = new Set(W2A_EVENT_TYPES);

/**
 * W2a types that are understood but carry no observation fact of their own:
 * `DirectiveIssued`/`DirectiveReturned` are intentionally translated below, so this set stays empty
 * today. It exists so a later additive event can be declared known-ignored without silently
 * disappearing into `untranslated`.
 */
export const W2A_KNOWN_IGNORED_EVENT_TYPES: ReadonlySet<string> = new Set([]);

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string' && entry !== '')
    : [];
}

function missing(recognized: boolean): W2aTranslateResult {
  return { recognized, facts: [], untranslated: true };
}

const empty = (recognized: boolean): W2aTranslateResult => ({ recognized, facts: [] });

function stableKey(value: Record<string, unknown>): string {
  const sort = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(sort);
    if (input === null || typeof input !== 'object') return input;
    const entries = Object.entries(input as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right));
    return Object.fromEntries(entries.map(([key, entry]) => [key, sort(entry)]));
  };
  return JSON.stringify(sort(value));
}

function attributeBatch(input: W2aTranslateInput): W2aTranslateResult {
  const { payload } = input;
  const batchId = str(payload.batchId);
  const commodity = str(payload.commodity);
  if (batchId === undefined || commodity === undefined) return missing(true);
  const key = record(payload.key);
  return {
    recognized: true,
    facts: [
      {
        kind: 'attribute-batch',
        batchId,
        commodity,
        ...(str(payload.processId) === undefined ? {} : { processId: str(payload.processId)! }),
        ...(str(payload.ownerId) === undefined ? {} : { ownerId: str(payload.ownerId)! }),
        ...(str(payload.placeId) === undefined ? {} : { placeId: str(payload.placeId)! }),
        ...(num(payload.quantity) === undefined ? {} : { quantity: num(payload.quantity)! }),
        ...(key === undefined ? {} : { quantizedKey: stableKey(key) }),
      },
    ],
  };
}

function attributeReveal(input: W2aTranslateInput): W2aTranslateResult {
  const { payload } = input;
  const batchId = str(payload.batchId);
  const commodity = str(payload.commodity);
  const timing = payload.revealedTiming;
  const revealedToId = str(payload.revealedToId);
  if (
    batchId === undefined ||
    commodity === undefined ||
    revealedToId === undefined ||
    (timing !== 'on-use' && timing !== 'on-inspection')
  )
    return missing(true);
  const key = record(payload.key);
  const qualityTier = num(key?.qualityTier);
  return {
    recognized: true,
    facts: [
      {
        kind: 'attribute-reveal',
        commodity,
        batchId,
        timing,
        revealedToId,
        ...(qualityTier === undefined ? {} : { qualityTier }),
      },
    ],
  };
}

function builtStock(input: W2aTranslateInput): W2aTranslateResult {
  const { payload } = input;
  const buildingId = str(payload.buildingId);
  const parcelId = str(payload.parcelId);
  const change = payload.change;
  if (
    buildingId === undefined ||
    parcelId === undefined ||
    (change !== 'completed' &&
      change !== 'renovated' &&
      change !== 'added-floor' &&
      change !== 'use-changed' &&
      change !== 'demolished')
  )
    return missing(true);
  const floors = Array.isArray(payload.floors) ? payload.floors : [];
  const floorRows = floors
    .map((floor) => record(floor))
    .filter((floor): floor is Record<string, unknown> => floor !== undefined);
  const areaM2 =
    floorRows.length === 0
      ? num(payload.areaM2)
      : floorRows.reduce((total, floor) => total + (num(floor.areaM2) ?? 0), 0);
  const use = str(payload.use);
  return {
    recognized: true,
    facts: [
      {
        kind: 'built-stock',
        buildingId,
        parcelId,
        change,
        ...(areaM2 === undefined ? {} : { areaM2 }),
        ...(use === undefined ? {} : { use }),
        ...(num(payload.condition) === undefined ? {} : { condition: num(payload.condition)! }),
        ...(floorRows.length === 0 ? {} : { floors: floorRows.length }),
      },
    ],
  };
}

const LIFE_COURSE_CHANGE: Readonly<Record<string, ObservationLifeCourseFact['change']>> = {
  ResidentBorn: 'born',
  ResidentLifeStageChanged: 'stage-changed',
  ResidentReachedBrainThreshold: 'brain-threshold',
  ResidentRetired: 'retired',
  GuardianshipEstablished: 'guardianship-established',
};

function lifeCourse(input: W2aTranslateInput): W2aTranslateResult {
  const { payload, type } = input;
  const residentId = str(payload.residentId);
  const change = LIFE_COURSE_CHANGE[type];
  if (residentId === undefined || change === undefined) return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'life-course',
        residentId,
        change,
        ...(str(payload.stage) === undefined ? {} : { stage: str(payload.stage)! }),
        ...(str(payload.guardianId) === undefined ? {} : { guardianId: str(payload.guardianId)! }),
        ...(str(payload.wardId) === undefined ? {} : { wardId: str(payload.wardId)! }),
      },
    ],
  };
}

function guardianshipCustody(input: W2aTranslateInput): W2aTranslateResult {
  const { payload } = input;
  const wardId = str(payload.wardId);
  const guardianId = str(payload.guardianId);
  if (wardId === undefined || guardianId === undefined) return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'life-course',
        residentId: wardId,
        change: 'guardianship-custody',
        guardianId,
        wardId,
        ...(num(payload.amount) === undefined ? {} : { amount: num(payload.amount)! }),
      },
    ],
  };
}

function pregnancyStarted(input: W2aTranslateInput): W2aTranslateResult {
  const { payload } = input;
  const pregnancyId = str(payload.pregnancyId);
  const carryingPartnerId = str(payload.carryingPartnerId);
  const partnerIds = stringList(payload.partnerIds);
  if (pregnancyId === undefined || carryingPartnerId === undefined) return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'life-course',
        residentId: carryingPartnerId,
        change: 'pregnancy-started',
        ...(partnerIds.length === 0 ? {} : { partnerIds }),
        ...(num(payload.dueAt) === undefined ? {} : { dueAt: num(payload.dueAt)! }),
      },
    ],
  };
}

function charter(input: W2aTranslateInput, change: 'granted' | 'suspended' | 'amended') {
  const { payload } = input;
  const grantId = str(payload.grantId);
  const grant = record(payload.grant);
  const subjectId = str(grant?.subjectId) ?? str(grant?.granteeId);
  if (grantId === undefined || subjectId === undefined) return missing(true);
  const source = str(grant?.source);
  const status = str(grant?.status);
  return {
    recognized: true,
    facts: [
      {
        kind: 'charter' as const,
        subjectId,
        grantId,
        change,
        ...(source === undefined ? {} : { source }),
        ...(status === undefined ? {} : { status }),
      },
    ],
  };
}

function directive(input: W2aTranslateInput, change: 'issued' | 'returned') {
  const { payload } = input;
  const directiveId = str(payload.directiveId);
  const managerId = str(payload.managerId);
  const workerId = str(payload.workerId);
  const agreementId = str(payload.agreementId);
  if (
    directiveId === undefined ||
    managerId === undefined ||
    workerId === undefined ||
    agreementId === undefined
  )
    return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'directive' as const,
        directiveId,
        managerId,
        workerId,
        agreementId,
        change,
        ...(typeof payload.withinScope === 'boolean' ? { withinScope: payload.withinScope } : {}),
        ...(str(payload.reason) === undefined ? {} : { reason: str(payload.reason)! }),
      },
    ],
  };
}

function partnership(
  input: W2aTranslateInput,
  change: 'formed' | 'contributed' | 'distributed',
): W2aTranslateResult {
  const { payload } = input;
  const enterpriseId = str(payload.enterpriseId);
  const partnershipId = str(payload.partnershipId);
  if (enterpriseId === undefined || partnershipId === undefined) return missing(true);
  const members: unknown[] = Array.isArray(payload.members) ? payload.members : [];
  const memberIds = members
    .map((member) => str(record(member)?.memberId))
    .filter((id): id is string => id !== undefined);
  const shares: unknown[] = Array.isArray(payload.shares) ? payload.shares : [];
  const distributed = shares.reduce<number>(
    (sum, share) => sum + (num(record(share)?.amount) ?? 0),
    0,
  );
  const amount = num(payload.total) ?? (distributed > 0 ? distributed : undefined);
  return {
    recognized: true,
    facts: [
      {
        kind: 'partnership',
        enterpriseId,
        partnershipId,
        change,
        ...(memberIds.length === 0 ? {} : { memberIds }),
        ...(amount === undefined ? {} : { amount }),
      },
    ],
  };
}

function skillTier(
  input: W2aTranslateInput,
  change: 'apprenticeship-agreed' | 'practice' | 'certificate' | 'training',
): W2aTranslateResult {
  const { payload } = input;
  const qualification = record(payload.qualification);
  const terms = record(payload.terms);
  const residentId =
    str(payload.residentId) ??
    str(qualification?.residentId) ??
    str(payload.traineeId) ??
    str(terms?.apprenticeId);
  return {
    recognized: true,
    facts: [
      {
        kind: 'skill-tier',
        change,
        ...(str(payload.apprenticeshipId) === undefined
          ? {}
          : { apprenticeshipId: str(payload.apprenticeshipId)! }),
        ...(residentId === undefined ? {} : { residentId }),
        ...(str(payload.traineeId) === undefined ? {} : { traineeId: str(payload.traineeId)! }),
        ...(str(payload.industryTag) === undefined
          ? {}
          : { industryTag: str(payload.industryTag)! }),
        ...(str(qualification?.industryTag) === undefined
          ? {}
          : { industryTag: str(qualification!.industryTag)! }),
        ...(str(payload.tier) === undefined && str(qualification?.tier) === undefined
          ? {}
          : { tier: str(payload.tier) ?? str(qualification?.tier)! }),
        ...(num(payload.hours) === undefined ? {} : { hours: num(payload.hours)! }),
        ...(num(payload.accumulatedHours) === undefined
          ? {}
          : { accumulatedHours: num(payload.accumulatedHours)! }),
        ...(str(payload.classroomId) === undefined
          ? {}
          : { classroomId: str(payload.classroomId)! }),
      },
    ],
  };
}

function householdDurable(
  input: W2aTranslateInput,
  change: 'acquired' | 'worn' | 'repaired' | 'replacement-needed',
): W2aTranslateResult {
  const { payload } = input;
  const durableId = str(payload.durableId);
  const ownerId = str(payload.ownerId);
  if (durableId === undefined || ownerId === undefined) return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'household-durable',
        durableId,
        ownerId,
        change,
        ...(str(payload.commodity) === undefined ? {} : { commodity: str(payload.commodity)! }),
        ...(num(payload.wear) === undefined ? {} : { wear: num(payload.wear)! }),
        ...(num(payload.remainingDurability) === undefined
          ? {}
          : { remainingDurability: num(payload.remainingDurability)! }),
        ...(num(payload.threshold) === undefined ? {} : { threshold: num(payload.threshold)! }),
      },
    ],
  };
}

function visitorSpent(input: W2aTranslateInput): W2aTranslateResult {
  const { payload } = input;
  const visitorId = str(payload.visitorId);
  const amount = num(payload.amount);
  if (visitorId === undefined || amount === undefined) return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'visitor',
        visitorId,
        change: 'spent',
        amount,
        ...(str(payload.sellerId) === undefined ? {} : { sellerId: str(payload.sellerId)! }),
      },
    ],
  };
}

function transferSchedule(input: W2aTranslateInput): W2aTranslateResult {
  const { payload } = input;
  const scheduleId = str(payload.scheduleId);
  const beneficiaryId = str(payload.beneficiaryId);
  const period = str(payload.period);
  const amount = num(payload.amount);
  if (
    scheduleId === undefined ||
    beneficiaryId === undefined ||
    period === undefined ||
    amount === undefined ||
    payload.kind !== 'pension'
  )
    return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'transfer-schedule',
        scheduleId,
        transferKind: 'pension',
        beneficiaryId,
        period,
        amount,
      },
    ],
  };
}

function subsidyRefused(input: W2aTranslateInput): W2aTranslateResult {
  const { payload } = input;
  const industryTag = str(payload.industryTag);
  const period = str(payload.period);
  const budgetAccountId = str(payload.budgetAccountId);
  const recipientId = str(payload.recipientId);
  if (
    industryTag === undefined ||
    period === undefined ||
    budgetAccountId === undefined ||
    recipientId === undefined
  )
    return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'subsidy',
        industryTag,
        period,
        amount: num(payload.requestedAmount) ?? 0,
        budgetAccountId,
        recipientId,
        change: 'refused',
      },
    ],
  };
}

function guarantee(input: W2aTranslateInput, change: 'given' | 'recourse'): W2aTranslateResult {
  const { payload } = input;
  const guaranteeId = str(payload.guaranteeId);
  const contractId = str(payload.contractId);
  if (guaranteeId === undefined || contractId === undefined) return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'guarantee',
        guaranteeId,
        contractId,
        change,
        ...(num(payload.amount) === undefined ? {} : { amount: num(payload.amount)! }),
      },
    ],
  };
}

function presenceService(
  input: W2aTranslateInput,
  change: 'reserved' | 'released',
): W2aTranslateResult {
  const { payload } = input;
  const reservationId = str(payload.reservationId);
  const serviceId = str(payload.serviceId);
  const slotKind = str(payload.slotKind);
  const customerId = str(payload.customerId);
  if (
    reservationId === undefined ||
    serviceId === undefined ||
    slotKind === undefined ||
    customerId === undefined
  )
    return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'presence-service',
        reservationId,
        serviceId,
        slotKind,
        customerId,
        change,
        ...(num(payload.slotIndex) === undefined ? {} : { slotIndex: num(payload.slotIndex)! }),
        ...(str(payload.releasedBecause) === undefined
          ? {}
          : { releasedBecause: str(payload.releasedBecause)! }),
      },
    ],
  };
}

function visitor(input: W2aTranslateInput, change: 'arrived' | 'departed'): W2aTranslateResult {
  const { payload } = input;
  const visitorId = str(payload.visitorId);
  if (visitorId === undefined) return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'visitor',
        visitorId,
        change,
        ...(str(payload.walletId) === undefined ? {} : { walletId: str(payload.walletId)! }),
        ...(num(payload.leftover) === undefined ? {} : { leftover: num(payload.leftover)! }),
      },
    ],
  };
}

function network(
  input: W2aTranslateInput,
  change:
    | 'connection-opened'
    | 'billed'
    | 'rationed'
    | 'period-settled'
    | 'outside-purchased'
    | 'asset-changed'
    | 'meter-reading',
): W2aTranslateResult {
  const { payload } = input;
  // The settlement, asset and meter facts name their own key, not a customer connection.
  const connectionId =
    str(payload.connectionId) ??
    str(payload.assetId) ??
    str(payload.meterId) ??
    str(payload.carrier);
  if (connectionId === undefined) return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'network' as const,
        connectionId,
        change,
        ...(str(payload.carrier) === undefined ? {} : { carrier: str(payload.carrier)! }),
        ...(str(payload.mode) === undefined ? {} : { mode: str(payload.mode)! }),
        ...(num(payload.quantity) === undefined ? {} : { quantity: num(payload.quantity)! }),
        ...(num(payload.amount) === undefined ? {} : { amount: num(payload.amount)! }),
        ...(str(payload.ruleId) === undefined ? {} : { ruleId: str(payload.ruleId)! }),
        ...(str(payload.assetId) === undefined ? {} : { assetId: str(payload.assetId)! }),
        ...(str(payload.meterId) === undefined ? {} : { meterId: str(payload.meterId)! }),
        ...(num(payload.reading) === undefined ? {} : { reading: num(payload.reading)! }),
        ...(num(payload.periodStart) === undefined
          ? {}
          : { periodStart: num(payload.periodStart)! }),
        ...(num(payload.periodEnd) === undefined ? {} : { periodEnd: num(payload.periodEnd)! }),
      },
    ],
  };
}

function waste(input: W2aTranslateInput): W2aTranslateResult {
  const { payload } = input;
  const locationId = str(payload.locationId);
  const change = payload.change;
  if (
    locationId === undefined ||
    (change !== 'collected' && change !== 'processed' && change !== 'generated')
  )
    return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'waste',
        locationId,
        change,
        ...(str(payload.commodity) === undefined ? {} : { commodity: str(payload.commodity)! }),
        ...(num(payload.quantity) === undefined ? {} : { quantity: num(payload.quantity)! }),
        ...(str(payload.source) === undefined ? {} : { source: str(payload.source)! }),
      },
    ],
  };
}

function environmentField(input: W2aTranslateInput): W2aTranslateResult {
  const { payload } = input;
  const locationId = str(payload.locationId);
  const fieldKind = payload.kind;
  const reading = num(payload.reading);
  if (
    locationId === undefined ||
    reading === undefined ||
    (fieldKind !== 'pollution' && fieldKind !== 'noise' && fieldKind !== 'waste-pile')
  )
    return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'environment-field',
        locationId,
        fieldKind,
        reading,
        change: 'settled',
        ...(str(payload.exposedResidentId) === undefined
          ? {}
          : { exposedResidentId: str(payload.exposedResidentId)! }),
        ...(num(payload.effect) === undefined ? {} : { effect: num(payload.effect)! }),
      },
    ],
  };
}

function environmentSource(input: W2aTranslateInput): W2aTranslateResult {
  const { payload } = input;
  const locationId = str(payload.locationId);
  const fieldKind = payload.kind;
  const magnitude = num(payload.magnitude);
  if (
    locationId === undefined ||
    magnitude === undefined ||
    (fieldKind !== 'pollution' && fieldKind !== 'noise' && fieldKind !== 'waste-pile')
  )
    return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'environment-field',
        locationId,
        fieldKind,
        reading: magnitude,
        change: 'source',
        magnitude,
        ...(str(payload.source) === undefined ? {} : { source: str(payload.source)! }),
      },
    ],
  };
}

function environmentExposure(input: W2aTranslateInput): W2aTranslateResult {
  const { payload } = input;
  const locationId = str(payload.locationId);
  const residentId = str(payload.residentId);
  const fieldKind = payload.kind;
  const reading = num(payload.reading);
  if (
    locationId === undefined ||
    residentId === undefined ||
    reading === undefined ||
    (fieldKind !== 'pollution' && fieldKind !== 'noise' && fieldKind !== 'waste-pile')
  )
    return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'environment-field',
        locationId,
        fieldKind,
        reading,
        change: 'exposure',
        exposedResidentId: residentId,
        ...(num(payload.effect) === undefined ? {} : { effect: num(payload.effect)! }),
      },
    ],
  };
}

function subsidy(input: W2aTranslateInput): W2aTranslateResult {
  const { payload } = input;
  const industryTag = str(payload.industryTag);
  const period = str(payload.period);
  const budgetAccountId = str(payload.budgetAccountId);
  const recipientId = str(payload.recipientId);
  const amount = num(payload.amount);
  if (
    industryTag === undefined ||
    period === undefined ||
    budgetAccountId === undefined ||
    recipientId === undefined ||
    amount === undefined
  )
    return missing(true);
  return {
    recognized: true,
    facts: [
      {
        kind: 'subsidy',
        industryTag,
        period,
        amount,
        budgetAccountId,
        recipientId,
        change: 'paid',
      },
    ],
  };
}

function lowCash(input: W2aTranslateInput): W2aTranslateResult {
  const { payload } = input;
  const enterpriseId = str(payload.enterpriseId);
  const balance = num(payload.balance);
  const threshold = num(payload.threshold);
  if (enterpriseId === undefined || balance === undefined || threshold === undefined)
    return missing(true);
  return {
    recognized: true,
    facts: [{ kind: 'low-cash-reminder', enterpriseId, balance, threshold }],
  };
}

function interrupt(input: W2aTranslateInput, change: 'batched' | 'woken'): W2aTranslateResult {
  const { payload } = input;
  const residentId = str(payload.residentId);
  if (residentId === undefined) return missing(true);
  const messageIds = stringList(payload.messageIds);
  return {
    recognized: true,
    facts: [
      {
        kind: 'interrupt',
        residentId,
        change,
        ...(messageIds.length === 0 ? {} : { messageCount: messageIds.length }),
        ...(str(payload.category) === undefined ? {} : { category: str(payload.category)! }),
        ...(str(payload.senderId) === undefined ? {} : { senderId: str(payload.senderId)! }),
      },
    ],
  };
}

function translateOne(input: W2aTranslateInput, type: string): W2aTranslateResult {
  switch (type) {
    case 'AttributeBatchProduced':
      return attributeBatch(input);
    case 'AttributeRevealed':
      return attributeReveal(input);
    case 'BuiltStockCompleted':
    case 'BuiltStockRenovated':
    case 'BuiltStockDemolished':
      return builtStock(input);
    case 'ResidentBorn':
    case 'ResidentReachedBrainThreshold':
    case 'ResidentLifeStageChanged':
    case 'ResidentRetired':
    case 'GuardianshipEstablished':
      return lifeCourse(input);
    case 'GuardianshipCustodyRecorded':
      return guardianshipCustody(input);
    case 'PregnancyStarted':
      return pregnancyStarted(input);
    case 'CharterGrantIssued':
      return charter(input, 'granted');
    case 'CharterGrantSuspended':
      return charter(input, 'suspended');
    case 'CharterAmended':
      return charter(input, 'amended');
    case 'DirectiveIssued':
      return directive(input, 'issued');
    case 'DirectiveReturned':
      return directive(input, 'returned');
    case 'PartnershipFormed':
      return partnership(input, 'formed');
    case 'PartnershipContributionTransferred':
      return partnership(input, 'contributed');
    case 'PartnershipProfitDistributed':
      return partnership(input, 'distributed');
    case 'ApprenticeshipAgreed':
      return skillTier(input, 'apprenticeship-agreed');
    case 'SkillTierPracticeV2Recorded':
      return skillTier(input, 'practice');
    case 'SkillTierCertificateV2Granted':
      return skillTier(input, 'certificate');
    case 'VocationalTrainingCompleted':
      return skillTier(input, 'training');
    case 'HouseholdDurableAcquired':
      return householdDurable(input, 'acquired');
    case 'HouseholdDurableWorn':
      return householdDurable(input, 'worn');
    case 'HouseholdDurableRepaired':
      return householdDurable(input, 'repaired');
    case 'HouseholdDurableReplacementNeeded':
      return householdDurable(input, 'replacement-needed');
    case 'VisitorSpent':
      return visitorSpent(input);
    case 'TransferSchedulePosted':
      return transferSchedule(input);
    case 'SectorSubsidyRefused':
      return subsidyRefused(input);
    case 'GuaranteeGiven':
      return guarantee(input, 'given');
    case 'GuaranteeRecourseTaken':
      return guarantee(input, 'recourse');
    case 'PresenceServiceReserved':
      return presenceService(input, 'reserved');
    case 'PresenceServiceReleased':
      return presenceService(input, 'released');
    case 'VisitorArrived':
      return visitor(input, 'arrived');
    case 'VisitorDeparted':
      return visitor(input, 'departed');
    case 'NetworkConnectionOpened':
      return network(input, 'connection-opened');
    case 'NetworkUsageBilled':
      return network(input, 'billed');
    case 'NetworkRationed':
      return network(input, 'rationed');
    case 'NetworkPeriodSettled':
      return network(input, 'period-settled');
    case 'NetworkOutsidePurchased':
      return network(input, 'outside-purchased');
    case 'NetworkAssetChanged':
      return network(input, 'asset-changed');
    case 'MeterReadingRecorded':
      return network(input, 'meter-reading');
    case 'WasteCollected':
      return waste(input);
    case 'WasteGenerated':
      return waste(input);
    case 'WasteProcessed':
      return waste(input);
    case 'EnvironmentFieldSettled':
      return environmentField(input);
    case 'EnvironmentFieldSourceRecorded':
      return environmentSource(input);
    case 'EnvironmentExposureRecorded':
      return environmentExposure(input);
    case 'SectorSubsidyPaid':
      return subsidy(input);
    case 'LowCashReminded':
      return lowCash(input);
    case 'InterruptBatchDelivered':
      return interrupt(input, 'batched');
    case 'InterruptExceptionWoken':
      return interrupt(input, 'woken');
    default:
      return empty(false);
  }
}

/** Translate one committed W2a event, or report that this module does not own it. */
export function translateW2aEvent(input: W2aTranslateInput): W2aTranslateResult {
  const type = input.type;
  if (!W2A_OBSERVED_EVENT_TYPES.has(type)) {
    if (W2A_KNOWN_IGNORED_EVENT_TYPES.has(type)) return empty(true);
    return empty(false);
  }
  return translateOne(input, type);
}

/** True for a write-side type this module owns (translated or known-ignored). */
export function isW2aObservedType(type: string): boolean {
  return W2A_OBSERVED_EVENT_TYPES.has(type) || W2A_KNOWN_IGNORED_EVENT_TYPES.has(type);
}
