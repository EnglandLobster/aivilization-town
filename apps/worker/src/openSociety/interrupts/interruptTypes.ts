import type { OpenAgentInterruptsPolicy } from '@aivilization/agent-runtime';
import type { OpenSocietyEffects, OpenSocietyState } from '../types';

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
};

/** What a source sees: the state before, the effects of this commit and, on an advance, its end. */
export type InterruptDetection = {
  readonly state: OpenSocietyState;
  readonly effects: OpenSocietyEffects;
  readonly after?: OpenSocietyState;
  /** The submitting resident, or `system` for time advancement. */
  readonly actorId: string;
  readonly at: number;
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
  /** Recently delivered `type:key` values (bounded deduplication window). */
  readonly delivered: readonly string[];
  readonly reflection: { readonly dayFraction: number; readonly lastDay?: number };
};
