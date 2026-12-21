/**
 * Goods accounts a party can hold: a resident's inventory, an enterprise's inventory
 * (`enterprise:<id>` or the enterprise id in service orders) and the town public account's goods
 * (`public`, beside the treasury). Money still moves only through balanced transfers; this helper
 * reads and writes the goods side without deciding ownership or authorization.
 */
import { normalizeInventoryQuantity } from '@aivilization/economy';
import type { WorldProjection } from './projection';

export const TOWN_PARTY = 'public';
export const ENTERPRISE_PARTY_PREFIX = 'enterprise:';

export const enterprisePartyId = (enterpriseId: string): string =>
  `${ENTERPRISE_PARTY_PREFIX}${enterpriseId}`;

export const parseEnterprisePartyId = (partyId: string | undefined): string | undefined =>
  partyId !== undefined && partyId.startsWith(ENTERPRISE_PARTY_PREFIX)
    ? partyId.slice(ENTERPRISE_PARTY_PREFIX.length)
    : undefined;

const enterpriseIdOf = (world: WorldProjection, partyId: string): string | undefined => {
  const prefixed = parseEnterprisePartyId(partyId);
  if (prefixed !== undefined)
    return world.enterprises[prefixed] !== undefined ? prefixed : undefined;
  return world.agents[partyId] === undefined && world.enterprises[partyId] !== undefined
    ? partyId
    : undefined;
};

/** The party's goods holding, or undefined when no such account exists. */
export function partyInventoryOf(
  world: WorldProjection,
  partyId: string,
): Readonly<Record<string, number>> | undefined {
  const agent = world.agents[partyId];
  if (agent !== undefined) return agent.inventory;
  if (partyId === TOWN_PARTY) return world.publicInventory ?? {};
  const enterpriseId = enterpriseIdOf(world, partyId);
  return enterpriseId === undefined ? undefined : world.enterprises[enterpriseId]!.inventory;
}

export function withPartyInventory(
  world: WorldProjection,
  partyId: string,
  inventory: Readonly<Record<string, number>>,
): WorldProjection | undefined {
  const agent = world.agents[partyId];
  if (agent !== undefined)
    return {
      ...world,
      agents: { ...world.agents, [partyId]: { ...agent, inventory } },
    };
  if (partyId === TOWN_PARTY) return { ...world, publicInventory: { ...inventory } };
  const enterpriseId = enterpriseIdOf(world, partyId);
  if (enterpriseId === undefined) return undefined;
  const enterprise = world.enterprises[enterpriseId]!;
  return {
    ...world,
    enterprises: {
      ...world.enterprises,
      [enterpriseId]: { ...enterprise, inventory },
    },
  };
}

/** Move a quantity into (+) or out of (-) a party's goods account; returns a stable reason on failure. */
export function adjustPartyInventory(
  world: WorldProjection,
  partyId: string,
  commodity: string,
  delta: number,
): WorldProjection | string {
  const inventory = partyInventoryOf(world, partyId);
  if (inventory === undefined) return `goods-unknown-party:${partyId}`;
  const rawNext = (inventory[commodity] ?? 0) + delta;
  if (rawNext < -1e-9) return `goods-short:${partyId}:${commodity}`;
  const next = normalizeInventoryQuantity(rawNext);
  const updated: Record<string, number> = { ...inventory };
  if (next === 0) delete updated[commodity];
  else updated[commodity] = next;
  const written = withPartyInventory(world, partyId, updated);
  return written ?? `goods-unknown-party:${partyId}`;
}
