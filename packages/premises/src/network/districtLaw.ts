/**
 * The district network law (W3 block Ⅲ, RFC W3 §4 D11 and §6 base debt
 * `utility-network-law-not-defined`).
 *
 * A three-district town carries one network law per district and carrier: a capacity, a loss rate
 * and the expansion process that raises the capacity. The town-wide tariffs, the condition
 * depreciation, the maintenance restore and the billing period complete the W2a
 * `UtilityNetworkLaw`, so `utility.connect` opens a connection in a real ledger instead of being
 * refused. Shortage inside a district is allocated by the published rule (proportional or a
 * published priority order), never by a per-account judgement.
 *
 * Pure data and arithmetic: no clock, no randomness, no I/O. Content names arrive as arguments.
 */
import type { UtilityNetworkTerms } from '../utilityNetwork';
import {
  assertUtilityNetworkLaw,
  UTILITY_NETWORK_LAW_VERSION,
  type NetworkTariff,
  type UtilityNetworkLaw,
} from './law';
import {
  allocateByPriority,
  allocateProportionally,
  type NetworkAllocationResult,
  type NetworkDemand,
} from './rationing';

/** One material input of an expansion process. */
export type NetworkExpansionInput = {
  readonly commodity: string;
  readonly quantity: number;
};

/** The process that raises one district network's capacity. */
export type NetworkExpansionProcess = {
  readonly capacityAdded: number;
  readonly materials: readonly NetworkExpansionInput[];
  readonly laborHours: number;
  /** The money the commissioning public account pays the contractor for the work. */
  readonly contractPrice: number;
};

/** One district's network for one carrier. */
export type DistrictNetworkTerms = {
  readonly districtId: string;
  readonly carrier: string;
  /** Whole units the district network can deliver per day. */
  readonly capacityPerDay: number;
  /** Basis points of delivered units lost in the network. */
  readonly lossBps: number;
  readonly expansion: NetworkExpansionProcess;
};

/** The district law clause: the W2a law values plus one network per district and carrier. */
export type DistrictUtilityLawTerms = {
  readonly version: typeof UTILITY_NETWORK_LAW_VERSION;
  readonly tariffs: readonly NetworkTariff[];
  readonly depreciationPerDay: number;
  readonly maintenanceRestore: number;
  readonly periodDays: number;
  /** The published shortage rule inside a district. */
  readonly rationing: 'proportional' | 'priority';
  /** For `priority`: the published order of priority keys. */
  readonly priorityOrder?: readonly string[];
  /** Whole units one connection requests per day at full use. */
  readonly demandPerConnectionPerDay: number;
  readonly networks: readonly DistrictNetworkTerms[];
};

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isMoney = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Throws `invalid-district-utility-law:<detail>`. */
export function assertDistrictUtilityLawTerms(
  terms: DistrictUtilityLawTerms,
  districtIds?: readonly string[],
): void {
  if (terms === null || typeof terms !== 'object')
    throw new Error('invalid-district-utility-law:shape');
  if (terms.version !== UTILITY_NETWORK_LAW_VERSION)
    throw new Error('invalid-district-utility-law:version');
  if (terms.rationing !== 'proportional' && terms.rationing !== 'priority')
    throw new Error('invalid-district-utility-law:rationing');
  if (terms.rationing === 'priority' && (terms.priorityOrder ?? []).length === 0)
    throw new Error('invalid-district-utility-law:priority-order');
  if (!isWhole(terms.demandPerConnectionPerDay) || terms.demandPerConnectionPerDay === 0)
    throw new Error('invalid-district-utility-law:demand');
  const networks: readonly DistrictNetworkTerms[] = terms.networks;
  if (
    typeof (networks as { length?: unknown } | undefined)?.length !== 'number' ||
    networks.length === 0
  )
    throw new Error('invalid-district-utility-law:networks');
  const seen = new Set<string>();
  for (const network of networks) {
    if (!isName(network.districtId) || !isName(network.carrier))
      throw new Error('invalid-district-utility-law:network-identity');
    const key = `${network.districtId}/${network.carrier}`;
    if (seen.has(key)) throw new Error(`invalid-district-utility-law:duplicate:${key}`);
    seen.add(key);
    if (districtIds !== undefined && !districtIds.includes(network.districtId))
      throw new Error(`invalid-district-utility-law:unknown-district:${network.districtId}`);
    if (!isWhole(network.capacityPerDay) || network.capacityPerDay === 0)
      throw new Error('invalid-district-utility-law:capacity');
    if (!isWhole(network.lossBps) || network.lossBps >= 10_000)
      throw new Error('invalid-district-utility-law:loss');
    const expansion = network.expansion;
    if (!isWhole(expansion.capacityAdded) || expansion.capacityAdded === 0)
      throw new Error('invalid-district-utility-law:expansion-capacity');
    if (!isMoney(expansion.contractPrice) || !isMoney(expansion.laborHours))
      throw new Error('invalid-district-utility-law:expansion-cost');
    for (const input of expansion.materials)
      if (!isName(input.commodity) || !isMoney(input.quantity) || input.quantity <= 0)
        throw new Error('invalid-district-utility-law:expansion-material');
  }
  // Every district that has networks must price every carrier it carries.
  const priced = new Set(terms.tariffs.map((tariff) => tariff.carrier));
  for (const network of networks)
    if (!priced.has(network.carrier))
      throw new Error(`invalid-district-utility-law:unpriced-carrier:${network.carrier}`);
}

