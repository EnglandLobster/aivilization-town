/**
 * Dining as a service process (W1 Track B, RFC §4 D6).
 *
 * A served meal is a process with a customer present: the customer occupies one seat for the
 * interval, the chef occupies the kitchen station (which is also the stove lane) and their own
 * labour is therefore exclusive for the same interval. The meal is produced and consumed on the
 * spot, so no good enters an inventory afterwards. The definition marks each meal with the
 * experience attributes the mood model reads later; this file never names a concrete good.
 *
 * Capacity arrives through a port shaped like the world's `ProcessSessionPort`, so this package
 * depends on no integration module and Track A's real session calendar can be supplied unchanged.
 */
import { roundCents } from '@aivilization/economy';
export const DINING_SERVICE_VERSION = 'dining-service-v1' as const;
export type DiningServiceVersion = typeof DINING_SERVICE_VERSION;

/** The experience attributes a definition may mark on a meal. Plain facts, not a score. */
export type DiningExperience = {
  readonly hot: boolean;
  readonly freshlyMade: boolean;
  readonly seated: boolean;
};

/** One meal the town's definition offers. */
export type DiningMealDefinition = {
  readonly mealId: string;
  readonly processId: string;
  readonly outputCommodity: string;
  readonly experience: DiningExperience;
};

/** The definition's dining clause: the meals and the attributes each one carries. */
export type DiningServiceCatalog = {
  readonly version: DiningServiceVersion;
  readonly meals: readonly DiningMealDefinition[];
};

/** The written terms of one served meal. */
export type DiningServiceTerms = {
  readonly version: DiningServiceVersion;
  readonly orderId: string;
  readonly sellerId: string;
  readonly customerId: string;
  readonly chefId: string;
  readonly processId: string;
  readonly outputCommodity: string;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly seatStationId: string;
  readonly seatSlot: number;
  readonly kitchenStationId: string;
  readonly stoveSlot: number;
  readonly from: number;
  readonly to: number;
  readonly experience: DiningExperience;
};

/** A capacity request, structurally identical to the world's process-session request. */
export type DiningCapacityRequest = {
  readonly sessionId: string;
  readonly processId: string;
  readonly stationId: string;
  readonly actorId: string;
  readonly slot: number;
  readonly from: number;
  readonly to: number;
};

export type DiningCapacityDecision =
  | { readonly accepted: true }
  | {
      readonly accepted: false;
      readonly reason: 'station-slot-taken' | 'actor-busy' | 'tool-busy';
    };

/** The one capacity seam dining needs; Track A's real port satisfies it. */
export type DiningCapacityPort = {
  request(request: DiningCapacityRequest): DiningCapacityDecision;
  release(sessionId: string): void;
};

/** The fact a served meal leaves behind; the meal was consumed on the spot. */
export type DiningServiceServedFact = {
  readonly version: DiningServiceVersion;
  readonly orderId: string;
  readonly sellerId: string;
  readonly customerId: string;
  readonly chefId: string;
  readonly processId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly total: number;
  readonly consumedAt: number;
  readonly seatStationId: string;
  readonly seatSlot: number;
  readonly kitchenStationId: string;
  readonly stoveSlot: number;
  readonly experience: DiningExperience;
};

