/**
 * `utility-network-v1` law (Track U): the definition values the network arithmetic reads.
 *
 * The Wave 0 contract (`../utilityNetwork.ts`) froze the shapes of carriers, assets, connections,
 * meters and rationing rules. This module adds the mechanism values beside them: one published
 * tariff per carrier, the lazy depreciation rate, the maintenance restore and the default period.
 * The tariff has no customer-kind column: a firm and a household on one network pay the same metered
 * unit price and the same flat monthly price (RFC §4 D16).
 *
 * No clock, no randomness, no I/O: every time value is an argument.
 */
import {
  assertUtilityNetworkTerms,
  type NetworkAsset,
  type NetworkConnection,
  type RationingRule,
  type UtilityNetworkTerms,
} from '../utilityNetwork';

export const UTILITY_NETWORK_LAW_VERSION = 'utility-network-v1' as const;

/** Condition is stored in thousandths, an integer a replay can reproduce exactly. */
export const NETWORK_CONDITION_SCALE = 1_000;

export type NetworkTariff = {
  readonly carrier: string;
  /** Money per metered unit; the same for a household and a firm. */
  readonly meteredUnitPrice: number;
  /** Money per flat-rate connection for one period; the same for every account kind. */
  readonly flatMonthlyPrice: number;
  /** The high outside fallback price per unit; strictly above the domestic price. */
  readonly outsideUnitPrice: number;
};

export type UtilityNetworkLaw = {
  readonly version: typeof UTILITY_NETWORK_LAW_VERSION;
  readonly terms: UtilityNetworkTerms;
  readonly tariffs: readonly NetworkTariff[];
  /** Fraction of condition lost per day, `[0, 1)`. */
  readonly depreciationPerDay: number;
  /** Thousandths restored by one maintenance process. */
  readonly maintenanceRestore: number;
  /** The default billing period in days; a settlement may name a shorter or longer one. */
  readonly periodDays: number;
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isMoney = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Throws `invalid-utility-network-law:<detail>`. */
export function assertUtilityNetworkLaw(law: UtilityNetworkLaw): void {
  if (!isRecord(law)) throw new Error('invalid-utility-network-law:shape');
  if (law.version !== UTILITY_NETWORK_LAW_VERSION)
    throw new Error(`invalid-utility-network-law:version:${String(law.version)}`);
  assertUtilityNetworkTerms(law.terms);
  if (law.tariffs.length === 0) throw new Error('invalid-utility-network-law:tariffs');
  if (
    typeof law.depreciationPerDay !== 'number' ||
    !Number.isFinite(law.depreciationPerDay) ||
    law.depreciationPerDay < 0 ||
    law.depreciationPerDay >= 1
  )
    throw new Error('invalid-utility-network-law:depreciation');
  if (
    !Number.isSafeInteger(law.maintenanceRestore) ||
    law.maintenanceRestore <= 0 ||
    law.maintenanceRestore > NETWORK_CONDITION_SCALE
  )
    throw new Error('invalid-utility-network-law:maintenance');
  if (!Number.isSafeInteger(law.periodDays) || law.periodDays <= 0 || law.periodDays > 366)
    throw new Error('invalid-utility-network-law:period');

  const carriers = new Set(law.terms.carriers.map((carrier) => carrier.commodity));
  const tariffs = new Map<string, NetworkTariff>();
  for (const tariff of law.tariffs) {
    if (!isName(tariff.carrier)) throw new Error('invalid-utility-network-law:tariff');
    if (!carriers.has(tariff.carrier))
      throw new Error(`invalid-utility-network-law:unknown-carrier:${tariff.carrier}`);
    if (tariffs.has(tariff.carrier))
      throw new Error(`invalid-utility-network-law:duplicate-tariff:${tariff.carrier}`);
    for (const key of ['meteredUnitPrice', 'flatMonthlyPrice', 'outsideUnitPrice'] as const)
      if (!isMoney(tariff[key])) throw new Error(`invalid-utility-network-law:${key}`);
    if (tariff.outsideUnitPrice <= tariff.meteredUnitPrice)
      throw new Error('invalid-utility-network-law:outside-not-above-domestic');
    tariffs.set(tariff.carrier, tariff);
  }
  for (const carrier of carriers)
    if (!tariffs.has(carrier))
      throw new Error(`invalid-utility-network-law:missing-tariff:${carrier}`);

  // D16: every flat-rate connection must carry exactly the carrier's published monthly price.
  for (const connection of law.terms.connections) {
    const tariff = tariffs.get(connection.carrier);
    if (tariff === undefined) throw new Error('invalid-utility-network-law:connection-carrier');
    if (connection.mode === 'flat-rate' && connection.monthlyPrice !== tariff.flatMonthlyPrice)
      throw new Error(`invalid-utility-network-law:price-differs:${connection.connectionId}`);
  }
}

/** The tariff of one carrier, or `undefined` when the law does not price it. */
export function networkTariffOf(
  law: UtilityNetworkLaw,
  carrier: string,
): NetworkTariff | undefined {
  return law.tariffs.find((tariff) => tariff.carrier === carrier);
}

/** The asset's carrier definition, or `undefined` when the law does not define it. */
export function networkCarrierOf(
  terms: UtilityNetworkTerms,
  carrier: string,
): UtilityNetworkTerms['carriers'][number] | undefined {
  return terms.carriers.find((entry) => entry.commodity === carrier);
}

/** The published rule for a carrier, or `undefined` when none is public. */
export function networkRationingRuleOf(
  terms: UtilityNetworkTerms,
  carrier: string,
): RationingRule | undefined {
  return terms.rationing.find((rule) => rule.carrier === carrier);
}

/** True when the connection is one the definition knows. */
export function isNetworkConnection(
  terms: UtilityNetworkTerms,
  connection: NetworkConnection,
): boolean {
  return terms.connections.some((entry) => entry.connectionId === connection.connectionId);
}

/** True when the asset belongs to the definition's asset table. */
export function isNetworkAsset(terms: UtilityNetworkTerms, asset: NetworkAsset): boolean {
  return terms.assets.some((entry) => entry.assetId === asset.assetId);
}
