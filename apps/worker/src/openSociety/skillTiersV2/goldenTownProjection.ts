/**
 * The deterministic starting projection for the Track H golden-town v2 script.
 *
 * It is the committed 24-person fixture with real agent and enterprise balances, so partnership
 * contributions, distributions, guarantee recourse and vocational fees can be proved to move real
 * money. It is a scripted fixture, not a live town and not a scale claim.
 */
import { asAgentId, asLocationId } from '@aivilization/sim-core';
import {
  createWorldProjection,
  type WorldEnterpriseState,
  type WorldProjection,
} from '@aivilization/world';
import { w2aCountyFixture } from '../goldenTown/w2aCountyFixture';

export const TRACK_H_SIMULATION_ID = 'golden-town-v2-track-h';
export const TRACK_H_SEED = 'county-2024-v2-seed-1';

export const H_AGENT_BALANCE_OVERRIDES: Readonly<Record<string, number>> = {
  'r-zhou-mianxiang': 5_000,
  'r-wu-tang': 3_000,
  'r-chen-dashan': 150,
  'r-li-qi': 320,
  'r-zheng-xiaopu': 1_000,
  'r-chen-xiaohe': 500,
  'r-wang-xiu': 700,
};

export const H_ENTERPRISE_BALANCE_OVERRIDES: Readonly<Record<string, number>> = {
  'e-noodle': 2_000,
  'e-school': 600,
  'e-repair': 400,
};

const DEFAULT_AGENT_BALANCE = 100;
const DEFAULT_ENTERPRISE_BALANCE = 800;

const ENTERPRISE_OCCUPATION: Readonly<Record<string, string>> = {
  'e-noodle': 'food',
  'e-tea': 'food',
  'e-inn': 'lodging',
  'e-tailor': 'tailoring',
  'e-repair': 'repair',
  'e-grocery': 'retail',
  'e-kiln': 'kiln',
  'e-school': 'education',
};

function enterpriseOf(enterpriseId: string, ownerAgentId: string): WorldEnterpriseState {
  return {
    enterpriseId,
    name: enterpriseId,
    ownerAgentId: asAgentId(ownerAgentId),
    occupationName: ENTERPRISE_OCCUPATION[enterpriseId] ?? 'trade',
    balance: H_ENTERPRISE_BALANCE_OVERRIDES[enterpriseId] ?? DEFAULT_ENTERPRISE_BALANCE,
    inventory: {},
    maxEmployees: 4,
    employeeAgentIds: [],
    status: 'active',
    foundedAt: 0,
    cumulativeSales: 0,
    cumulativePurchases: 0,
    cumulativeWages: 0,
    ...(enterpriseId === 'e-noodle'
      ? { ownershipShares: { 'r-zhou-mianxiang': 0.6, 'r-wu-tang': 0.4 } }
      : {}),
  };
}

/** Build the deterministic genesis projection used by every Track H test. */
export function createTrackHGoldenTownProjection(): WorldProjection {
  const fixture = w2aCountyFixture();
  const placeIds = [
    ...new Set([
      ...fixture.nameTables.places,
      ...fixture.people.map((person) => person.placeId),
      ...fixture.waste.stops,
    ]),
  ].sort();
  const locations = placeIds.map((locationId) => ({
    locationId: asLocationId(locationId),
    name: locationId,
    kind: 'production' as const,
    activityAffinities: [],
    capacity: null,
  }));
  const agents = fixture.people.map((person) => ({
    agentId: asAgentId(person.id),
    locationId: asLocationId(person.placeId),
    physiology: { energy: 100, satiety: 100, health: 100 },
    educationScore: 0,
    balance: H_AGENT_BALANCE_OVERRIDES[person.id] ?? DEFAULT_AGENT_BALANCE,
    residentialTier: 1,
    job: person.role,
    inventory: {},
  }));
  const enterprises = fixture.enterprises.map((enterprise) =>
    enterpriseOf(enterprise.enterpriseId, enterprise.managerId ?? enterprise.memberIds[0] ?? ''),
  );
  const agentTotal = agents.reduce((sum, agent) => sum + agent.balance, 0);
  const enterpriseTotal = enterprises.reduce((sum, enterprise) => sum + enterprise.balance, 0);
  return createWorldProjection({
    agents,
    enterprises,
    locations,
    moneySupply: agentTotal + enterpriseTotal,
    clock: { now: 0, tickDurationMs: 1_000 },
  });
}

/** Circulating money in a projection: agent balances + enterprise balances + treasury. */
export function circulatingTotal(projection: WorldProjection): number {
  const agents = Object.values(projection.agents).reduce((sum, agent) => sum + agent.balance, 0);
  const enterprises = Object.values(projection.enterprises).reduce(
    (sum, enterprise) => sum + enterprise.balance,
    0,
  );
  const treasury = projection.treasury ?? 0;
  return agents + enterprises + treasury;
}
