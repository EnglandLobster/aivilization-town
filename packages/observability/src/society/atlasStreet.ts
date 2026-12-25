/** Where a committed fact sits in a town's log: `(town, commit, ref)` finds the record again. */
export type AtlasSource = { readonly commit: number; readonly at: number; readonly ref: string };

/**
 * How a resident came to live at an address. `founding` is the founding state itself; `unseen`
 * means the residence holds now but no move-in was committed in this log (never a guess).
 */
export type AtlasOrigin =
  | { readonly kind: 'founding' }
  | { readonly kind: 'unseen' }
  | { readonly kind: 'birth' }
  | { readonly kind: 'address'; readonly location?: string }
  | { readonly kind: 'town'; readonly town?: string }
  | { readonly kind: 'county-outside' };

export type AtlasOccupant = {
  readonly id: string;
  readonly origin: AtlasOrigin;
  readonly since?: AtlasSource;
  /** A sojourner keeps the address while staying in another town. */
  readonly away?: true;
};

export type AtlasHome = {
  readonly location: string;
  readonly occupants: readonly AtlasOccupant[];
};

/** Completed orders at one address on the day. Passers and visitors come from site footfall. */
export type AtlasTrade = {
  readonly location: string;
  readonly orders: number;
  readonly buyers: number;
  readonly amount: number;
  readonly refs: readonly (AtlasSource & { readonly buyer?: string })[];
};

/** One side of a money flow. Public accounts and the outside are named by their sector. */
export type AtlasParty =
  | {
      readonly kind: 'resident' | 'firm';
      readonly id: string;
      readonly location?: string;
    }
  | { readonly kind: 'public'; readonly id: string }
  | { readonly kind: 'bank' }
  | { readonly kind: 'neighbour'; readonly town?: string }
  | { readonly kind: 'outside' }
  | { readonly kind: 'unknown' };

/**
 * Money between two parties on the day, summed over committed double-entry transactions in cents.
 * `scope` separates trades with a neighbouring town from trade outside the county.
 */
export type AtlasFlow = {
  readonly from: AtlasParty;
  readonly to: AtlasParty;
  readonly scope: 'town' | 'neighbour' | 'outside';
  readonly amount: number;
  readonly count: number;
  /** Latest transactions first, capped; `resident` is a person on either side to return to. */
  readonly refs: readonly (AtlasSource & {
    readonly amount: number;
    readonly reason: string;
    readonly resident?: string;
  })[];
};

/** Words anybody there could hear or read, whole and as they were said: face to face, or put up for all. */
export type AtlasSaying = AtlasSource & {
  readonly resident: string;
  readonly text: string;
  /** Who was spoken to; none for what was posted. */
  readonly to: readonly string[];
  readonly title?: string;
};
/** One committed movement of money of a resident, in cents: above zero what came in. */
export type AtlasPayment = AtlasSource & {
  readonly resident: string;
  readonly amount: number;
  readonly other: AtlasParty;
};
/** What the last minutes before a commit brought, for the street as it was at that moment. */
export type AtlasLately = {
  readonly sayings: readonly AtlasSaying[];
  readonly payments: readonly AtlasPayment[];
};

export type AtlasStreet = {
  readonly schema: 'atlas-street-v1';
  readonly day: number;
  readonly layer: 'homes' | 'shops' | 'money';
  readonly homes?: readonly AtlasHome[];
  readonly trades?: readonly AtlasTrade[];
  readonly flows?: readonly AtlasFlow[];
  /** Transactions the day held beyond the flows returned. */
  readonly omitted?: number;
};
