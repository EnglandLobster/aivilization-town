/**
 * `demand-calls-v1`: structured, non-addressed demand solicitations (S0 contract).
 *
 * A call asks for a use requirement, quantity, place, deadline and budget; it names no supplier.
 * Offers are separate records; accepting one creates an ordinary `agreements-v1` agreement (the
 * commerce step wires that). S0 freezes the record shapes, validators, the brief-line formatter
 * port and the contract for the trial-suggestion menu's demand hints; S4 adds the pure decisions
 * and wires the world adapter, menus and stakes routing.
 */
import { assertRequirement, type Requirement } from '@aivilization/industry';
import { assertServiceEffect, type ServiceEffect } from '@aivilization/services';

export const DEMAND_CALL_VERSION = 'demand-calls-v1' as const;
export type DemandCallVersion = typeof DEMAND_CALL_VERSION;

export const DEMAND_CALL_STATUSES = [
  'open',
  'partially-filled',
  'filled',
  'expired',
  'cancelled',
] as const;
export type DemandCallStatus = (typeof DEMAND_CALL_STATUSES)[number];

export const DEMAND_OFFER_STATUSES = [
  'open',
  'accepted',
  'declined',
  'withdrawn',
  'expired',
] as const;
export type DemandOfferStatus = (typeof DEMAND_OFFER_STATUSES)[number];

export type DemandAccount =
  | {
      readonly kind: 'enterprise';
      readonly id: string;
    }
  | {
      readonly kind: 'public';
      readonly id: 'public';
    };

export type DemandBudget = {
  readonly maxTotalCents?: number;
  readonly maxUnitCents?: number;
  readonly paymentTerms?: string;
};

export type DemandAcceptance = {
  readonly kind: 'attribute-check' | 'service-effect-check';
  readonly note?: string;
};

export type DemandCall = {
  readonly version: typeof DEMAND_CALL_VERSION;
  readonly demandCallId: string;
  readonly publisherId: string;
  readonly publisherAccount?: DemandAccount;
  /** The use requirement others try to satisfy; never a named supplier. */
  readonly requirement: Requirement;
  readonly quantity: number;
  readonly filledQuantity: number;
  readonly locationId: string;
  readonly publishedAt: number;
  readonly deadline: number;
  readonly budget: DemandBudget;
  readonly acceptance: DemandAcceptance;
  /** S5 service effect a service demand asks for (absent on goods calls). */
  readonly serviceEffect?: ServiceEffect;
  readonly status: DemandCallStatus;
  readonly revision: number;
  /** Free-text notes are labels only and never create facts or alter matching. */
  readonly note?: string;
};

export type DemandOfferCommitment =
  | {
      readonly kind: 'goods';
      readonly definitionId?: string;
      /** Promise by actual batch profile; verified at delivery, never self-reporting physics. */
      readonly coordinates?: Readonly<Record<string, number>>;
    }
  | {
      readonly kind: 'service';
      readonly effectKind:
        | 'transform-state'
        | 'relocate'
        | 'use-right'
        | 'knowledge-access'
        | 'catering';
      /** Frozen S5 service-effect terms the supplier commits to; validated by the services adapter. */
      readonly effect?: ServiceEffect;
    };

export type DemandOffer = {
  readonly version: typeof DEMAND_CALL_VERSION;
  readonly offerId: string;
  readonly demandCallId: string;
  readonly supplierId: string;
  readonly supplierAccount?: DemandAccount;
  readonly quantity: number;
  readonly unitPriceCents: number;
  readonly totalCents: number;
  readonly deliverBy: number;
  readonly commitment: DemandOfferCommitment;
  readonly createdAt: number;
  readonly status: DemandOfferStatus;
  /** Partial fill accepted (absent on an offer before acceptance: the offered quantity). */
  readonly acceptedQuantity?: number;
  /** Filled by the commerce step when an offer is accepted and becomes an agreement. */
  readonly agreementId?: string;
  readonly obligationIds?: readonly string[];
};

export type DemandCallState = {
  readonly calls: Readonly<Record<string, DemandCall>>;
  readonly offers: Readonly<Record<string, DemandOffer>>;
};

