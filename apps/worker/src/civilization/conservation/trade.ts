/**
 * W5 block Ⅰ's custody contribution (RFC W5 §4, §6 S12): escrow and goods in transit, folded from the
 * civilization ledger. Block Ⅰ owns this file. Wave 0 contributes nothing.
 */
import { EMPTY_CIV_CUSTODY } from '@aivilization/sim-core';
import type { CivCustodyContributionPort } from '@aivilization/world';

export const TRADE_CUSTODY: CivCustodyContributionPort = {
  custodyOf: () => EMPTY_CIV_CUSTODY,
};
