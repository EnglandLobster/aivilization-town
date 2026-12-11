/**
 * Block Ⅱ's bindings of the two W4 ports (W4 Wave 0 skeleton, RFC W4 §6 S5).
 *
 * Both ports are block Ⅱ's to answer. Wave 0 answers from what already exists: the tax claims are
 * W3's existing source (tax-tier claims lodged in a W3 insolvency case against the debtor, in
 * cents) and stock sits in the enterprise's single pool. Block Ⅱ replaces the bodies with the
 * fiscal ledger and the branch network; the signature does not change.
 */
import type { WorldProjection } from './projection';
import type { TownDefinition } from './townDefinition';
import { readW3InstitutionState } from './w3InstitutionSidecar';
import type { TaxClaimReading, W4Ports } from './w4Ports';

export function createW4MetroPortBindings(
  projection: WorldProjection,
  definition: Pick<TownDefinition, 'w4'>,
): W4Ports {
  void definition;
  return {
    taxClaims: {
      outstandingTaxClaims: (debtorId, at) => {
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
        return claims.sort((a, b) => a.claimId.localeCompare(b.claimId));
      },
    },
    locatedStock: { stockHolderOf: (enterpriseId) => `enterprise:${enterpriseId}` },
  };
}
