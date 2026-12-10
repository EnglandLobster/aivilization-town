/**
 * The optional W3 block Ⅰ projection sidecar and the additive payload fields its facts carry.
 *
 * `projection.ts` never changes (RFC W3 §8), so the institutions' committed state lives under one
 * optional key added to the projection the first time a block Ⅰ fact applies. A town that never
 * enables these keys never carries it, so its bytes and replay digest are unchanged; an enabled
 * town rebuilds it from the same committed events.
 *
 * The frozen W3 payloads are a lower bound: every block Ⅰ fact also carries the final record a
 * replay needs (the decided case, claim, measure or holding), so the applier folds and never
 * decides again (AGENTS.md §4). The additive fields are declared here, next to the state they fill.
 */
import type {
  CovenantAward,
  CovenantBreach,
  CovenantRegister,
  CustodyAllocationLine,
  CustodyLedger,
  GrantSuspension,
  JudicialAuctionReading,
  JudicialAuctionTerms,
} from '@aivilization/authority';
import type {
  ClaimRegister,
  ClaimRegisterEntry,
  InsolvencyBallot,
  InsolvencyCase,
  InsolvencyCaseClaim,
  InsolvencyCases,
  InsolvencyGroupTally,
  InsolvencyPath,
} from '@aivilization/credit';
import type {
  ConstitutionMeasure,
  ConstitutionState,
  PublicDebtHolding,
  PublicDebtIssue,
  PublicDebtLedger,
} from '@aivilization/governance';
import type { EnterpriseLedger } from '@aivilization/enterprise';
import type { AccountingTransaction } from '@aivilization/economy';
import type { WorldProjection } from './projection';
import type {
  ClaimAssignedPayload,
  ConstitutionAmendedPayload,
  ConstitutionAmendmentRefusedPayload,
  CovenantBreachRecordedPayload,
  CovenantRegisteredPayload,
  CustodyMovedPayload,
  CustodyOpenedPayload,
  InsolvencyAcceptedPayload,
  InsolvencyClaimFiledPayload,
  InsolvencyClosedPayload,
  InsolvencyDistributionRecordedPayload,
  InsolvencyFiledPayload,
  InsolvencyPlanFiledPayload,
  InsolvencyVotedPayload,
  JudicialAuctionListedPayload,
  JudicialAuctionSettledPayload,
  PublicDebtDefaultedPayload,
  PublicDebtIssuedPayload,
  PublicDebtPaymentMadePayload,
  PublicDebtSubscribedPayload,
  PublicDebtTighteningPayload,
} from './w3Events';

/** One auctioned lot: goods a holder owns that a sale moves to the buyer. */
export type AuctionLot = {
  readonly lotId: string;
  readonly holderId: string;
  readonly commodity: string;
  readonly quantity: number;
};

export type W3AuctionState = {
  readonly terms: JudicialAuctionTerms;
  readonly reading: JudicialAuctionReading;
  readonly lot?: AuctionLot;
  readonly caseId?: string;
  readonly buyerId?: string;
};

export type W3SuspensionState = GrantSuspension & { readonly restoredAt?: number };

export type W3InstitutionState = {
  readonly custody?: CustodyLedger;
  readonly auctions?: Readonly<Record<string, W3AuctionState>>;
  readonly insolvency?: InsolvencyCases;
  readonly suspensions?: Readonly<Record<string, W3SuspensionState>>;
  readonly claims?: ClaimRegister;
  readonly covenants?: CovenantRegister;
  readonly constitution?: ConstitutionState;
  readonly publicDebt?: PublicDebtLedger;
  readonly ledgers?: Readonly<Record<string, EnterpriseLedger>>;
  /** What each institution (or service) has spent from the treasury under the constitution. */
  readonly spent?: Readonly<Record<string, number>>;
};

type WorldProjectionWithInstitutions = WorldProjection & {
  readonly w3Institutions?: W3InstitutionState;
};

/** The sidecar, or undefined on every town that never applied a block Ⅰ fact. */
export function readW3InstitutionState(
  projection: WorldProjection,
): W3InstitutionState | undefined {
  return (projection as WorldProjectionWithInstitutions).w3Institutions;
}

/** Write the sidecar; callers pass the previous slice so unrelated families stay untouched. */
export function writeW3InstitutionState(
  projection: WorldProjection,
  state: W3InstitutionState,
): WorldProjection {
  return { ...projection, w3Institutions: state } as WorldProjectionWithInstitutions;
}

