/**
 * How a firm buys goods (`procurement-v1`): one plan over the town's counters, what the neighbour
 * towns offer and the outside port, each at what a unit costs delivered, and one way to carry it out. A shop's restocking, a building site and the town's own works
 * read the same planner, so nobody scans counters or quotes the port a second way.
 * Pure, deterministic, zero clock/random/I/O; non-operational and insider counters are left out.
 */
import {
  decidePortTrade,
  getSpotPrice,
  portGoodOf,
  portQuote,
  quoteExternalTrade,
  roundCents,
  withPortTrade,
  type ExternalTradePolicy,
  type OutsidePort,
} from '@aivilization/economy';
import { enterpriseInsider, isEnterpriseOperational, type BuyFrom } from '@aivilization/enterprise';
import { asCommandId, asCommandIdempotencyKey, asSimulationId } from '@aivilization/sim-core';
import type { Offer } from '@aivilization/commerce';
import type { WorldEvent } from './events';
import { handleAgentImportCommodityCommand } from './handlers/externalTrade';
import { interTownFreightTimes, interTownRouteTo } from './handlers/federation';
import {
  handleInterTownV2BuyCommand,
  interTownV2BoardView,
  readInterTownTradeState,
  type InterTownV2BoardEntry,
} from './handlers/interTownTrade';
import { handleAgentTradePortCommand } from './handlers/outsidePort';
import { applyWorldEvent, type WorldProjection } from './projection';
import { resolveMarketPool } from './regionalMarkets';
import { residentCommerceEvent } from './residentCommerce';
import type { TownDefinition } from './townDefinition';
import { townExternalTradeAnchors } from './townSafeguards';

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
      readonly offerId: string;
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
      readonly mode: 'port-v3' | 'external-v1v2';
    };

type Purchases = {
  readonly allocations: readonly ProcurementAllocation[];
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
  /** Total cash budget cap across all planned allocations (cents). */
  readonly maxTotalCents: number;
  readonly port?: OutsidePort;
  /** The AMM external trade of a town without a port. */
  readonly externalTradePolicy?: ExternalTradePolicy;
  readonly at: number;
  /**
   * What the buyer has of each good and uses in an hour. Goods from a neighbour town come by lorry,
   * so only a buyer who says how long theirs lasts buys there: what they run out of before it is
   * here they buy where it is at hand.
   */
  readonly stock?: Readonly<Record<string, { readonly has: number; readonly perHour: number }>>;
  readonly definition?: TownDefinition | undefined;
};

type NeighbourSupply = {
  readonly entry: InterTownV2BoardEntry;
  readonly left: number;
  readonly unitCents: number;
  readonly arrivesAt: number;
};

/** What the neighbour towns offer of a good, cheapest landed first. */
function neighbourSupplies(
  { projection, definition, at }: PlanMarketProcurementInput,
  commodity: string,
): NeighbourSupply[] {
  const trade = readInterTownTradeState(projection);
  if (trade === undefined || definition === undefined) return [];
  return interTownV2BoardView({
    projection,
    definition,
    townId: trade.townId,
    limit: Number.POSITIVE_INFINITY,
  })
    .flatMap((entry) => {
      const route = interTownRouteTo(trade.federation, entry.offer.sellerTown);
      if (entry.offer.commodity !== commodity || !entry.quote || !route) return [];
      const { totalCents, quantity, dailyCapacityKg, unitWeightKg } = entry.quote;
      return [
        {
          entry,
          left: Math.floor(Math.min(entry.left, dailyCapacityKg / unitWeightKg) + EPSILON),
          unitCents: Math.ceil(totalCents / quantity),
          arrivesAt: interTownFreightTimes(trade.federation, route, at + route.messageLatencyMs)
            .arrivesAt,
        },
      ];
    })
    .sort(
      (a, b) =>
        a.unitCents - b.unitCents ||
        a.arrivesAt - b.arrivesAt ||
        (a.entry.offer.offerId < b.entry.offer.offerId ? -1 : 1),
    );
}

