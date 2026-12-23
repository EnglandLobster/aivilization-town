/**
 * The town's running balance with the outside.
 *
 * Uses the exact same `committedWorldEventFlows` extractor as the CI money-conservation gate so
 * every cent crossing the town's external boundary (including `PassersByServed`, which has no
 * embedded `AccountingTransaction`) is accounted for exactly once with zero drift:
 *   - Inflows: export, visitorSpend, rescueSpend, outworkRemittance, fiscalTransfer, other
 *   - Outflows: import (port, online, building material), public works, other
 *
 * Memory is O(1) bounded: one cumulative `lifetime` bucket plus up to 48 hourly rolling buckets
 * for exact last-24h reporting. Zero wall clock, zero randomness, 100% replay-identical.
 */
import type { BoundaryFlow } from '@aivilization/economy';
import type { WorldEvent, WorldProjection } from '@aivilization/world';
import { ledgerMoneyEntries } from '../ledger/ledger';
import { committedWorldEventFlows } from '../moneyBoundaryFlows';
import type { OpenSocietyState } from '../types';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const MAX_HOURLY_BUCKETS = 48;

export const OUTSIDE_BOP_FOLD_VERSION = 'outside-bop-v1' as const;

export type OutsideBopBucket = {
  readonly exportInflowCents: number;
  readonly visitorSpendInflowCents: number;
  /** Visitors who came to the town's rescue. */
  readonly rescueSpendInflowCents: number;
  readonly outworkRemittanceInflowCents: number;
  readonly fiscalTransferInflowCents: number;
  readonly otherInflowCents: number;
  readonly portImportOutflowCents: number;
  readonly onlineImportOutflowCents: number;
  readonly housingImportOutflowCents: number;
  readonly publicWorksOutflowCents: number;
  readonly otherOutflowCents: number;
};

export type OutsideBopFold = {
  readonly version: typeof OUTSIDE_BOP_FOLD_VERSION;
  readonly lifetime: OutsideBopBucket;
  /** Exact hourly buckets keyed by `String(Math.floor(occurredAt / HOUR_MS))`, capped at 48. */
  readonly hourlyBuckets: Readonly<Record<string, OutsideBopBucket>>;
  /** Sum of `after.moneySupply - before.moneySupply` over every folded event (in cents). */
  readonly totalMoneyDeltaCents: number;
  readonly lastEventAt: number;
};

export type OutsideBalanceOfPaymentsWindow = OutsideBopBucket & {
  readonly exportInflowYuan: number;
  readonly visitorSpendInflowYuan: number;
  readonly rescueSpendInflowYuan: number;
  readonly outworkRemittanceInflowYuan: number;
  readonly fiscalTransferInflowYuan: number;
  readonly otherInflowYuan: number;
  readonly totalInflowYuan: number;
  readonly importOutflowYuan: number;
  readonly importBreakdown: {
    readonly portImportYuan: number;
    readonly onlineImportYuan: number;
    readonly housingImportYuan: number;
  };
  readonly publicWorksOutflowYuan: number;
  readonly otherOutflowYuan: number;
  readonly totalOutflowYuan: number;
  readonly netBalanceYuan: number;
  readonly netBalanceCents: number;
};

export type OutsideBalanceOfPayments = {
  readonly asOf: number;
  readonly source: 'outside-bop-fold' | 'ledger-fallback' | 'empty';
  readonly lifetime: OutsideBalanceOfPaymentsWindow;
  readonly last24h: OutsideBalanceOfPaymentsWindow;
  readonly exportInflowYuan: number;
  readonly visitorSpendInflowYuan: number;
  readonly outworkRemittanceInflowYuan: number;
  readonly fiscalTransferInflowYuan: number;
  readonly importOutflowYuan: number;
  readonly netBalanceYuan: number;
  readonly totalMoneyDeltaCents: number;
  readonly reconciled: boolean;
  readonly residualCents: number;
};

export function emptyOutsideBopBucket(): OutsideBopBucket {
  return {
    exportInflowCents: 0,
    visitorSpendInflowCents: 0,
    rescueSpendInflowCents: 0,
    outworkRemittanceInflowCents: 0,
    fiscalTransferInflowCents: 0,
    otherInflowCents: 0,
    portImportOutflowCents: 0,
    onlineImportOutflowCents: 0,
    housingImportOutflowCents: 0,
    publicWorksOutflowCents: 0,
    otherOutflowCents: 0,
  };
}

const toYuan = (cents: number): number => Math.round(cents) / 100;

