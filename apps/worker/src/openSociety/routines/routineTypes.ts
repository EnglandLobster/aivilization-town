import type { TravelRule } from '../body/bodyTypes';

/**
 * Stage 1 routines contract (`resident-routines-v1`). A routine is a standing instruction the
 * resident wrote for themselves. When its window falls due it compiles an ordinary body intent;
 * it never chooses a counterparty, price or destination beyond the written terms, and it never
 * runs while its status is not `active`.
 */
export type RoutineSpec =
  | {
      /** Eat only food the resident already owns; never buys. */
      readonly kind: 'eat';
      readonly whenSatietyBelow: number;
      readonly foods: readonly {
        readonly commodity: string;
        readonly from: 'inventory' | { readonly stockId: string };
      }[];
      readonly quantityPerMeal: number;
    }
  | {
      readonly kind: 'sleep';
      readonly trigger: { readonly energyBelow: number } | { readonly at: string };
      readonly until: string;
      readonly where: 'residence';
      readonly travel: TravelRule;
    }
  | {
      readonly kind: 'commute-work';
      readonly leaveAt: string;
      readonly workUntil: string;
      readonly occupationName: string;
      readonly enterpriseId?: string;
      readonly placeId: string;
      readonly travel: TravelRule;
      readonly returnHome: boolean;
    }
  /** Produces a signal only; it never acts. */
  | {
      readonly kind: 'watch';
      readonly commodity: string;
      readonly side: 'buy' | 'sell';
      readonly crosses: 'above' | 'below';
      readonly value: number;
    }
  /**
   * habit-v2 (gen2): keep a good in stock. When the resident holds less than `whenBelow`, once a
   * day the body goes to the counter and buys up to `upTo`, at no more than `maxUnitPrice` a unit;
   * with `orSamePlace`, from another counter of the same good at that place when this one is gone,
   * sold out or dearer. Outside that tolerance it stops and hands back. It replaces the standing
   * order (one seller, exact price, never partial).
   */
  | {
      readonly kind: 'buy';
      readonly commodity: string;
      readonly offerId: string;
      readonly placeId: string;
      /** habit-v3: buy only from this supplier (resolved resident ID). */
      readonly supplierId?: string;
      readonly whenBelow: number;
      readonly upTo: number;
      readonly maxUnitPrice: number;
      readonly orSamePlace: boolean;
      readonly travel: TravelRule;
    }
  /** Reserved for a later version; v1 refuses to set it (`routine-kind-not-enabled`). */
  | {
      readonly kind: 'open-shop';
      readonly offerId: string;
      readonly restockFromStockId: string;
      readonly quantity: number;
      readonly at: string;
    };

export type ResidentRoutine = {
  readonly id: string;
  readonly ownerId: string;
  readonly revision: number;
  readonly spec: RoutineSpec;
  readonly status: 'draft' | 'active' | 'paused' | 'cancelled';
  readonly origin: 'resident' | 'founding-draft';
  /** When the resident first wrote it; an occurrence whose window began earlier is not run. */
  readonly createdAt?: number;
  readonly confirmedAt?: number;
  readonly lastOccurrence?: {
    readonly key: string;
    readonly outcome: 'fired' | 'deferred' | 'skipped';
    readonly intentId?: string;
    readonly reason?: string;
    readonly at: number;
  };
};
