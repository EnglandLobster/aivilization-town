/**
 * `utility-network-v1` ledger and replay appliers (Track U).
 *
 * The ledger keeps the definition law beside the mutable facts: each asset's condition origin,
 * each connection's activation, each meter's last reading, and the committed period, bill, ration
 * and outside-purchase facts. Depreciation is lazy: the read computes `condition - elapsed days ×
 * rate` from the origin, so one settlement and any number of intermediate reads agree exactly
 * (integer thousandths, no float remainder is ever stored).
 *
 * The appliers validate a fact against the ledger and append it. They never invent a quantity and
 * never fall back to a hidden heuristic.
 */
import {
  NETWORK_CONDITION_SCALE,
  assertUtilityNetworkLaw,
  networkRationingRuleOf,
  type UtilityNetworkLaw,
} from './law';
import type { NetworkConnection } from '../utilityNetwork';

export const UTILITY_NETWORK_LEDGER_VERSION = 'utility-network-v1' as const;

const DAY_MS = 86_400_000;

export type NetworkCustomerKind = 'household' | 'enterprise';

export type NetworkAssetState = {
  readonly assetId: string;
  readonly capacity: number;
  readonly connectionPoints: number;
  /** Condition in thousandths at `conditionOriginAt`; `[0, NETWORK_CONDITION_SCALE]`. */
  readonly conditionUnits: number;
  readonly conditionOriginAt: number;
};

export type NetworkConnectionState = NetworkConnection & {
  readonly customerKind: NetworkCustomerKind;
  /** Set by `NetworkConnectionOpened`; absent means the connection is not yet active. */
  readonly activeAt?: number;
};

export type MeterState = {
  readonly meterId: string;
  readonly connectionId: string;
  readonly lastReading: number;
  readonly lastReadAt: number;
  readonly lastReadById?: string;
  /** The reading already billed; the next metered bill is the difference. */
  readonly lastBilledReading?: number;
};

export type NetworkPeriodFact = {
  readonly carrier: string;
  readonly periodStart: number;
  readonly periodEnd: number;
  readonly produced: number;
  readonly purchased: number;
  readonly used: number;
  readonly loss: number;
  readonly outsideCost: number;
  readonly ruleId?: string;
};

export type NetworkBillFact = {
  readonly connectionId: string;
  readonly at: number;
  readonly carrier: string;
  readonly mode: NetworkConnection['mode'];
  readonly quantity: number;
  readonly amount: number;
};

export type NetworkRationFact = {
  readonly connectionId: string;
  readonly at: number;
  readonly carrier: string;
  readonly ruleId: string;
  /** The whole units this connection was actually allocated; absent on a marker-only fact. */
  readonly allocated?: number;
};

export type NetworkOutsidePurchaseFact = {
  readonly carrier: string;
  readonly at: number;
  readonly quantity: number;
  readonly amount: number;
  readonly counterpartyId: string;
  readonly period: string;
};

export type UtilityNetworkLedger = {
  readonly version: typeof UTILITY_NETWORK_LEDGER_VERSION;
  readonly law: UtilityNetworkLaw;
  readonly assets: Readonly<Record<string, NetworkAssetState>>;
  readonly connections: Readonly<Record<string, NetworkConnectionState>>;
  readonly meters: Readonly<Record<string, MeterState>>;
  readonly periods: readonly NetworkPeriodFact[];
  readonly bills: readonly NetworkBillFact[];
  readonly rations: readonly NetworkRationFact[];
  readonly outsidePurchases: readonly NetworkOutsidePurchaseFact[];
};

export type UtilityNetworkFact =
  | {
      readonly type: 'NetworkConnectionOpened';
      readonly connectionId: string;
      readonly at: number;
      readonly carrier?: string;
      readonly mode?: NetworkConnection['mode'];
    }
  | {
      readonly type: 'NetworkUsageBilled';
      readonly connectionId: string;
      readonly at: number;
      readonly carrier?: string;
      readonly mode?: NetworkConnection['mode'];
      readonly quantity?: number;
      readonly amount?: number;
    }
  | {
      readonly type: 'NetworkRationed';
      readonly connectionId: string;
      readonly at: number;
      readonly carrier?: string;
      readonly ruleId?: string;
      readonly quantity?: number;
    }
  | ({ readonly type: 'NetworkPeriodSettled' } & NetworkPeriodFact)
  | ({ readonly type: 'NetworkOutsidePurchased' } & NetworkOutsidePurchaseFact)
  | {
      readonly type: 'NetworkAssetChanged';
      readonly assetId: string;
      readonly at: number;
      readonly change: 'maintained' | 'expanded';
      readonly condition?: number;
      readonly capacity?: number;
      readonly connectionPoints?: number;
      readonly processId?: string;
    }
  | {
      readonly type: 'MeterReadingRecorded';
      readonly meterId: string;
      readonly connectionId: string;
      readonly at: number;
      readonly reading: number;
      readonly readById: string;
      readonly laborMs: number;
    };

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

