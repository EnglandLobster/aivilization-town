/**
 * Stage 2 household primitives (`household-registry-v1`). A partnership or kin link is a mutual
 * agreement: one side proposes, the other accepts that exact revision; either side may end it
 * alone and at once. The registry records the agreement, never an affection score, a match or an
 * automatic decision. Money moves only through the existing double-entry paths when an agreement
 * (cost share, care, payment limit) falls due.
 *
 * Wave 0 fixed the shapes; Track T5 fills the domain decisions, the settlement and the tools.
 * Evidence level: `脚本`.
 */

export type HouseholdAgreementKind = 'cost-share' | 'care' | 'payment-limit';

export type HouseholdPartnership = {
  readonly id: string;
  /** Sorted ascending so every derivation (succession, care) is deterministic. */
  readonly memberIds: readonly [string, string];
  readonly since: number;
  readonly revision: number;
  readonly status: 'active' | 'ended';
  readonly endedAt?: number;
  /** Who ended it; a unilateral end is always allowed. */
  readonly endedBy?: string;
};

/** A proposal awaiting the other side's acceptance of this exact revision. */
export type HouseholdProposal = {
  readonly id: string;
  readonly kind: 'partnership' | 'kin';
  readonly proposerId: string;
  readonly counterpartId: string;
  readonly revision: number;
  readonly at: number;
  readonly status: 'pending' | 'accepted' | 'withdrawn' | 'expired';
};

export type HouseholdKin = {
  readonly id: string;
  readonly memberIds: readonly string[];
  readonly registeredAt: number;
  readonly revision: number;
  readonly status: 'active' | 'ended';
  readonly endedAt?: number;
  readonly endedBy?: string;
};

/**
 * A signed term between registered members. `terms` is fixed by both parties when signed; the
 * settlement only executes what was written (a share, a bounded payment limit), never a choice.
 *
 * Term keys used by Track T5 (all values finite, non-negative):
 * - `amount`: the total cost of one period, in town currency;
 * - `intervalMs`: period length (optional; absent means a single period);
 * - `dueAt`: the first due instant;
 * - `share:<memberId>`: that member's fraction of `amount` (cost-share only);
 * - `cap`: the maximum total a payer may advance (payment-limit only);
 * - `payer:<memberId>`: exactly one member marked 1 as the payer (payment-limit only);
 * - `patient:<memberId>`: exactly one member marked 1 as the cared-for person.
 */
export type HouseholdAgreement = {
  readonly id: string;
  readonly kind: HouseholdAgreementKind;
  readonly memberIds: readonly string[];
  readonly terms: Readonly<Record<string, number>>;
  readonly signedAt: number;
  readonly revision: number;
  readonly status: 'proposed' | 'active' | 'ended';
  /** Members who have signed this exact revision; active only once every member has signed. */
  readonly signedBy: readonly string[];
  /** The partnership or kin record this agreement depends on; ending it ends the agreement too. */
  readonly householdId: string;
};

/** One member's line in a settled cost-share period. */
export type HouseholdSettlementLine = {
  readonly memberId: string;
  readonly due: number;
  readonly paid: number;
  readonly unpaid: number;
};

export type HouseholdSettlement = {
  readonly id: string;
  readonly agreementId: string;
  /** Absent on historical rows written before the field was added; readers must accept it. */
  readonly kind?: HouseholdAgreementKind;
  readonly householdId: string;
  readonly period: number;
  readonly dueAt: number;
  readonly at: number;
  readonly lines: readonly HouseholdSettlementLine[];
};

/** A voluntary or agreement-bounded advance a caregiver made for a registered family member. */
export type HouseholdCarePayment = {
  readonly id: string;
  readonly agreementId?: string;
  readonly payerId: string;
  readonly patientId: string;
  readonly amount: number;
  /** Exact checked whole cents for new payments; absent on historical rows. */
  readonly amountCents?: number;
  readonly at: number;
  readonly reason: 'voluntary' | 'agreement';
  /** For an agreement-driven payment: the period index it settles (idempotency). */
  readonly period?: number;
};

