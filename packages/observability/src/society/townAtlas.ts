import type { TownIncident } from './perspectives';
import type { AtlasDay } from './atlasDay';
import type { SocietyMarketDay } from './marketDay';
import type { AtlasLately, AtlasStreet } from './atlasStreet';
import type {
  SocietyOverview,
  SocietyPersonFrame,
  SocietyResidentCard,
} from './societyObservation';
import type { SocietyTownStatsLayer } from './townStats';

export type AtlasFirm = {
  readonly id: string;
  readonly name: string;
  readonly owner: string;
  readonly occupation: string;
  readonly ownership?: 'private' | 'state-owned';
  readonly utility?: { readonly commodity: string; readonly min: number; readonly max: number };
  readonly industryTag?: string;
  readonly productionRecipeId?: string;
  readonly lines?: readonly {
    readonly id: string;
    readonly product: string;
    readonly active: boolean;
    readonly workers: readonly string[];
    readonly completed: number;
  }[];
  readonly status: 'active' | 'closed' | 'bankrupt' | 'insolvent';
  readonly employees: readonly string[];
  readonly inventory: Readonly<Record<string, number>>;
  readonly cash: number;
  readonly sales: number;
  readonly purchases: number;
  readonly foundedAt: number;
  /** How it did of late and what it was down to: what its owner reads, word for word. */
  readonly why?: AtlasFirmWhy;
};
export type AtlasFirmWhy = {
  readonly text: string;
  readonly factors: readonly {
    readonly what: string;
    /** What it brought, or took. */
    readonly yuan: number;
    readonly text: string;
  }[];
};

type AtlasRect = {
  readonly x: number;
  readonly y: number;
  readonly widthM: number;
  readonly heightM: number;
};
/** A piece of ground: its middle, and the way its front looks, to (sin, cos) of `facing`. */
export type AtlasGround = {
  readonly x: number;
  readonly y: number;
  readonly widthM: number;
  readonly depthM: number;
  readonly facing: number;
};
type DailyFootfall = { readonly passers: number; readonly visitors: number };

/**
 * Browser view of the founding road map. Land and parcels are given by the corner towards the
 * north-west before they are turned about their middle.
 */
export type AtlasMap = {
  readonly version: 'town-road-network-v1';
  readonly mapId: string;
  readonly bounds: { readonly widthM: number; readonly heightM: number };
  readonly blocks: readonly {
    readonly blockId: string;
    readonly name: string;
    readonly kind: string;
  }[];
  readonly places: readonly (Partial<AtlasRect> & {
    readonly locationId: string;
    readonly block?: string;
    readonly ground?: AtlasGround;
  })[];
  readonly roadNodes: readonly {
    readonly nodeId: string;
    readonly x: number;
    readonly y: number;
    readonly elevationM?: number;
  }[];
  readonly roadSegments: readonly {
    readonly fromNodeId: string;
    readonly toNodeId: string;
    readonly lengthM: number;
    readonly kind: string;
    readonly name?: string;
    readonly widthM?: number;
  }[];
  readonly placeAccess: readonly {
    readonly locationId: string;
    readonly roadNodeId: string;
    readonly accessM: number;
  }[];
  readonly parcels: readonly (AtlasRect & {
    readonly parcelId: string;
    readonly use: string;
    readonly facing?: number;
    readonly block?: string;
    readonly areaSqm: number;
  })[];
  readonly landUses: readonly (AtlasRect & { readonly kind: string; readonly name: string })[];
  readonly waters?: readonly {
    readonly waterId: string;
    readonly kind: string;
    readonly name: string;
    readonly widthM: number;
    readonly points: readonly { readonly x: number; readonly y: number }[];
  }[];
  readonly square?: AtlasGround;
  /** The middle of the streets the town opened with. */
  readonly middle?: { readonly x: number; readonly y: number };
  readonly bank?: AtlasGround;
  readonly rail?: {
    readonly points: readonly { readonly x: number; readonly y: number }[];
    readonly station: AtlasGround;
  };
  readonly transitLines: readonly {
    readonly lineId?: string;
    readonly name: string;
    readonly stops: readonly string[];
    readonly headwayMs: number;
    readonly rideSeconds: number;
  }[];
};

/**
 * A house of ordinary people, who have no name and are nobody of the record: how many households
 * live in it, and since which town day it stands or is being built.
 */
