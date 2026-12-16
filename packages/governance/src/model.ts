import type { PrincipalControlRequest, PrincipalOperationRequest } from '@aivilization/authority';
import type { PublicBankTerms } from '@aivilization/credit';
import type {
  ResidentImmigrationLimits,
  TaxPolicy,
  PublicBudgetPolicy,
  SafetyNetSubsidyPolicy,
  PublicEmploymentTerms,
  PublicHousingTerms,
  PublicReliefTerms,
  PublicTransitTerms,
  PublicServicesTerms,
  LogisticsTerms,
  PublicTransitScale,
  PublicServicesScale,
} from '@aivilization/society';
import type { CourtScale } from './courts';
import type { LiveElectorateRule } from './electorate';
import type { OfficeNotice } from './officeNotice';
import type { OfficeChecks, OfficeScale } from './offices';
import type { TownRuleSetTerms } from './townRules';
import type {
  PublicCommonsRuleTerms,
  PublicLandTenureTerms,
  PublicSectorTaxTerms,
  PublicStateOwnedTerms,
} from './publicParameters';

/** Authorization and attributed procedure facts only. Money and enacted policy remain in their owning domains. */
/**
 * v2: the proposal cap counts live proposals (voting, or approved and still executable); objections
 * are capped per proposal instead of sharing the town-wide proposal count.
 */
export const PUBLIC_GOVERNANCE_POLICY = {
  version: 'resident-public-governance-v2',
  minimumBudgetCadenceMs: 60000,
  maxLiveProposals: 10000,
  maxObjectionsPerProposal: 10000,
  maxVotingMs: 30 * 86400000,
  maxExecutionMs: 30 * 86400000,
  maxVoteChanges: 100,
} as const;
export type PublicProcedure = {
  readonly electorate: readonly string[];
  readonly minimumTurnout: number;
  readonly minimumYes: number;
  readonly allowVoteChanges: boolean;
  readonly minimumVotingMs: number;
  readonly maximumVotingMs: number;
  readonly executionWindowMs: number;
  readonly executors: 'electorate' | readonly string[];
  /**
   * public-electorate-live-v1: when present, each proposal snapshots the residents present when it
   * opens and counts only those still in town at the close, against shares instead of head counts.
   * Absent: the founding fixed roster and its head counts, unchanged.
   */
  readonly electorateRule?: LiveElectorateRule;
};
/** A public money account: the treasury, or one public budget account named by its service. */
export type PublicMoneyAccount =
  | { readonly kind: 'treasury' }
  | { readonly kind: 'budget'; readonly service: string };
/** Who a public payment credits: a living resident, an open enterprise, a collective's common account, or public money. */
export type PublicPaymentRecipient =
  | PublicMoneyAccount
  | { readonly kind: 'resident'; readonly id: string }
  | { readonly kind: 'enterprise'; readonly id: string }
  | { readonly kind: 'common-account'; readonly id: string };