export type HouseholdRegistryState = {
  readonly version: 'household-registry-v1';
  /**
   * Founding residents' sex and parents (a child born in town has its birth registration). Every
   * other relation follows from these and the couples; it never ends with a registration.
   */
  readonly lineage?: Readonly<
    Record<string, { readonly gender: 'female' | 'male'; readonly parentIds: readonly string[] }>
  >;
  readonly partnerships: Readonly<Record<string, HouseholdPartnership>>;
  readonly proposals: Readonly<Record<string, HouseholdProposal>>;
  readonly kin: Readonly<Record<string, HouseholdKin>>;
  readonly agreements: Readonly<Record<string, HouseholdAgreement>>;
  /** Number of periods already settled, by active cost-share agreement ID. */
  readonly settledPeriods?: Readonly<Record<string, number>>;
  /** Settled periods, keyed by `${agreementId}:${period}` (audit and idempotency). */
  readonly settlements?: Readonly<Record<string, HouseholdSettlement>>;
  /** Care advances, keyed by payment event ID. */
  readonly carePayments?: Readonly<Record<string, HouseholdCarePayment>>;
  /** Private care incident generations: active flag plus a monotonic sequence per patient. */
  readonly careEpisodes?: Readonly<
    Record<string, { readonly sequence: number; readonly active: boolean }>
  >;
};

export type HouseholdEvent =
  | { readonly type: 'HouseholdProposed'; readonly proposal: HouseholdProposal }
  | {
      readonly type: 'HouseholdProposalWithdrawn';
      readonly proposalId: string;
      readonly previousRevision: number;
      readonly actorId: string;
      readonly at: number;
    }
  | {
      readonly type: 'HouseholdPartnershipAccepted';
      readonly proposalId: string;
      readonly proposalRevision: number;
      readonly actorId: string;
      readonly at: number;
      readonly partnership: HouseholdPartnership;
    }
  | {
      readonly type: 'HouseholdKinAccepted';
      readonly proposalId: string;
      readonly proposalRevision: number;
      readonly actorId: string;
      readonly at: number;
      readonly kin: HouseholdKin;
    }
  | {
      readonly type: 'HouseholdPartnershipEnded';
      readonly partnershipId: string;
      readonly previousRevision: number;
      readonly actorId: string;
      readonly at: number;
      /** Active agreements that depend on this relationship, ended with it. */
      readonly agreementIds: readonly string[];
    }
  | {
      readonly type: 'HouseholdKinEnded';
      readonly kinId: string;
      readonly previousRevision: number;
      readonly actorId: string;
      readonly at: number;
      readonly agreementIds: readonly string[];
    }
  | { readonly type: 'HouseholdAgreementProposed'; readonly agreement: HouseholdAgreement }
  | {
      readonly type: 'HouseholdAgreementSigned';
      readonly agreementId: string;
      readonly previousRevision: number;
      readonly actorId: string;
      readonly at: number;
    }
  | {
      readonly type: 'HouseholdAgreementEnded';
      readonly agreementId: string;
      readonly previousRevision: number;
      readonly actorId: string;
      readonly at: number;
      readonly reason: 'member-ended' | 'household-ended';
    }
  | { readonly type: 'HouseholdAgreementSettled'; readonly settlement: HouseholdSettlement }
  | { readonly type: 'HouseholdCarePaymentRecorded'; readonly payment: HouseholdCarePayment }
  | {
      readonly type: 'HouseholdCareEpisodeObserved';
      readonly patientId: string;
      readonly active: boolean;
      readonly at: number;
    };

export const emptyHouseholdRegistry = (): HouseholdRegistryState => ({
  version: 'household-registry-v1',
  partnerships: {},
  proposals: {},
  kin: {},
  agreements: {},
});