export type AtlasHouse = AtlasGround & {
  readonly id: string;
  /** The name of its model. */
  readonly model: string;
  readonly use: 'home' | 'shop' | 'work' | 'civic';
  readonly floors: number;
  readonly homes: number;
  readonly households: number;
  readonly jobs: number;
  readonly state: 'site' | 'open' | 'empty';
  /** It has stood half empty for days, or been given up. */
  readonly worn?: true;
  /** Its door is in the middle of the front of its ground, on this street. */
  readonly street: string;
  /** What a shop sells. */
  readonly trade?: string;
  /** Homes in it that residents rent, by their place in the record. */
  readonly flats?: readonly string[];
  /** Who moved in and out last, by the household, and on which day. */
  readonly movedIn?: { readonly day: number; readonly households: number };
  readonly movedOut?: { readonly day: number; readonly households: number };
  /** The town day its state began; the day it opened first, 0 for what the town opened with. */
  readonly since: number;
  readonly openedOn?: number;
};
/** The town's ordinary people, by the house, and their last days. */
export type AtlasSettlement = {
  readonly houses: readonly AtlasHouse[];
  readonly households: number;
  /** What they bought of residents, by town day, in cents. */
  readonly paid: readonly {
    readonly day: number;
    readonly households: number;
    readonly builders: number;
    readonly nights: number;
  }[];
  readonly days: readonly {
    readonly day: number;
    readonly text: string;
    readonly started: readonly string[];
    readonly finished: readonly string[];
  }[];
};

/** Places by their id where people are in the open air and seen from the street. */
export const openAir = /market|gate|station|farm|woodlot|fishpond|brickworks|cement|gym/u;

export type AtlasSite = {
  /** Unique residents at the location, shared by all tenants at this address. */
  readonly footfall?: { readonly today: DailyFootfall; readonly yesterday: DailyFootfall };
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
    readonly parcel?: string;
    readonly builder?: string;
    readonly landHolder?: string;
    readonly principal?: string;
    readonly completedAt?: number;
    /** Which of the town's house types it is: its name, and the name of its model. */
    readonly houseType?: { readonly id: string; readonly name: string };
    readonly uses?: readonly string[];
    readonly floors?: number;
    readonly status: string;
  };
};

/** A part of a way: by the nodes of `AtlasMap.roadNodes` it passes, first and last included. */
export type AtlasLeg = {
  readonly mode: 'walk' | 'ebike' | 'car' | 'bus' | 'lorry' | 'wait';
  readonly path: readonly number[];
  readonly seconds: number;
  /** The bus line. */
  readonly line?: string;
};
export type AtlasPurpose =
  | 'work'
  | 'school'
  | 'shopping'
  | 'market'
  | 'meal'
  | 'visit'
  | 'care'
  | 'errand'
  | 'home'
  | 'away'
  | 'delivery'
  | 'empty'
  | 'service';
export type AtlasJourney = {
  readonly from: string;
  readonly to: string;
  readonly purpose: AtlasPurpose;
  readonly legs: readonly AtlasLeg[];
  readonly departedAt: number;
  /** Scheduled arrival only. Presence changes when the transfer is committed. */
  readonly arrivesAt: number;
};
/**
 * People or vehicles on the list of the hour, who are nobody of the record: how many, where they
 * come from and go to, and why. They set out one after another between the two instants.
 */
export type AtlasTrip = {
  readonly id: string;
  readonly who:
    | 'household'
    | 'villager'
    | 'visitor'
    | 'builder'
    | 'shop'
    | 'firm'
    | 'courier'
    | 'bus';
  readonly purpose: AtlasPurpose;
  readonly n: number;
  /** A place by its id, or else the street. */
  readonly from: { readonly place?: string; readonly street?: string };
  readonly to: { readonly place?: string; readonly street?: string };
  readonly legs: readonly AtlasLeg[];
  readonly departs: readonly [number, number];
  readonly staysMs?: number;
  /** The firm or the courier, by id; the line of a bus. */
  readonly of?: string;
  readonly goods?: string;
  readonly aboard?: number;
};
/** The streets in the hour of the frame. */
export type AtlasTraffic = {
  readonly at: number;
  readonly trips: readonly AtlasTrip[];
  /** Those of the hours before who came to the market and are still there. */
  readonly there: readonly AtlasTrip[];
  /** Between two nodes: people, vehicles, and the pace on foot and on wheels in thousandths. */
  readonly roads: readonly (readonly [number, number, number, number, number, number])[];
  /** Minutes on foot to the nearest of each kind, from the middle of every street. */
  readonly near: Readonly<Record<string, Readonly<Record<string, number>>>>;
};