export type PublicAction =
  | {
      /** town-courts-v1: the court's parameters (filing fee, payment cap, pending limit, docket). */
      readonly kind: 'set-courts';
      readonly expectedRevision: number;
      readonly terms: CourtTerms;
    }
  | {
      /**
       * town-courts-v1, the judge's office only: rule on a pending case at its exact revision. The
       * remedy is executed by code in the same commit.
       */
      readonly kind: 'rule-case';
      readonly caseId: string;
      readonly expectedRevision: number;
      readonly remedy: CourtRemedy;
    }
  | {
      /** public-offices-v1: the bank governor's lever (deposit and loan rates, reserve ratio). */
      readonly kind: 'set-bank';
      readonly expectedRevision: number;
      readonly terms: PublicBankTerms;
    }
  | {
      /** public-offices-v1 with resident-immigration-v1: daily arrivals and the population ceiling. */
      readonly kind: 'set-immigration';
      readonly expectedRevision: number;
      readonly terms: ResidentImmigrationLimits;
    }
  | {
      /**
       * resident-driven-provision-v1: the public relief terms (off with amount 0). Paid by the code
       * at each daily boundary from the treasury to living residents who qualify; it creates nothing.
       */
      readonly kind: 'set-relief';
      readonly expectedRevision: number;
      readonly terms: PublicReliefTerms;
    }
  | {
      /**
       * town-transit-v1: the transit network's fare, headway (0 suspends), seats, speed and
       * operating cost per departure, within bounds in code. From the next departure; booked rides
       * keep theirs.
       */
      readonly kind: 'set-transit';
      readonly expectedRevision: number;
      readonly terms: PublicTransitTerms;
    }
  | {
      /**
       * public-services-v1: every public occupation's hourly wage and the hospital's terms (care
       * fee, public share, admissions per hour), complete and within code-enforced bounds.
       */
      readonly kind: 'set-services';
      readonly expectedRevision: number;
      readonly terms: PublicServicesTerms;
    }
  | {
      /**
       * town-logistics-v1: the parcel network's fees, speed factors, daily capacity per tier and
       * holding period, each within code bounds; from execution onward for new parcels.
       */
      readonly kind: 'set-logistics';
      readonly expectedRevision: number;
      readonly terms: LogisticsTerms;
    }
  | {
      /** public-offices-v1, direct procedure only: vacate a seat; its election closes a day later. */
      readonly kind: 'remove-officer';
      readonly officeId: string;
      readonly holderId: string;
      readonly reason: string;
    }
  | {
      /** One whole transfer of existing public money at execution; purpose is attributed text with no effect. */
      readonly kind: 'pay';
      readonly source: PublicMoneyAccount;
      readonly recipient: PublicPaymentRecipient;
      readonly amount: number;
      readonly purpose: string;
    }
  | {
      readonly kind: 'manage-resource';
      readonly expectedRevision: number;
      readonly request: PrincipalOperationRequest;
    }
  | {
      readonly kind: 'control-resource';
      readonly expectedRevision: number;
      readonly request: PrincipalControlRequest;
    }
  | {
      readonly kind: 'set-housing';
      readonly expectedRevision: number;
      readonly terms: PublicHousingTerms;
    }
  | {
      readonly kind: 'set-employment';
      readonly expectedRevision: number;
      readonly terms: PublicEmploymentTerms;
    }
  | {
      readonly kind: 'set-tax';
      readonly expectedRevision: number;
      readonly terms: Omit<TaxPolicy, 'policyVersion' | 'source'>;
    }
  | {
      readonly kind: 'set-budget';
      readonly expectedRevision: number;
      readonly terms: Omit<PublicBudgetPolicy, 'policyVersion'>;
    }
  | {
      readonly kind: 'set-subsidy';
      readonly expectedRevision: number;
      readonly terms: SafetyNetSubsidyPolicy;
    }
  | {
      /**
       * `land-tenure-v1`: the public land-grant policy — term, least premium and use a parcel's
       * use right may be granted under. The decision names no parcel and no beneficiary; the grant
       * itself is a separate public act against a bidder.
       */
      readonly kind: 'set-land-tenure';
      readonly expectedRevision: number;
      readonly terms: PublicLandTenureTerms;
    }
  | {
      /**
       * `sector-tax-v1`: the industry-tag schedule a town collects. W1 refuses a negative rate
       * (a subsidy is a W2 feature); the threshold and basis-point range are code bounds.
       */
      readonly kind: 'set-sector-tax';
      readonly expectedRevision: number;
      readonly terms: PublicSectorTaxTerms;
    }
  | {
      /**
       * `metered-access-v1`: town-enacted commons access rules (open vs metered quota, fee and
       * deposit) for one public natural-resource parcel.
       */
      readonly kind: 'set-commons-rules';
      readonly expectedRevision: number;
      readonly terms: PublicCommonsRuleTerms;
    }
  | {
      /**
       * `state-owned-v1`: town-enacted governance terms for a state-owned public-utility
       * enterprise (appointed manager, daily fiscal loss-coverage ceiling, cash floor, and
       * regulated retail price band).
       */
      readonly kind: 'set-state-owned';
      readonly expectedRevision: number;
      readonly terms: PublicStateOwnedTerms;
    }
  | {
      /**
       * `town-rules-v1`: generic town rules (market days, stall fees, limits …) as one complete
       * values map, checked against the definition's rule entries when the decision is made.
       */
      readonly kind: 'set-town-rule';
      readonly expectedRevision: number;
      readonly terms: TownRuleSetTerms;
    }
  | {
      readonly kind: 'set-procedure';
      readonly expectedRevision: number;
      readonly terms: PublicProcedure;
    }
  | {
      readonly kind: 'invalidate-decision';
      readonly proposalId: string;
      readonly expectedRevision: number;
      readonly reason: string;
    };
