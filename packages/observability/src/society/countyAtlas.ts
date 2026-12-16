import type { TownStatsBulletin } from './townStats';

/** Only the recipient's committed arrival counts. Cents exclude freight. */
type Arrival = {
  readonly at: number;
  readonly commit: number;
  readonly from: string;
  readonly to: string;
};
export type CountyDelivery = Arrival & {
  readonly kind: 'goods';
  readonly buyer: string;
  readonly seller: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly cents: number;
  readonly freight: number;
};
export type CountyVisit = Arrival & {
  readonly kind: 'settle' | 'sojourn' | 'return';
  readonly resident: string;
  readonly name: string;
  readonly worked: boolean;
};
export type CountyTown = {
  readonly id: string;
  /** Latest post-commit clock. Population uses the county's common cutoff. */
  readonly at?: number;
  readonly present: number;
  /** Present at the cutoff on a stay from another town; their home town keeps them. */
  readonly guests?: number;
  /** Present at the cutoff after settling here from another town. */
  readonly settled?: number;
  /** This town's residents staying in another town at the cutoff. */
  readonly away?: number;
  readonly commit: number;
  readonly gazettes: readonly { readonly at: number; readonly population: number }[];
  readonly issues: readonly Pick<
    TownStatsBulletin,
    'periodStartAt' | 'periodEndAt' | 'fromDay' | 'toDay' | 'monetary' | 'activity' | 'livelihood'
  >[];
};
export type CountyAtlas = {
  readonly schema: 'county-atlas-v1';
  readonly through?: number;
  readonly inTransit?: number;
  readonly towns: readonly CountyTown[];
  readonly roads: readonly { readonly from: string; readonly to: string; readonly km: number }[];
  readonly arrivals: readonly (CountyDelivery | CountyVisit)[];
};