/** Opens the ledger with every connection defined but inactive until its fact opens it. */
export function emptyUtilityNetworkLedger(
  law: UtilityNetworkLaw,
  customerKinds: Readonly<Record<string, NetworkCustomerKind>>,
): UtilityNetworkLedger {
  assertUtilityNetworkLaw(law);
  const connections: Record<string, NetworkConnectionState> = {};
  for (const connection of law.terms.connections) {
    const customerKind = customerKinds[connection.connectionId];
    if (customerKind === undefined)
      throw new Error(`invalid-utility-ledger:missing-customer-kind:${connection.connectionId}`);
    connections[connection.connectionId] = { ...connection, customerKind };
  }
  const meters: Record<string, MeterState> = {};
  for (const meter of law.terms.meters)
    meters[meter.meterId] = {
      meterId: meter.meterId,
      connectionId: meter.connectionId,
      lastReading: meter.lastReading,
      lastReadAt: meter.lastReadAt,
    };
  const assets: Record<string, NetworkAssetState> = {};
  for (const asset of law.terms.assets)
    assets[asset.assetId] = {
      assetId: asset.assetId,
      capacity: asset.capacity,
      connectionPoints: asset.connectionPoints,
      conditionUnits: Math.round(asset.condition * NETWORK_CONDITION_SCALE),
      conditionOriginAt: 0,
    };
  return {
    version: UTILITY_NETWORK_LEDGER_VERSION,
    law,
    assets,
    connections,
    meters,
    periods: [],
    bills: [],
    rations: [],
    outsidePurchases: [],
  };
}

/** Condition at `at`, computed from the origin so any number of reads equals one settlement. */
export function assetConditionUnits(
  asset: NetworkAssetState,
  at: number,
  law: UtilityNetworkLaw,
): number {
  if (!isTime(at)) throw new Error('invalid-utility-ledger:at');
  if (at < asset.conditionOriginAt) throw new Error('invalid-utility-ledger:time-before-origin');
  const elapsed = at - asset.conditionOriginAt;
  const lost = Math.floor((elapsed * law.depreciationPerDay * NETWORK_CONDITION_SCALE) / DAY_MS);
  return Math.max(0, asset.conditionUnits - lost);
}

/** Delivery capacity after condition, in whole units. */
export function effectiveAssetCapacity(
  asset: NetworkAssetState,
  at: number,
  law: UtilityNetworkLaw,
): number {
  return Math.floor(
    (asset.capacity * assetConditionUnits(asset, at, law)) / NETWORK_CONDITION_SCALE,
  );
}

/** Active connections of a carrier. */
export function activeConnections(
  ledger: UtilityNetworkLedger,
  carrier: string,
): readonly NetworkConnectionState[] {
  return Object.values(ledger.connections).filter(
    (connection) => connection.carrier === carrier && connection.activeAt !== undefined,
  );
}

/** Sum of every asset's effective capacity for the carrier. */
export function networkCapacityAt(
  ledger: UtilityNetworkLedger,
  carrier: string,
  at: number,
): number {
  return Object.values(ledger.assets)
    .filter(
      (asset) =>
        asset.assetId !== undefined &&
        ledger.law.terms.assets.some(
          (entry) => entry.assetId === asset.assetId && entry.carrier === carrier,
        ),
    )
    .reduce((sum, asset) => sum + effectiveAssetCapacity(asset, at, ledger.law), 0);
}

