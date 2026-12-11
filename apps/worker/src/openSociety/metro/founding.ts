/**
 * W4 block Ⅱ's founding slice (RFC W4 §6 S8, §9).
 *
 * `foundW4WorldSlices` calls this once at founding. For a town whose definition carries `w4.metro`
 * and enables at least one of block Ⅱ's keys it materialises, from definition data only:
 *
 * - the opening sector (`w4.metro.openingSector`): ordinary enterprises with their owner, staff,
 *   cash and stock; their cash enters the money supply as the founding endowment, exactly as the
 *   county openings do, and each employee's job is the enterprise's occupation;
 * - the fiscal ledger (`tax-collection-v1`), covering from the founding month;
 * - the district offices (`district-administration-v1`) with their opening holders, kept only if
 *   they live in the district (HL3);
 * - the opening branch networks (`multi-branch-enterprise-v1`) of enterprises that exist;
 * - an empty service register (`tiered-public-services-v1`).
 *
 * Any other town returns the same world object, so its opening state and bytes never move.
 */
import { asAgentId } from '@aivilization/sim-core';
import { EMPTY_FISCAL_LEDGER, fiscalCalendar, fiscalPeriodIndex } from '@aivilization/governance';
import { emptyBranchNetwork, foldBranchOpened, type BranchNetwork } from '@aivilization/enterprise';
import type { EnterpriseState } from '@aivilization/enterprise';
import {
  EMPTY_W4_SERVICES,
  foundDistrictOffices,
  writeW4MetroState,
  type MetroOpeningSectorTerms,
  type TownDefinition,
  type W4MetroState,
  type WorldProjection,
} from '@aivilization/world';
import type { W4FeatureKey } from '../featureRegistry';

const METRO_KEYS: readonly W4FeatureKey[] = [
  'tax-collection-v1',
  'tiered-public-services-v1',
  'multi-branch-enterprise-v1',
  'district-administration-v1',
];

/** The opening enterprises as world state, their staff's jobs and the endowment they bring. */
export function foundMetroOpeningSector(
  world: WorldProjection,
  sector: MetroOpeningSectorTerms,
): WorldProjection {
  const enterprises: Record<string, EnterpriseState> = { ...world.enterprises };
  const agents = { ...world.agents };
  let endowment = 0;
  for (const opening of sector.enterprises) {
    if (agents[opening.ownerId] === undefined)
      throw new Error(`metro-opening-unknown-owner:${opening.enterpriseId}`);
    if (enterprises[opening.enterpriseId] !== undefined)
      throw new Error(`metro-opening-enterprise-exists:${opening.enterpriseId}`);
    const staff = opening.employeeIds.filter((id) => agents[id] !== undefined);
    enterprises[opening.enterpriseId] = {
      enterpriseId: opening.enterpriseId,
      name: opening.name,
      ownerAgentId: asAgentId(opening.ownerId),
      occupationName: opening.occupationName,
      balance: opening.balance,
      inventory: { ...opening.inventory },
      maxEmployees: Math.max(4, staff.length),
      employeeAgentIds: staff.map((id) => asAgentId(id)),
      status: 'active',
      foundedAt: world.clock.now,
      cumulativeSales: 0,
      cumulativePurchases: 0,
      cumulativeWages: 0,
      ownershipShares: { [opening.ownerId]: 1 },
    };
    for (const id of staff) agents[id] = { ...agents[id]!, job: opening.occupationName };
    endowment += opening.balance;
  }
  return {
    ...world,
    agents,
    enterprises,
    moneySupply: Math.round((world.moneySupply + endowment) * 100) / 100,
  };
}

export function foundW4MetroWorldSlice(
  world: WorldProjection,
  definition: TownDefinition,
  enabled: readonly W4FeatureKey[],
): WorldProjection {
  const metro = definition.w4?.metro;
  const on = new Set(enabled.filter((key) => METRO_KEYS.includes(key)));
  if (metro === undefined || on.size === 0) return world;
  let next =
    metro.openingSector === undefined ? world : foundMetroOpeningSector(world, metro.openingSector);
  const state: { -readonly [K in keyof W4MetroState]: W4MetroState[K] } = {};
  if (on.has('tax-collection-v1') && metro.tax !== undefined)
    state.fiscal = {
      ...EMPTY_FISCAL_LEDGER,
      firstIndex: fiscalPeriodIndex(next.clock.now, fiscalCalendar(metro.tax).periodMs),
      calendar: {
        ...(metro.tax.periodDays === undefined ? {} : { periodDays: metro.tax.periodDays }),
        ...(metro.tax.basePeriod === undefined ? {} : { basePeriod: metro.tax.basePeriod }),
      },
    };
  if (on.has('tiered-public-services-v1') && metro.publicServices !== undefined)
    state.services = EMPTY_W4_SERVICES;
  if (on.has('multi-branch-enterprise-v1') && metro.branches !== undefined) {
    const networks: Record<string, BranchNetwork> = {};
    for (const opening of metro.branches.openingNetworks ?? []) {
      if (next.enterprises[opening.enterpriseId] === undefined) continue;
      let network = emptyBranchNetwork(opening.enterpriseId);
      for (const branch of opening.branches)
        network = foldBranchOpened(network, {
          branchId: branch.branchId,
          enterpriseId: opening.enterpriseId,
          placeId: branch.placeId,
          openedAt: next.clock.now,
        });
      networks[opening.enterpriseId] = network;
    }
    state.branches = networks;
  }
  if (on.has('district-administration-v1') && metro.districtAdmin !== undefined)
    state.offices = foundDistrictOffices(next, definition, metro.districtAdmin);
  next = writeW4MetroState(next, state);
  return next;
}