/** What the flow was for, where its account does not tell. */
type FlowPurpose = 'rescue' | 'public-works' | undefined;

const purposeOf = (event: WorldEvent): FlowPurpose =>
  event.type === 'PublicInfraUpgraded'
    ? 'public-works'
    : event.type === 'PassersByServed' && event.payload.rescue === true
      ? 'rescue'
      : undefined;

function addFlowToBucket(
  bucket: OutsideBopBucket,
  flow: BoundaryFlow,
  purpose?: FlowPurpose,
): OutsideBopBucket {
  const cents = Math.round(flow.amount);
  if (cents === 0) return bucket;
  if (purpose === 'rescue')
    return { ...bucket, rescueSpendInflowCents: bucket.rescueSpendInflowCents + cents };
  if (purpose === 'public-works')
    return { ...bucket, publicWorksOutflowCents: bucket.publicWorksOutflowCents + cents };
  const r = flow.reason.toLowerCase();
  const acc = flow.accountId.toLowerCase();

  if (flow.direction === 'in') {
    if (
      r === 'external-trade-export' ||
      r === 'online-sale' ||
      r.startsWith('external-trade-export')
    ) {
      return { ...bucket, exportInflowCents: bucket.exportInflowCents + cents };
    }
    if (r === 'passers-by-purchase' || acc === 'external:passers-by' || r.includes('visitor')) {
      return { ...bucket, visitorSpendInflowCents: bucket.visitorSpendInflowCents + cents };
    }
    if (
      r === 'outwork-wage' ||
      r === 'outwork-remittance' ||
      r === 'outwork-savings-brought-home'
    ) {
      return {
        ...bucket,
        outworkRemittanceInflowCents: bucket.outworkRemittanceInflowCents + cents,
      };
    }
    if (r.includes('superior-grant') || acc === 'external:superior-government') {
      return { ...bucket, fiscalTransferInflowCents: bucket.fiscalTransferInflowCents + cents };
    }
    return { ...bucket, otherInflowCents: bucket.otherInflowCents + cents };
  }

  // direction === 'out'
  if (
    r === 'housing-construction-material' ||
    r === 'residential-tier-upgrade' ||
    acc === 'external:housing-construction'
  ) {
    return { ...bucket, housingImportOutflowCents: bucket.housingImportOutflowCents + cents };
  }
  if (r === 'online-purchase') {
    return { ...bucket, onlineImportOutflowCents: bucket.onlineImportOutflowCents + cents };
  }
  if (
    r === 'external-trade-import' ||
    r.startsWith('external-trade-import') ||
    acc === 'external:port' ||
    acc === 'external:external-market'
  ) {
    return { ...bucket, portImportOutflowCents: bucket.portImportOutflowCents + cents };
  }
  return { ...bucket, otherOutflowCents: bucket.otherOutflowCents + cents };
}

function addBuckets(a: OutsideBopBucket, b: OutsideBopBucket): OutsideBopBucket {
  return {
    exportInflowCents: a.exportInflowCents + b.exportInflowCents,
    visitorSpendInflowCents: a.visitorSpendInflowCents + b.visitorSpendInflowCents,
    rescueSpendInflowCents: a.rescueSpendInflowCents + b.rescueSpendInflowCents,
    outworkRemittanceInflowCents: a.outworkRemittanceInflowCents + b.outworkRemittanceInflowCents,
    fiscalTransferInflowCents: a.fiscalTransferInflowCents + b.fiscalTransferInflowCents,
    otherInflowCents: a.otherInflowCents + b.otherInflowCents,
    portImportOutflowCents: a.portImportOutflowCents + b.portImportOutflowCents,
    onlineImportOutflowCents: a.onlineImportOutflowCents + b.onlineImportOutflowCents,
    housingImportOutflowCents: a.housingImportOutflowCents + b.housingImportOutflowCents,
    publicWorksOutflowCents: a.publicWorksOutflowCents + b.publicWorksOutflowCents,
    otherOutflowCents: a.otherOutflowCents + b.otherOutflowCents,
  };
}

