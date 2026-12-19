/**
 * Shared pure market procurement planner (`procurement-v1`).
 *
 * Used by both Circuit A (declarative enterprise auto-restock) and Circuit B (Victoria-3 turnkey
 * construction) so local-counter scanning and outside-port fallback never duplicate logic.
 * Pure, deterministic, zero clock/random/I/O: local counters are sorted by
 * `(unitPrice ASC, offerId ASC)` and non-operational or insider counters are excluded.
 */
import {
  addPortDepthUsage,
  decidePortTrade,
  getSpotPrice,
  isExternalTradePolicyV2,
  portDayOf,
  portDepthRemaining,
  portGoodOf,
  portReferencePriceAt,
  quoteExternalTrade,
  roundCents,
  type ExternalTradePolicy,
  type ExternalTradePolicyV2,
  type OutsidePortV3Terms,
  type PortDepthUsage,
} from '@aivilization/economy';
import { enterpriseInsider, isEnterpriseOperational } from '@aivilization/enterprise';
import type { Offer } from '@aivilization/commerce';
import type { WorldProjection } from './projection';
import { resolveMarketPool } from './regionalMarkets';
import { townExternalTradeAnchors } from './townSafeguards';

const EPSILON = 1e-9;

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
      readonly source: 'outside-port';
      readonly commodity: string;
      readonly quantity: number;
      readonly unitPriceCents: number;
      readonly totalCents: number;
      readonly mode: 'port-v3' | 'external-v1v2';
    };

export type ProcurementPlanResult =
  | {
      readonly ok: true;
      readonly allocations: readonly ProcurementAllocation[];
      readonly localSpendCents: number;
      readonly importSpendCents: number;
      readonly totalSpendCents: number;
      readonly nextPortUsage: PortDepthUsage;
    }
  | {
      readonly ok: false;
      readonly reason:
        | 'supplier-short'
        | 'price-above-cap'
        | 'port-quota-exhausted'
        | 'budget-exceeded';
      readonly shortByCommodity: Readonly<Record<string, number>>;
      readonly observedUnitPriceCents?: number;
      readonly requiredCents?: number;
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
  /** When true, scans local active non-insider counters before falling back to outside port. */
  readonly preferLocal: boolean;
  /** Optional per-commodity unit price ceiling (cents). */
  readonly maxUnitPriceByGood?: Readonly<Record<string, number>>;
  /** Total cash budget cap across all planned allocations (cents). */
  readonly maxTotalCents: number;
  readonly portTerms?: OutsidePortV3Terms;
  readonly portSeed?: string;
  readonly portUsage?: PortDepthUsage;
  /** Optional legacy AMM external trade policy fallback when `portTerms` is absent. */
  readonly externalTradePolicy?: ExternalTradePolicy | ExternalTradePolicyV2;
  readonly at: number;
};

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
  portTerms: OutsidePortV3Terms | undefined,
  externalTradePolicy: ExternalTradePolicy | ExternalTradePolicyV2 | undefined,
): boolean {
  if (portTerms !== undefined) return portGoodOf(portTerms, commodity) !== undefined;
  const policy = projection.townSafeguards?.policy.externalTrade ?? externalTradePolicy;
  if (policy === undefined) return false;
  return resolveMarketPool(projection, { regionId: undefined, commodity }) !== undefined;
}

/**
 * Pure planner: satisfies `needs` using active non-insider local counters (`unitPrice ASC`,
 * `offerId ASC`) first when `preferLocal` is true, then fills any remainder from the outside port
 * (`outside-port-v3` or legacy AMM external trade). Atomic: returns `ok: false` if any commodity
 * cannot be fully covered within caps, port quota, and `maxTotalCents`.
 */