function isEligibleCounter(
  offer: Offer,
  commodity: string,
  projection: WorldProjection,
  buyerId: string,
  buyerKind: 'agent' | 'enterprise',
  actorAgentId: string | undefined,
  memberCollectives: readonly string[],
): boolean {
  if (!offer.active || offer.counter !== true || offer.kind !== 'goods') return false;
  if (offer.commodity !== commodity) return false;
  if ((offer.shelf ?? 0) < 1) return false;
  if (offer.placeId === undefined) return false;
  const actingAgentId = actorAgentId ?? (buyerKind === 'agent' ? buyerId : undefined);
  if (actingAgentId !== undefined && offer.sellerId === actingAgentId) return false;
  if (offer.sellerAccount?.kind === 'enterprise') {
    const sellerEnterpriseId = offer.sellerAccount.id;
    if (buyerKind === 'enterprise' && sellerEnterpriseId === buyerId) return false;
    const sellerEnterprise = projection.enterprises[sellerEnterpriseId];
    if (sellerEnterprise === undefined || !isEnterpriseOperational(sellerEnterprise)) return false;
    if (
      actingAgentId !== undefined &&
      enterpriseInsider(sellerEnterprise, actingAgentId, memberCollectives)
    )
      return false;
  } else if (buyerKind === 'agent' && offer.sellerId === buyerId) {
    return false;
  }
  return true;
}

function portEffectiveUnitPriceCents(totalCents: number, quantity: number): number {
  return Math.ceil(totalCents / Math.max(quantity, EPSILON));
}