export type PublicJurisdictionGrant = {
  readonly id: string;
  readonly source: {
    readonly kind: 'explicit-scenario-grant';
    readonly version: string;
    readonly description: string;
  };
  readonly residents: readonly string[];
  readonly actions: readonly PublicAction['kind'][];
  readonly employment?: typeof PUBLIC_EMPLOYMENT_GRANT;
  readonly housing?: typeof PUBLIC_HOUSING_GRANT;
  readonly construction?: typeof PUBLIC_CONSTRUCTION_PRINCIPALS_GRANT;
  readonly resourceCustody?: typeof PUBLIC_RESOURCE_CUSTODY_GRANT;
  readonly payments?: typeof PUBLIC_PAYMENTS_GRANT;
  readonly offices?: PublicOfficesGrant;
  readonly relief?: typeof PUBLIC_RELIEF_GRANT;
  readonly transit?: PublicTransitGrant;
  readonly services?: PublicServicesGrant;
  readonly logistics?: typeof PUBLIC_LOGISTICS_GRANT;
  readonly courts?: PublicCourtsGrant;
};
/**
 * A grant whose institution a town's definition scales (town-courts-v2, public-offices-v2,
 * town-transit-v2, public-services-v2): the v1 grant, or the same grant under the scaled version
 * with the scale the institution's terms are bounded by, so a decision is checked against it.
 */
export type ScaledGrant<G extends { readonly version: string }, V extends string, S> =
  | G
  | (Omit<G, 'version'> & { readonly version: V; readonly scale: S });
/** town-courts-v3 is town-courts-v2 with the ruling checks of `decideCourtRuling`. */
export type PublicCourtsGrant = ScaledGrant<
  typeof PUBLIC_COURTS_GRANT,
  'town-courts-v2' | 'town-courts-v3',
  CourtScale
>;
/** public-offices-v3 records the checks its offices are held to beside the scale. */
export type PublicOfficesGrant =
  | ScaledGrant<typeof PUBLIC_OFFICES_GRANT, 'public-offices-v2', OfficeScale>
  | (Omit<typeof PUBLIC_OFFICES_GRANT, 'version'> & {
      readonly version: 'public-offices-v3';
      readonly scale: OfficeScale;
      readonly checks: OfficeChecks;
    })
  | (Omit<typeof PUBLIC_OFFICES_GRANT, 'version'> & {
      readonly version: 'public-offices-v4';
      readonly scale: OfficeScale;
      readonly checks: OfficeChecks;
      readonly notice: OfficeNotice;
    });
export type PublicTransitGrant = ScaledGrant<
  typeof PUBLIC_TRANSIT_GRANT,
  'town-transit-v2',
  PublicTransitScale
>;
export type PublicServicesGrant = ScaledGrant<
  typeof PUBLIC_SERVICES_GRANT,
  'public-services-v2',
  PublicServicesScale
>;
/** The scale a grant records (undefined for a v1 grant). */
export function grantScale<G extends { readonly version: string }, V extends string, S>(
  grant: ScaledGrant<G, V, S>,
): S | undefined {
  return 'scale' in grant ? grant.scale : undefined;
}
/**
 * town-transit-v1: the transit network is provided and kept running by the code; its terms are a
 * public setting residents change. Fares go to the treasury; operating costs are paid from the
 * infrastructure budget account, then the treasury, or the departure is cancelled.
 */
export const PUBLIC_TRANSIT_GRANT = {
  version: 'town-transit-v1',
  source: 'explicit-scenario-extension',
  scope: 'public-transit-terms',
  effect: 'from-the-next-departure',
} as const;
/**
 * public-services-v1: the electorate (and the office that lists it) may set public wages and the
 * hospital's terms (`set-services`); budget accounts pay the services they are named for.
 */
