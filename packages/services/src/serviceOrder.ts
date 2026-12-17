/**
 * `service-orders-v1`: one neutral service-order envelope shared by five closed effect kinds.
 *
 * Service orders do not own the assets they touch. A `transform-state` effect is executed by the
 * owning materials/premises state change, `relocate` by transport/goods movement, `use-right` by the
 * premises/materials right ledger, `knowledge-access` by knowledge/society facts, and `catering` by
 * the host's banquet fact. Consent, payment obligations and disputes stay in `agreements-v1`; S0
 * freezes the contract, structural validators and pure decision/evaluator port interfaces without
 * wiring any menu or handler.
 */
import { assertRequirement, type Requirement } from '@aivilization/industry';

export const SERVICE_ORDERS_VERSION = 'service-orders-v1' as const;
export type ServiceOrdersVersion = typeof SERVICE_ORDERS_VERSION;

export const SERVICE_EFFECT_KINDS = [
  'transform-state',
  'relocate',
  'use-right',
  'knowledge-access',
  'catering',
] as const;
export type ServiceEffectKind = (typeof SERVICE_EFFECT_KINDS)[number];

export const SERVICE_ORDER_STATUSES = [
  'open',
  'accepted',
  'in-progress',
  'fulfilled',
  'confirmed',
  'disputed',
  'cancelled',
  'expired',
] as const;
export type ServiceOrderStatus = (typeof SERVICE_ORDER_STATUSES)[number];

export const SERVICE_ASSET_KINDS = [
  'durable-batch',
  'building',
  'parcel',
  'property',
  'equipment',
  'room',
  'space',
] as const;
export type ServiceAssetKind = (typeof SERVICE_ASSET_KINDS)[number];

export type ServiceAssetRef = {
  readonly kind: ServiceAssetKind;
  readonly id: string;
};

export const BUILT_FLOOR_USES = [
  'residential',
  'commercial',
  'industrial',
  'public',
  'storage',
  'mixed',
] as const;
export type ServiceFloorUse = (typeof BUILT_FLOOR_USES)[number];

export const TRANSFORM_STATE_CHANGES = [
  'restore-durability',
  'build',
  'renovate',
  'add-floor',
  'change-use',
  'demolish',
] as const;
export type TransformStateChangeKind = (typeof TRANSFORM_STATE_CHANGES)[number];

export type TransformStateChange =
  | { readonly kind: 'restore-durability'; readonly amount: number }
  | {
      readonly kind: 'build';
      readonly specId: string;
      readonly floorAreaSqm: number;
      readonly use: ServiceFloorUse;
    }
  | { readonly kind: 'renovate'; readonly targetCondition: number }
  | { readonly kind: 'add-floor'; readonly floorAreaSqm: number; readonly use: ServiceFloorUse }
  | { readonly kind: 'change-use'; readonly floorAreaSqm: number; readonly use: ServiceFloorUse }
  | { readonly kind: 'demolish' };

export type TransformStateEffect = {
  readonly kind: 'transform-state';
  readonly target: ServiceAssetRef;
  readonly change: TransformStateChange;
  readonly siteId?: string;
  /** Parts/materials the job needs, by use requirement; empty when no material is bought. */
  readonly inputs: readonly Requirement[];
  /** Estimated minimum work for display; actual work is charged by the owning process. */
  readonly estimatedWorkMs?: number;
};

export type RelocateItemSpec = {
  readonly definitionId?: string;
  readonly requirement?: Requirement;
  readonly quantity: number;
  /** Concrete batch selection may be supplied by the owning context at execution. */
  readonly batchIds?: readonly string[];
};

export type RelocateEffect = {
  readonly kind: 'relocate';
  readonly item: RelocateItemSpec;
  readonly fromLocationId: string;
  readonly toLocationId: string;
  readonly recipientId: string;
  readonly carrierId?: string;
};

export type UseRightRecurrence =
  | { readonly kind: 'continuous' }
  | {
      readonly kind: 'recurring';
      readonly startMinuteOfDay: number;
      readonly endMinuteOfDay: number;
      readonly daysOfWeek?: readonly number[];
    };

