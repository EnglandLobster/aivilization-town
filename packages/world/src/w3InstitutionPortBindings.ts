/**
 * Block Ⅰ's real bindings of its six W3 ports (custody, judicial auction, insolvency, rights
 * holder, constitution and higher law) over the committed projection (RFC W3 §7 W3.2, §8).
 *
 * The final merge composes these with blocks Ⅱ and Ⅲ into `w3PortBindings.ts`. Every answer is a
 * read of committed state or a pure decision over it: no clock, no randomness, no I/O.
 */
import {
  openingConstitution,
  firstHigherLawViolation,
  type ConstitutionTerms,
  type HigherLawTerms,
} from '@aivilization/governance';
import {
  insolvencyStayActive,
  registeredHolder,
  type InsolvencyStatus,
} from '@aivilization/credit';
import type { WorldProjection } from './projection';
import type { W3Ports } from './w3Ports';
import { readW3InstitutionState } from './w3InstitutionSidecar';

export type W3InstitutionPorts = Pick<
  W3Ports,
  'custody' | 'auction' | 'insolvency' | 'rightsHolder' | 'constitution' | 'higherLaw'
>;

/** Bind the six block Ⅰ ports to one committed projection. */
export function createW3InstitutionPorts(
  projection: WorldProjection,
  terms: { readonly constitution?: ConstitutionTerms; readonly higherLaw?: HigherLawTerms },
): W3InstitutionPorts {
  const state = readW3InstitutionState(projection);
  const constitution =
    state?.constitution ??
    (terms.constitution === undefined ? undefined : openingConstitution(terms.constitution));
  return {
    custody: {
      exists: (custodyId) => state?.custody?.[custodyId] !== undefined,
      balanceOf: (request) => state?.custody?.[request.custodyId]?.balance ?? 0,
      inMoneySupply: (custodyId) => state?.custody?.[custodyId]?.account.inCirculation === true,
    },
    auction: {
      readingFor: (auctionId) => state?.auctions?.[auctionId]?.reading,
    },
    insolvency: {
      recordFor: (request) => state?.insolvency?.[request.caseId]?.record,
      statusOf: (caseId): InsolvencyStatus | undefined =>
        state?.insolvency?.[caseId]?.record.status,
      isIndividualRecoverySuspended: (caseId) => insolvencyStayActive(state?.insolvency?.[caseId]),
    },
    rightsHolder: {
      holderOf: (claimId) => {
        const entry = state?.claims?.entries[claimId];
        return entry === undefined
          ? undefined
          : registeredHolder(state?.claims, claimId, entry.originalCreditorId);
      },
    },
    constitution: {
      currentComponentIds: () => Object.keys(constitution?.components ?? {}).sort(),
      isComponentKindAllowed: () => constitution !== undefined,
    },
    higherLaw: {
      firstViolation: (request) => {
        if (terms.higherLaw === undefined) return undefined;
        const change = request.change as Parameters<typeof firstHigherLawViolation>[1];
        const violation = firstHigherLawViolation(terms.higherLaw, change, {
          current: constitution?.components ?? {},
        });
        return violation === undefined
          ? undefined
          : { ruleId: violation.ruleId, stage: request.stage };
      },
    },
  };
}
