/**
 * Pure decisions and use-right calendar rules for `service-orders-v1`.
 *
 * The state machine consumes only the order, the actor, the instant and (for fulfillment) the id of
 * the committed fact in the owning context that proved the effect. It never reads a clock, moves
 * money or touches inventory. Use-right windows are exclusive per asset: two grants for the same
 * asset whose time (or recurring time-of-day) overlaps conflict, regardless of who the parties are.
 */
import type {
  ServiceAssetRef,
  ServiceEffect,
  ServiceEffectCheck,
  ServiceEffectCheckContext,
  ServiceEffectEvaluator,
  ServiceOrder,
  ServiceOrderDecider,
  ServiceOrderStatus,
  ServiceOrderTransitionInput,
  ServiceOrderTransitionResult,
  UseRightRecurrence,
} from './serviceOrder';
import { assertServiceEffect } from './serviceOrder';

export type ServiceOrderChange =
  | 'created'
  | 'accepted'
  | 'started'
  | 'fulfilled'
  | 'confirmed'
  | 'disputed'
  | 'cancelled'
  | 'expired';

export type ServiceUseRightGrant = {
  readonly grantId: string;
  readonly orderId: string;
  readonly asset: ServiceAssetRef;
  readonly customerId: string;
  readonly providerId: string;
  readonly from: number;
  readonly to: number;
  /** So many beds of a home. Absent: the whole of the asset, and nobody else has it meanwhile. */
  readonly capacityUnits?: number;
  /** Standing venue capacity: one occupied unit among `capacityTotal` over this interval. */
  readonly capacitySlot?: number;
  readonly capacityTotal?: number;
  readonly recurrence?: UseRightRecurrence;
  readonly restrictions?: readonly string[];
  readonly grantedAt: number;
  readonly status: 'active' | 'expired' | 'revoked';
  readonly locationId?: string;
};

export type ServiceUseRecord = {
  readonly useId: string;
  readonly grantId: string;
  readonly orderId: string;
  readonly actorId: string;
  readonly asset: ServiceAssetRef;
  readonly at: number;
};

export type ServiceOccupancyRecord = {
  readonly occupancyId: string;
  readonly orderId: string;
  readonly providerId: string;
  readonly venueId: string;
  readonly from: number;
  readonly to: number;
  readonly occupiedAt: number;
};

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isSafeTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export const sameServiceAsset = (a: ServiceAssetRef, b: ServiceAssetRef): boolean =>
  a.kind === b.kind && a.id === b.id;

/** Whether two recurring/continuous windows overlap in calendar time. */
export function useRightWindowsOverlap(
  left: {
    readonly from: number;
    readonly to: number;
    readonly recurrence?: UseRightRecurrence;
  },
  right: {
    readonly from: number;
    readonly to: number;
    readonly recurrence?: UseRightRecurrence;
  },
): boolean {
  if (!(left.from < right.to && right.from < left.to)) return false;
  const a = left.recurrence ?? { kind: 'continuous' as const };
  const b = right.recurrence ?? { kind: 'continuous' as const };
  if (a.kind === 'continuous' || b.kind === 'continuous') return true;
  const daysA = a.daysOfWeek ?? [0, 1, 2, 3, 4, 5, 6];
  const daysB = b.daysOfWeek ?? [0, 1, 2, 3, 4, 5, 6];
  if (!daysA.some((day) => daysB.includes(day))) return false;
  return a.startMinuteOfDay < b.endMinuteOfDay && b.startMinuteOfDay < a.endMinuteOfDay;
}

/** Some of a place's beds, rather than the whole place or one slot of a venue. */
export const isLetByNumber = (right: {
  readonly capacityUnits?: number;
  readonly capacitySlot?: number;
}): boolean => right.capacityUnits !== undefined && right.capacitySlot === undefined;

/**
 * The active grant that already occupies `asset` in the candidate's window, if any. Grants with
 * `capacityTotal`/`capacitySlot` share a finite pool of slots; a guarantee without capacity terms
 * remains exclusive, and a differently sized or slot-colliding pool conflicts. Beds let by number
 * stand beside each other: whether there are that many is for whoever lets them to decide, who
 * knows how many people live there.
 */