/** Custody balances by account id (the domestic money custody holds). */
export function custodyBalancesOf(projection: WorldProjection): Readonly<Record<string, number>> {
  const custody = readW3InstitutionState(projection)?.custody ?? {};
  return Object.fromEntries(
    Object.keys(custody)
      .sort()
      .map((id) => [id, custody[id]!.balance]),
  );
}

// --- additive payload fields -----------------------------------------------------------------

export type CustodyOpenedFact = CustodyOpenedPayload & { readonly releaserIds: readonly string[] };
export type CustodyMovedFact = CustodyMovedPayload & {
  /** On a withdrawal: who received what (the transaction carries the same lines). */
  readonly allocation?: readonly CustodyAllocationLine[];
  /** The account closes after this movement. */
  readonly closes?: true;
  /** A covenant award paid into custody (deposit) or out of it (withdrawal). */
  readonly covenantAward?: CovenantAward & { readonly covenantId: string };
};
export type AuctionListedFact = JudicialAuctionListedPayload & {
  readonly reading: JudicialAuctionReading;
  readonly lot?: AuctionLot;
  readonly caseId?: string;
  /** The first listing of a liquidation moves the case into `liquidating`. */
  readonly startsLiquidation?: { readonly smallEstate: boolean };
};
export type AuctionSoldFact = JudicialAuctionSettledPayload;
export type InsolvencyFiledFact = InsolvencyFiledPayload & { readonly caseState: InsolvencyCase };
export type InsolvencyAcceptedFact = InsolvencyAcceptedPayload & {
  readonly caseState: InsolvencyCase;
  readonly suspensions: readonly GrantSuspension[];
};
export type InsolvencyClaimFact = InsolvencyClaimFiledPayload & {
  readonly claim: InsolvencyCaseClaim;
  readonly change: 'filed' | 'admitted' | 'disputed' | 'ruled';
};
export type InsolvencyPlanFact = InsolvencyPlanFiledPayload & { readonly votingClosesAt: number };
export type InsolvencyVotedFact = InsolvencyVotedPayload & {
  readonly ballot?: InsolvencyBallot;
  readonly final?: {
    readonly tally: readonly InsolvencyGroupTally[];
    readonly path: InsolvencyPath;
  };
};
export type InsolvencyDistributionFact = InsolvencyDistributionRecordedPayload & {
  readonly fee: number;
  readonly administratorId: string;
  readonly residual: number;
  readonly residualTo: readonly { readonly partyId: string; readonly amount: number }[];
  readonly paidToClaims: number;
  readonly custodyId: string;
};
export type InsolvencyClosedFact = InsolvencyClosedPayload & {
  readonly restoredGrantIds: readonly string[];
  readonly planId?: string;
  /** Claims a reorganization leaves registered (deferred receivables and shares). */
  readonly registeredClaims?: readonly ClaimRegisterEntry[];
};
export type ClaimAssignedFact = ClaimAssignedPayload & {
  readonly entry: ClaimRegisterEntry;
  readonly transaction?: AccountingTransaction;
};
export type CovenantRegisteredFact = CovenantRegisteredPayload & {
  readonly adjudicatorId: string;
  readonly damagesCap: number;
  readonly consideration: number;
  readonly transaction?: AccountingTransaction;
};
export type CovenantBreachFact = CovenantBreachRecordedPayload & {
  readonly breach: CovenantBreach;
};
export type ConstitutionAmendedFact = ConstitutionAmendedPayload & {
  /** The opening constitution, carried by the town's first constitution fact only. */
  readonly opening?: ConstitutionState;
  readonly measure: ConstitutionMeasure;
  readonly ballot?: { readonly voterId: string; readonly approve: boolean };
};
export type ConstitutionRefusedFact = ConstitutionAmendmentRefusedPayload & {
  readonly opening?: ConstitutionState;
  readonly stage: 'promulgation' | 'execution';
};
export type PublicDebtIssuedFact = PublicDebtIssuedPayload & {
  readonly issue: PublicDebtIssue;
  readonly resolutionId: string;
};
export type PublicDebtSubscribedFact = PublicDebtSubscribedPayload & {
  readonly holding: PublicDebtHolding;
};
export type PublicDebtPaymentFact = PublicDebtPaymentMadePayload & {
  readonly issuanceId: string;
  readonly index?: number;
  readonly claimId?: string;
  readonly by: 'treasury' | 'upper-level';
  /** A treasury repayment of the upper level's receivership advance. */
  readonly receiverRepayment?: true;
};
export type PublicDebtDefaultedFact = PublicDebtDefaultedPayload;
export type PublicDebtStatusFact = PublicDebtTighteningPayload & {
  /** Receivership: the arrears the upper level advanced to holders. */
  readonly advance?: number;
};