export type AtlasChange = {
  readonly kind: 'resident' | 'shop' | 'building';
  readonly id: string;
  readonly name: string;
  readonly locationId?: string;
  readonly residential?: boolean;
  readonly buildingId?: string;
  readonly parcel?: string;
  readonly principal?: string;
  readonly uses?: readonly string[];
  readonly owner?: string;
};

/** Sparse events on the same commit boundary as the map. Monetary amounts are cents. */
export type AtlasFact =
  | {
      readonly kind: 'birth';
      readonly id: string;
      readonly parents: readonly string[];
      readonly pregnancyId?: string;
    }
  | {
      readonly kind: 'pregnancy';
      readonly id: string;
      readonly pregnancyId: string;
      readonly dueAt: number;
    }
  | {
      readonly kind: 'death';
      readonly id: string;
      readonly name: string;
      readonly cause: 'old-age' | 'illness' | 'starvation' | 'exhaustion';
    }
  | {
      readonly kind: 'newcomer';
      readonly id: string;
      readonly name: string;
      readonly occupation: string;
    }
  | { readonly kind: 'left'; readonly id: string; readonly name: string }
  | {
      readonly kind: 'office';
      readonly id: string;
      readonly title: string;
      readonly appointed: boolean;
    }
  | {
      readonly kind: 'petition' | 'answer';
      readonly id: string;
      readonly official: string;
      readonly title: string;
      readonly topic: string;
    }
  | {
      readonly kind: 'grant' | 'permit' | 'construction';
      readonly principal?: string;
      readonly price?: number;
      readonly buildingId?: string;
      readonly id: string;
      readonly parcel: string;
    }
  | {
      readonly kind: 'relief';
      readonly id: string;
      readonly amount: number;
      readonly count: number;
    }
  | {
      readonly kind: 'policy';
      readonly id: string;
      readonly title: string;
      readonly pending: boolean;
      readonly setting:
        | {
            readonly kind: 'bank';
            readonly depositBps: number;
            readonly loanBps: number;
            readonly reserve: number;
          }
        | { readonly kind: 'aid'; readonly amount: number }
        | { readonly kind: 'jobs'; readonly quotas: Readonly<Record<string, number>> }
        | {
            readonly kind: 'utility';
            readonly firm: string;
            readonly commodity: string;
            readonly min: number;
            readonly max: number;
          }
        | { readonly kind: 'payment'; readonly amount: number; readonly recipient: string };
    }
  | {
      readonly kind: 'bills';
      readonly firm: string;
      readonly commodity: string;
      readonly paid: number;
      readonly count: number;
      readonly unpaid: number;
    }
  | {
      readonly kind: 'candidate';
      readonly id: string;
      readonly title: string;
      readonly withdrawn: boolean;
    }
  | {
      readonly kind: 'election';
      readonly id: string | null;
      readonly title: string;
      readonly votes: number;
      readonly valid: number;
    }
  | {
      readonly kind: 'proposal';
      readonly id: string;
      readonly proposalId: string;
      readonly subject: string;
      readonly holder?: string;
      readonly status:
        | 'voting'
        | 'approved'
        | 'rejected'
        | 'withdrawn'
        | 'executed'
        | 'invalidated'
        | 'already-so';
      readonly signed: number;
      readonly needed: number;
      readonly ballotOpen: boolean;
    }
  | { readonly kind: 'bulletin'; readonly period: number }
  | {
      readonly kind: 'support';
      readonly id: string;
      readonly ward: string;
      readonly paid: boolean;
      readonly amount: number;
    }
  | {
      readonly kind: 'sale';
      readonly id: string;
      readonly firm?: string;
      readonly definitionId: string;
      readonly quantity: number;
    }
  | {
      readonly kind: 'trial';
      readonly displayName?: string;
      readonly trialId?: string;
      readonly inputs?: readonly string[];
      readonly id: string;
      readonly definitionId: string;
      readonly methodId: string;
      readonly outcome: string;
      readonly quantity: number;
    }
  | {
      readonly kind: 'product';
      readonly trialId?: string;
      readonly id: string;
      readonly definitionId: string;
      readonly displayName: string;
      readonly change: 'registered' | 'relabeled';
    }
  | {
      /** One read-only service-order fact for the map timeline and the town daily paper. */
      readonly kind: 'service';
      readonly id: string;
      readonly change: 'use-right-granted' | 'use-right-passed' | 'use-right-expired';
      readonly orderId?: string;
      readonly customerId?: string;
      readonly providerId?: string;
      readonly actorId?: string;
      readonly assetKind?: string;
      readonly assetId?: string;
      readonly locationId?: string;
      readonly status?: string;
      readonly amountCents?: number;
      readonly quantity?: number;
      readonly from?: number;
      readonly to?: number;
    };

