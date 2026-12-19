/**
 * Circuit A (`enterprise-policy-v1`): unified 6-hour declarative auto-restock & shelf cadence for
 * BOTH private enterprises and state-owned utilities (water/power plants).
 *
 * Every 6 simulated hours `(from, now]` is enumerated strictly boundary-by-boundary (never merged).
 * For each active enterprise with an `operatingPolicy` (or a state-owned utility falling back to
 * `defaultStateOwnedOperatingPolicy`):
 *   1. Clamps regulated retail prices into `[minPrice, maxPrice]` (emitting a deduplicated
 *      `price-band-clamped` alert if adjusted).
 *   2. Calls Line 1's shared `planMarketProcurement` (local active non-insider counters first,
 *      then outside port `outside-port-v3` or legacy AMM `externalTradePolicy`).
 *   3. Commits local purchases via `ResidentCommerceCommitted` (`moneySupplyDelta === 0`) and
 *      outside imports via `PortTradeSettledV3` / `ExternalTradeExecuted` (balanced BoP goods).
 *   4. Auto-opens or refills active counters from enterprise warehouse stock -> escrow via
 *      `ResidentCommerceCommitted`.
 *   5. Emits deduplicated `EnterpriseAutoRestockAlerted` events only when a restock is blocked
 *      (`supplier-short`, `price-above-cap`, `cash-reserve`, `port-quota-exhausted`,
 *      `price-band-clamped`), waking the owner/manager via `interrupts/sources.ts`.
 */
import type { PortDepthUsage } from '@aivilization/economy';
import {
  asCommandId,
  asCommandIdempotencyKey,
  asSimulationId,
  createEventEnvelope,
} from '@aivilization/sim-core';
import {
  applyWorldEvent,
  canonicalAutoCounterOfferId,
  defaultStateOwnedOperatingPolicy,
  enterpriseRestockAlertKey,
  handleAgentImportCommodityCommand,
  handleAgentTradePortCommand,
  planMarketProcurement,
  readEnterpriseRestockAlerts,
  readStateOwnedState,
  residentCommerceEvent,
  type EnterpriseAutoRestockAlertedPayload,
  type EnterpriseAutoRestockAlertReason,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import {
  currentPortDepthUsage,
  outsidePortV3SeedOf,
  outsidePortV3TermsOf,
} from '../outsidePortV3Commands';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';

/** 6 simulated hours between auto-restock checks (4 boundaries per day). */
export const RESTOCK_CADENCE_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** Enumerate every 6-hour boundary strictly inside `(from, now]`, ascending. */
export function enumerateRestockBoundaries(from: number, now: number): readonly number[] {
  if (!(now > from)) return [];
  const first = (Math.floor(from / RESTOCK_CADENCE_INTERVAL_MS) + 1) * RESTOCK_CADENCE_INTERVAL_MS;
  const boundaries: number[] = [];
  for (let at = first; at <= now; at += RESTOCK_CADENCE_INTERVAL_MS) boundaries.push(at);
  return boundaries;
}

const findActiveCounter = (projection: WorldProjection, enterpriseId: string, commodity: string) =>
  Object.values(projection.residentCommerce?.offers ?? {})
    .filter(
      (offer) =>
        offer.active &&
        offer.counter === true &&
        offer.sellerAccount?.kind === 'enterprise' &&
        offer.sellerAccount.id === enterpriseId &&
        offer.commodity === commodity,
    )
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))[0];

const isAlertEmitted = (
  projection: WorldProjection,
  payload: Pick<
    EnterpriseAutoRestockAlertedPayload,
    'dayIndex' | 'enterpriseId' | 'commodity' | 'reason'
  >,
): boolean => {
  const existing = readEnterpriseRestockAlerts(projection);
  return existing[enterpriseRestockAlertKey(payload)] !== undefined;
};