/** Apply one committed utility fact. Throws `invalid-utility-ledger:<detail>` on an impossible fact. */
export function applyUtilityNetworkFact(
  ledger: UtilityNetworkLedger,
  fact: UtilityNetworkFact,
): UtilityNetworkLedger {
  switch (fact.type) {
    case 'NetworkConnectionOpened': {
      const connection = ledger.connections[fact.connectionId];
      if (connection === undefined) throw new Error('invalid-utility-ledger:unknown-connection');
      if (!isTime(fact.at)) throw new Error('invalid-utility-ledger:at');
      if (connection.activeAt !== undefined) throw new Error('invalid-utility-ledger:already-open');
      if (fact.carrier !== undefined && fact.carrier !== connection.carrier)
        throw new Error('invalid-utility-ledger:carrier-mismatch');
      if (fact.mode !== undefined && fact.mode !== connection.mode)
        throw new Error('invalid-utility-ledger:mode-mismatch');
      return {
        ...ledger,
        connections: {
          ...ledger.connections,
          [fact.connectionId]: { ...connection, activeAt: fact.at },
        },
      };
    }
    case 'NetworkUsageBilled': {
      const connection = ledger.connections[fact.connectionId];
      if (connection === undefined || connection.activeAt === undefined)
        throw new Error('invalid-utility-ledger:inactive-connection');
      if (!isTime(fact.at)) throw new Error('invalid-utility-ledger:at');
      if (!isNonNegative(fact.quantity) || !isNonNegative(fact.amount))
        throw new Error('invalid-utility-ledger:bill');
      if (fact.carrier !== undefined && fact.carrier !== connection.carrier)
        throw new Error('invalid-utility-ledger:carrier-mismatch');
      if (fact.mode !== undefined && fact.mode !== connection.mode)
        throw new Error('invalid-utility-ledger:mode-mismatch');
      let meters = ledger.meters;
      if (connection.mode === 'metered') {
        const meterId = connection.meterId;
        const meter = meterId === undefined ? undefined : ledger.meters[meterId];
        if (meter === undefined) throw new Error('invalid-utility-ledger:metered-without-meter');
        const expected = meter.lastReading - (meter.lastBilledReading ?? 0);
        if (Math.abs((fact.quantity ?? 0) - expected) > 1e-9)
          throw new Error('invalid-utility-ledger:bill-not-from-meter');
        meters = {
          ...ledger.meters,
          [meter.meterId]: { ...meter, lastBilledReading: meter.lastReading },
        };
      }
      return {
        ...ledger,
        meters,
        bills: [
          ...ledger.bills,
          {
            connectionId: fact.connectionId,
            at: fact.at,
            carrier: connection.carrier,
            mode: connection.mode,
            quantity: fact.quantity ?? 0,
            amount: fact.amount,
          },
        ],
      };
    }
    case 'NetworkRationed': {
      const connection = ledger.connections[fact.connectionId];
      if (connection === undefined || connection.activeAt === undefined)
        throw new Error('invalid-utility-ledger:inactive-connection');
      if (!isName(fact.ruleId)) throw new Error('invalid-utility-ledger:rule');
      const rule = networkRationingRuleOf(ledger.law.terms, connection.carrier);
      if (rule === undefined || rule.ruleId !== fact.ruleId)
        throw new Error('invalid-utility-ledger:rule-not-published');
      if (rule.publishedAt > fact.at) throw new Error('invalid-utility-ledger:rule-not-yet-public');
      if (fact.quantity !== undefined && !isNonNegative(fact.quantity))
        throw new Error('invalid-utility-ledger:ration-quantity');
      return {
        ...ledger,
        rations: [
          ...ledger.rations,
          {
            connectionId: fact.connectionId,
            at: fact.at,
            carrier: connection.carrier,
            ruleId: fact.ruleId,
            ...(fact.quantity === undefined ? {} : { allocated: fact.quantity }),
          },
        ],
      };
    }
    case 'NetworkPeriodSettled': {
      if (!isName(fact.carrier)) throw new Error('invalid-utility-ledger:carrier');
      if (
        !isTime(fact.periodStart) ||
        !isTime(fact.periodEnd) ||
        fact.periodEnd <= fact.periodStart
      )
        throw new Error('invalid-utility-ledger:period-range');
      for (const key of ['produced', 'purchased', 'used', 'loss', 'outsideCost'] as const)
        if (!isNonNegative(fact[key])) throw new Error(`invalid-utility-ledger:${key}`);
      const supply = fact.produced + fact.purchased;
      const delivery = fact.used + fact.loss;
      if (Math.abs(supply - delivery) > 1e-9)
        throw new Error('invalid-utility-ledger:period-not-conserved');
      if (fact.ruleId !== undefined && !isName(fact.ruleId))
        throw new Error('invalid-utility-ledger:rule');
      return {
        ...ledger,
        periods: [
          ...ledger.periods,
          {
            carrier: fact.carrier,
            periodStart: fact.periodStart,
            periodEnd: fact.periodEnd,
            produced: fact.produced,
            purchased: fact.purchased,
            used: fact.used,
            loss: fact.loss,
            outsideCost: fact.outsideCost,
            ...(fact.ruleId === undefined ? {} : { ruleId: fact.ruleId }),
          },
        ],
      };
    }
    case 'NetworkOutsidePurchased': {
      if (!isName(fact.carrier) || !isName(fact.counterpartyId) || !isName(fact.period))
        throw new Error('invalid-utility-ledger:outside-purchase');
      if (!isTime(fact.at) || !isNonNegative(fact.quantity) || !isNonNegative(fact.amount))
        throw new Error('invalid-utility-ledger:outside-purchase');
      return {
        ...ledger,
        outsidePurchases: [
          ...ledger.outsidePurchases,
          {
            carrier: fact.carrier,
            at: fact.at,
            quantity: fact.quantity,
            amount: fact.amount,
            counterpartyId: fact.counterpartyId,
            period: fact.period,
          },
        ],
      };
    }
    case 'NetworkAssetChanged': {
      const asset = ledger.assets[fact.assetId];
      if (asset === undefined) throw new Error('invalid-utility-ledger:unknown-asset');
      if (!isTime(fact.at)) throw new Error('invalid-utility-ledger:at');
      if (!isName(fact.processId))
        throw new Error('invalid-utility-ledger:asset-change-needs-process');
      if (fact.change === 'maintained') {
        if (
          fact.condition === undefined ||
          !isNonNegative(fact.condition) ||
          fact.condition > NETWORK_CONDITION_SCALE
        )
          throw new Error('invalid-utility-ledger:maintenance-condition');
        const current = assetConditionUnits(asset, fact.at, ledger.law);
        if (fact.condition < current) throw new Error('invalid-utility-ledger:condition-falls');
        return {
          ...ledger,
          assets: {
            ...ledger.assets,
            [fact.assetId]: {
              ...asset,
              conditionUnits: fact.condition,
              conditionOriginAt: fact.at,
            },
          },
        };
      }
      if (fact.capacity === undefined && fact.connectionPoints === undefined)
        throw new Error('invalid-utility-ledger:expansion-without-change');
      if (
        fact.capacity !== undefined &&
        (!isNonNegative(fact.capacity) || !Number.isSafeInteger(fact.capacity))
      )
        throw new Error('invalid-utility-ledger:capacity');
      if (
        fact.connectionPoints !== undefined &&
        (!Number.isSafeInteger(fact.connectionPoints) || fact.connectionPoints < 0)
      )
        throw new Error('invalid-utility-ledger:points');
      const conditionNow = assetConditionUnits(asset, fact.at, ledger.law);
      return {
        ...ledger,
        assets: {
          ...ledger.assets,
          [fact.assetId]: {
            ...asset,
            capacity: fact.capacity ?? asset.capacity,
            connectionPoints: fact.connectionPoints ?? asset.connectionPoints,
            conditionUnits: conditionNow,
            conditionOriginAt: fact.at,
          },
        },
      };
    }
    case 'MeterReadingRecorded': {
      const meter = ledger.meters[fact.meterId];
      if (meter === undefined) throw new Error('invalid-utility-ledger:unknown-meter');
      if (meter.connectionId !== fact.connectionId)
        throw new Error('invalid-utility-ledger:meter-connection-mismatch');
      if (!isTime(fact.at) || !isName(fact.readById))
        throw new Error('invalid-utility-ledger:reading');
      if (!isNonNegative(fact.reading) || fact.reading < meter.lastReading)
        throw new Error('invalid-utility-ledger:reading-falls');
      if (!Number.isSafeInteger(fact.laborMs) || fact.laborMs <= 0)
        throw new Error('invalid-utility-ledger:reading-labor');
      return {
        ...ledger,
        meters: {
          ...ledger.meters,
          [fact.meterId]: {
            ...meter,
            lastReading: fact.reading,
            lastReadAt: fact.at,
            lastReadById: fact.readById,
          },
        },
      };
    }
  }
}