export type AtlasMoment = {
  readonly commit: number;
  readonly at: number;
  readonly facts?: readonly AtlasFact[];
  readonly departures?: readonly string[];
  readonly arrivals?: readonly string[];
  readonly changes?: readonly AtlasChange[];
};

/** Read-only online-trade layer for the living map (online orders, listings and parcel stations). */
export type AtlasOnlineTrade = {
  readonly dispatches?: readonly {
    courier: string;
    from: string;
    to: string;
    startedAt: number;
    arrivesAt: number;
  }[];
  readonly stations: readonly {
    readonly enterpriseId: string;
    readonly name: string;
    readonly placeId?: string;
    readonly pickupFeeCents: number;
    readonly deliveryFeeCents: number;
    readonly courierPieceWageCents: number;
    readonly courierIds: readonly string[];
  }[];
  readonly orders: {
    readonly total: number;
    readonly inTransit: number;
    readonly ready: number;
    readonly pickedUp: number;
    readonly delivered: number;
    readonly returned: number;
  };
  readonly listings: {
    readonly active: number;
    readonly unitsListed: number;
    readonly salesQuantity: number;
    readonly salesTotal: number;
    readonly platformFees: number;
    readonly shippingFees: number;
    readonly packagingFees: number;
  };
};

export type TownAtlas = {
  readonly schema: 'town-atlas-v1';
  readonly map?: AtlasMap;
  readonly settlement?: AtlasSettlement;
  readonly traffic?: AtlasTraffic;
  readonly commit: number;
  readonly at: number;
  readonly overview: SocietyOverview;
  /** Location ids indexed by founding slot. Founding landmarks keep their plots after demolition. */
  readonly foundingLocations: readonly string[];
  readonly sites: readonly AtlasSite[];
  readonly people: readonly (SocietyPersonFrame & {
    readonly cash?: number;
    readonly office?: string;
    readonly lifeStage?: string;
    readonly journey?: AtlasJourney;
  })[];
  readonly resident?: SocietyResidentCard;
  readonly activityDay?: AtlasDay;
  /** One street layer at this commit, when asked for. */
  readonly street?: AtlasStreet;
  readonly lately: AtlasLately;
  /** The moments the timeline can stop at up to this commit, the page's own from `AtlasFrames`. */
  readonly keyframes: readonly AtlasMoment[];
  /** Periodic Town Statistics Bulletin layer, when published on this town. */
  readonly townStats?: SocietyTownStatsLayer;
  /** Online shopping, listings and parcel stations, when the town has online-trade facts. */
  readonly onlineTrade?: AtlasOnlineTrade;
  /** market-calendar-v1: lunar date, market-day crowd and festival demand facts. */
  readonly marketDay?: SocietyMarketDay;
  readonly incidents?: readonly TownIncident[];
};

/** A town at a commit as it is asked for: the timeline comes once and by itself. */
export type AtlasPicture = Omit<TownAtlas, 'keyframes'>;
export type AtlasFrames = {
  readonly schema: 'atlas-frames-v1';
  /** The last commit read, and its time. */
  readonly commit: number;
  readonly at: number;
  /** After the commit that was asked from. */
  readonly frames: readonly AtlasMoment[];
  /** Of a town that has stopped: the frame of its last lively daytime, to open at. */
  readonly opening?: number;
};
/** How far the observer has read a town's records since it was started. */
export type TownReading = {
  readonly id: string;
  /** The last commit read, and its time. */
  readonly commit: number;
  readonly at: number;
  /** Bytes. */
  readonly read: number;
  readonly total: number;
  /** Everything there was at the start is read. */
  readonly ready: boolean;
};
