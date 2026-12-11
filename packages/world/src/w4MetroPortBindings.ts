/**
 * Block Ⅱ's real bindings of the two W4 ports (W4 block Ⅱ, RFC W4 §6 S5).
 *
 * - `TaxClaimPort`: the fiscal ledger's outstanding arrears against the debtor, one claim per
 *   assessment in cents, each resting on its `TaxArrearsRecorded` fact. A town that keeps no fiscal
 *   ledger (`tax-collection-v1` off) answers from W3's existing source, exactly as the Wave 0 double:
 *   the tax-tier claims lodged in a W3 insolvency case.
 * - `LocatedStockPort`: the branch network's holder at the place (`enterprise:<id>@<branchId>` once
 *   the network is located), else the single pool `enterprise:<id>`.
 *
 * The signatures are Wave 0's; nothing here decides.
 */
import { fiscalTaxClaims } from './handlers/fiscal';
import { locatedStockHolder } from './handlers/branches';
import type { WorldProjection } from './projection';
import type { TownDefinition } from './townDefinition';
import { readW3InstitutionState } from './w3InstitutionSidecar';
import { readW4MetroState } from './w4MetroApplier';
import type { TaxClaimReading, W4Ports } from './w4Ports';

/** W3's existing tax-claim source: tax-tier claims lodged in a W3 case against the debtor. */
function lodgedW3TaxClaims(
  projection: WorldProjection,
  debtorId: string,
  at: number,
): TaxClaimReading[] {
  const cases = readW3InstitutionState(projection)?.insolvency ?? {};
  const claims: TaxClaimReading[] = [];
  for (const record of Object.values(cases)) {
    if (record.record.debtorId !== debtorId) continue;
    for (const claim of Object.values(record.claims))
      if (claim.tier === 'tax' && claim.filedAt <= at && claim.status !== 'rejected')
        claims.push({
          claimId: claim.claimId,
          cents: Math.round(claim.amount * 100),
          factId: claim.factRefs[0] ?? claim.claimId,
        });
  }
  return claims;
}

export function createW4MetroPortBindings(
  projection: WorldProjection,
  definition: Pick<TownDefinition, 'w4'>,
): W4Ports {
  const branchTerms = definition.w4?.metro?.branches;
  return {
    taxClaims: {
      outstandingTaxClaims: (debtorId, at) => {
        const claims =
          readW4MetroState(projection)?.fiscal === undefined
            ? lodgedW3TaxClaims(projection, debtorId, at)
            : [...fiscalTaxClaims(projection, debtorId)];
        return claims.sort((a, b) => a.claimId.localeCompare(b.claimId));
      },
    },
    locatedStock: {
      stockHolderOf: (enterpriseId, placeId) =>
        locatedStockHolder(projection, branchTerms, enterpriseId, placeId),
    },
  };
}