function bucketToWindow(b: OutsideBopBucket): OutsideBalanceOfPaymentsWindow {
  const totalInflowCents =
    b.exportInflowCents +
    b.visitorSpendInflowCents +
    b.rescueSpendInflowCents +
    b.outworkRemittanceInflowCents +
    b.fiscalTransferInflowCents +
    b.otherInflowCents;
  const importOutflowCents =
    b.portImportOutflowCents + b.onlineImportOutflowCents + b.housingImportOutflowCents;
  const totalOutflowCents = importOutflowCents + b.publicWorksOutflowCents + b.otherOutflowCents;
  const netBalanceCents = totalInflowCents - totalOutflowCents;
  return {
    ...b,
    exportInflowYuan: toYuan(b.exportInflowCents),
    visitorSpendInflowYuan: toYuan(b.visitorSpendInflowCents),
    rescueSpendInflowYuan: toYuan(b.rescueSpendInflowCents),
    outworkRemittanceInflowYuan: toYuan(b.outworkRemittanceInflowCents),
    fiscalTransferInflowYuan: toYuan(b.fiscalTransferInflowCents),
    otherInflowYuan: toYuan(b.otherInflowCents),
    totalInflowYuan: toYuan(totalInflowCents),
    importOutflowYuan: toYuan(importOutflowCents),
    importBreakdown: {
      portImportYuan: toYuan(b.portImportOutflowCents),
      onlineImportYuan: toYuan(b.onlineImportOutflowCents),
      housingImportYuan: toYuan(b.housingImportOutflowCents),
    },
    publicWorksOutflowYuan: toYuan(b.publicWorksOutflowCents),
    otherOutflowYuan: toYuan(b.otherOutflowCents),
    totalOutflowYuan: toYuan(totalOutflowCents),
    netBalanceYuan: toYuan(netBalanceCents),
    netBalanceCents,
  };
}

/**
 * Incrementally folds one committed `WorldEvent` into `OutsideBopFold`.
 * Returns `prev` unchanged (keeping `undefined` on genesis states) when no boundary money moved.
 */
export function foldOutsideBopWorldEvent(
  prev: OutsideBopFold | undefined,
  input: {
    readonly event: WorldEvent;
    readonly before: WorldProjection;
    readonly after: WorldProjection;
  },
): OutsideBopFold | undefined {
  const moneyDelta = Math.round(input.after.moneySupply - input.before.moneySupply);
  const flows = committedWorldEventFlows(input);
  if (flows.length === 0 && moneyDelta === 0) return prev;

  const base: OutsideBopFold = prev ?? {
    version: OUTSIDE_BOP_FOLD_VERSION,
    lifetime: emptyOutsideBopBucket(),
    hourlyBuckets: {},
    totalMoneyDeltaCents: 0,
    lastEventAt: input.event.occurredAt,
  };

  let lifetime = base.lifetime;
  const hourIndex = Math.floor(Math.max(0, input.event.occurredAt) / HOUR_MS);
  const hourKey = String(hourIndex);
  let hourBucket = base.hourlyBuckets[hourKey] ?? emptyOutsideBopBucket();

  const purpose = purposeOf(input.event);
  for (const flow of flows) {
    lifetime = addFlowToBucket(lifetime, flow, purpose);
    hourBucket = addFlowToBucket(hourBucket, flow, purpose);
  }

  const minHour = hourIndex - (MAX_HOURLY_BUCKETS - 1);
  const nextHourly: Record<string, OutsideBopBucket> = {};
  for (const [k, v] of Object.entries(base.hourlyBuckets)) {
    if (Number(k) >= minHour) nextHourly[k] = v;
  }
  nextHourly[hourKey] = hourBucket;

  return {
    version: OUTSIDE_BOP_FOLD_VERSION,
    lifetime,
    hourlyBuckets: nextHourly,
    totalMoneyDeltaCents: base.totalMoneyDeltaCents + moneyDelta,
    lastEventAt: Math.max(base.lastEventAt, input.event.occurredAt),
  };
}

/**
 * What one day's trade carried out of the town: goods bought outside less goods sold to it (cents;
 * below zero when more was sold). Public works and grants are decisions about public money, and the
 * rescue is what this number calls for: none of them is in it.
 */
export function tradeDrainOn(fold: OutsideBopFold | undefined, day: number): number {
  let drain = 0;
  for (let hour = day * 24; hour < (day + 1) * 24; hour += 1) {
    const b = fold?.hourlyBuckets[String(hour)];
    if (b === undefined) continue;
    drain +=
      b.portImportOutflowCents +
      b.onlineImportOutflowCents -
      b.exportInflowCents -
      b.visitorSpendInflowCents;
  }
  return drain;
}

/**
 * Pure read-side projection returning the town's real-time Balance of Payments (`lifetime` +
 * `last24h`), reconciled against `totalMoneyDeltaCents` to the exact cent.
 *
 * Uses `state.outsideBop` when present (exact O(1) including `PassersByServed`). For synthetic or
 * archived states without `outsideBop`, falls back cleanly to `state.ledger` entries.
 */
