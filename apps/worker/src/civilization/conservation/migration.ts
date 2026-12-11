/**
 * W5 block Ⅱ's custody contribution (RFC W5 §4, §6 S12): travel cash and people in journey, folded from the
 * civilization ledger. Block Ⅱ owns this file. Wave 0 contributes nothing.
 */
import { EMPTY_CIV_CUSTODY } from '@aivilization/sim-core';
import type { CivCustodyContributionPort } from '@aivilization/world';

export const MIGRATION_CUSTODY: CivCustodyContributionPort = {
  custodyOf: () => EMPTY_CIV_CUSTODY,
};
