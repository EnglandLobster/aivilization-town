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

export type AtlasJourney = {
  readonly from: string;
  readonly to: string;
  readonly via: readonly string[];
  readonly departedAt: number;
  /** Scheduled arrival only. Presence changes when the transfer is committed. */
  readonly arrivesAt: number;
  readonly mode: 'walk' | 'ride';
};

export type AtlasChange = {
  readonly kind: 'resident' | 'shop' | 'building';
  readonly id: string;
  readonly name: string;
  readonly locationId?: string;
};

export type AtlasMoment = {
  readonly commit: number;
  readonly at: number;
  readonly departures?: readonly string[];
  readonly arrivals?: readonly string[];
  readonly changes?: readonly AtlasChange[];
};

export type TownAtlas = {
  readonly schema: 'town-atlas-v1';
  readonly commit: number;
  readonly at: number;
  readonly overview: SocietyOverview;
  /** Location ids indexed by founding slot. Founding landmarks keep their plots after demolition. */
  readonly foundingLocations: readonly string[];
  readonly sites: readonly AtlasSite[];
  readonly people: readonly (SocietyPersonFrame & {
    readonly cash?: number;
    readonly journey?: AtlasJourney;
  })[];
  readonly resident?: SocietyResidentCard;
  readonly keyframes: readonly AtlasMoment[];
};
