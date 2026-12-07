/**
 * Stage 2 household primitives (`household-registry-v1`). A partnership or kin link is a mutual
 * agreement: one side proposes, the other accepts that exact revision; either side may end it
 * alone and at once. The registry records the agreement, never an affection score, a match or an
 * automatic decision. Money moves only through the existing double-entry paths when an agreement
 * (cost share, care, payment limit) falls due.
 *
 * Wave 0 fixes the shapes; Track T5 fills the domain decisions, the settlement and the tools.
 * Evidence level: `脚本`.
 */

export type HouseholdAgreementKind = 'cost-share' | 'care' | 'payment-limit';

export type HouseholdPartnership = {
  readonly id: string;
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
};

/**
 * A signed term between registered members. `terms` is fixed by both parties when signed; the
 * settlement only executes what was written (a share, a bounded payment limit), never a choice.
 */
export type HouseholdAgreement = {
  readonly id: string;
  readonly kind: HouseholdAgreementKind;
  readonly memberIds: readonly string[];
  readonly terms: Readonly<Record<string, number>>;
  readonly signedAt: number;
  readonly revision: number;
  readonly status: 'active' | 'ended';
  /** The partnership or kin record this agreement depends on; ending it ends the agreement too. */
  readonly householdId: string;
};

export type HouseholdRegistryState = {
  readonly version: 'household-registry-v1';
  readonly partnerships: Readonly<Record<string, HouseholdPartnership>>;
  readonly proposals: Readonly<Record<string, HouseholdProposal>>;
  readonly kin: Readonly<Record<string, HouseholdKin>>;
  readonly agreements: Readonly<Record<string, HouseholdAgreement>>;
};

export const emptyHouseholdRegistry = (): HouseholdRegistryState => ({
  version: 'household-registry-v1',
  partnerships: {},
  proposals: {},
  kin: {},
  agreements: {},
});
