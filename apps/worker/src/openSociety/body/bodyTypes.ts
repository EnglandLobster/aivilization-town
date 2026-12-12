import type { ResidentActionPlanStep } from '../types';

/**
 * Stage 1 body executor contract (`resident-body-v1`). A `BodyIntent` is the only execution unit:
 * an intent written by the resident (`body.plan`), a routine occurrence, or the schedule-plan
 * adapter is compiled into the same legs and carried out as ordinary admitted capability calls
 * under the resident's own identity. Shapes here are fixed for Wave 1; only implementations fill
 * in later.
 *
 * `TownTimeInput` accepts simulated milliseconds or the readable forms `"Day N HH:MM"` and
 * `"HH:MM"`; the readable forms require `resident-readable-time-v1` and the town calendar.
 */
export type TownTimeInput = number | string;

/**
 * How a `go` leg travels. `auto` walks when the estimated walk is at most `walkUpToMinutes` and
 * takes transit otherwise, falling back according to `ifUnavailable`. The stop pair is fixed by
 * policy (shortest estimated total travel, ties by stop ID), never chosen by the body at will.
 */
export type TravelRule =
  | { readonly mode: 'walk' }
  | {
      readonly mode: 'transit';
      readonly maxFare: number;
      readonly ifUnavailable: 'stop' | 'walk';
    }
  | {
      readonly mode: 'auto';
      readonly walkUpToMinutes: number;
      readonly maxFare: number;
      readonly ifUnavailable: 'stop' | 'walk';
    };

export type BodyLeg =
  | { readonly kind: 'go'; readonly to: string; readonly travel: TravelRule }
  | {
      readonly kind: 'fetch';
      /** Absent only with `stockFromLeg` (`body-input-v2` N3). */
      readonly stockId?: string;
      /**
       * `body-input-v2` N3: the stock an earlier `gather` leg of this intent opens at this place,
       * resolved when this leg runs (your own stock here holding the goods, as `stocks.withdraw`).
       */
      readonly stockFromLeg?: number;
      readonly commodity: string;
      readonly quantity: number;
    }
  | {
      readonly kind: 'stash';
      readonly stockId?: string;
      readonly commodity: string;
      readonly quantity: number;
    }
  | {
      readonly kind: 'sell-outside';
      readonly commodity: string;
      readonly quantity: number;
      readonly minCurrencyOut: number;
    }
  | {
      readonly kind: 'buy-outside';
      readonly commodity: string;
      readonly quantity: number;
      readonly maxCurrencyIn: number;
    }
  | {
      readonly kind: 'buy-counter';
      readonly offerId: string;
      readonly offerRevision: number;
      readonly quantity: number;
      readonly maxTotal: number;
      /**
       * habit-v2 (gen2): the resident's own tolerance. The highest unit price they accept if the
       * seller changes it; with `orSamePlace`, another counter of the same good at the same place
       * within that price when this one is gone or sold out (the first in the place's own order,
       * newest first). Without it the leg is exact, as before.
       */
      readonly maxUnitPrice?: number;
      readonly orSamePlace?: boolean;
    }
  | { readonly kind: 'deliver'; readonly orderId: string; readonly orderRevision: number }
  | {
      readonly kind: 'give';
      readonly to: string;
      readonly commodity: string;
      readonly quantity: number;
    }
  | { readonly kind: 'eat'; readonly commodity: string; readonly quantity: number }
  /** The place comes from the preceding `go` leg. */
  | { readonly kind: 'sleep'; readonly until: TownTimeInput }
  | {
      readonly kind: 'work';
      readonly occupationName: string;
      readonly enterpriseId?: string;
      readonly until: TownTimeInput;
    }
  | { readonly kind: 'study'; readonly until: TownTimeInput }
  | {
      readonly kind: 'gather';
      readonly sourceId: string;
      readonly stockId?: string;
      readonly forSeconds: number;
    }
  /** `production.start` until complete. */
  | { readonly kind: 'produce'; readonly productionId: string }
  /** Only the schedule-plan adapter produces this leg. */
  | { readonly kind: 'raw'; readonly step: ResidentActionPlanStep };

export type BodyIntentOrigin =
  | { readonly kind: 'resident' }
  | { readonly kind: 'schedule-plan' }
  | {
      readonly kind: 'routine';
      readonly routineId: string;
      readonly routineRevision: number;
      /** Occurrence key, for example `day-4`. */
      readonly occurrence: string;
    }
  /**
   * W2a Track G: a manager's in-scope directive compiled into inertia. The body executes it at a
   * checkpoint the worker already had; it never wakes the worker.
   */
  | {
      readonly kind: 'directive';
      readonly directiveId: string;
      readonly managerId: string;
    }
  /** appointments-v1: the walk to an appointment the resident agreed to (or organized). */
  | { readonly kind: 'appointment'; readonly appointmentId: string };

