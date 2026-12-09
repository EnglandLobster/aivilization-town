/**
 * `presence-service-v2` contract (W2a.1): a service sold for a time slot with the customer present.
 *
 * Dining generalizes to a seat-time slot, an inn to a bed-night, a barber to a personal-service
 * interval. One seat or bed for one interval is sold once; a failed kitchen step releases the slot
 * atomically. Values are definition data; the occupancy handler arrives with Track C.
 */

export const PRESENCE_SERVICE_V2_VERSION = 'presence-service-v2' as const;
export type PresenceServiceV2Version = typeof PRESENCE_SERVICE_V2_VERSION;

/** The slot semantics a presence service may sell. A new one is a contract version. */
export const PRESENCE_SLOT_KINDS = ['seat-slot', 'bed-night', 'personal-service'] as const;
export type PresenceSlotKind = (typeof PRESENCE_SLOT_KINDS)[number];

/** One presence service's definition: slot kind, length, capacity and price. */
export type PresenceServiceTerms = {
  readonly version: PresenceServiceV2Version;
  readonly serviceId: string;
  readonly processId: string;
  readonly slotKind: PresenceSlotKind;
  readonly slotDurationMs: number;
  readonly capacity: number;
  readonly price: number;
};

/** The definition's catalog of presence services. */
export type PresenceServiceCatalogV2 = {
  readonly version: PresenceServiceV2Version;
  readonly services: readonly PresenceServiceTerms[];
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** True when `value` is a frozen slot kind. */
export function isPresenceSlotKind(value: unknown): value is PresenceSlotKind {
  return (PRESENCE_SLOT_KINDS as readonly unknown[]).includes(value);
}

/** Throws `invalid-presence-service-v2:<detail>`. */
export function assertPresenceServiceCatalogV2(catalog: PresenceServiceCatalogV2): void {
  if (!isRecord(catalog)) throw new Error('invalid-presence-service-v2:shape');
  if (catalog.version !== PRESENCE_SERVICE_V2_VERSION)
    throw new Error(`invalid-presence-service-v2:version:${String(catalog.version)}`);
  if (!isArrayOf(catalog.services) || catalog.services.length === 0)
    throw new Error('invalid-presence-service-v2:services');
  const ids = new Set<string>();
  for (const service of catalog.services) {
    if (!isRecord(service)) throw new Error('invalid-presence-service-v2:service');
    if (!isName(service.serviceId) || !isName(service.processId))
      throw new Error('invalid-presence-service-v2:id');
    if (ids.has(service.serviceId))
      throw new Error(`invalid-presence-service-v2:duplicate:${service.serviceId}`);
    ids.add(service.serviceId);
    if (!isPresenceSlotKind(service.slotKind))
      throw new Error(`invalid-presence-service-v2:slot-kind:${service.serviceId}`);
    if (!Number.isSafeInteger(service.slotDurationMs) || service.slotDurationMs <= 0)
      throw new Error(`invalid-presence-service-v2:duration:${service.serviceId}`);
    if (!Number.isSafeInteger(service.capacity) || service.capacity <= 0)
      throw new Error(`invalid-presence-service-v2:capacity:${service.serviceId}`);
    if (typeof service.price !== 'number' || !Number.isFinite(service.price) || service.price < 0)
      throw new Error(`invalid-presence-service-v2:price:${service.serviceId}`);
  }
}
