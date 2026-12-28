/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'agent already belongs to enterprise': null;
    'agent is not an enterprise employee': null;
    'already-employed': { readonly job: string };
    'already-in-this-place': null;
    'already-making': null;
    'current-operational-employment-required': null;
    'delegated-manager-must-be-employee': null;
    'earned-wage-revision-conflict': null;
    'enterprise has not published a job posting': null;
    'job-named-as-a-public-post': { readonly occupation: string };
    'enterprise is already closed': null;
    'enterprise is bankrupt or closed': null;
    'enterprise is closed': null;
    'enterprise is not active': null;
    'enterprise job posting has no open slots': null;
    'enterprise-let-them-go': null;
    'enterprise-earned-obligations-require-settlement': null;
    'no-payable-earned-wage': null;
    /** The workplace holds this many people at work. */
    'workplace-too-small': { readonly holds: number };
    'only-owner-may-change-managers': null;
    'only-owner-may-change-piece-bonus': null;
    'recipe-not-of-this-trade': null;
    'state-owned-enterprise-has-no-partners': null;
    'state-owned-enterprise-cannot-close': null;
    'unknown-recipe': null;
    'enterprise-owner-only': null;
    /** Held by several: these have not signed what takes all of them. */
    'firm-needs-everybody': { readonly waitingFor: readonly string[] };
    'partners:named-twice': null;
    'partners:shares-do-not-add-up': { readonly percent: number };
    'partners:too-many': { readonly max: number };
    'partners:whoever-runs-it-holds-a-share': { readonly personId: string };
    'partners:takes-above-cash': { readonly cashCents: number };
    'partners:holder-left-out': null;
    'own-earned-wage-required': null;
    'enterprise-is-closed': null;
    'capital-out-of-range': { readonly fromCents: number; readonly toCents: number };
    /** Firm owes money or loans it cannot pay in full; ordinary closure would leave them behind. */
    'firm-close-insolvent': {
      readonly owedCents: number;
      readonly cashCents: number;
    };
    'bankruptcy-in-progress': { readonly caseId: string };
    'bankruptcy-not-creditor-voter': { readonly caseId: string };
    'bankruptcy-plan-not-open': { readonly caseId: string };
    'bankruptcy-not-insolvent': {
      readonly liabilitiesCents: number;
      readonly assetsCents: number;
      readonly overdueCents: number;
    };
    'bankruptcy-not-party': { readonly enterpriseId: string };
    'bankruptcy-no-plan-terms': null;
  }
}
