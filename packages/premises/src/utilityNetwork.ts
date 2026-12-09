/**
 * `utility-network-v1` contract (W2a.1): water and electricity are network goods.
 *
 * A network good is produced or bought from the outside port and delivered through network assets;
 * it cannot be stored. A household or firm connects either with a meter (billed by quantity) or
 * flat-rate (a monthly price, with peak capacity a congestible commons). Shortage is allocated by a
 * rule published before the period. Firm and household pay the same price (RFC §4 D11).
 *
 * Shape and closed sets only; metering, billing, rationing and asset depreciation arrive with Track U.
 */

export const UTILITY_NETWORK_VERSION = 'utility-network-v1' as const;
export type UtilityNetworkVersion = typeof UTILITY_NETWORK_VERSION;

/** How a connection pays for a network good. */
export const NETWORK_CONNECTION_MODES = ['metered', 'flat-rate'] as const;
export type NetworkConnectionMode = (typeof NETWORK_CONNECTION_MODES)[number];

/** A network good's definition terms. The commodity name is definition data. */
export type NetworkCarrierTerms = {
  readonly commodity: string;
  /** The network good cannot be stored: its period output equals use plus loss. */
  readonly storable: false;
  readonly lossRate: number;
};

/** A network asset: capacity and connection points in one area. */
export type NetworkAsset = {
  readonly assetId: string;
  readonly areaId: string;
  readonly carrier: string;
  readonly capacity: number;
  readonly connectionPoints: number;
  /** `[0, 1]`, decays by a definition law; maintenance is a process. */
  readonly condition: number;
};

/** One connection: an account, its mode, and the meter when metered. */
export type NetworkConnection = {
  readonly connectionId: string;
  readonly accountId: string;
  readonly carrier: string;
  readonly mode: NetworkConnectionMode;
  /** Required for `flat-rate`; absent for `metered`. */
  readonly monthlyPrice?: number;
  /** Required for `metered`; absent for `flat-rate`. */
  readonly meterId?: string;
};

/** A meter device and its last reading. */
export type MeterDevice = {
  readonly meterId: string;
  readonly connectionId: string;
  readonly lastReading: number;
  readonly lastReadAt: number;
};

/** A published rationing rule: the order in which short supply is allocated. */
export type RationingRule = {
  readonly ruleId: string;
  readonly carrier: string;
  readonly priorityOrder: readonly string[];
  readonly publishedAt: number;
};