/** Facts the brief formatter needs to write one plain sentence about a demand call. */
export type DemandCallBriefInput = {
  readonly call: DemandCall;
  readonly publisherName: string;
  readonly now: number;
  /** Human words for the structured requirement, e.g. "能盖房的砖". */
  readonly requirementWords: string;
  /** Human unit of the requested quantity, e.g. "吨". */
  readonly quantityUnit?: string;
};

/**
 * Pure brief-line port. The world adapter supplies names/units from committed facts; the formatter
 * writes one sentence such as "李四要在下周前买 2 吨能盖房的砖，最高出 800 元". It decides nothing.
 */
export interface DemandCallBriefFormatter {
  briefLine(input: DemandCallBriefInput): string;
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

const isCents = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function assertDemandAccount(account: DemandAccount | undefined, path: string): void {
  if (account === undefined) return;
  if (!isRecord(account)) throw new Error(`${path}:account`);
  if (account.kind === 'enterprise') {
    if (!isName(account.id)) throw new Error(`${path}:account`);
    return;
  }
  if (account.kind === 'public') {
    if (account.id !== 'public') throw new Error(`${path}:account`);
    return;
  }
  throw new Error(`${path}:account`);
}

/** Throws `invalid-demand-call:<detail>`. */
export function assertDemandCall(call: DemandCall): void {
  if (!isRecord(call)) throw new Error('invalid-demand-call:shape');
  if (call.version !== DEMAND_CALL_VERSION)
    throw new Error(`invalid-demand-call:version:${String(call.version)}`);
  if (!isName(call.demandCallId) || !isName(call.publisherId) || !isName(call.locationId))
    throw new Error('invalid-demand-call:id');
  assertDemandAccount(call.publisherAccount, 'invalid-demand-call');
  try {
    assertRequirement(call.requirement);
  } catch (error) {
    throw new Error(
      `invalid-demand-call:requirement:${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isPositive(call.quantity)) throw new Error('invalid-demand-call:quantity');
  if (
    !isFinite(call.filledQuantity) ||
    call.filledQuantity < 0 ||
    call.filledQuantity > call.quantity
  )
    throw new Error('invalid-demand-call:filled-quantity');
  if (!isTime(call.publishedAt) || !isTime(call.deadline) || call.deadline <= call.publishedAt)
    throw new Error('invalid-demand-call:times');
  if (!isRecord(call.budget)) throw new Error('invalid-demand-call:budget');
  if (call.budget.maxTotalCents !== undefined && !isCents(call.budget.maxTotalCents))
    throw new Error('invalid-demand-call:max-total');
  if (call.budget.maxUnitCents !== undefined && !isCents(call.budget.maxUnitCents))
    throw new Error('invalid-demand-call:max-unit');
  if (call.budget.paymentTerms !== undefined && !isName(call.budget.paymentTerms))
    throw new Error('invalid-demand-call:payment-terms');
  if (!isRecord(call.acceptance)) throw new Error('invalid-demand-call:acceptance');
  if (call.acceptance.kind !== 'attribute-check' && call.acceptance.kind !== 'service-effect-check')
    throw new Error(`invalid-demand-call:acceptance-kind:${String(call.acceptance.kind)}`);
  if (call.acceptance.note !== undefined && !isName(call.acceptance.note))
    throw new Error('invalid-demand-call:acceptance-note');
  if (call.serviceEffect !== undefined) {
    try {
      assertServiceEffect(call.serviceEffect);
    } catch (error) {
      throw new Error(
        `invalid-demand-call:service-effect:${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (!(DEMAND_CALL_STATUSES as readonly unknown[]).includes(call.status))
    throw new Error(`invalid-demand-call:status:${String(call.status)}`);
  if (!Number.isSafeInteger(call.revision) || call.revision < 1)
    throw new Error('invalid-demand-call:revision');
  if (call.note !== undefined && typeof call.note !== 'string')
    throw new Error('invalid-demand-call:note');
}

function assertOfferCommitment(commitment: DemandOfferCommitment, path: string): void {
  if (!isRecord(commitment)) throw new Error(`${path}:shape`);
  if (commitment.kind === 'goods') {
    if (commitment.definitionId !== undefined && !isName(commitment.definitionId))
      throw new Error(`${path}:definition`);
    if (commitment.coordinates !== undefined) {
      if (!isRecord(commitment.coordinates)) throw new Error(`${path}:coordinates`);
      for (const [dimensionId, value] of Object.entries(commitment.coordinates)) {
        if (!isName(dimensionId) || !isFinite(value)) throw new Error(`${path}:coordinate`);
      }
    }
    return;
  }
  if (commitment.kind === 'service') {
    if (
      !['transform-state', 'relocate', 'use-right', 'knowledge-access', 'catering'].includes(
        String(commitment.effectKind),
      )
    )
      throw new Error(`${path}:effect-kind`);
    if (commitment.effect !== undefined) {
      try {
        assertServiceEffect(commitment.effect);
      } catch (error) {
        throw new Error(`${path}:effect:${error instanceof Error ? error.message : String(error)}`);
      }
      if (commitment.effect.kind !== commitment.effectKind)
        throw new Error(`${path}:effect-kind-mismatch`);
    }
    return;
  }
  throw new Error(`${path}:kind`);
}

/** Throws `invalid-demand-offer:<detail>`. */
export function assertDemandOffer(offer: DemandOffer): void {
  if (!isRecord(offer)) throw new Error('invalid-demand-offer:shape');
  if (offer.version !== DEMAND_CALL_VERSION)
    throw new Error(`invalid-demand-offer:version:${String(offer.version)}`);
  if (!isName(offer.offerId) || !isName(offer.demandCallId) || !isName(offer.supplierId))
    throw new Error('invalid-demand-offer:id');
  assertDemandAccount(offer.supplierAccount, 'invalid-demand-offer');
  if (!isPositive(offer.quantity)) throw new Error('invalid-demand-offer:quantity');
  if (!isCents(offer.unitPriceCents)) throw new Error('invalid-demand-offer:unit-price');
  if (!isCents(offer.totalCents)) throw new Error('invalid-demand-offer:total');
  if (offer.totalCents !== Math.round(offer.unitPriceCents * offer.quantity))
    throw new Error('invalid-demand-offer:total-mismatch');
  if (
    offer.acceptedQuantity !== undefined &&
    (!isPositive(offer.acceptedQuantity) || offer.acceptedQuantity > offer.quantity)
  )
    throw new Error('invalid-demand-offer:accepted-quantity');
  if (!isTime(offer.createdAt) || !isTime(offer.deliverBy) || offer.deliverBy <= offer.createdAt)
    throw new Error('invalid-demand-offer:times');
  assertOfferCommitment(offer.commitment, 'invalid-demand-offer:commitment');
  if (!(DEMAND_OFFER_STATUSES as readonly unknown[]).includes(offer.status))
    throw new Error(`invalid-demand-offer:status:${String(offer.status)}`);
  if (offer.agreementId !== undefined && !isName(offer.agreementId))
    throw new Error('invalid-demand-offer:agreement');
  if (offer.obligationIds !== undefined) {
    if (!Array.isArray(offer.obligationIds) || offer.obligationIds.some((id) => !isName(id)))
      throw new Error('invalid-demand-offer:obligations');
  }
}

/** Throws `invalid-demand-call-state:<detail>`. */
export function assertDemandCallState(state: DemandCallState): void {
  if (!isRecord(state)) throw new Error('invalid-demand-call-state:shape');
  if (!isRecord(state.calls) || !isRecord(state.offers))
    throw new Error('invalid-demand-call-state:tables');
  for (const [id, call] of Object.entries(state.calls)) {
    if (!isRecord(call)) throw new Error('invalid-demand-call-state:call');
    if (call.demandCallId !== id) throw new Error(`invalid-demand-call-state:call-key:${id}`);
    assertDemandCall(call);
  }
  for (const [id, offer] of Object.entries(state.offers)) {
    if (!isRecord(offer)) throw new Error('invalid-demand-call-state:offer');
    if (offer.offerId !== id) throw new Error(`invalid-demand-call-state:offer-key:${id}`);
    assertDemandOffer(offer);
  }
}
