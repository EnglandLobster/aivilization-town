/**
 * Circuit A (`enterprise-policy-v1`): unified 6-hour declarative auto-restock & shelf cadence for
 * BOTH private enterprises and state-owned utilities (water/power plants).
 *
 * Every 6 simulated hours `(from, now]` is enumerated strictly boundary-by-boundary (never merged).
 * For each active enterprise with an `operatingPolicy` (or a state-owned utility falling back to
 * `defaultStateOwnedOperatingPolicy`):
 *   1. Clamps regulated retail prices into `[minPrice, maxPrice]` (emitting a deduplicated
 *      `price-band-clamped` alert if adjusted).
 *   2. Calls the shared `planMarketProcurement` (the town's counters, the neighbour towns' offers and
 *      the outside port, by what a unit costs delivered); what is on the lorry counts as kept.
 *   3. Commits local purchases via `ResidentCommerceCommitted` (`moneySupplyDelta === 0`) and
 *      outside imports via `PortTradeSettled`; what was bought is on the way until a lorry brings it.
 *   4. Auto-opens or refills active counters from enterprise warehouse stock -> escrow via
 *      `ResidentCommerceCommitted`.
 *   5. Emits deduplicated `EnterpriseAutoRestockAlerted` events only when a restock is blocked
 *      (`supplier-short`, `price-above-cap`, `no-margin`, `cash-reserve`, `port-quota-exhausted`,
 *      `price-band-clamped`), waking the owner/manager via `interrupts/sources.ts`.
 */
import { nextOfferWithRevision } from '@aivilization/commerce';
import type { OutsidePort } from '@aivilization/economy';
import { heldBySeveral } from '@aivilization/enterprise';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  canonicalAutoCounterOfferId,
  comingTo,
  constructionSites,
  defaultStateOwnedOperatingPolicy,
  enterpriseRestockAlertKey,
  firmPurchaseEvents,
  planMarketProcurement,
  readEnterpriseRestockAlerts,
  readStateOwnedState,
  resolveEnterpriseTradingPlaceId,
  stateOwnedUnitPrice,
  type EnterpriseAutoRestockAlertedPayload,
  type EnterpriseAutoRestockAlertReason,
  type WorldEvent,
  type WorldProjection,
  makesInItsTrade,
  spokenFor,
} from '@aivilization/world';
import { outsidePortOf } from '../outside';
import { supplySite } from '../property/siteSupply';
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
  readonly port?: OutsidePort | undefined;
  readonly dayLengthMs?: number;
};