const makeAlertEvent = (input: {
  readonly simulationId: string;
  readonly sequence: number;
  readonly key: string;
  readonly at: number;
  readonly payload: EnterpriseAutoRestockAlertedPayload;
}): WorldEvent =>
  createEventEnvelope({
    id: `restock-alert:${input.key}:${input.sequence}`,
    simulationId: input.simulationId,
    commandId: `restock:${input.key}`,
    type: 'EnterpriseAutoRestockAlerted',
    payload: input.payload,
    occurredAt: input.at,
    sequence: input.sequence,
  }) as unknown as WorldEvent;

export type RunEnterpriseAutoRestockInput = {
  readonly world: WorldProjection;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly boundary: number;
  readonly nextSequence: number;
  readonly portUsage?: PortDepthUsage;
  readonly dayLengthMs?: number;
};

export type RunEnterpriseAutoRestockOutput = {
  readonly world: WorldProjection;
  readonly events: readonly WorldEvent[];
  readonly nextSequence: number;
  readonly portUsage: PortDepthUsage;
};

/**
 * Run one 6-hour auto-restock boundary across all eligible enterprises (private + state-owned).
 * Pure with respect to its inputs: returns the updated working projection, events, and port usage.
 */
export function runEnterpriseAutoRestock(
  input: RunEnterpriseAutoRestockInput,
): RunEnterpriseAutoRestockOutput {
  const { manifest, boundary, requestId } = input;
  const definition = manifest.townDefinition;
  const dayLengthMs = input.dayLengthMs ?? 86_400_000;
  const dayIndex = Math.floor(boundary / dayLengthMs);
  const slotIndex = Math.floor(boundary / RESTOCK_CADENCE_INTERVAL_MS);
  const portTerms = definition?.w1?.port;
  const portSeed = definition === undefined ? manifest.seed : (definition.id ?? manifest.seed);
  const stateOwned = readStateOwnedState(input.world);

  let working = input.world;
  let seq = input.nextSequence;
  let portUsage: PortDepthUsage = { ...(input.portUsage ?? {}) };
  const events: WorldEvent[] = [];

  const emit = (event: WorldEvent) => {
    working = applyWorldEvent(working, event);
    events.push(event);
    seq += 1;
  };

  const emitAlert = (payload: EnterpriseAutoRestockAlertedPayload, key: string) => {
    if (isAlertEmitted(working, payload)) return;
    emit(
      makeAlertEvent({
        simulationId: manifest.simulationId,
        sequence: seq,
        key,
        at: boundary,
        payload,
      }),
    );
  };

  const firms = Object.values(working.enterprises).sort((a, b) =>
    a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
  );

  for (const initialFirm of firms) {
    if (initialFirm.status !== 'active') continue;
    const soRecord = stateOwned?.enterprises[initialFirm.enterpriseId];
    const policy =
      initialFirm.operatingPolicy ??
      (soRecord === undefined
        ? undefined
        : defaultStateOwnedOperatingPolicy({
            record: soRecord,
            actorId: initialFirm.ownerAgentId,
            at: boundary,
          }));
    if (policy === undefined || !policy.autoRestock) continue;

    const skuKeys = Object.keys(policy.skus).sort((a, b) => a.localeCompare(b, 'zh'));
    for (const commodity of skuKeys) {
      const sku = policy.skus[commodity];
      if (sku === undefined) continue;
      const firm = working.enterprises[initialFirm.enterpriseId];
      if (firm === undefined || firm.status !== 'active') continue;

      const counterBefore = findActiveCounter(working, firm.enterpriseId, commodity);
      const shelfBefore = counterBefore?.shelf ?? 0;
      const warehouseBefore = Math.floor(firm.inventory[commodity] ?? 0);
      const targetStock = Math.max(0, Math.floor(sku.targetStock ?? 0));
      const targetShelf = Math.max(0, Math.floor(sku.targetShelf ?? targetStock));

      // Step 1: Clamp retail price for state-owned utilities.
      let effectiveRetailPriceCents =
        sku.retailPriceCents ?? counterBefore?.unitPrice ?? soRecord?.defaultPrice;
      if (
        soRecord !== undefined &&
        soRecord.commodity === commodity &&
        effectiveRetailPriceCents !== undefined
      ) {
        const clamped = Math.min(
          soRecord.maxPrice,
          Math.max(soRecord.minPrice, effectiveRetailPriceCents),
        );
        if (clamped !== effectiveRetailPriceCents) {
          emitAlert(
            {
              enterpriseId: firm.enterpriseId,
              commodity,
              reason: 'price-band-clamped',
              neededQty: 0,
              observedUnitPriceCents: effectiveRetailPriceCents,
              availableCashCents: Math.floor(Math.max(0, firm.balance)),
              cashReserveCents: policy.cashReserveCents,
              dayIndex,
              at: boundary,
            },
            `${slotIndex}:${firm.enterpriseId}:${commodity}:clamped`,
          );
          effectiveRetailPriceCents = clamped;
        }
      }

      // Step 2: Restock total inventory (warehouse + shelf) toward targetStock.
      const totalHave = warehouseBefore + shelfBefore;
      const deficit = Math.max(0, targetStock - totalHave);
      if (deficit > 0) {
        const availableCash = Math.floor(Math.max(0, firm.balance - policy.cashReserveCents));
        if (availableCash <= 0) {
          emitAlert(
            {
              enterpriseId: firm.enterpriseId,
              commodity,
              reason: 'cash-reserve',
              neededQty: deficit,
              availableCashCents: Math.floor(Math.max(0, firm.balance)),
              cashReserveCents: policy.cashReserveCents,
              dayIndex,
              at: boundary,
            },
            `${slotIndex}:${firm.enterpriseId}:${commodity}:cash-reserve`,
          );
        } else {
          const extPolicy =
            working.townSafeguards?.policy.externalTrade ?? definition?.economy.externalTrade;
          const plan = planMarketProcurement({
            projection: working,
            buyerId: firm.enterpriseId,
            buyerKind: 'enterprise',
            actorAgentId: firm.ownerAgentId,
            needs: { [commodity]: deficit },
            preferLocal: policy.preferLocal,
            ...(sku.maxBuyPriceCents === undefined
              ? {}
              : { maxUnitPriceByGood: { [commodity]: sku.maxBuyPriceCents } }),
            maxTotalCents: availableCash,
            ...(portTerms === undefined ? {} : { portTerms, portSeed, portUsage }),
            ...(extPolicy === undefined ? {} : { externalTradePolicy: extPolicy }),
            at: boundary,
          });

          if (!plan.ok) {
            const alertReason: EnterpriseAutoRestockAlertReason =
              plan.reason === 'budget-exceeded' ? 'cash-reserve' : plan.reason;
            emitAlert(
              {
                enterpriseId: firm.enterpriseId,
                commodity,
                reason: alertReason,
                neededQty: plan.shortByCommodity[commodity] ?? deficit,
                ...(plan.observedUnitPriceCents === undefined
                  ? {}
                  : { observedUnitPriceCents: plan.observedUnitPriceCents }),
                ...(sku.maxBuyPriceCents === undefined
                  ? {}
                  : { maxBuyPriceCents: sku.maxBuyPriceCents }),
                availableCashCents: Math.floor(Math.max(0, firm.balance)),
                cashReserveCents: policy.cashReserveCents,
                dayIndex,
                at: boundary,
              },
              `${slotIndex}:${firm.enterpriseId}:${commodity}:${alertReason}`,
            );
          } else {
            for (let idx = 0; idx < plan.allocations.length; idx += 1) {
              const alloc = plan.allocations[idx]!;
              if (alloc.source === 'local-counter') {
                const res = residentCommerceEvent({
                  projection: working,
                  actorId: firm.ownerAgentId,
                  command: {
                    type: 'orders.buy-now',
                    id: `restock:${slotIndex}:${firm.enterpriseId}:${commodity}:local:${idx}`,
                    offerId: alloc.offerId,
                    offerRevision: alloc.offerRevision,
                    quantity: alloc.quantity,
                    asEnterpriseId: firm.enterpriseId,
                  },
                  requestId: `${requestId}:restock:${slotIndex}:${firm.enterpriseId}:${idx}`,
                  simulationId: manifest.simulationId,
                  nextSequence: seq,
                  inTownCounterErrand: true,
                });
                if (res.accepted) {
                  for (const ev of res.events) emit(ev);
                }
              } else if (alloc.mode === 'port-v3' && portTerms !== undefined) {
                const portRes = handleAgentTradePortCommand({
                  command: {
                    id: `restock:${slotIndex}:${firm.enterpriseId}:${commodity}:port:${idx}`,
                    simulationId: manifest.simulationId,
                    issuedAt: boundary,
                    actorId: firm.ownerAgentId,
                    payload: {
                      commodity: alloc.commodity,
                      direction: 'import',
                      quantity: alloc.quantity,
                      asEnterpriseId: firm.enterpriseId,
                    },
                  },
                  projection: working,
                  nextSequence: seq,
                  terms: portTerms,
                  seed: portSeed,
                  usage: portUsage,
                });
                if (portRes.status === 'accepted') {
                  emit(portRes.event);
                  portUsage = portRes.usage;
                }
              } else if (extPolicy !== undefined) {
                const extEvents = handleAgentImportCommodityCommand({
                  command: {
                    id: asCommandId(
                      `restock:${slotIndex}:${firm.enterpriseId}:${commodity}:ext:${idx}`,
                    ),
                    simulationId: asSimulationId(manifest.simulationId),
                    type: 'AgentImportCommodity',
                    idempotencyKey: asCommandIdempotencyKey(
                      `restock:${slotIndex}:${firm.enterpriseId}:${commodity}:ext:${idx}`,
                    ),
                    issuedAt: boundary,
                    source: 'system',
                    actorId: firm.ownerAgentId,
                    payload: {
                      commodityName: alloc.commodity,
                      quantity: alloc.quantity,
                      asEnterpriseId: firm.enterpriseId,
                    },
                  },
                  projection: working,
                  nextSequence: seq,
                  policy: extPolicy,
                });
                for (const ev of extEvents) emit(ev);
              }
            }
          }
        }
      }

      // Step 3: Auto-refill or auto-open active counter shelf (warehouse -> escrow) and sync price.
      const commerce = working.residentCommerce;
      const firmNow = working.enterprises[initialFirm.enterpriseId];
      if (
        commerce?.counter === undefined ||
        firmNow === undefined ||
        firmNow.placeId === undefined ||
        targetShelf <= 0
      ) {
        continue;
      }
      const activeOffer = findActiveCounter(working, firmNow.enterpriseId, commodity);
      const warehouseNow = Math.floor(firmNow.inventory[commodity] ?? 0);
      if (activeOffer !== undefined) {
        const currentShelf = activeOffer.shelf ?? 0;
        const nextPrice = effectiveRetailPriceCents ?? activeOffer.unitPrice;
        const addShelf = Math.min(
          warehouseNow,
          Math.max(0, targetShelf - currentShelf),
          Math.max(0, commerce.counter.maxShelf - currentShelf),
        );
        if (addShelf > 0 || nextPrice !== activeOffer.unitPrice) {
          const nextShelf = currentShelf + addShelf;
          emit(
            createEventEnvelope({
              id: `restock-shelf:${slotIndex}:${firmNow.enterpriseId}:${commodity}:${seq}`,
              simulationId: manifest.simulationId,
              commandId: `restock-shelf:${slotIndex}:${firmNow.enterpriseId}:${commodity}`,
              type: 'ResidentCommerceCommitted',
              occurredAt: boundary,
              sequence: seq,
              payload: {
                policyVersion: 'resident-commerce-v1' as const,
                events: [
                  {
                    type: 'OfferChanged' as const,
                    offer: {
                      ...activeOffer,
                      unitPrice: nextPrice,
                      shelf: nextShelf,
                      maxQuantity: Math.max(activeOffer.maxQuantity, nextShelf),
                      revision:
                        nextPrice !== activeOffer.unitPrice
                          ? activeOffer.revision + 1
                          : activeOffer.revision,
                    },
                  },
                ],
                transactions: [],
                stockTransfers:
                  addShelf > 0
                    ? [
                        {
                          commodity,
                          from: firmNow.enterpriseId,
                          fromKind: 'enterprise' as const,
                          to: 'escrow',
                          quantity: addShelf,
                        },
                      ]
                    : [],
              },
            }),
          );
        }
      } else if (warehouseNow > 0 && effectiveRetailPriceCents !== undefined) {
        const openShelf = Math.min(warehouseNow, targetShelf, commerce.counter.maxShelf);
        if (openShelf > 0) {
          const baseId = canonicalAutoCounterOfferId(firmNow.enterpriseId, commodity);
          const offerId =
            working.residentCommerce?.offers[baseId] === undefined
              ? baseId
              : canonicalAutoCounterOfferId(firmNow.enterpriseId, commodity, slotIndex);
          emit(
            createEventEnvelope({
              id: `restock-open:${slotIndex}:${firmNow.enterpriseId}:${commodity}:${seq}`,
              simulationId: manifest.simulationId,
              commandId: `restock-open:${slotIndex}:${firmNow.enterpriseId}:${commodity}`,
              type: 'ResidentCommerceCommitted',
              occurredAt: boundary,
              sequence: seq,
              payload: {
                policyVersion: 'resident-commerce-v1' as const,
                events: [
                  {
                    type: 'OfferChanged' as const,
                    offer: {
                      id: offerId,
                      sellerId: firmNow.ownerAgentId,
                      sellerAccount: { kind: 'enterprise' as const, id: firmNow.enterpriseId },
                      kind: 'goods' as const,
                      commodity,
                      description: `${firmNow.name}现货 ${commodity}`,
                      unitPrice: effectiveRetailPriceCents,
                      maxQuantity: Math.max(openShelf, targetShelf * 4),
                      placeId: firmNow.placeId,
                      deliveryMode: 'in-person' as const,
                      confirmationTimeoutMs: 86_400_000,
                      counter: true as const,
                      shelf: openShelf,
                      revision: 1,
                      active: true,
                      at: boundary,
                    },
                  },
                ],
                transactions: [],
                stockTransfers: [
                  {
                    commodity,
                    from: firmNow.enterpriseId,
                    fromKind: 'enterprise' as const,
                    to: 'escrow',
                    quantity: openShelf,
                  },
                ],
              },
            }),
          );
        }
      }
    }
  }

  return { world: working, events, nextSequence: seq, portUsage };
}