export type UseRightEffect = {
  readonly kind: 'use-right';
  readonly asset: ServiceAssetRef;
  readonly from: number;
  readonly to: number;
  readonly capacityUnits?: number;
  readonly recurrence?: UseRightRecurrence;
  readonly restrictions?: readonly string[];
  readonly depositCents?: number;
};

export type KnowledgeAccessEffect = {
  readonly kind: 'knowledge-access';
  readonly artifact: {
    readonly kind: 'product-definition' | 'artifact';
    readonly id: string;
  };
  /** `copy` grants a reusable holding/licence; `class` consumes teacher time and venue slots. */
  readonly mode: 'copy' | 'class';
  readonly sessions?: number;
  readonly sessionDurationMs?: number;
  readonly venueId?: string;
  readonly termMs?: number;
};

/** `catering`: a restaurant or a cook undertakes to serve a banquet at a given time. */
export type CateringEffect = {
  readonly kind: 'catering';
  readonly service: 'restaurant' | 'cook';
  /** The activity (`activity-v1`) this order caters for. */
  readonly activityId: string;
  /** The window the banquet is served in. */
  readonly from: number;
  readonly to: number;
  readonly venueId?: string;
  readonly note?: string;
};

export type ServiceEffect =
  | TransformStateEffect
  | RelocateEffect
  | UseRightEffect
  | KnowledgeAccessEffect
  | CateringEffect;

export type ServiceAccount = {
  readonly kind: 'enterprise';
  readonly id: string;
};

export const STANDING_SERVICE_CONSENT_VERSION = 'standing-consent-v1' as const;

/**
 * Standing consent (`standing-consent-v1`): publishing the offer is the provider's prior
 * agreement to any order inside its written price, capacity, duration and availability window.
 * Per-hour pricing is only meaningful for a `use-right` effect; per-order pricing covers a fixed
 * service order. The provider still chooses the price, capacity and terms when publishing.
 */
export type StandingServiceConsent = {
  readonly version: typeof STANDING_SERVICE_CONSENT_VERSION;
  readonly pricing: 'per-order' | 'per-hour';
  readonly unitPriceCents: number;
  /** Simultaneous capacity units (seats / tables) on one asset across overlapping grants. */
  readonly capacity?: number;
  readonly maxHours?: number;
  readonly maxUnits?: number;
};

export type ServiceOffer = {
  readonly version: typeof SERVICE_ORDERS_VERSION;
  readonly offerId: string;
  readonly providerId: string;
  readonly providerAccount?: ServiceAccount;
  readonly effect: ServiceEffect;
  readonly priceCents: number;
  readonly maxOrders?: number;
  readonly standingConsent?: StandingServiceConsent;
  readonly active: boolean;
  readonly createdAt: number;
  readonly notes?: string;
};

export type ServicePaymentTerms = {
  readonly priceCents: number;
  readonly settlement: 'on-acceptance' | 'on-completion' | 'scheduled';
  readonly dueAt?: number;
};

export type ServiceOrder = {
  readonly version: typeof SERVICE_ORDERS_VERSION;
  readonly orderId: string;
  readonly customerId: string;
  readonly providerId: string;
  readonly providerAccount?: ServiceAccount;
  readonly offerId?: string;
  readonly effect: ServiceEffect;
  readonly priceTerms: ServicePaymentTerms;
  readonly deadline?: number;
  readonly status: ServiceOrderStatus;
  readonly agreementId?: string;
  readonly obligationIds?: readonly string[];
  readonly createdAt: number;
  readonly acceptedAt?: number;
  readonly startedAt?: number;
  readonly fulfilledAt?: number;
  readonly closedAt?: number;
  /** Id of the committed fact in the owning context that proved fulfillment. */
  readonly acceptanceEvidenceFactId?: string;
  readonly revision: number;
};

export type ServiceOrderState = {
  readonly offers: Readonly<Record<string, ServiceOffer>>;
  readonly orders: Readonly<Record<string, ServiceOrder>>;
};