export function planMarketProcurement(input: PlanMarketProcurementInput): ProcurementPlanResult {
  const {
    projection,
    buyerId,
    buyerKind,
    actorAgentId,
    memberCollectives = [],
    preferLocal,
    maxUnitPriceByGood,
    maxTotalCents,
    portTerms,
    portSeed = '',
    externalTradePolicy,
    at,
  } = input;
  const entries = Object.entries(input.needs)
    .filter(([, qty]) => Number.isFinite(qty) && qty > EPSILON)
    .sort(([left], [right]) => left.localeCompare(right, 'en'));

  if (!Number.isFinite(maxTotalCents) || maxTotalCents < 0) {
    return {
      ok: false,
      reason: 'budget-exceeded',
      shortByCommodity: Object.fromEntries(
        entries.map(([good, qty]) => [good, roundQuantity(qty)]),
      ),
      requiredCents: 0,
    };
  }

  let workingUsage: PortDepthUsage = { ...(input.portUsage ?? {}) };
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

  for (const [commodity, requestedQty] of entries) {
    let remaining = roundQuantity(requestedQty);
    const maxUnitPrice = maxUnitPriceByGood?.[commodity];
    const portAvailable = canPortTrade(projection, commodity, portTerms, externalTradePolicy);
    const portCanTakeFraction = (() => {
      if (!portAvailable) return false;
      if (portTerms === undefined) return true;
      const good = portGoodOf(portTerms, commodity);
      if (good === undefined) return false;
      const tail = roundQuantity(remaining - Math.floor(remaining + EPSILON));
      return (
        portDepthRemaining(good, 'import', workingUsage) >=
        (tail > EPSILON ? tail : remaining) - EPSILON
      );
    })();

    if (preferLocal && remaining > EPSILON) {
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
        if (maxUnitPrice !== undefined && unitPriceCents > maxUnitPrice) {
          sawPriceOverCap = true;
          observedOverCapPriceCents =
            observedOverCapPriceCents === undefined
              ? unitPriceCents
              : Math.min(observedOverCapPriceCents, unitPriceCents);
          continue;
        }
        const shelfInt = Math.floor((offer.shelf ?? 0) + EPSILON);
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
    }

    if (remaining > EPSILON) {
      if (portTerms !== undefined) {
        const good = portGoodOf(portTerms, commodity);
        if (good !== undefined) {
          const day = portDayOf(at);
          const referencePrice = portReferencePriceAt(good, portSeed, day);
          const quotaLeft = portDepthRemaining(good, 'import', workingUsage);
          if (quotaLeft <= EPSILON) {
            sawQuotaExhausted = true;
          } else {
            const decision = decidePortTrade({
              terms: portTerms,
              commodity,
              direction: 'import',
              quantity: remaining,
              referencePrice,
              usage: workingUsage,
              at,
            });
            if (decision.accepted) {
              const totalCents = roundCents(decision.quote.total);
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
                  mode: 'port-v3',
                });
                importSpendCents += totalCents;
                workingUsage = addPortDepthUsage(workingUsage, commodity, 'import', remaining);
                remaining = 0;
              }
            } else if (
              decision.reason === 'depth-exceeded' ||
              decision.remaining < remaining - EPSILON
            ) {
              sawQuotaExhausted = true;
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
          const anchors = isExternalTradePolicyV2(policy)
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
    }

    if (remaining > EPSILON) {
      shortByCommodity[commodity] = remaining;
    }
  }

  if (Object.keys(shortByCommodity).length > 0) {
    const reason: Extract<ProcurementPlanResult, { ok: false }>['reason'] = sawPriceOverCap
      ? 'price-above-cap'
      : sawQuotaExhausted
        ? 'port-quota-exhausted'
        : 'supplier-short';
    return {
      ok: false,
      reason,
      shortByCommodity,
      ...(observedOverCapPriceCents === undefined
        ? {}
        : { observedUnitPriceCents: observedOverCapPriceCents }),
    };
  }

  const totalSpendCents = localSpendCents + importSpendCents;
  if (totalSpendCents > maxTotalCents) {
    return {
      ok: false,
      reason: 'budget-exceeded',
      shortByCommodity: Object.fromEntries(
        entries.map(([good, qty]) => [good, roundQuantity(qty)]),
      ),
      requiredCents: totalSpendCents,
    };
  }

  return {
    ok: true,
    allocations,
    localSpendCents,
    importSpendCents,
    totalSpendCents,
    nextPortUsage: workingUsage,
  };
}
