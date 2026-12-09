/**
 * The Track C world-event applier: presence occupancy and household durables.
 *
 * Presence facts are the only way a seat, bed or personal-service interval becomes occupied; the
 * ledger rejects a second sale of the same service/slot interval and keeps companion sessions so a
 * release frees them together. Durable facts are the only way a household item appears, wears or
 * is repaired; the materials ledger keeps `remaining + worn - repaired = initial` (Track C,
 * RFC §3/§4 D9, AGENTS.md §4).
 *
 * The two slices are attached as optional projection fields through an intersection, exactly as
 * Track G does, so `projection.ts` is not edited. A fact for a feature a town did not enable
 * throws instead of silently creating state; every other event returns `undefined` and the next
 * registered family sees it.
 */
import {
  isPresenceSlotKind,
  presenceReservationOf,
  releasePresenceSlot,
  reservePresenceSlot,
  type PresenceLedger,
  type PresenceReservationRecord,
} from '@aivilization/commerce';
import {
  acquireHouseholdDurable,
  assertHouseholdDurableLedger,
  householdRemainingDurability,
  householdWearFor,
  repairHouseholdDurable,
  wearHouseholdDurable,
  type HouseholdDurableLedger,
} from '@aivilization/materials';
import { registerWorldEventApplier } from './applierRegistry';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

/** The optional Track C slices; absence is the feature-off state. */
export type CProjectionSlice = {
  readonly w2aPresence?: PresenceLedger;
  readonly w2aHouseholdDurables?: HouseholdDurableLedger;
};

export type CProjection = WorldProjection & CProjectionSlice;

const asC = (projection: WorldProjection): CProjection => projection;

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function requireName(value: unknown, where: string): string {
  if (!isName(value)) throw new Error(`c-event-field-missing:${where}`);
  return value;
}

function requireTime(value: unknown, where: string): number {
  if (!isTime(value)) throw new Error(`c-event-field-invalid:${where}`);
  return value;
}

export function presenceProjectionOf(projection: WorldProjection): PresenceLedger | undefined {
  return asC(projection).w2aPresence;
}

export function householdDurablesProjectionOf(
  projection: WorldProjection,
): HouseholdDurableLedger | undefined {
  return asC(projection).w2aHouseholdDurables;
}

function presenceOf(projection: WorldProjection): PresenceLedger {
  const ledger = presenceProjectionOf(projection);
  if (ledger === undefined) throw new Error('presence-service-not-enabled');
  return ledger;
}

function durablesOf(projection: WorldProjection): HouseholdDurableLedger {
  const ledger = householdDurablesProjectionOf(projection);
  if (ledger === undefined) throw new Error('household-durables-not-enabled');
  return ledger;
}

function applyPresenceReserved(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'PresenceServiceReserved' }>,
): WorldProjection {
  const payload = event.payload;
  const reservationId = requireName(payload.reservationId, 'presence-reservation');
  const serviceId = requireName(payload.serviceId, 'presence-service');
  const customerId = requireName(payload.customerId, 'presence-customer');
  if (!isPresenceSlotKind(payload.slotKind))
    throw new Error(`c-event-field-invalid:presence-slot-kind:${String(payload.slotKind)}`);
  const at = requireTime(payload.at, 'presence-at');
  const ledger = presenceOf(projection);
  if (presenceReservationOf(ledger, reservationId) !== undefined)
    throw new Error(`presence-duplicate-reservation:${reservationId}`);
  const input = {
    reservationId,
    serviceId,
    slotKind: payload.slotKind,
    customerId,
    slotIndex: payload.slotIndex ?? 0,
    capacity: payload.capacity ?? 1,
    from: payload.from ?? at,
    to: payload.to ?? at + 1,
    at,
    ...(payload.processId === undefined ? {} : { processId: payload.processId }),
    ...(payload.price === undefined ? {} : { price: payload.price }),
    ...(payload.companionSessionIds === undefined
      ? {}
      : { companionSessionIds: payload.companionSessionIds }),
  };
  const next = reservePresenceSlot(ledger, input);
  return { ...projection, w2aPresence: next } as CProjection;
}

function applyPresenceReleased(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'PresenceServiceReleased' }>,
): WorldProjection {
  const payload = event.payload;
  const reservationId = requireName(payload.reservationId, 'presence-reservation');
  const at = requireTime(payload.at, 'presence-at');
  const ledger = presenceOf(projection);
  const record = presenceReservationOf(ledger, reservationId);
  if (record === undefined) throw new Error(`presence-unknown-reservation:${reservationId}`);
  const next = releasePresenceSlot(ledger, {
    reservationId,
    at,
    ...(payload.releasedBecause === undefined ? {} : { releasedBecause: payload.releasedBecause }),
  });
  return { ...projection, w2aPresence: next } as CProjection;
}

function applyDurableAcquired(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'HouseholdDurableAcquired' }>,
): WorldProjection {
  const payload = event.payload;
  const durableId = requireName(payload.durableId, 'durable-id');
  const ownerId = requireName(payload.ownerId, 'durable-owner');
  const commodity = requireName(payload.commodity, 'durable-commodity');
  const at = requireTime(payload.at, 'durable-at');
  if (payload.attributes === undefined) throw new Error('c-event-field-missing:durable-attributes');
  const ledger = durablesOf(projection);
  const next = acquireHouseholdDurable(ledger, {
    durableId,
    ownerId,
    commodity,
    attributes: payload.attributes,
    at,
    ...(payload.qualityTier === undefined ? {} : { qualityTier: payload.qualityTier }),
    ...(payload.initialDurability === undefined
      ? {}
      : { initialDurability: payload.initialDurability }),
  });
  assertHouseholdDurableLedger(next);
  return { ...projection, w2aHouseholdDurables: next } as CProjection;
}