export type ServiceEffectCheckContext = {
  readonly actorId: string;
  readonly customerId: string;
  readonly providerId: string;
  readonly at: number;
};

export type ServiceEffectCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

/**
 * Pure evaluator port for one effect kind. The services implementation validates the effect
 * against the caller and the owning context's preconditions through its ports; S0 defines only
 * the shape.
 */
export interface ServiceEffectEvaluator {
  readonly kind: ServiceEffectKind;
  check(effect: ServiceEffect, context: ServiceEffectCheckContext): ServiceEffectCheck;
}

export type ServiceOrderTransition =
  | 'accept'
  | 'start'
  | 'fulfill'
  | 'confirm'
  | 'dispute'
  | 'cancel'
  | 'expire';

export type ServiceOrderTransitionInput = {
  readonly order: ServiceOrder;
  readonly transition: ServiceOrderTransition;
  readonly actorId: string;
  readonly at: number;
  /** Committed fact in the owning context when the transition is `fulfill`/`confirm`. */
  readonly evidenceFactId?: string;
};

export type ServiceOrderTransitionResult =
  | { readonly ok: true; readonly order: ServiceOrder }
  | { readonly ok: false; readonly reason: string };

/** Pure state-transition port; the services step implements the closed state machine. */
export interface ServiceOrderDecider {
  decide(input: ServiceOrderTransitionInput): ServiceOrderTransitionResult;
}

export type ServiceEffectCompletionInput = {
  readonly order: ServiceOrder;
  readonly actorId: string;
  readonly at: number;
  readonly requestId: string;
};

export type ServiceEffectEvidence = {
  readonly factId: string;
  readonly kind: string;
};

export type ServiceEffectCompletion =
  | { readonly accepted: true; readonly evidence: ServiceEffectEvidence }
  | { readonly accepted: false; readonly reason: string };