/** The W2a ledger law: the definition's network terms plus the district clause's law values. */
export function utilityNetworkLawFromDistricts(
  terms: UtilityNetworkTerms,
  law: DistrictUtilityLawTerms,
): UtilityNetworkLaw {
  const built: UtilityNetworkLaw = {
    version: UTILITY_NETWORK_LAW_VERSION,
    terms,
    tariffs: law.tariffs,
    depreciationPerDay: law.depreciationPerDay,
    maintenanceRestore: law.maintenanceRestore,
    periodDays: law.periodDays,
  };
  assertUtilityNetworkLaw(built);
  return built;
}

/** The network one district carries for one carrier, or `undefined`. */
export function districtNetworkOf(
  law: DistrictUtilityLawTerms,
  districtId: string,
  carrier: string,
): DistrictNetworkTerms | undefined {
  return law.networks.find(
    (network) => network.districtId === districtId && network.carrier === carrier,
  );
}

/** Units deliverable after the network's loss: `capacity × (1 − loss)`, floored. */
export function deliverableUnits(capacityPerDay: number, lossBps: number): number {
  return Math.floor((capacityPerDay * (10_000 - lossBps)) / 10_000);
}

/**
 * Allocates one district's deliverable units among its connected demands by the published rule.
 * When supply covers demand every request is met in full; a shortage follows the rule exactly.
 */
export function rationDistrictSupply(input: {
  readonly law: DistrictUtilityLawTerms;
  readonly capacityPerDay: number;
  readonly lossBps: number;
  readonly demands: readonly NetworkDemand[];
}): NetworkAllocationResult & { readonly deliverable: number } {
  const deliverable = deliverableUnits(input.capacityPerDay, input.lossBps);
  const result =
    input.law.rationing === 'priority'
      ? allocateByPriority(deliverable, input.demands, input.law.priorityOrder ?? [])
      : allocateProportionally(deliverable, input.demands);
  return { ...result, deliverable };
}

export type NetworkExpansionDecision =
  | {
      readonly accepted: true;
      readonly capacityBefore: number;
      readonly capacityAfter: number;
      readonly materials: readonly NetworkExpansionInput[];
      readonly contractPrice: number;
    }
  | { readonly accepted: false; readonly reason: string };

/**
 * One expansion process: the contractor must hold every material (they are built into the network
 * and leave the contractor's stock), and the commissioning account must hold the contract price.
 * The capacity rises by exactly the process's `capacityAdded`; nothing else changes.
 */
export function decideNetworkExpansion(input: {
  readonly network: DistrictNetworkTerms;
  readonly capacityBefore: number;
  readonly contractorStock: Readonly<Record<string, number>>;
  readonly payerBalance: number;
}): NetworkExpansionDecision {
  const process = input.network.expansion;
  for (const material of process.materials)
    if ((input.contractorStock[material.commodity] ?? 0) + 1e-9 < material.quantity)
      return { accepted: false, reason: `network-expansion:material-short:${material.commodity}` };
  if (input.payerBalance + 1e-9 < process.contractPrice)
    return { accepted: false, reason: 'network-expansion:payer-short' };
  return {
    accepted: true,
    capacityBefore: input.capacityBefore,
    capacityAfter: input.capacityBefore + process.capacityAdded,
    materials: process.materials,
    contractPrice: process.contractPrice,
  };
}