export const PUBLIC_SERVICES_GRANT = {
  version: 'public-services-v1',
  source: 'explicit-scenario-extension',
  scope: 'public-wages-and-care-terms',
  effect: 'from-execution-time',
} as const;
/**
 * town-logistics-v1: the parcel network is infrastructure the code runs; its terms are a public
 * setting residents enact (`set-logistics`), applying to parcels sent from then on.
 */
export const PUBLIC_LOGISTICS_GRANT = {
  version: 'town-logistics-v1',
  source: 'explicit-scenario-extension',
  scope: 'parcel-network-fees-speed-capacity-holding',
  effect: 'for-parcels-sent-from-execution',
} as const;
/**
 * town-courts-v1: a public court. Its parameters are a public setting (`set-courts`); its rulings
 * are acts of an elected judge (`rule-case`, office only), executed at once and reversible like any
 * other office act (money already moved is not clawed back).
 */
export const PUBLIC_COURTS_GRANT = {
  version: 'town-courts-v1',
  source: 'explicit-scenario-extension',
  scope: 'court-terms-and-rulings-on-commerce-records',
  effect: 'ruling-executed-at-once-public-and-reversible-by-direct-procedure',
} as const;
/**
 * resident-driven-provision-v1: relief is a public setting residents enact; the code only pays
 * what the enacted terms say, from existing treasury money, at each daily boundary.
 */
export const PUBLIC_RELIEF_GRANT = {
  version: 'resident-driven-provision-v1',
  source: 'explicit-scenario-extension',
  scope: 'public-relief-terms-paid-from-treasury',
  effect: 'from-the-next-daily-boundary',
} as const;
/**
 * Preset public offices filled by election (public-offices-v1): a holder issues the actions their
 * office holds alone and at once, through the same validation and execution as a voted decision.
 */
export const PUBLIC_OFFICES_GRANT = {
  version: 'public-offices-v1',
  source: 'explicit-scenario-extension',
  scope: 'elected-holders-issue-listed-public-actions',
  effect: 'at-once-public-and-reversible-by-direct-procedure',
} as const;
/**
 * Residents may vote to pay existing public money (treasury or a budget account) to a named
 * recipient. Whole or refused at execution: never partial, never debt; nothing recurring.
 */