/** Port implemented by the owning context that really changes the state/moves/grants/teaches. */
export interface ServiceEffectPort {
  readonly kind: ServiceEffectKind;
  complete(input: ServiceEffectCompletionInput): ServiceEffectCompletion;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isPositive = (value: unknown): value is number => isFinite(value) && value > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isUnit = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

function assertAssetRef(asset: ServiceAssetRef, path: string): void {
  if (!isRecord(asset)) throw new Error(`${path}:shape`);
  if (!(SERVICE_ASSET_KINDS as readonly unknown[]).includes(asset.kind))
    throw new Error(`${path}:kind:${String(asset.kind)}`);
  if (!isName(asset.id)) throw new Error(`${path}:id`);
}

function assertFloorUse(use: unknown, path: string): void {
  if (!(BUILT_FLOOR_USES as readonly unknown[]).includes(use))
    throw new Error(`${path}:${String(use)}`);
}

function assertTransformChange(change: TransformStateChange, path: string): void {
  if (!isRecord(change)) throw new Error(`${path}:shape`);
  if (!(TRANSFORM_STATE_CHANGES as readonly unknown[]).includes(change.kind))
    throw new Error(`${path}:kind:${String(change.kind)}`);
  switch (change.kind) {
    case 'restore-durability':
      if (!isPositive(change.amount) || change.amount > 1) throw new Error(`${path}:amount`);
      return;
    case 'build':
      if (!isName(change.specId) || !isPositive(change.floorAreaSqm))
        throw new Error(`${path}:build`);
      assertFloorUse(change.use, `${path}:use`);
      return;
    case 'renovate':
      if (!isUnit(change.targetCondition) || change.targetCondition <= 0)
        throw new Error(`${path}:condition`);
      return;
    case 'add-floor':
    case 'change-use':
      if (!isPositive(change.floorAreaSqm)) throw new Error(`${path}:area`);
      assertFloorUse(change.use, `${path}:use`);
      return;
    case 'demolish':
      return;
  }
}

function assertRequirementArray(value: unknown, path: string): void {
  if (!Array.isArray(value)) throw new Error(`${path}:shape`);
  for (const requirement of value) {
    try {
      assertRequirement(requirement);
    } catch (error) {
      throw new Error(`${path}:${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/** Throws `invalid-service-effect:<detail>`. */
export function assertServiceEffect(effect: ServiceEffect): void {
  if (!isRecord(effect)) throw new Error('invalid-service-effect:shape');
  if (!(SERVICE_EFFECT_KINDS as readonly unknown[]).includes(effect.kind))
    throw new Error(`invalid-service-effect:kind:${String(effect.kind)}`);
  switch (effect.kind) {
    case 'transform-state':
      assertAssetRef(effect.target, 'invalid-service-effect:target');
      assertTransformChange(effect.change, 'invalid-service-effect:change');
      if (effect.siteId !== undefined && !isName(effect.siteId))
        throw new Error('invalid-service-effect:site');
      assertRequirementArray(effect.inputs, 'invalid-service-effect:inputs');
      if (
        effect.estimatedWorkMs !== undefined &&
        (!isFinite(effect.estimatedWorkMs) || effect.estimatedWorkMs < 0)
      )
        throw new Error('invalid-service-effect:work');
      return;
    case 'relocate':
      if (!isRecord(effect.item)) throw new Error('invalid-service-effect:item');
      if (!isPositive(effect.item.quantity)) throw new Error('invalid-service-effect:quantity');
      if (
        effect.item.definitionId === undefined &&
        effect.item.requirement === undefined &&
        (effect.item.batchIds === undefined || effect.item.batchIds.length === 0)
      )
        throw new Error('invalid-service-effect:item-selection');
      if (effect.item.definitionId !== undefined && !isName(effect.item.definitionId))
        throw new Error('invalid-service-effect:definition');
      if (effect.item.requirement !== undefined) {
        if (!isRecord(effect.item.requirement))
          throw new Error('invalid-service-effect:requirement');
        assertRequirement(effect.item.requirement);
      }
      if (effect.item.batchIds !== undefined) {
        if (!Array.isArray(effect.item.batchIds) || effect.item.batchIds.some((id) => !isName(id)))
          throw new Error('invalid-service-effect:batch-ids');
      }
      for (const [field, value] of [
        ['from', effect.fromLocationId],
        ['to', effect.toLocationId],
        ['recipient', effect.recipientId],
      ] as const)
        if (!isName(value)) throw new Error(`invalid-service-effect:${field}`);
      if (effect.carrierId !== undefined && !isName(effect.carrierId))
        throw new Error('invalid-service-effect:carrier');
      return;
    case 'use-right': {
      assertAssetRef(effect.asset, 'invalid-service-effect:asset');
      if (!isTime(effect.from) || !isTime(effect.to) || effect.to <= effect.from)
        throw new Error('invalid-service-effect:window');
      if (effect.capacityUnits !== undefined && !isPositive(effect.capacityUnits))
        throw new Error('invalid-service-effect:capacity');
      if (
        effect.depositCents !== undefined &&
        (!isFinite(effect.depositCents) || effect.depositCents < 0)
      )
        throw new Error('invalid-service-effect:deposit');
      if (effect.recurrence !== undefined) {
        const recurrence = effect.recurrence;
        if (!isRecord(recurrence)) throw new Error('invalid-service-effect:recurrence');
        if (recurrence.kind === 'recurring') {
          if (
            !Number.isSafeInteger(recurrence.startMinuteOfDay) ||
            !Number.isSafeInteger(recurrence.endMinuteOfDay) ||
            recurrence.startMinuteOfDay < 0 ||
            recurrence.endMinuteOfDay > 1440 ||
            recurrence.endMinuteOfDay <= recurrence.startMinuteOfDay
          )
            throw new Error('invalid-service-effect:recurrence-window');
          if (recurrence.daysOfWeek !== undefined) {
            if (
              !Array.isArray(recurrence.daysOfWeek) ||
              recurrence.daysOfWeek.some((day) => !Number.isSafeInteger(day) || day < 0 || day > 6)
            )
              throw new Error('invalid-service-effect:recurrence-days');
          }
        } else if (recurrence.kind !== 'continuous') {
          throw new Error(
            `invalid-service-effect:recurrence-kind:${String((recurrence as { kind?: unknown }).kind)}`,
          );
        }
      }
      if (effect.restrictions !== undefined) {
        if (
          !Array.isArray(effect.restrictions) ||
          effect.restrictions.some((restriction) => !isName(restriction))
        )
          throw new Error('invalid-service-effect:restrictions');
      }
      return;
    }
    case 'knowledge-access':
      if (!isRecord(effect.artifact)) throw new Error('invalid-service-effect:artifact');
      if (effect.artifact.kind !== 'product-definition' && effect.artifact.kind !== 'artifact')
        throw new Error('invalid-service-effect:artifact-kind');
      if (!isName(effect.artifact.id)) throw new Error('invalid-service-effect:artifact-id');
      if (effect.mode !== 'copy' && effect.mode !== 'class')
        throw new Error('invalid-service-effect:mode');
      if (effect.mode === 'class') {
        if (!Number.isSafeInteger(effect.sessions) || (effect.sessions ?? 0) < 1)
          throw new Error('invalid-service-effect:sessions');
        if (!isPositive(effect.sessionDurationMs))
          throw new Error('invalid-service-effect:session-duration');
      }
      if (effect.venueId !== undefined && !isName(effect.venueId))
        throw new Error('invalid-service-effect:venue');
      if (
        effect.termMs !== undefined &&
        (!Number.isSafeInteger(effect.termMs) || effect.termMs <= 0)
      )
        throw new Error('invalid-service-effect:term');
      return;
    case 'catering':
      if (effect.service !== 'restaurant' && effect.service !== 'cook')
        throw new Error('invalid-service-effect:service');
      if (!isName(effect.activityId)) throw new Error('invalid-service-effect:activity');
      if (!isTime(effect.from) || !isTime(effect.to) || effect.to <= effect.from)
        throw new Error('invalid-service-effect:window');
      if (effect.venueId !== undefined && !isName(effect.venueId))
        throw new Error('invalid-service-effect:venue');
      if (effect.note !== undefined && typeof effect.note !== 'string')
        throw new Error('invalid-service-effect:note');
      return;
  }
}

function assertAccount(account: ServiceAccount | undefined, path: string): void {
  if (account === undefined) return;
  if (!isRecord(account) || account.kind !== 'enterprise' || !isName(account.id))
    throw new Error(`${path}:account`);
}

/** Throws `invalid-service-offer:<detail>`. */
export function assertServiceOffer(offer: ServiceOffer): void {
  if (!isRecord(offer)) throw new Error('invalid-service-offer:shape');
  if (offer.version !== SERVICE_ORDERS_VERSION)
    throw new Error(`invalid-service-offer:version:${String(offer.version)}`);
  if (!isName(offer.offerId) || !isName(offer.providerId))
    throw new Error('invalid-service-offer:id');
  assertAccount(offer.providerAccount, 'invalid-service-offer');
  assertServiceEffect(offer.effect);
  if (!isFinite(offer.priceCents) || offer.priceCents < 0)
    throw new Error('invalid-service-offer:price');
  if (
    offer.maxOrders !== undefined &&
    (!Number.isSafeInteger(offer.maxOrders) || offer.maxOrders < 1)
  )
    throw new Error('invalid-service-offer:max-orders');
  if (typeof offer.active !== 'boolean') throw new Error('invalid-service-offer:active');
  if (!isTime(offer.createdAt)) throw new Error('invalid-service-offer:created-at');
  if (offer.notes !== undefined && typeof offer.notes !== 'string')
    throw new Error('invalid-service-offer:notes');
  if (offer.standingConsent !== undefined)
    assertStandingServiceConsent(offer.standingConsent, offer.effect);
}

export function assertStandingServiceConsent(
  consent: StandingServiceConsent,
  effect: ServiceEffect,
): void {
  if (!isRecord(consent) || consent.version !== STANDING_SERVICE_CONSENT_VERSION)
    throw new Error('invalid-standing-consent:version');
  if (consent.pricing !== 'per-order' && consent.pricing !== 'per-hour')
    throw new Error('invalid-standing-consent:pricing');
  if (
    !isFinite(consent.unitPriceCents) ||
    consent.unitPriceCents <= 0 ||
    !Number.isSafeInteger(consent.unitPriceCents)
  )
    throw new Error('invalid-standing-consent:price');
  if (
    consent.capacity !== undefined &&
    (!Number.isSafeInteger(consent.capacity) || consent.capacity < 1)
  )
    throw new Error('invalid-standing-consent:capacity');
  if (
    consent.maxHours !== undefined &&
    (!Number.isSafeInteger(consent.maxHours) || consent.maxHours < 1)
  )
    throw new Error('invalid-standing-consent:max-hours');
  if (
    consent.maxUnits !== undefined &&
    (!Number.isSafeInteger(consent.maxUnits) || consent.maxUnits < 1)
  )
    throw new Error('invalid-standing-consent:max-units');
  if (consent.pricing === 'per-hour' && effect.kind !== 'use-right')
    throw new Error('invalid-standing-consent:per-hour-needs-use-right');
}

/** Throws `invalid-service-order:<detail>`. */
export function assertServiceOrder(order: ServiceOrder): void {
  if (!isRecord(order)) throw new Error('invalid-service-order:shape');
  if (order.version !== SERVICE_ORDERS_VERSION)
    throw new Error(`invalid-service-order:version:${String(order.version)}`);
  if (!isName(order.orderId) || !isName(order.customerId) || !isName(order.providerId))
    throw new Error('invalid-service-order:id');
  assertAccount(order.providerAccount, 'invalid-service-order');
  assertServiceEffect(order.effect);
  if (!isRecord(order.priceTerms)) throw new Error('invalid-service-order:price-terms');
  if (!isFinite(order.priceTerms.priceCents) || order.priceTerms.priceCents < 0)
    throw new Error('invalid-service-order:price');
  if (!['on-acceptance', 'on-completion', 'scheduled'].includes(order.priceTerms.settlement))
    throw new Error('invalid-service-order:settlement');
  if (order.priceTerms.dueAt !== undefined) {
    if (!isTime(order.priceTerms.dueAt) || order.priceTerms.dueAt < order.createdAt)
      throw new Error('invalid-service-order:due');
  }
  if (order.deadline !== undefined) {
    if (!isTime(order.deadline) || (isTime(order.createdAt) && order.deadline < order.createdAt))
      throw new Error('invalid-service-order:deadline');
  }
  if (!(SERVICE_ORDER_STATUSES as readonly unknown[]).includes(order.status))
    throw new Error(`invalid-service-order:status:${String(order.status)}`);
  if (!isTime(order.createdAt)) throw new Error('invalid-service-order:created-at');
  if (!Number.isSafeInteger(order.revision) || order.revision < 1)
    throw new Error('invalid-service-order:revision');
  if (order.agreementId !== undefined && !isName(order.agreementId))
    throw new Error('invalid-service-order:agreement');
  if (order.offerId !== undefined && !isName(order.offerId))
    throw new Error('invalid-service-order:offer');
  if (order.obligationIds !== undefined) {
    if (!Array.isArray(order.obligationIds) || order.obligationIds.some((id) => !isName(id)))
      throw new Error('invalid-service-order:obligations');
  }
  for (const [field, value] of [
    ['acceptedAt', order.acceptedAt],
    ['startedAt', order.startedAt],
    ['fulfilledAt', order.fulfilledAt],
    ['closedAt', order.closedAt],
  ] as const)
    if (value !== undefined && !isTime(value)) throw new Error(`invalid-service-order:${field}`);
  if (order.acceptanceEvidenceFactId !== undefined && !isName(order.acceptanceEvidenceFactId))
    throw new Error('invalid-service-order:evidence');
}
