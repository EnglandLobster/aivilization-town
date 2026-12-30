/**
 * How a firm buys goods (`procurement-v1`): one plan over the town's counters, the neighbour
 * towns' counters and the outside port, each at what a unit costs delivered, and one way to carry it out. A shop's restocking, a building site and the town's own works
 * read the same planner, so nobody scans counters or quotes the port a second way.
 * Pure, deterministic, zero clock/random/I/O; non-operational and insider counters are left out,
 * but where the money is not the buyer's own (`insidersAtBest`): there an insider's counter sells
 * at no more than the goods cost elsewhere, and the comparison is in the plan for all to read.
 */
import {
  decidePortTrade,
  portGoodOf,
  portQuote,
  roundCents,
  withPortTrade,
  type OutsidePort,
} from '@aivilization/economy';
import { enterpriseInsider, isEnterpriseOperational, type BuyFrom } from '@aivilization/enterprise';
import type { Offer } from '@aivilization/commerce';
import type { WorldEvent } from './events';
import { goodsOnSaleHere } from './goodsOnSale';
import {
  countersNextDoor,
  handleOrderNextDoorCommand,
  type CounterNextDoor,
} from './handlers/interTownTrade';
import { handleAgentTradePortCommand } from './handlers/outsidePort';
import { isPiped } from './handlers/utilityNetwork';
import { applyWorldEvent, type WorldProjection } from './projection';
import { residentCommerceEvent } from './residentCommerce';
import type { TownDefinition } from './townDefinition';
import { soldAt } from './traffic';

const EPSILON = 1e-9;
const HOUR_MS = 3_600_000;

export type ProcurementAllocation =
  | {
      readonly source: 'local-counter';
      readonly offerId: string;
      readonly offerRevision: number;
      readonly sellerAccount: { readonly kind: 'enterprise' | 'agent'; readonly id: string };
      readonly commodity: string;
      readonly quantity: number;
      readonly unitPriceCents: number;
      readonly totalCents: number;
    }
  | {
      readonly source: 'neighbour-town';
      readonly counterId: string;
      readonly commodity: string;
      readonly quantity: number;
      /** Landed: the goods and their freight. */
      readonly unitPriceCents: number;
      readonly totalCents: number;
      readonly arrivesAt: number;
    }
  | {
      readonly source: 'outside-port';
      readonly commodity: string;
      readonly quantity: number;
      readonly unitPriceCents: number;
      readonly totalCents: number;
    };

/** An insider's counter put against what the same good costs elsewhere. */
export type InsiderCompared = {
  readonly sellerId: string;
  readonly commodity: string;
  readonly unitPriceCents: number;
  /** The least it costs elsewhere now; absent: nobody else has it, so there is nothing to compare. */
  readonly elsewhereCents?: number;
  /** How much was bought there; none where it is dearer or cannot be compared. */
  readonly bought: number;
};

type Purchases = {
  readonly allocations: readonly ProcurementAllocation[];
  readonly insiders: readonly InsiderCompared[];
  readonly localSpendCents: number;
  /** To neighbour towns and the outside port. */
  readonly importSpendCents: number;
  readonly totalSpendCents: number;
};
/** Why a purchase comes up short. */
export type ProcurementShort =
  | 'supplier-short'
  | 'price-above-cap'
  | 'port-quota-exhausted'
  | 'budget-exceeded';
export type ProcurementPlanResult =
  | ({ readonly ok: true } & Purchases)
  | {
      readonly ok: false;
      readonly reason: ProcurementShort;
      readonly shortByCommodity: Readonly<Record<string, number>>;
      readonly observedUnitPriceCents?: number;
      readonly requiredCents?: number;
      /** What can be had now all the same, for a buyer who takes part of it. */
      readonly available: Purchases;
    };