function roundQuantity(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function canPortTrade(
  projection: WorldProjection,
  commodity: string,
  port: OutsidePort | undefined,
  externalTradePolicy: ExternalTradePolicy | undefined,
): boolean {
  if (port !== undefined) return portGoodOf(port.terms, commodity) !== undefined;
  const policy = projection.townSafeguards?.policy.externalTrade ?? externalTradePolicy;
  if (policy === undefined) return false;
  return resolveMarketPool(projection, { regionId: undefined, commodity }) !== undefined;
}

/**
 * Pure planner: satisfies `needs` from active non-insider local counters (`unitPrice ASC`,
 * `offerId ASC`), the neighbour towns' offers and the outside port (`outside-port-v3` or legacy AMM
 * external trade), in the order the buyer chose (`buyFrom`). `ok: false` if any commodity cannot be fully covered within
 * caps, port quota and `maxTotalCents`; what can be had is in `available`.
 */
export function planMarketProcurement(input: PlanMarketProcurementInput): ProcurementPlanResult {
  const {
    projection,
    buyerId,
    buyerKind,
    actorAgentId,
    memberCollectives = [],
    buyFrom,
    maxUnitPriceByGood,
    maxTotalCents,
    externalTradePolicy,
    at,
  } = input;
  const entries = Object.entries(input.needs)
    .filter(([, qty]) => Number.isFinite(qty) && qty > EPSILON)
    .sort(([left], [right]) => left.localeCompare(right, 'en'));

  if (!Number.isFinite(maxTotalCents) || maxTotalCents < 0) {
    return {
      ok: false,
      available: {
        allocations: [],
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
  const extBalances: Record<string, number> = {
    ...(projection.externalTrade?.balancesByCommodity ?? {}),
  };
  const allocations: ProcurementAllocation[] = [];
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
    const portAvailable = canPortTrade(projection, commodity, port, externalTradePolicy);
    const portCanTakeFraction = (() => {
      if (!portAvailable) return false;
      if (port === undefined) return true;
      const tail = roundQuantity(remaining - Math.floor(remaining + EPSILON));
      return (
        (portQuote(port, commodity, 'import', at)?.remaining ?? 0) >=
        (tail > EPSILON ? tail : remaining) - EPSILON
      );
    })();

    const fromCounters = (dearestCents = Number.POSITIVE_INFINITY) => {
      const counters = Object.values(projection.residentCommerce?.offers ?? {})
        .filter((offer) =>
          isEligibleCounter(
            offer,
            commodity,
            projection,
            buyerId,
            buyerKind,
            actorAgentId,
            memberCollectives,
          ),
        )
        .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'));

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
        const shelfInt = Math.floor((offer.shelf ?? 0) - taken + EPSILON);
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
                  mode: 'port-v3',
                });
                importSpendCents += totalCents;
                port = { ...port, book: withPortTrade(port.book, trade) };
                remaining = roundQuantity(remaining - take);
              }
            }
          }
        }
      } else {
        const policy = projection.townSafeguards?.policy.externalTrade ?? externalTradePolicy;
        const pool =
          policy === undefined
            ? undefined
            : resolveMarketPool(projection, { regionId: undefined, commodity });
        if (policy !== undefined && pool !== undefined) {
          const spotPrice = getSpotPrice(pool);
          const outside = projection.outsideTrader?.policy;
          const anchors =
            policy.referenceAnchor !== undefined
              ? townExternalTradeAnchors(projection, commodity, at)
              : {};
          const balanceBefore = extBalances[commodity] ?? 0;
          const quote = quoteExternalTrade({
            direction: 'import',
            policy,
            spotPrice,
            quantity: remaining,
            netExportBalance: balanceBefore,
            ...(outside === undefined ? {} : { spreadRatio: outside.halfSpread }),
            ...anchors,
          });
          const totalCents = roundCents(quote.total);
          const unitPriceCents = portEffectiveUnitPriceCents(totalCents, remaining);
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
              quantity: remaining,
              unitPriceCents,
              totalCents,
              mode: 'external-v1v2',
            });
            importSpendCents += totalCents;
            extBalances[commodity] = balanceBefore - remaining;
            remaining = 0;
          }
        }
      }
    };

    const stock = input.stock?.[commodity];
    const supplies =
      stock === undefined || buyFrom === 'port-only' ? [] : neighbourSupplies(input, commodity);
    const ordered = new Map<string, number>();
    const fromNeighbour = (supply: NeighbourSupply, most: number) => {
      const { offer, quote } = supply.entry;
      const take = Math.min(supply.left - (ordered.get(offer.offerId) ?? 0), Math.floor(most));
      if (take < 1 || quote === undefined) return;
      if (maxUnitPrice !== undefined && supply.unitCents > maxUnitPrice) {
        sawPriceOverCap = true;
        observedOverCapPriceCents = Math.min(
          observedOverCapPriceCents ?? supply.unitCents,
          supply.unitCents,
        );
        return;
      }
      const totalCents =
        Math.round(offer.unitPriceCents * take) +
        roundCents(quote.unitWeightKg * take * quote.distanceKm * quote.freightPerKgKm);
      allocations.push({
        source: 'neighbour-town',
        offerId: offer.offerId,
        commodity,
        quantity: take,
        unitPriceCents: supply.unitCents,
        totalCents,
        arrivesAt: supply.arrivesAt,
      });
      importSpendCents += totalCents;
      ordered.set(offer.offerId, (ordered.get(offer.offerId) ?? 0) + take);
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

/**
 * Carries out what a firm planned to buy: each counter is paid as any customer pays it, each
 * import settles at the port. A seller who changed in the meantime is passed over.
 */
export function firmPurchaseEvents(input: {
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly allocations: readonly ProcurementAllocation[];
  readonly port?: OutsidePort | undefined;
  readonly externalTradePolicy?: ExternalTradePolicy;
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
      if (bought.accepted) bought.events.forEach(emit);
    } else if (one.source === 'neighbour-town') {
      const ordered =
        input.definition === undefined
          ? undefined
          : handleInterTownV2BuyCommand({
              command: { id, simulationId, issuedAt: at, actorId, nextSequence },
              projection,
              definition: input.definition,
              offerId: one.offerId,
              quantity: one.quantity,
              asEnterpriseId: enterpriseId,
            });
      if (ordered?.status === 'accepted') ordered.events.forEach(emit);
    } else if (one.mode === 'port-v3' && port !== undefined) {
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
    } else if (input.externalTradePolicy !== undefined)
      handleAgentImportCommodityCommand({
        command: {
          id: asCommandId(id),
          simulationId: asSimulationId(simulationId),
          type: 'AgentImportCommodity',
          idempotencyKey: asCommandIdempotencyKey(id),
          issuedAt: at,
          source: 'system',
          actorId,
          payload: {
            commodityName: one.commodity,
            quantity: one.quantity,
            asEnterpriseId: enterpriseId,
          },
        },
        projection,
        nextSequence,
        policy: input.externalTradePolicy,
      }).forEach(emit);
  });
  return { projection, events, port };
}