export function computeOutsideBalanceOfPayments(state: {
  readonly world: OpenSocietyState['world'];
  readonly ledger?: OpenSocietyState['ledger'] | undefined;
  readonly outsideBop?: OutsideBopFold | undefined;
}): OutsideBalanceOfPayments {
  const now = state.world.clock.now;
  const fold = state.outsideBop;

  if (fold !== undefined) {
    const lifetime = bucketToWindow(fold.lifetime);
    const cutoffHour = Math.floor(Math.max(0, now - DAY_MS) / HOUR_MS);
    const currentHour = Math.floor(Math.max(0, now) / HOUR_MS);
    let recent = emptyOutsideBopBucket();
    for (const [key, bucket] of Object.entries(fold.hourlyBuckets)) {
      const h = Number(key);
      if (h > cutoffHour && h <= currentHour) {
        recent = addBuckets(recent, bucket);
      }
    }
    const last24h = bucketToWindow(recent);
    const residualCents = fold.totalMoneyDeltaCents - lifetime.netBalanceCents;
    return {
      asOf: now,
      source: 'outside-bop-fold',
      lifetime,
      last24h,
      exportInflowYuan: lifetime.exportInflowYuan,
      visitorSpendInflowYuan: lifetime.visitorSpendInflowYuan,
      outworkRemittanceInflowYuan: lifetime.outworkRemittanceInflowYuan,
      fiscalTransferInflowYuan: lifetime.fiscalTransferInflowYuan,
      importOutflowYuan: lifetime.importOutflowYuan,
      netBalanceYuan: lifetime.netBalanceYuan,
      totalMoneyDeltaCents: fold.totalMoneyDeltaCents,
      reconciled: residualCents === 0,
      residualCents,
    };
  }

  if (state.ledger !== undefined) {
    const cutoffAt = now - DAY_MS;
    let life = emptyOutsideBopBucket();
    let recent = emptyOutsideBopBucket();
    let netDelta = 0;

    for (const entry of ledgerMoneyEntries(state.ledger)) {
      for (const leg of entry.entries) {
        const isOutside = leg.sector === 'external' || leg.sector === 'monetary-authority';
        if (!isOutside) continue;
        // Outside account debited (amount < 0) => money flowed INTO the town.
        // Outside account credited (amount > 0) => money flowed OUT of the town.
        const direction = leg.amount < 0 ? 'in' : 'out';
        const amount = Math.abs(leg.amount);
        if (amount === 0) continue;
        const synthetic: BoundaryFlow = {
          at: entry.at,
          transactionId: entry.id,
          reason: entry.reason,
          direction,
          category: 'unclassified',
          amount,
          accountId: `${leg.sector}:${leg.accountId}`,
          sector: leg.sector,
        };
        life = addFlowToBucket(life, synthetic);
        if (entry.at > cutoffAt && entry.at <= now) {
          recent = addFlowToBucket(recent, synthetic);
        }
        netDelta += direction === 'in' ? Math.round(amount) : -Math.round(amount);
      }
    }
    const lifetime = bucketToWindow(life);
    const last24h = bucketToWindow(recent);
    const residualCents = netDelta - lifetime.netBalanceCents;
    return {
      asOf: now,
      source: 'ledger-fallback',
      lifetime,
      last24h,
      exportInflowYuan: lifetime.exportInflowYuan,
      visitorSpendInflowYuan: lifetime.visitorSpendInflowYuan,
      outworkRemittanceInflowYuan: lifetime.outworkRemittanceInflowYuan,
      fiscalTransferInflowYuan: lifetime.fiscalTransferInflowYuan,
      importOutflowYuan: lifetime.importOutflowYuan,
      netBalanceYuan: lifetime.netBalanceYuan,
      totalMoneyDeltaCents: netDelta,
      reconciled: residualCents === 0,
      residualCents,
    };
  }

  const empty = bucketToWindow(emptyOutsideBopBucket());
  return {
    asOf: now,
    source: 'empty',
    lifetime: empty,
    last24h: empty,
    exportInflowYuan: 0,
    visitorSpendInflowYuan: 0,
    outworkRemittanceInflowYuan: 0,
    fiscalTransferInflowYuan: 0,
    importOutflowYuan: 0,
    netBalanceYuan: 0,
    totalMoneyDeltaCents: 0,
    reconciled: true,
    residualCents: 0,
  };
}