export type PlanMarketProcurementInput = {
  readonly projection: WorldProjection;
  readonly buyerId: string;
  readonly buyerKind: 'agent' | 'enterprise';
  /** Acting resident id used for insider checks when `buyerKind === 'enterprise'`. */
  readonly actorAgentId?: string;
  /** Collectives the acting buyer belongs to, for enterprise insider checks. */
  readonly memberCollectives?: readonly string[];
  readonly needs: Readonly<Record<string, number>>;
  readonly buyFrom: BuyFrom;
  /** Optional per-commodity unit price ceiling (cents). */
  readonly maxUnitPriceByGood?: Readonly<Record<string, number>>;
  /** Insiders' counters may sell too, where nobody else is cheaper. */
  readonly insidersAtBest?: true;
  /** Total cash budget cap across all planned allocations (cents). */
  readonly maxTotalCents: number;
  readonly port?: OutsidePort;
  readonly at: number;
  /**
   * What the buyer has of each good and uses in an hour. Goods from a neighbour town come by lorry,
   * so only a buyer who says how long theirs lasts buys there: what they run out of before it is
   * here they buy where it is at hand.
   */
  readonly stock?: Readonly<Record<string, { readonly has: number; readonly perHour: number }>>;
  readonly definition?: TownDefinition | undefined;
};

function isOpenCounter(offer: Offer, commodity: string, projection: WorldProjection): boolean {
  if (!offer.active || offer.counter !== true || offer.kind !== 'goods') return false;
  if (offer.commodity !== commodity || goodsOnSaleHere(projection, offer) < 1) return false;
  if (offer.placeId === undefined) return false;
  if (offer.sellerAccount?.kind !== 'enterprise') return true;
  const seller = projection.enterprises[offer.sellerAccount.id];
  return seller !== undefined && isEnterpriseOperational(seller);
}

/** Whether whoever buys sells there themselves, or belongs to the firm that does. */
function isInsiderCounter(
  offer: Offer,
  {
    projection,
    buyerId,
    buyerKind,
    actorAgentId,
    memberCollectives = [],
  }: PlanMarketProcurementInput,
): boolean {
  const actingAgentId = actorAgentId ?? (buyerKind === 'agent' ? buyerId : undefined);
  if (actingAgentId !== undefined && offer.sellerId === actingAgentId) return true;
  if (offer.sellerAccount?.kind !== 'enterprise')
    return buyerKind === 'agent' && offer.sellerId === buyerId;
  const seller = projection.enterprises[offer.sellerAccount.id]!;
  return (
    (buyerKind === 'enterprise' && seller.enterpriseId === buyerId) ||
    (actingAgentId !== undefined && enterpriseInsider(seller, actingAgentId, memberCollectives))
  );
}

function portEffectiveUnitPriceCents(totalCents: number, quantity: number): number {
  return Math.ceil(totalCents / Math.max(quantity, EPSILON));
}

