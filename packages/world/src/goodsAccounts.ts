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

/** Whoever has ordinary houses built and lets homes in them: outside the town, as a party to a lease. */
export const BUILDERS_PARTY = 'house-builders';
export const BUILDERS_OUTSIDE = 'external:house-builders';