function appliedDurable(
  projection: WorldProjection,
  ledger: HouseholdDurableLedger,
): WorldProjection {
  assertHouseholdDurableLedger(ledger);
  return { ...projection, w2aHouseholdDurables: ledger } as CProjection;
}

function applyDurableWorn(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'HouseholdDurableWorn' }>,
): WorldProjection {
  const payload = event.payload;
  const durableId = requireName(payload.durableId, 'durable-id');
  requireName(payload.ownerId, 'durable-owner');
  const at = requireTime(payload.at, 'durable-at');
  const ledger = durablesOf(projection);
  const entry = ledger.entries[durableId];
  if (entry === undefined) throw new Error(`household-durable-unknown:${durableId}`);
  const expectedWear = householdWearFor({
    entry,
    ...(payload.uses === undefined ? {} : { uses: payload.uses }),
    ...(payload.elapsedMs === undefined ? {} : { elapsedMs: payload.elapsedMs }),
  });
  if (payload.wear !== undefined && Math.abs(payload.wear - expectedWear) > 1e-9)
    throw new Error(`c-event-field-invalid:durable-wear:${durableId}`);
  const result = wearHouseholdDurable(ledger, {
    entry,
    at,
    ...(payload.uses === undefined ? {} : { uses: payload.uses }),
    ...(payload.elapsedMs === undefined ? {} : { elapsedMs: payload.elapsedMs }),
    ...(payload.threshold === undefined ? {} : { threshold: payload.threshold }),
  });
  if (
    payload.remainingDurability !== undefined &&
    Math.abs(payload.remainingDurability - result.remainingDurability) > 1e-9
  )
    throw new Error(`c-event-field-invalid:durable-remaining:${durableId}`);
  return appliedDurable(projection, result.ledger);
}

function applyDurableRepaired(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'HouseholdDurableRepaired' }>,
): WorldProjection {
  const payload = event.payload;
  const durableId = requireName(payload.durableId, 'durable-id');
  requireName(payload.ownerId, 'durable-owner');
  const at = requireTime(payload.at, 'durable-at');
  if (!isFinite(payload.repaired)) throw new Error('c-event-field-missing:durable-repair');
  const ledger = durablesOf(projection);
  if (ledger.entries[durableId] === undefined)
    throw new Error(`household-durable-unknown:${durableId}`);
  const result = repairHouseholdDurable(ledger, {
    durableId,
    points: payload.repaired,
    at,
  });
  if (
    payload.remainingDurability !== undefined &&
    Math.abs(payload.remainingDurability - result.remainingDurability) > 1e-9
  )
    throw new Error(`c-event-field-invalid:durable-remaining:${durableId}`);
  return appliedDurable(projection, result.ledger);
}

function applyDurableReplacementNeeded(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'HouseholdDurableReplacementNeeded' }>,
): WorldProjection {
  const payload = event.payload;
  const durableId = requireName(payload.durableId, 'durable-id');
  requireName(payload.ownerId, 'durable-owner');
  const at = requireTime(payload.at, 'durable-at');
  const ledger = durablesOf(projection);
  const entry = ledger.entries[durableId];
  if (entry === undefined) throw new Error(`household-durable-unknown:${durableId}`);
  const remaining = householdRemainingDurability(entry);
  const threshold = payload.threshold ?? 0.2;
  if (!isFinite(threshold) || threshold < 0 || threshold > 1)
    throw new Error('c-event-field-invalid:durable-threshold');
  if (remaining / entry.initialDurability > threshold + 1e-9)
    throw new Error(`c-event-field-invalid:durable-replacement-not-due:${durableId}`);
  if (entry.replacementNeededAt !== undefined) return projection;
  const next: HouseholdDurableLedger = {
    ...ledger,
    entries: {
      ...ledger.entries,
      [durableId]: { ...entry, replacementNeededAt: at },
    },
  };
  return appliedDurable(projection, next);
}

/** One Track C event applied to the projection; `undefined` means "not this family". */
export function applyCProjectionEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  switch (event.type) {
    case 'PresenceServiceReserved':
      return applyPresenceReserved(projection, event);
    case 'PresenceServiceReleased':
      return applyPresenceReleased(projection, event);
    case 'HouseholdDurableAcquired':
      return applyDurableAcquired(projection, event);
    case 'HouseholdDurableWorn':
      return applyDurableWorn(projection, event);
    case 'HouseholdDurableRepaired':
      return applyDurableRepaired(projection, event);
    case 'HouseholdDurableReplacementNeeded':
      return applyDurableReplacementNeeded(projection, event);
    default:
      return undefined;
  }
}

/** The reservation a presence release would free, for a caller that must free companion lanes. */
export function presenceReservationRecordOf(
  projection: WorldProjection,
  reservationId: string,
): PresenceReservationRecord | undefined {
  const ledger = presenceProjectionOf(projection);
  return ledger === undefined ? undefined : presenceReservationOf(ledger, reservationId);
}

// Registration is a side effect of importing this module; `worldAppliers.ts` imports it after W1.
registerWorldEventApplier(applyCProjectionEvent);