export type RunEnterpriseAutoRestockOutput = {
  readonly world: WorldProjection;
  readonly events: readonly WorldEvent[];
  readonly nextSequence: number;
  readonly port: OutsidePort | undefined;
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
  const stateOwned = readStateOwnedState(input.world);

  let working = input.world;
  let seq = input.nextSequence;
  let port = input.port;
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
      // The number a maker works up to (`keptStock.ts`): who gave none keeps what the counter holds.
      // What a private firm's own trade makes is made up to it, never bought.
      const targetStock =
        soRecord === undefined && makesInItsTrade(working, firm, commodity)
          ? 0
          : Math.max(0, Math.floor(sku.targetStock ?? sku.targetShelf ?? 0));
      // Who gave no number for the counter leaves it as it is.
      const spoken = counterBefore === undefined ? 0 : spokenFor(working, counterBefore.id);
      const targetShelf = Math.max(
        0,
        Math.floor(sku.targetShelf ?? sku.targetStock ?? shelfBefore - spoken),
      );

      // Step 1: What it asks. A good nobody set a price for is kept, not sold; what a state-owned
      // utility supplies goes at the station's one price, within the town's band.
      const asked = sku.retailPriceCents ?? counterBefore?.unitPrice;
      const effectiveRetailPriceCents =
        soRecord?.commodity === commodity ? stateOwnedUnitPrice(working, soRecord) : asked;
      if (asked !== undefined && asked !== effectiveRetailPriceCents) {
        emitAlert(
          {
            enterpriseId: firm.enterpriseId,
            commodity,
            reason: 'price-band-clamped',
            neededQty: 0,
            observedUnitPriceCents: asked,
            availableCashCents: Math.floor(Math.max(0, firm.balance)),
            cashReserveCents: policy.cashReserveCents,
            dayIndex,
            at: boundary,
          },
          `${slotIndex}:${firm.enterpriseId}:${commodity}:clamped`,
        );
      }

      // Step 2: Restock total inventory (warehouse + shelf) toward targetStock.
      const totalHave =
        warehouseBefore + shelfBefore + (comingTo(working, firm.enterpriseId)[commodity] ?? 0);
      const deficit = Math.max(0, targetStock - totalHave);
      if (deficit > 0) {
        const availableCash = Math.min(
          Math.floor(Math.max(0, firm.balance - policy.cashReserveCents)),
          heldBySeveral(firm) ? (firm.soloLimit ?? Infinity) : Infinity,
        );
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
          // Bought to be sold again, a good costs less than the shop asks for it, freight and all:
          // two shops with one price would else buy the same goods from each other for ever.
          const forResale =
            soRecord === undefined &&
            sku.maxBuyPriceCents === undefined &&
            targetShelf > 0 &&
            effectiveRetailPriceCents !== undefined;
          const maxBuyPriceCents = forResale
            ? Math.max(0, effectiveRetailPriceCents - 1)
            : sku.maxBuyPriceCents;
          const plan = planMarketProcurement({
            projection: working,
            buyerId: firm.enterpriseId,
            buyerKind: 'enterprise',
            actorAgentId: firm.ownerAgentId,
            needs: { [commodity]: deficit },
            buyFrom: policy.buyFrom,
            ...(maxBuyPriceCents === undefined
              ? {}
              : { maxUnitPriceByGood: { [commodity]: maxBuyPriceCents } }),
            maxTotalCents: availableCash,
            ...(port === undefined ? {} : { port }),
            at: boundary,
            // Filled up at the last look, it is short of what went since.
            stock: {
              [commodity]: {
                has: totalHave,
                perHour: (deficit * 3_600_000) / RESTOCK_CADENCE_INTERVAL_MS,
              },
            },
            definition,
          });

          if (!plan.ok) {
            const alertReason: EnterpriseAutoRestockAlertReason =
              plan.reason === 'budget-exceeded'
                ? 'cash-reserve'
                : forResale && plan.reason === 'price-above-cap'
                  ? 'no-margin'
                  : plan.reason;
            emitAlert(
              {
                enterpriseId: firm.enterpriseId,
                commodity,
                reason: alertReason,
                neededQty: plan.shortByCommodity[commodity] ?? deficit,
                ...(plan.observedUnitPriceCents === undefined
                  ? {}
                  : { observedUnitPriceCents: plan.observedUnitPriceCents }),
                ...(maxBuyPriceCents === undefined ? {} : { maxBuyPriceCents }),
                availableCashCents: Math.floor(Math.max(0, firm.balance)),
                cashReserveCents: policy.cashReserveCents,
                dayIndex,
                at: boundary,
              },
              `${slotIndex}:${firm.enterpriseId}:${commodity}:${alertReason}`,
            );
          } else {
            const bought = firmPurchaseEvents({
              projection: working,
              enterpriseId: firm.enterpriseId,
              allocations: plan.allocations,
              port,
              definition,
              simulationId: manifest.simulationId,
              requestId: `${requestId}:restock:${slotIndex}:${firm.enterpriseId}:${commodity}`,
              nextSequence: seq,
              at: boundary,
            });
            for (const event of bought.events) emit(event);
            port = bought.port;
          }
        }
      }

      // Step 3: Auto-refill or auto-open active counter shelf (warehouse -> escrow) and sync price.
      const synced = syncEnterpriseSkuCounterShelf({
        world: working,
        simulationId: manifest.simulationId,
        enterpriseId: initialFirm.enterpriseId,
        commodity,
        targetShelf,
        ...(effectiveRetailPriceCents === undefined
          ? {}
          : { retailPriceCents: effectiveRetailPriceCents }),
        at: boundary,
        nextSequence: seq,
        commandTag: `restock-shelf:${slotIndex}`,
        openTag: `restock-open:${slotIndex}`,
        openSuffix: slotIndex,
      });
      for (const ev of synced.events) emit(ev);
    }
  }

  // Building sites: what the work still needs is what its firm is short of.
  for (const site of constructionSites(working)) {
    const supplied = supplySite({
      world: working,
      manifest,
      site,
      port,
      requestId: `${requestId}:site:${slotIndex}:${site.processId}`,
      nextSequence: seq,
      at: boundary,
    });
    for (const event of supplied.events) emit(event);
    port = supplied.port;
  }

  return { world: working, events, nextSequence: seq, port };
}

export type SyncEnterpriseSkuShelfResult = {
  readonly events: readonly WorldEvent[];
  readonly shelvedQty: number;
  readonly offerId?: string;
};

/**
 * Move existing warehouse stock onto the enterprise's `auto-counter` shelf (and optionally sync
 * the active counter's retail price). Performs NO external procurement and NO money movement, so it
 * can be called both on the 6-hour restock cadence and immediately inside `business(set_policy)`.
 */