export function conflictingUseRight(
  grants: readonly ServiceUseRightGrant[],
  candidate: {
    readonly asset: ServiceAssetRef;
    readonly from: number;
    readonly to: number;
    readonly recurrence?: UseRightRecurrence;
    readonly capacityUnits?: number;
    readonly capacitySlot?: number;
    readonly capacityTotal?: number;
  },
  exceptGrantId?: string,
): ServiceUseRightGrant | undefined {
  const overlapping = grants.filter(
    (grant) =>
      grant.status === 'active' &&
      !(isLetByNumber(grant) && isLetByNumber(candidate)) &&
      grant.grantId !== exceptGrantId &&
      sameServiceAsset(grant.asset, candidate.asset) &&
      useRightWindowsOverlap(grant, candidate),
  );
  if (candidate.capacityTotal === undefined || candidate.capacitySlot === undefined)
    return overlapping[0];
  if (overlapping.length >= candidate.capacityTotal) return overlapping[0];
  return overlapping.find(
    (grant) =>
      grant.capacityTotal === undefined ||
      grant.capacitySlot === undefined ||
      grant.capacityTotal !== candidate.capacityTotal ||
      grant.capacitySlot === candidate.capacitySlot,
  );
}

/** Allocate the lowest free capacity slot for a standing use-right, or why none is free. */
export function nextUseRightCapacitySlot(
  grants: readonly ServiceUseRightGrant[],
  candidate: {
    readonly asset: ServiceAssetRef;
    readonly from: number;
    readonly to: number;
    readonly recurrence?: UseRightRecurrence;
    readonly capacity: number;
  },
  exceptGrantId?: string,
): { readonly ok: true; readonly slot: number } | { readonly ok: false; readonly reason: string } {
  if (!Number.isSafeInteger(candidate.capacity) || candidate.capacity < 1)
    return { ok: false, reason: 'service:capacity-invalid' };
  const overlapping = grants.filter(
    (grant) =>
      grant.status === 'active' &&
      grant.grantId !== exceptGrantId &&
      sameServiceAsset(grant.asset, candidate.asset) &&
      useRightWindowsOverlap(grant, candidate),
  );
  for (const grant of overlapping)
    if (
      grant.capacityTotal === undefined ||
      grant.capacitySlot === undefined ||
      grant.capacityTotal !== candidate.capacity
    )
      return { ok: false, reason: `service:use-right-conflict:${grant.grantId}` };
  const used = new Set(overlapping.map((grant) => grant.capacitySlot));
  for (let slot = 1; slot <= candidate.capacity; slot += 1)
    if (!used.has(slot)) return { ok: true, slot };
  return { ok: false, reason: 'service:capacity-full' };
}

/** Whether the grant's time window (and recurrence, when present) covers `at`. */
export function useRightCoversInstant(
  grant: Pick<ServiceUseRightGrant, 'from' | 'to' | 'recurrence'>,
  at: number,
  dayLengthMs: number = 86_400_000,
): boolean {
  if (at < grant.from || at >= grant.to) return false;
  const recurrence = grant.recurrence;
  if (recurrence === undefined || recurrence.kind === 'continuous') return true;
  const day = Math.floor(at / dayLengthMs);
  const weekday = ((day % 7) + 7) % 7;
  if (recurrence.daysOfWeek !== undefined && !recurrence.daysOfWeek.includes(weekday)) return false;
  const minute = ((at % dayLengthMs) / dayLengthMs) * 1440;
  return minute >= recurrence.startMinuteOfDay && minute < recurrence.endMinuteOfDay;
}

export function activeUseRightFor(
  grants: readonly ServiceUseRightGrant[],
  input: {
    readonly actorId: string;
    readonly asset?: ServiceAssetRef;
    readonly at: number;
    readonly dayLengthMs?: number;
  },
): ServiceUseRightGrant | undefined {
  return grants.find(
    (grant) =>
      grant.status === 'active' &&
      grant.customerId === input.actorId &&
      (input.asset === undefined || sameServiceAsset(grant.asset, input.asset)) &&
      useRightCoversInstant(grant, input.at, input.dayLengthMs),
  );
}

/** Throws `invalid-service-use-right:<detail>`. */
export function assertServiceUseRightGrant(grant: ServiceUseRightGrant): void {
  if (
    !isName(grant.grantId) ||
    !isName(grant.orderId) ||
    !isName(grant.customerId) ||
    !isName(grant.providerId)
  )
    throw new Error('invalid-service-use-right:id');
  if (
    !['durable-batch', 'building', 'parcel', 'property', 'equipment', 'room', 'space'].includes(
      grant.asset.kind,
    )
  )
    throw new Error('invalid-service-use-right:asset');
  if (!isName(grant.asset.id)) throw new Error('invalid-service-use-right:asset-id');
  if (!isSafeTime(grant.from) || !isSafeTime(grant.to) || grant.to <= grant.from)
    throw new Error('invalid-service-use-right:window');
  if (!isSafeTime(grant.grantedAt)) throw new Error('invalid-service-use-right:granted-at');
  if (!['active', 'expired', 'revoked'].includes(grant.status))
    throw new Error('invalid-service-use-right:status');
  if ((grant.capacitySlot === undefined) !== (grant.capacityTotal === undefined))
    throw new Error('invalid-service-use-right:capacity-pair');
  if (grant.capacitySlot !== undefined && grant.capacityTotal !== undefined) {
    if (
      !Number.isSafeInteger(grant.capacitySlot) ||
      !Number.isSafeInteger(grant.capacityTotal) ||
      grant.capacitySlot < 1 ||
      grant.capacitySlot > grant.capacityTotal
    )
      throw new Error('invalid-service-use-right:capacity-slot');
  }
}

