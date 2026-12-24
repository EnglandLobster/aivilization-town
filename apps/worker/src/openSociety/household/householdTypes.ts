/**
 * The register of couples and families (`household-registry-v1`). A couple is two people who both
 * agreed (`couples.ts`); the families the town opened with are written down as they were. Whose
 * child somebody is follows from the opening's lineage and the births (`family.ts`).
 */
export type HouseholdPartnership = {
  readonly id: string;
  /** Sorted ascending so every derivation (succession, care) is deterministic. */
  readonly memberIds: readonly [string, string];
  readonly since: number;
  readonly status: 'active' | 'ended';
  readonly endedAt?: number;
};

/** Relatives the town opened with; blood does not end. */
export type HouseholdKin = {
  readonly id: string;
  readonly memberIds: readonly string[];
  readonly registeredAt: number;
};

export type HouseholdRegistryState = {
  readonly version: 'household-registry-v1';
  /**
   * Founding residents' sex and parents (a child born in town has its birth registration). Every
   * other relation follows from these and the couples; it never ends with a registration.
   */
  readonly lineage?: Readonly<
    Record<
      string,
      {
        readonly gender: 'female' | 'male';
        readonly parentIds: readonly string[];
        /** For whoever lives in another town: this one's own register has the age of its people. */
        readonly bornAt?: number;
      }
    >
  >;
  readonly partnerships: Readonly<Record<string, HouseholdPartnership>>;
  readonly kin: Readonly<Record<string, HouseholdKin>>;
  /** Private care incident generations: active flag plus a monotonic sequence per patient. */
  readonly careEpisodes?: Readonly<
    Record<string, { readonly sequence: number; readonly active: boolean }>
  >;
};

export type HouseholdLineage = NonNullable<HouseholdRegistryState['lineage']>[string];

export type HouseholdEvent =
  /** Somebody came from another town with their family, whether or not it came too. */
  | {
      readonly type: 'HouseholdFamilyCame';
      readonly residentId: string;
      readonly lineage: Readonly<Record<string, HouseholdLineage>>;
      readonly partnership?: HouseholdPartnership;
      readonly kin: readonly HouseholdKin[];
      readonly at: number;
    }
  | { readonly type: 'HouseholdPartnershipStarted'; readonly partnership: HouseholdPartnership }
  | {
      readonly type: 'HouseholdPartnershipEnded';
      readonly partnershipId: string;
      readonly at: number;
    }
  | {
      readonly type: 'HouseholdCareEpisodeObserved';
      readonly patientId: string;
      readonly active: boolean;
      readonly at: number;
    };

export function emptyHouseholdRegistry(): HouseholdRegistryState {
  return { version: 'household-registry-v1', partnerships: {}, kin: {} };
}