export function syncEnterpriseSkuCounterShelf(input: {
  readonly world: WorldProjection;
  readonly simulationId: string;
  readonly enterpriseId: string;
  readonly commodity: string;
  readonly targetShelf: number;
  readonly retailPriceCents?: number;
  readonly at: number;
  readonly nextSequence: number;
  readonly commandTag: string;
  readonly openTag: string;
  readonly openSuffix: number;
}): SyncEnterpriseSkuShelfResult {
  const {
    world,
    simulationId,
    enterpriseId,
    commodity,
    targetShelf,
    retailPriceCents,
    at,
    nextSequence,
    commandTag,
    openTag,
    openSuffix,
  } = input;
  const commerce = world.residentCommerce;
  const firmNow = world.enterprises[enterpriseId];
  const tradingPlaceId =
    firmNow === undefined ? undefined : resolveEnterpriseTradingPlaceId(world, firmNow);
  if (
    commerce?.counter === undefined ||
    firmNow === undefined ||
    firmNow.status !== 'active' ||
    tradingPlaceId === undefined
  )
    return { events: [], shelvedQty: 0 };
  const activeOffer = findActiveCounter(world, firmNow.enterpriseId, commodity);
  const warehouseNow = Math.floor(firmNow.inventory[commodity] ?? 0);
  if (activeOffer !== undefined) {
    const currentShelf = activeOffer.shelf ?? 0;
    const nextPrice = retailPriceCents ?? activeOffer.unitPrice;
    // The owner's number is for whoever comes by; what is paid for and waits there is beside it.
    const wanted = targetShelf + spokenFor(world, activeOffer.id);
    // What stands there above that goes back to the warehouse.
    const addShelf =
      wanted < currentShelf
        ? wanted - currentShelf
        : Math.min(
            warehouseNow,
            wanted - currentShelf,
            Math.max(0, commerce.counter.maxShelf - currentShelf),
          );
    if (addShelf === 0 && nextPrice === activeOffer.unitPrice) {
      return { events: [], shelvedQty: 0, offerId: activeOffer.id };
    }
    const nextShelf = currentShelf + addShelf;
    const ev = createEventEnvelope({
      id: `${commandTag}:${firmNow.enterpriseId}:${commodity}:${nextSequence}`,
      simulationId,
      commandId: `${commandTag}:${firmNow.enterpriseId}:${commodity}`,
      type: 'ResidentCommerceCommitted',
      occurredAt: at,
      sequence: nextSequence,
      payload: {
        policyVersion: 'resident-commerce-v1' as const,
        events: [
          {
            type: 'OfferChanged' as const,
            offer: nextOfferWithRevision(activeOffer, {
              unitPrice: nextPrice,
              shelf: nextShelf,
              maxQuantity: Math.max(activeOffer.maxQuantity, nextShelf),
            }),
          },
        ],
        transactions: [],
        stockTransfers:
          addShelf === 0
            ? []
            : addShelf > 0
              ? [
                  {
                    commodity,
                    from: firmNow.enterpriseId,
                    fromKind: 'enterprise' as const,
                    to: 'escrow',
                    quantity: addShelf,
                  },
                ]
              : [
                  {
                    commodity,
                    from: 'escrow',
                    to: firmNow.enterpriseId,
                    toKind: 'enterprise' as const,
                    quantity: -addShelf,
                  },
                ],
      },
    });
    return { events: [ev], shelvedQty: addShelf, offerId: activeOffer.id };
  }
  if (warehouseNow > 0 && retailPriceCents !== undefined && retailPriceCents > 0) {
    const openShelf = Math.min(warehouseNow, targetShelf, commerce.counter.maxShelf);
    if (openShelf > 0) {
      const baseId = canonicalAutoCounterOfferId(firmNow.enterpriseId, commodity);
      const offerId =
        world.residentCommerce?.offers[baseId] === undefined
          ? baseId
          : canonicalAutoCounterOfferId(firmNow.enterpriseId, commodity, openSuffix);
      const ev = createEventEnvelope({
        id: `${openTag}:${firmNow.enterpriseId}:${commodity}:${nextSequence}`,
        simulationId,
        commandId: `${openTag}:${firmNow.enterpriseId}:${commodity}`,
        type: 'ResidentCommerceCommitted',
        occurredAt: at,
        sequence: nextSequence,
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
                unitPrice: retailPriceCents,
                maxQuantity: Math.max(openShelf, targetShelf * 4),
                placeId: tradingPlaceId,
                deliveryMode: 'in-person' as const,
                confirmationTimeoutMs: 86_400_000,
                counter: true as const,
                shelf: openShelf,
                revision: 1,
                active: true,
                at,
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
      });
      return { events: [ev], shelvedQty: openShelf, offerId };
    }
  }
  return { events: [], shelvedQty: 0 };
}

/**
 * Synchronously stock an enterprise's `auto-counter` shelves from its existing warehouse inventory
 * for every SKU in `policy.skus` with `retailPriceCents > 0` and `targetShelf > 0`.
 */