/**
 * The material terms of one committing leg, fixed when the intent is submitted. `exact` is
 * compared field for field at every committing step; a mechanical revision may only be filled
 * when `exact` still matches verbatim and every `bounds` value still holds.
 */
export type BoundLegTerms = {
  readonly exact: Readonly<Record<string, string | number | boolean | null>>;
  readonly bounds: Readonly<{
    maxFare?: number;
    minCurrencyOut?: number;
    maxCurrencyIn?: number;
    maxTotal?: number;
    /** habit-v2: the resident's own highest unit price for a tolerant buy-counter leg. */
    maxUnitPrice?: number;
    /** The most personal tuition this course may charge (study). */
    maxTuition?: number;
    /** The largest single trade spend/paper value a raw step was approved for. */
    maxTradeCurrencyIn?: number;
    minTradeCurrencyOut?: number;
  }>;
};

export type BodyStopReason =
  | 'expired'
  | 'terms-changed'
  | 'price-out-of-bounds'
  | 'seats-full'
  | 'service-suspended'
  | 'departure-cancelled'
  | 'out-of-stock'
  | 'insufficient-funds'
  | 'state-drifted'
  | 'route-unavailable'
  | 'interrupted'
  | `refused:${string}`;

/** Why an intent stopped, and the facts on the ground when it did (never advice). */
export type BodyStop = {
  readonly reason: BodyStopReason;
  readonly leg: number;
  readonly at: number;
  readonly facts: Readonly<Record<string, unknown>>;
  /** The signal key when `reason === 'interrupted'`. */
  readonly signal?: string;
};

/** A pure-derived activity stage; stages are not world facts. */
export type ActivityStage =
  | 'idle'
  | 'leaving'
  | 'walking'
  | 'waiting-transit'
  | 'riding'
  | 'arrived'
  | 'fetching'
  | 'working'
  | 'sleeping'
  | 'studying'
  | 'eating'
  | 'trading'
  | 'delivering'
  | 'producing';

export type BodyStartedActivity = {
  readonly kind: 'rest' | 'study' | 'work' | 'production' | 'ride' | 'move';
  /** The command that started it, for the hand-back facts. */
  readonly command: string;
  readonly startedAt: number;
  readonly until?: number;
  /** Production ID, or the ride's boarding stop when it helps identify the reservation. */
  readonly id?: string;
  readonly fromStopId?: string;
  readonly toStopId?: string;
  /** The transit booking ID, so a later independent booking of the same departure is distinct. */
  readonly bookingId?: string;
  /** The booked rider actually boarded; the journey now carries the same stop pair and arrival. */
  readonly boarded?: true;
};

export type BodyIntent = {
  readonly version: 'resident-body-v1';
  readonly id: string;
  readonly origin: BodyIntentOrigin;
  readonly note: string;
  readonly createdAt: number;
  /** Journal revision the intent was created on; keeps derived request IDs unique per intent. */
  readonly createdRevision: number;
  /** Hard expiry, checked before every committing step. */
  readonly validUntil: number;
  readonly legs: readonly BodyLeg[];
  /** Aligned with `legs`; pure movement, eat and sleep legs have no committing terms. */
  readonly bound: readonly (BoundLegTerms | null)[];
  /** Current leg index. */
  readonly leg: number;
  /** Step index within the current leg (`go` may compile into several steps). */
  readonly step: number;
  /**
   * The activity/reservation this chain actually started, so `body.stop` touches only what the
   * chain created and never a later independent booking or activity. Kept after completion while
   * the activity it names may still be running.
   */
  readonly started?: BodyStartedActivity;
  /**
   * The already-compiled next step, persisted before it is invoked (roll-forward): a restart
   * replays this exact request instead of recomputing it from possibly changed state.
   */
  readonly pending?: {
    readonly leg: number;
    readonly step: number;
    readonly request: {
      readonly name: string;
      readonly arguments: Readonly<Record<string, unknown>>;
      readonly requestId: string;
    };
  };
  readonly status: 'active' | 'completed' | 'stopped' | 'cancelled' | 'exited';
  /** A `cancel`/`stop` given while riding or walking applies on arrival. */
  readonly stopAfterCurrent?: 'cancel' | 'exit';
  readonly stop?: BodyStop;
  readonly stage: ActivityStage;
  readonly stageSince: number;
};

export type ResidentBodyState = {
  /** At most one active intent. */
  readonly intent?: BodyIntent;
  readonly lastIntentId?: string;
};
