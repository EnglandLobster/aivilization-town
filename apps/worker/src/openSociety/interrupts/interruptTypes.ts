import type { OpenAgentInterruptsPolicy, OpenAgentPolicy } from '@aivilization/agent-runtime';
import type { EmergencyCategory } from '@aivilization/society';
import type { FirmRecipe } from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import type { ReplyWakeLedger } from './replyWake';
import type { InterruptDueIndexes } from './dueIndexes';

/**
 * Stage 1 interrupt hook contract (`resident-interrupts-v1`). The hook is the only place that may
 * wake a resident while an activity runs: a source detects what happened, the hook deduplicates,
 * throttles, persists and computes the delivery instant. `immediate` is not throttled by the daily
 * checkpoint budget; `next-checkpoint` waits for the next safe point.
 */
export type InterruptUrgency = 'immediate' | 'next-checkpoint';

export type InterruptSignal = {
  /** `body-threshold`, `food-out`, `wage-unpaid`, `wage-voided`, `self-condition`, `addressed`, `daily-reflection`... */
  readonly type: string;
  /** Deduplication key, for example `satiety`, `claim:<id>`, `message:<id>` or `day-4`. */
  readonly key: string;
  readonly urgency: InterruptUrgency;
  readonly detectedAt: number;
  /** Computed by the hook: the grid-aligned detection instant, or the next checkpoint. */
  readonly deliverAt: number;
  /** Facts only, written by code; never advice. */
  readonly summary: string;
  readonly sourceIds: readonly string[];
  /** True when the daily social budget queued it without a real wake reservation. */
  readonly budgetSuppressed?: true;
  /**
   * Track C's sleep filter: the sender when the source committed one, the closed emergency
   * category the source declares, and whether this signal joined the natural-wake batch.
   */
  readonly senderId?: string;
  readonly category?: EmergencyCategory;
  readonly filterBatch?: true;
};

/** What a source sees: the state before, the effects of this commit and, on an advance, its end. */
export type InterruptDetection = {
  readonly state: OpenSocietyState;
  readonly effects: OpenSocietyEffects;
  readonly after?: OpenSocietyState;
  /** The submitting resident, or `system` for time advancement. */
  readonly actorId: string;
  readonly at: number;
  /** The committed agent policy, so a source can read its own pacing and addressed-wake limits. */
  readonly policy: OpenAgentPolicy;
  /** The town clock (day length, wake grid, passive physiology) the rule can use. */
  readonly clock: InterruptClock;
  /**
   * `scale-engine-v3` E6: the runtime's due indexes; a source with an index reads only the
   * residents it names (the same signals). Absent, every source scans as before.
   */
  readonly indexes?: InterruptDueIndexes;
  /** Firm production recipes from world policies, so `firm-stockout` detects fractional input exhaustion. */
  readonly firmRecipes?: readonly FirmRecipe[];
  /** Optional manifest so care signals can resolve founding residents' real display names. */
  readonly manifest?: OpenSocietyManifest;
};

/**
 * Read-only scheduling facts a checkpoint or signal source may use: the wake-grid quantum, the
 * calendar's day length and the passive physiology rates. It never carries decisions, only the
 * terms the town was founded with.
 */
export type InterruptClock = {
  readonly wakeGridQuantumMs?: number;
  readonly dayLengthMs?: number;
  readonly physiology?: {
    readonly decay: { readonly energyPerHour: number; readonly satietyPerHour: number };
    readonly deprivation?: {
      readonly energyThreshold: number;
      readonly healthDecayPerSecond: number;
      readonly minHealth: number;
    };
  };
};

export type InterruptSource = {
  readonly type: string;
  readonly urgency: InterruptUrgency;
  /** New signals in this commit/advance, per resident. Pure; may read the clock, nothing else. */
  readonly detect: (input: InterruptDetection) => readonly {
    readonly residentId: string;
    readonly signal: Omit<InterruptSignal, 'deliverAt' | 'urgency' | 'type'>;
  }[];
  /** Optional: the next instant this source could fire (threshold crossing, reflection time). */
  readonly nextBoundary?: (
    state: OpenSocietyState,
    residentId: string,
    policy: OpenAgentInterruptsPolicy,
  ) => number | undefined;
};

export type ResidentAttentionState = {
  readonly pending: readonly InterruptSignal[];
  /** Signals beyond a limit that did not wake anyone (shown as a count, not text). */
  readonly suppressed: number;
  readonly deliveredToday: { readonly day: number; readonly count: number };
  /**
   * Social checkpoint wakes actually taken today (remote private messages and face-to-face
   * speech). It exists only in towns that set `maxSocialWakesPerDay`, keeping them apart from the
   * general checkpoint/reflection count; an absent field is the historical single-counter town.
   */
  readonly socialDeliveredToday?: { readonly day: number; readonly count: number };
  /** Recently delivered `type:key` values (bounded deduplication window). */
  readonly delivered: readonly string[];
  readonly reflection: { readonly dayFraction: number; readonly lastDay?: number };
  /** reply-wake-v1: the listener's reply-wake ledger; absent until they are first spoken to. */
  readonly replyWake?: ReplyWakeLedger;
};