export function syncEnterpriseCounterShelvesNow(input: {
  readonly world: WorldProjection;
  readonly simulationId: string;
  readonly enterpriseId: string;
  readonly skus: Readonly<
    Record<string, { readonly retailPriceCents?: number; readonly targetShelf?: number }>
  >;
  readonly at: number;
  readonly nextSequence: number;
  readonly requestId: string;
}): {
  readonly world: WorldProjection;
  readonly events: readonly WorldEvent[];
  readonly nextSequence: number;
  readonly shelved: readonly {
    readonly commodity: string;
    readonly quantity: number;
    readonly offerId: string;
  }[];
} {
  let working = input.world;
  let seq = input.nextSequence;
  const events: WorldEvent[] = [];
  const shelved: { commodity: string; quantity: number; offerId: string }[] = [];
  const slotSuffix = Math.floor(input.at / RESTOCK_CADENCE_INTERVAL_MS);
  for (const commodity of Object.keys(input.skus).sort((a, b) => a.localeCompare(b, 'zh'))) {
    const sku = input.skus[commodity];
    if (sku?.targetShelf === undefined) continue;
    const targetShelf = Math.max(0, Math.floor(sku.targetShelf));
    const { retailPriceCents } = sku;
    if (retailPriceCents === undefined || retailPriceCents <= 0) continue;
    const synced = syncEnterpriseSkuCounterShelf({
      world: working,
      simulationId: input.simulationId,
      enterpriseId: input.enterpriseId,
      commodity,
      targetShelf,
      retailPriceCents,
      at: input.at,
      nextSequence: seq,
      commandTag: `${input.requestId}:shelf`,
      openTag: `${input.requestId}:open`,
      openSuffix: slotSuffix * 10_000 + seq,
    });
    for (const ev of synced.events) {
      working = applyWorldEvent(working, ev);
      events.push(ev);
      seq += 1;
    }
    if (synced.shelvedQty > 0 && synced.offerId !== undefined) {
      shelved.push({ commodity, quantity: synced.shelvedQty, offerId: synced.offerId });
    }
  }
  return { world: working, events, nextSequence: seq, shelved };
}

/** What a lorry brought a shop goes on its counters at once, as its owner has it. */
export function shelvedOnArrival(input: {
  readonly world: WorldProjection;
  readonly manifest: OpenSocietyManifest;
  readonly arrived: readonly WorldEvent[];
  readonly requestId: string;
  readonly nextSequence: number;
}): readonly WorldEvent[] {
  const goods = new Map<string, Set<string>>();
  for (const event of input.arrived)
    if (event.type === 'FreightArrived')
      for (const { receiver, goods: good } of event.payload.arrived)
        if (receiver?.kind === 'enterprise')
          goods.set(receiver.id, (goods.get(receiver.id) ?? new Set()).add(good));
  let world = input.world;
  const events: WorldEvent[] = [];
  for (const [enterpriseId, came] of [...goods].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const policy = world.enterprises[enterpriseId]?.operatingPolicy;
    if (policy?.autoRestock !== true) continue;
    const synced = syncEnterpriseCounterShelvesNow({
      world,
      simulationId: input.manifest.simulationId,
      enterpriseId,
      skus: Object.fromEntries(
        Object.entries(policy.skus).flatMap(([good, sku]) => {
          const retailPriceCents =
            findActiveCounter(world, enterpriseId, good)?.unitPrice ?? sku.retailPriceCents;
          return came.has(good)
            ? [
                [
                  good,
                  {
                    targetShelf: sku.targetShelf ?? sku.targetStock ?? 0,
                    ...(retailPriceCents === undefined ? {} : { retailPriceCents }),
                  },
                ],
              ]
            : [];
        }),
      ),
      at: world.clock.now,
      nextSequence: input.nextSequence + events.length,
      requestId: `${input.requestId}:${enterpriseId}`,
    });
    world = synced.world;
    events.push(...synced.events);
  }
  return events;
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
  if (!hasStateOwned && !hasOperatingPolicy && constructionSites(input.state.world).length === 0)
    return undefined;

  const boundaries = enumerateRestockBoundaries(input.from, input.now);
  if (boundaries.length === 0) return undefined;

  let working = input.state.world;
  let seq = input.state.worldSequence + 1;
  let port = outsidePortOf(input.state, input.manifest);
  const allEvents: WorldEvent[] = [];

  for (const boundary of boundaries) {
    const out = runEnterpriseAutoRestock({
      world: working,
      manifest: input.manifest,
      requestId: input.requestId,
      boundary,
      nextSequence: seq,
      port,
    });
    working = out.world;
    seq = out.nextSequence;
    port = out.port;
    for (const ev of out.events) allEvents.push(ev);
  }

  return allEvents.length === 0 ? undefined : { worldEvents: allEvents };
}