/** Whether the grant's declared status is active and `at` lies inside its covered time. */
export function useRightIsLive(grant: ServiceUseRightGrant, at: number): boolean {
  return grant.status === 'active' && useRightCoversInstant(grant, at);
}

const party = (order: ServiceOrder, actorId: string): boolean =>
  actorId === order.customerId || actorId === order.providerId;

/** Closed transition state machine; every refusal names a stable reason. */
export const serviceOrderDecider: ServiceOrderDecider = {
  decide(input: ServiceOrderTransitionInput): ServiceOrderTransitionResult {
    const { order, transition, actorId, at, evidenceFactId } = input;
    if (!isSafeTime(at)) return { ok: false, reason: 'service:invalid-time' };
    if (at < order.createdAt) return { ok: false, reason: 'service:time-before-order' };
    const advance = (
      status: ServiceOrderStatus,
      change: ServiceOrderChange,
      fields: Partial<ServiceOrder>,
    ): ServiceOrderTransitionResult => {
      void change;
      return {
        ok: true,
        order: {
          ...order,
          ...fields,
          status,
          revision: order.revision + 1,
        },
      };
    };
    switch (transition) {
      case 'accept':
        if (order.status !== 'open')
          return { ok: false, reason: `service:cannot-accept-${order.status}` };
        if (!party(order, actorId)) return { ok: false, reason: 'service:not-a-party' };
        return advance('accepted', 'accepted', { acceptedAt: at });
      case 'start':
        if (order.status !== 'accepted')
          return { ok: false, reason: `service:cannot-start-${order.status}` };
        if (actorId !== order.providerId) return { ok: false, reason: 'service:provider-only' };
        return advance('in-progress', 'started', { startedAt: at });
      case 'fulfill':
        if (order.status !== 'accepted' && order.status !== 'in-progress')
          return { ok: false, reason: `service:cannot-fulfill-${order.status}` };
        if (actorId !== order.providerId) return { ok: false, reason: 'service:provider-only' };
        if (!isName(evidenceFactId)) return { ok: false, reason: 'service:evidence-required' };
        return advance('fulfilled', 'fulfilled', {
          fulfilledAt: at,
          acceptanceEvidenceFactId: evidenceFactId,
        });
      case 'confirm':
        if (order.status !== 'fulfilled')
          return { ok: false, reason: `service:cannot-confirm-${order.status}` };
        if (actorId !== order.customerId) return { ok: false, reason: 'service:customer-only' };
        return advance('confirmed', 'confirmed', { closedAt: at });
      case 'dispute':
        if (!['accepted', 'in-progress', 'fulfilled'].includes(order.status))
          return { ok: false, reason: `service:cannot-dispute-${order.status}` };
        if (!party(order, actorId)) return { ok: false, reason: 'service:not-a-party' };
        return advance('disputed', 'disputed', {});
      case 'cancel':
        if (!['open', 'accepted', 'in-progress'].includes(order.status))
          return { ok: false, reason: `service:cannot-cancel-${order.status}` };
        if (!party(order, actorId)) return { ok: false, reason: 'service:not-a-party' };
        return advance('cancelled', 'cancelled', { closedAt: at });
      case 'expire':
        if (!['open', 'accepted', 'in-progress'].includes(order.status))
          return { ok: false, reason: `service:cannot-expire-${order.status}` };
        if (order.deadline !== undefined && at < order.deadline)
          return { ok: false, reason: 'service:deadline-not-reached' };
        return advance('expired', 'expired', { closedAt: at });
    }
  },
};

export function decideServiceOrderTransition(
  input: ServiceOrderTransitionInput,
): ServiceOrderTransitionResult {
  return serviceOrderDecider.decide(input);
}

/** Pure default evaluator for each closed effect kind (ownership checks arrive through ports). */
export const serviceEffectEvaluator: ServiceEffectEvaluator = {
  kind: 'transform-state',
  check(effect: ServiceEffect, context: ServiceEffectCheckContext): ServiceEffectCheck {
    try {
      assertServiceEffect(effect);
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
    if (!isName(context.actorId) || !isName(context.customerId) || !isName(context.providerId))
      return { ok: false, reason: 'service:party-invalid' };
    if (context.at < 0) return { ok: false, reason: 'service:invalid-time' };
    return { ok: true };
  },
};