function roundQuantity(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function canPortTrade(commodity: string, port: OutsidePort | undefined): boolean {
  return port !== undefined && portGoodOf(port.terms, commodity) !== undefined;
}

/**
 * Pure planner: satisfies `needs` from active non-insider local counters (`unitPrice ASC`,
 * `offerId ASC`), the neighbour towns' counters and the outside port , in the order the buyer chose (`buyFrom`). `ok: false` if any commodity cannot be fully covered within
 * caps, port quota and `maxTotalCents`; what can be had is in `available`.
 */
export function planMarketProcurement(input: PlanMarketProcurementInput): ProcurementPlanResult {
  const { projection, buyFrom, maxUnitPriceByGood, maxTotalCents, at } = input;
  const entries = Object.entries(input.needs)
    .filter(([, qty]) => Number.isFinite(qty) && qty > EPSILON)
    .sort(([left], [right]) => left.localeCompare(right, 'en'));

  if (!Number.isFinite(maxTotalCents) || maxTotalCents < 0) {
    return {
      ok: false,
      available: {
        allocations: [],
        insiders: [],
        localSpendCents: 0,
        importSpendCents: 0,
        totalSpendCents: 0,
      },
      reason: 'budget-exceeded',
      shortByCommodity: Object.fromEntries(
        entries.map(([good, qty]) => [good, roundQuantity(qty)]),
      ),
      requiredCents: 0,
    };
  }

  let port = input.port;
  const allocations: ProcurementAllocation[] = [];
  const compared: (Omit<InsiderCompared, 'bought'> & { readonly offerId: string })[] = [];
  let localSpendCents = 0;
  let importSpendCents = 0;
  let observedOverCapPriceCents: number | undefined;
  let sawQuotaExhausted = false;
  let sawPriceOverCap = false;
  const shortByCommodity: Record<string, number> = {};

  /** What a unit costs at the port; a good it does not sell is dearest. */
  const portUnitCents = (commodity: string): number =>
    (port === undefined ? undefined : portQuote(port, commodity, 'import', at))?.unitPrice ??
    Number.POSITIVE_INFINITY;

  for (const [commodity, requestedQty] of entries) {
    let remaining = roundQuantity(requestedQty);
    const maxUnitPrice = maxUnitPriceByGood?.[commodity];
    const portAvailable = canPortTrade(commodity, port);
    const portCanTakeFraction = (() => {
      if (!portAvailable) return false;
      if (port === undefined) return true;
      const tail = roundQuantity(remaining - Math.floor(remaining + EPSILON));
      return (
        (portQuote(port, commodity, 'import', at)?.remaining ?? 0) >=
        (tail > EPSILON ? tail : remaining) - EPSILON
      );
    })();

    const open = Object.values(projection.residentCommerce?.offers ?? {})
      .filter((offer) => isOpenCounter(offer, commodity, projection))
      .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'));
    const others = open.filter((offer) => !isInsiderCounter(offer, input));
    const elsewhere = Math.min(others[0]?.unitPrice ?? Infinity, portUnitCents(commodity));
    const own = input.insidersAtBest ? open.filter((offer) => isInsiderCounter(offer, input)) : [];
    for (const offer of own)
      compared.push({
        offerId: offer.id,
        sellerId: offer.sellerAccount?.id ?? offer.sellerId,
        commodity,
        unitPriceCents: roundCents(offer.unitPrice),
        ...(Number.isFinite(elsewhere) ? { elsewhereCents: roundCents(elsewhere) } : {}),
      });
    const counters = open.filter(
      (offer) =>
        others.includes(offer) ||
        (own.includes(offer) && Number.isFinite(elsewhere) && offer.unitPrice <= elsewhere),
    );
    const fromCounters = (dearestCents = Number.POSITIVE_INFINITY) => {
      for (const offer of counters) {
        if (remaining <= EPSILON) break;
        const unitPriceCents = roundCents(offer.unitPrice);
        if (unitPriceCents > dearestCents) break;
        if (maxUnitPrice !== undefined && unitPriceCents > maxUnitPrice) {
          sawPriceOverCap = true;
          observedOverCapPriceCents =
            observedOverCapPriceCents === undefined
              ? unitPriceCents
              : Math.min(observedOverCapPriceCents, unitPriceCents);
          continue;
        }
        const taken = allocations.reduce(
          (sum, one) =>
            one.source === 'local-counter' && one.offerId === offer.id ? sum + one.quantity : sum,
          0,
        );
        const shelfInt = Math.floor(goodsOnSaleHere(projection, offer) - taken + EPSILON);
        if (shelfInt < 1) continue;
        // Local counters settle in whole integer units (`decideCounterBuyNow`).
        // Keep a fractional tail (< 1) for the port when the port has quota for this good so we
        // do not unnecessarily overbuy whole units; if the port cannot cover it, round up locally.
        const desiredInt = portCanTakeFraction
          ? Math.floor(remaining + EPSILON)
          : Math.ceil(remaining - EPSILON);
        const take = Math.min(shelfInt, desiredInt);
        if (take < 1) continue;
        const totalCents = roundCents(unitPriceCents * take);
        allocations.push({
          source: 'local-counter',
          offerId: offer.id,
          offerRevision: offer.revision,
          sellerAccount:
            offer.sellerAccount?.kind === 'enterprise'
              ? { kind: 'enterprise', id: offer.sellerAccount.id }
              : { kind: 'agent', id: offer.sellerId },
          commodity,
          quantity: take,
          unitPriceCents,
          totalCents,
        });
        localSpendCents += totalCents;
        remaining = roundQuantity(Math.max(0, remaining - take));
      }
    };

    const fromPort = () => {
      if (!(remaining > EPSILON)) return;
      if (port !== undefined) {
        const quotaLeft = portQuote(port, commodity, 'import', at)?.remaining;
        if (quotaLeft !== undefined) {
          if (quotaLeft < remaining - EPSILON) sawQuotaExhausted = true;
          const take = roundQuantity(Math.min(remaining, quotaLeft));
          if (take > EPSILON) {
            const trade = { commodity, direction: 'import' as const, quantity: take, at };
            const decision = decidePortTrade(port, trade);
            if (decision.accepted) {
              const totalCents = roundCents(decision.quote.total);
              const unitPriceCents = portEffectiveUnitPriceCents(totalCents, take);
              if (maxUnitPrice !== undefined && unitPriceCents > maxUnitPrice) {
                sawPriceOverCap = true;
                observedOverCapPriceCents =
                  observedOverCapPriceCents === undefined
                    ? unitPriceCents
                    : Math.min(observedOverCapPriceCents, unitPriceCents);
              } else {
                allocations.push({
                  source: 'outside-port',
                  commodity,
                  quantity: take,
                  unitPriceCents,
                  totalCents,
                });
                importSpendCents += totalCents;
                port = { ...port, book: withPortTrade(port.book, trade) };
                remaining = roundQuantity(remaining - take);
              }
            }
          }
        }
      }
    };

    const stock = input.stock?.[commodity];
    const { definition } = input;
    const supplies =
      stock === undefined || definition === undefined || buyFrom === 'port-only'
        ? []
        : countersNextDoor({ projection, definition }, { commodity }).map((one) => ({
            ...one,
            unitCents: one.quote(1).totalCents,
            arrivesAt: one.quote(1).arrivesAt,
          }));
    const ordered = new Map<string, number>();
    const fromNeighbour = (
      supply: CounterNextDoor & { readonly unitCents: number; readonly arrivesAt: number },
      most: number,
    ) => {
      const take = Math.min(supply.left - (ordered.get(supply.id) ?? 0), Math.floor(most));
      if (take < 1) return;
      if (maxUnitPrice !== undefined && supply.unitCents > maxUnitPrice) {
        sawPriceOverCap = true;
        observedOverCapPriceCents = Math.min(
          observedOverCapPriceCents ?? supply.unitCents,
          supply.unitCents,
        );
        return;
      }
      const { totalCents } = supply.quote(take);
      allocations.push({
        source: 'neighbour-town',
        counterId: supply.id,
        commodity,
        quantity: take,
        unitPriceCents: supply.unitCents,
        totalCents,
        arrivesAt: supply.arrivesAt,
      });
      importSpendCents += totalCents;
      ordered.set(supply.id, (ordered.get(supply.id) ?? 0) + take);
      remaining = roundQuantity(remaining - take);
    };
    /** What they run out of before a lorry is here. */
    const neededBefore = (arrivesAt: number) =>
      stock === undefined
        ? remaining
        : Math.max(0, (stock.perHour * (arrivesAt - at)) / HOUR_MS - stock.has);

    if (buyFrom === 'town-first') fromCounters();
    const portCents = buyFrom === 'port-only' ? 0 : portUnitCents(commodity);
    let atHand = 0;
    for (const supply of supplies) {
      if (supply.unitCents >= portCents) break;
      if (buyFrom === 'cheapest') {
        const before = remaining;
        fromCounters(supply.unitCents);
        atHand += before - remaining;
      }
      fromNeighbour(
        supply,
        remaining - Math.max(0, Math.ceil(neededBefore(supply.arrivesAt) - atHand - EPSILON)),
      );
    }
    if (buyFrom === 'cheapest') fromCounters(portCents);
    fromPort();
    if (buyFrom === 'cheapest') fromCounters();
    // Late is better than never.
    for (const supply of supplies) fromNeighbour(supply, remaining + EPSILON);

    if (remaining > EPSILON) {
      shortByCommodity[commodity] = remaining;
    }
  }

  const purchases = {
    allocations,
    insiders: compared.map(({ offerId, ...one }) => ({
      ...one,
      bought: allocations.reduce(
        (sum, bought) =>
          bought.source === 'local-counter' && bought.offerId === offerId
            ? sum + bought.quantity
            : sum,
        0,
      ),
    })),
    localSpendCents,
    importSpendCents,
    totalSpendCents: localSpendCents + importSpendCents,
  };
  if (Object.keys(shortByCommodity).length > 0)
    return {
      ok: false,
      reason: sawPriceOverCap
        ? 'price-above-cap'
        : sawQuotaExhausted
          ? 'port-quota-exhausted'
          : 'supplier-short',
      shortByCommodity,
      ...(observedOverCapPriceCents === undefined
        ? {}
        : { observedUnitPriceCents: observedOverCapPriceCents }),
      available: purchases,
    };
  if (purchases.totalSpendCents > maxTotalCents)
    return {
      ok: false,
      reason: 'budget-exceeded',
      shortByCommodity: Object.fromEntries(
        entries.map(([good, qty]) => [good, roundQuantity(qty)]),
      ),
      requiredCents: purchases.totalSpendCents,
      available: purchases,
    };
  return { ok: true, ...purchases };
}

/** Nobody of the firm stands at the counter: what it bought there is driven to it. */
function sentFor(
  event: WorldEvent,
  w: WorldProjection,
  offerId: string,
  enterpriseId: string,
): WorldEvent {
  const { from } = soldAt(w, offerId);
  const piped = isPiped(w, w.residentCommerce?.offers[offerId]?.commodity ?? '');
  if (event.type !== 'ResidentCommerceCommitted' || from === undefined || piped) return event;
  return {
    ...event,
    payload: {
      ...event.payload,
      stockTransfers: event.payload.stockTransfers.map((one) =>
        one.toKind === 'enterprise' && one.to === enterpriseId
          ? { ...one, drivenFrom: from, buyerId: w.enterprises[enterpriseId]!.ownerAgentId }
          : one,
      ),
    },
  };
}

/**
 * Carries out what a firm planned to buy: each counter is paid as any customer pays it, each
 * import settles at the port. A seller who changed in the meantime is passed over.
 */
export function firmPurchaseEvents(input: {
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly allocations: readonly ProcurementAllocation[];
  readonly port?: OutsidePort | undefined;
  readonly definition?: TownDefinition | undefined;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly at: number;
}): {
  readonly projection: WorldProjection;
  readonly events: readonly WorldEvent[];
  readonly port: OutsidePort | undefined;
} {
  const { enterpriseId, simulationId, at } = input;
  const actorId = input.projection.enterprises[enterpriseId]!.ownerAgentId;
  let projection = input.projection;
  let port = input.port;
  const events: WorldEvent[] = [];
  const emit = (event: WorldEvent) => {
    projection = applyWorldEvent(projection, event);
    events.push(event);
  };
  input.allocations.forEach((one, index) => {
    const id = `${input.requestId}:${index}`;
    const nextSequence = input.nextSequence + events.length;
    if (one.source === 'local-counter') {
      const bought = residentCommerceEvent({
        projection,
        actorId,
        command: {
          type: 'orders.buy-now',
          id,
          offerId: one.offerId,
          offerRevision: projection.residentCommerce!.offers[one.offerId]!.revision,
          quantity: one.quantity,
          asEnterpriseId: enterpriseId,
        },
        requestId: id,
        simulationId,
        nextSequence,
        inTownCounterErrand: true,
      });
      if (bought.accepted)
        bought.events.forEach((event) =>
          emit(sentFor(event, projection, one.offerId, enterpriseId)),
        );
    } else if (one.source === 'neighbour-town') {
      const ordered =
        input.definition === undefined
          ? undefined
          : handleOrderNextDoorCommand({
              command: { id, simulationId, issuedAt: at, actorId, nextSequence },
              projection,
              definition: input.definition,
              counterId: one.counterId,
              quantity: one.quantity,
              asEnterpriseId: enterpriseId,
            });
      if (ordered?.status === 'accepted') ordered.events.forEach(emit);
    } else if (port !== undefined) {
      const { commodity, quantity } = one;
      const landed = handleAgentTradePortCommand({
        command: {
          id,
          simulationId,
          issuedAt: at,
          actorId,
          payload: { commodity, direction: 'import', quantity, asEnterpriseId: enterpriseId },
        },
        projection,
        nextSequence,
        port,
      });
      if (landed.status === 'accepted') {
        emit(landed.event);
        port = landed.port;
      }
    }
  });
  return { projection, events, port };
}
