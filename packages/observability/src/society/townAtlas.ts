import type {
  SocietyOverview,
  SocietyPersonFrame,
  SocietyResidentCard,
} from './societyObservation';

export type AtlasFirm = {
  readonly id: string;
  readonly name: string;
  readonly owner: string;
  readonly occupation: string;
  readonly industryTag?: string;
  readonly productionRecipeId?: string;
  readonly status: 'active' | 'closed' | 'bankrupt' | 'insolvent';
  readonly employees: readonly string[];
  readonly inventory: Readonly<Record<string, number>>;
  readonly cash: number;
  readonly sales: number;
  readonly purchases: number;
  readonly foundedAt: number;
};

export type AtlasSite = {
  /** A visual slot persists across closure and demolition. Only locationId establishes presence. */
  readonly slot: number;
  readonly id: string;
  readonly locationId?: string;
  readonly name: string;
  readonly kind: string;
  readonly firms: readonly AtlasFirm[];
  /** An institution marker has no implied street address or occupants. */
  readonly bankBalance?: number;
  readonly building?: {
    readonly id: string;
    readonly area: number;
    readonly status: string;
  };
};

/** A single commit, including the selected resident's trailing day when requested. */
export type TownAtlas = {
  readonly schema: 'town-atlas-v1';
  readonly commit: number;
  readonly at: number;
  readonly overview: SocietyOverview;
  /** Location ids indexed by founding slot. Founding landmarks keep their plots after demolition. */
  readonly foundingLocations: readonly string[];
  readonly sites: readonly AtlasSite[];
  readonly people: readonly (SocietyPersonFrame & { readonly cash?: number })[];
  readonly resident?: SocietyResidentCard;
  readonly keyframes: readonly { readonly commit: number; readonly at: number }[];
};