/** The definition's whole network terms. */
export type UtilityNetworkTerms = {
  readonly version: UtilityNetworkVersion;
  readonly carriers: readonly NetworkCarrierTerms[];
  readonly assets: readonly NetworkAsset[];
  readonly connections: readonly NetworkConnection[];
  readonly meters: readonly MeterDevice[];
  readonly rationing: readonly RationingRule[];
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

const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isStringArray = (value: unknown): value is readonly string[] =>
  isArrayOf(value) && value.every(isName);

/** True when `value` is a frozen connection mode. */
export function isNetworkConnectionMode(value: unknown): value is NetworkConnectionMode {
  return (NETWORK_CONNECTION_MODES as readonly unknown[]).includes(value);
}

function uniqueBy<T>(items: readonly T[], id: (item: T) => string, where: string): void {
  const seen = new Set<string>();
  for (const item of items) {
    const key = id(item);
    if (seen.has(key)) throw new Error(`invalid-utility-network:${where}:duplicate:${key}`);
    seen.add(key);
  }
}

/** Throws `invalid-utility-network:<detail>`. */
export function assertUtilityNetworkTerms(terms: UtilityNetworkTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-utility-network:shape');
  if (terms.version !== UTILITY_NETWORK_VERSION)
    throw new Error(`invalid-utility-network:version:${String(terms.version)}`);
  for (const key of ['carriers', 'assets', 'connections', 'meters', 'rationing'] as const)
    if (!isArrayOf(terms[key])) throw new Error(`invalid-utility-network:${key}`);

  uniqueBy(terms.carriers, (carrier) => carrier.commodity, 'carrier');
  const carriers = new Set<string>();
  for (const carrier of terms.carriers) {
    if (!isRecord(carrier) || !isName(carrier.commodity))
      throw new Error('invalid-utility-network:carrier');
    carriers.add(carrier.commodity);
    if (carrier.storable !== false) throw new Error('invalid-utility-network:carrier:storable');
    if (!isNonNegative(carrier.lossRate) || carrier.lossRate > 1)
      throw new Error('invalid-utility-network:carrier:loss');
  }
  const requireCarrier = (carrier: string, where: string): void => {
    if (!carriers.has(carrier)) throw new Error(`invalid-utility-network:${where}:unknown-carrier`);
  };

  uniqueBy(terms.assets, (asset) => asset.assetId, 'asset');
  for (const asset of terms.assets) {
    if (!isRecord(asset) || !isName(asset.assetId) || !isName(asset.areaId))
      throw new Error('invalid-utility-network:asset');
    requireCarrier(asset.carrier, 'asset');
    if (!isNonNegative(asset.capacity)) throw new Error('invalid-utility-network:asset:capacity');
    if (!Number.isSafeInteger(asset.connectionPoints) || asset.connectionPoints < 0)
      throw new Error('invalid-utility-network:asset:points');
    if (
      typeof asset.condition !== 'number' ||
      !Number.isFinite(asset.condition) ||
      asset.condition < 0 ||
      asset.condition > 1
    )
      throw new Error('invalid-utility-network:asset:condition');
  }

  uniqueBy(terms.connections, (connection) => connection.connectionId, 'connection');
  const connectionIds = new Set<string>();
  for (const connection of terms.connections) {
    if (!isRecord(connection) || !isName(connection.connectionId) || !isName(connection.accountId))
      throw new Error('invalid-utility-network:connection');
    connectionIds.add(connection.connectionId);
    requireCarrier(connection.carrier, 'connection');
    if (!isNetworkConnectionMode(connection.mode))
      throw new Error('invalid-utility-network:connection:mode');
    if (connection.mode === 'flat-rate') {
      if (!isNonNegative(connection.monthlyPrice))
        throw new Error('invalid-utility-network:connection:monthly-price');
      if (connection.meterId !== undefined)
        throw new Error('invalid-utility-network:connection:flat-rate-meter');
    } else if (!isName(connection.meterId)) {
      throw new Error('invalid-utility-network:connection:meter');
    }
    if (connection.monthlyPrice !== undefined && !isNonNegative(connection.monthlyPrice))
      throw new Error('invalid-utility-network:connection:price');
  }

  uniqueBy(terms.meters, (meter) => meter.meterId, 'meter');
  const meterIds = new Set<string>();
  for (const meter of terms.meters) {
    if (!isRecord(meter) || !isName(meter.meterId))
      throw new Error('invalid-utility-network:meter');
    meterIds.add(meter.meterId);
    if (!connectionIds.has(meter.connectionId))
      throw new Error('invalid-utility-network:meter:unknown-connection');
    if (!isNonNegative(meter.lastReading)) throw new Error('invalid-utility-network:meter:reading');
    if (!Number.isSafeInteger(meter.lastReadAt) || meter.lastReadAt < 0)
      throw new Error('invalid-utility-network:meter:read-at');
  }
  for (const connection of terms.connections)
    if (connection.meterId !== undefined && !meterIds.has(connection.meterId))
      throw new Error('invalid-utility-network:connection:unknown-meter');

  uniqueBy(terms.rationing, (rule) => rule.ruleId, 'rationing');
  for (const rule of terms.rationing) {
    if (!isRecord(rule) || !isName(rule.ruleId)) throw new Error('invalid-utility-network:rule');
    requireCarrier(rule.carrier, 'rule');
    if (!isStringArray(rule.priorityOrder))
      throw new Error('invalid-utility-network:rule:priority');
    if (!Number.isSafeInteger(rule.publishedAt) || rule.publishedAt < 0)
      throw new Error('invalid-utility-network:rule:published-at');
  }
}