export type DiningServiceDecision =
  | {
      readonly accepted: true;
      readonly fact: DiningServiceServedFact;
      readonly reservations: readonly DiningCapacityRequest[];
    }
  | { readonly accepted: false; readonly reason: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isExperience = (value: unknown): value is DiningExperience =>
  isRecord(value) &&
  typeof value.hot === 'boolean' &&
  typeof value.freshlyMade === 'boolean' &&
  typeof value.seated === 'boolean';

/** Throws `invalid-dining-meal:<detail>`. */
export function assertDiningMealDefinition(meal: DiningMealDefinition): void {
  if (!isRecord(meal)) throw new Error('invalid-dining-meal:shape');
  if (!isName(meal.mealId)) throw new Error('invalid-dining-meal:id');
  if (!isName(meal.processId)) throw new Error('invalid-dining-meal:process');
  if (!isName(meal.outputCommodity)) throw new Error('invalid-dining-meal:commodity');
  if (!isExperience(meal.experience)) throw new Error('invalid-dining-meal:experience');
}

/** Throws `invalid-dining-service-catalog:<detail>`. */
export function assertDiningServiceCatalog(catalog: DiningServiceCatalog): void {
  if (!isRecord(catalog)) throw new Error('invalid-dining-service-catalog:shape');
  if (catalog.version !== DINING_SERVICE_VERSION)
    throw new Error(`invalid-dining-service-catalog:version:${String(catalog.version)}`);
  if (!isArrayOf<DiningMealDefinition>(catalog.meals))
    throw new Error('invalid-dining-service-catalog:meals');
  const ids = new Set<string>();
  for (const meal of catalog.meals) {
    assertDiningMealDefinition(meal);
    if (ids.has(meal.mealId))
      throw new Error(`invalid-dining-service-catalog:duplicate:${meal.mealId}`);
    ids.add(meal.mealId);
  }
}

/** The meal a catalog offers, or undefined. Never invents one. */
export function diningMealOf(
  catalog: DiningServiceCatalog,
  mealId: string,
): DiningMealDefinition | undefined {
  return catalog.meals.find((meal) => meal.mealId === mealId);
}

/** Throws `invalid-dining-service:<detail>`. */
export function assertDiningServiceTerms(terms: DiningServiceTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-dining-service:shape');
  if (terms.version !== DINING_SERVICE_VERSION)
    throw new Error(`invalid-dining-service:version:${String(terms.version)}`);
  for (const field of ['orderId', 'sellerId', 'customerId', 'chefId', 'processId'] as const)
    if (!isName(terms[field])) throw new Error(`invalid-dining-service:${field}`);
  if (terms.customerId === terms.sellerId)
    throw new Error('invalid-dining-service:customer-is-seller');
  if (!isName(terms.outputCommodity)) throw new Error('invalid-dining-service:commodity');
  if (!isPositive(terms.quantity)) throw new Error('invalid-dining-service:quantity');
  if (!isNonNegative(terms.unitPrice)) throw new Error('invalid-dining-service:price');
  if (!isName(terms.seatStationId)) throw new Error('invalid-dining-service:seat-station');
  if (!Number.isSafeInteger(terms.seatSlot) || terms.seatSlot < 0)
    throw new Error('invalid-dining-service:seat-slot');
  if (!isName(terms.kitchenStationId)) throw new Error('invalid-dining-service:kitchen-station');
  if (!Number.isSafeInteger(terms.stoveSlot) || terms.stoveSlot < 0)
    throw new Error('invalid-dining-service:stove-slot');
  if (!isTime(terms.from) || !isTime(terms.to) || terms.to <= terms.from)
    throw new Error('invalid-dining-service:interval');
  if (!isExperience(terms.experience)) throw new Error('invalid-dining-service:experience');
}

function reservation(terms: DiningServiceTerms, lane: 'seat' | 'kitchen'): DiningCapacityRequest {
  return lane === 'seat'
    ? {
        sessionId: `${terms.orderId}:seat`,
        processId: terms.processId,
        stationId: terms.seatStationId,
        actorId: terms.customerId,
        slot: terms.seatSlot,
        from: terms.from,
        to: terms.to,
      }
    : {
        sessionId: `${terms.orderId}:kitchen`,
        processId: terms.processId,
        stationId: terms.kitchenStationId,
        actorId: terms.chefId,
        slot: terms.stoveSlot,
        from: terms.from,
        to: terms.to,
      };
}

function capacityRefusal(
  lane: 'seat' | 'kitchen',
  reason: 'station-slot-taken' | 'actor-busy' | 'tool-busy',
): string {
  if (lane === 'seat') {
    if (reason === 'actor-busy') return 'dining-customer-busy';
    return 'dining-seat-taken';
  }
  if (reason === 'actor-busy') return 'dining-chef-busy';
  if (reason === 'tool-busy') return 'dining-tool-busy';
  return 'dining-stove-taken';
}

/**
 * Reserve the seat and the kitchen station (stove and chef labour) atomically. If the kitchen
 * lane is refused, the seat reservation is released before returning, so a failed meal leaves no
 * occupancy behind. The interval is exclusive for its whole length.
 */
export function decideDiningService(
  terms: DiningServiceTerms,
  port: DiningCapacityPort,
): DiningServiceDecision {
  try {
    assertDiningServiceTerms(terms);
  } catch (error) {
    return { accepted: false, reason: error instanceof Error ? error.message : String(error) };
  }
  const seat = reservation(terms, 'seat');
  const kitchen = reservation(terms, 'kitchen');
  const seatDecision = port.request(seat);
  if (!seatDecision.accepted)
    return { accepted: false, reason: capacityRefusal('seat', seatDecision.reason) };
  const kitchenDecision = port.request(kitchen);
  if (!kitchenDecision.accepted) {
    port.release(seat.sessionId);
    return { accepted: false, reason: capacityRefusal('kitchen', kitchenDecision.reason) };
  }
  return {
    accepted: true,
    reservations: [seat, kitchen],
    fact: {
      version: DINING_SERVICE_VERSION,
      orderId: terms.orderId,
      sellerId: terms.sellerId,
      customerId: terms.customerId,
      chefId: terms.chefId,
      processId: terms.processId,
      commodity: terms.outputCommodity,
      quantity: terms.quantity,
      unitPrice: terms.unitPrice,
      total: roundCents(terms.quantity * terms.unitPrice),
      consumedAt: terms.to,
      seatStationId: terms.seatStationId,
      seatSlot: terms.seatSlot,
      kitchenStationId: terms.kitchenStationId,
      stoveSlot: terms.stoveSlot,
      experience: terms.experience,
    },
  };
}