/**
 * Runtime cadence entry: advances every 6-hour boundary in `(from, now]`.
 * Zero-cost no-op when no enterprise has `operatingPolicy` and no `stateOwned` utility exists.
 */
export function advanceEnterpriseRestockCadences(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly from: number;
  readonly now: number;
}): OpenSocietyEffects | undefined {
  const hasStateOwned = readStateOwnedState(input.state.world) !== undefined;
  const hasOperatingPolicy = Object.values(input.state.world.enterprises).some(
    (firm) => firm.operatingPolicy !== undefined,
  );
  if (!hasStateOwned && !hasOperatingPolicy) return undefined;

  const boundaries = enumerateRestockBoundaries(input.from, input.now);
  if (boundaries.length === 0) return undefined;

  const portTerms = outsidePortV3TermsOf(input.manifest);
  void portTerms;
  void outsidePortV3SeedOf;

  let working = input.state.world;
  let seq = input.state.worldSequence + 1;
  let portUsage: PortDepthUsage = currentPortDepthUsage(input.state);
  const allEvents: WorldEvent[] = [];

  for (const boundary of boundaries) {
    const out = runEnterpriseAutoRestock({
      world: working,
      manifest: input.manifest,
      requestId: input.requestId,
      boundary,
      nextSequence: seq,
      portUsage,
    });
    working = out.world;
    seq = out.nextSequence;
    portUsage = out.portUsage;
    for (const ev of out.events) allEvents.push(ev);
  }

  return allEvents.length === 0 ? undefined : { worldEvents: allEvents };
}