export const PUBLIC_PAYMENTS_GRANT = {
  version: 'resident-public-payments-v1',
  source: 'explicit-scenario-extension',
  scope: 'existing-public-money-to-named-recipient',
  effect: 'one-whole-transfer-at-execution',
} as const;
export const PUBLIC_RESOURCE_CUSTODY_GRANT = {
  version: 'public-resource-custody-v2',
  source: 'explicit-scenario-extension',
  resourceKinds: ['stock', 'premises'],
  scope: 'exact-control-or-operation-not-personal-participation',
} as const;
export const PUBLIC_HOUSING_GRANT = {
  version: 'resident-public-housing-v1',
  source: 'explicit-scenario-extension',
  scope: 'initial-housing-service-tariff-and-upgrade-eligibility',
  effect: 'from-execution-time',
} as const;
export const PUBLIC_EMPLOYMENT_GRANT = {
  version: 'resident-public-employment-rules-v1',
  source: 'explicit-scenario-extension',
  scope: 'existing-public-recruitment',
  effect: 'next-recruitment-cycle',
} as const;
export type PublicVote = {
  readonly actorId: string;
  readonly choice: 'yes' | 'no' | 'abstain';
  readonly at: number;
};
export type PublicProposal = {
  readonly id: string;
  readonly revision: number;
  readonly authorId: string;
  readonly text: string;
  readonly action: PublicAction;
  readonly procedureRevision: number;
  readonly procedure: PublicProcedure;
  readonly createdAt: number;
  readonly closesAt: number;
  readonly expiresAt: number;
  readonly votes: Readonly<Record<string, PublicVote>>;
  readonly voteChanges: Readonly<Record<string, number>>;
  readonly status: 'voting' | 'approved' | 'rejected' | 'withdrawn' | 'executed' | 'invalidated';
  readonly closedAt?: number;
  readonly closedBy?: string;
  readonly result?: { readonly yes: number; readonly no: number; readonly abstain: number };
  readonly executedAt?: number;
  readonly executedBy?: string;
  readonly effectIds?: readonly string[];
  readonly invalidatedByProposal?: string;
};
/** Voting, or approved and still inside its execution window: what a new proposal competes with. */
export function livePublicProposals(s: PublicGovernanceState, at: number): number {
  let n = 0;
  for (const p of Object.values(s.proposals))
    if (p.status === 'voting' || (p.status === 'approved' && p.expiresAt > at)) n++;
  return n;
}
export function publicObjectionsOn(s: PublicGovernanceState, proposalId: string): number {
  let n = 0;
  for (const o of Object.values(s.objections)) if (o.proposalId === proposalId) n++;
  return n;
}
export type PublicObjection = {
  readonly id: string;
  readonly proposalId: string;
  readonly actorId: string;
  readonly text: string;
  readonly at: number;
};
export type PublicGovernanceState = {
  readonly policy: typeof PUBLIC_GOVERNANCE_POLICY;
  readonly grant: PublicJurisdictionGrant;
  readonly procedure: PublicProcedure;
  readonly procedureRevision: number;
  readonly proposals: Readonly<Record<string, PublicProposal>>;
  readonly objections: Readonly<Record<string, PublicObjection>>;
  /** public-offices-v1; absent: no offices. */
  readonly offices?: PublicOfficesState;
};
export type PublicGovernanceEvent =
  | PublicOfficeEvent
  | { readonly type: 'PublicProposalOpened'; readonly proposal: PublicProposal }
  | {
      readonly type: 'PublicVoteRecorded';
      readonly proposalId: string;
      readonly previousRevision: number;
      readonly vote: PublicVote;
    }
  | {
      readonly type: 'PublicBallotClosed';
      readonly proposalId: string;
      readonly previousRevision: number;
      readonly actorId: string;
      readonly at: number;
      readonly approved: boolean;
      readonly counts: NonNullable<PublicProposal['result']>;
      /**
       * resident-vitality-v1: present when a listed voter has died. The ballots of the living, and
       * the electorate still alive, that `approved` was decided on; the dead stop counting.
       */
      readonly living?: {
        readonly electorate: number;
        readonly counts: NonNullable<PublicProposal['result']>;
      };
    }
  | {
      readonly type: 'PublicProposalWithdrawn';
      readonly proposalId: string;
      readonly previousRevision: number;
      readonly actorId: string;
      readonly at: number;
    }
  | {
      readonly type: 'PublicDecisionExecuted';
      readonly proposalId: string;
      readonly previousRevision: number;
      readonly actorId: string;
      readonly at: number;
      readonly effectIds: readonly string[];
    }
  | {
      readonly type: 'PublicProcedureChanged';
      readonly proposalId: string;
      readonly previousRevision: number;
      readonly procedure: PublicProcedure;
    }
  | {
      readonly type: 'PublicDecisionInvalidated';
      readonly proposalId: string;
      readonly previousRevision: number;
      readonly byProposalId: string;
    }
  | { readonly type: 'PublicObjectionRecorded'; readonly objection: PublicObjection };
export type PublicCommand =
  | {
      readonly type: 'propose';
      readonly id: string;
      readonly text: string;
      readonly action: PublicAction;
      readonly closesAt: number;
      readonly expectedProcedureRevision: number;
    }
  | {
      readonly type: 'vote';
      readonly id: string;
      readonly expectedRevision: number;
      readonly choice: PublicVote['choice'];
    }
  | { readonly type: 'close' | 'withdraw'; readonly id: string; readonly expectedRevision: number }
  | {
      readonly type: 'object';
      readonly id: string;
      readonly proposalId: string;
      readonly text: string;
    };
export type PublicDecision =
  | { readonly accepted: true; readonly events: readonly PublicGovernanceEvent[] }
  | { readonly accepted: false; readonly reason: string };

export const PUBLIC_CONSTRUCTION_PRINCIPALS_GRANT = {
  version: 'public-construction-principals-v1',
  source: 'explicit-scenario-extension',
  resourceKinds: ['construction-site', 'construction-project'],
  scope: 'exact-project-authority-not-personal-labor',
} as const;
import type { PublicOfficeEvent, PublicOfficesState } from './offices';
import type { CourtRemedy, CourtTerms } from './courts';
