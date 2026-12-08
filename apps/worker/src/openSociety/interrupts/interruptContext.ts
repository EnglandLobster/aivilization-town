import type { OpenAgentInterruptsPolicy } from '@aivilization/agent-runtime';
import type { OpenSocietyState } from '../types';
import { nextCheckpointAt } from './checkpoints';
import type { InterruptClock, InterruptSignal } from './interruptTypes';

/**
 * The bounded interrupt slice Wave 2 adds to a resident's context. Facts only: what is waiting,
 * when the next safe point is and how many signals were held back. No advice, no full history and
 * no signal text longer than the policy already allows.
 */
export type ResidentInterruptContext = {
  readonly pending: readonly {
    readonly type: string;
    readonly key: string;
    readonly urgency: InterruptSignal['urgency'];
    readonly deliverAt: number;
    readonly summary: string;
  }[];
  readonly suppressed: number;
  readonly deliveredToday: { readonly day: number; readonly count: number };
  /** Present only in towns with `maxSocialWakesPerDay`: social turns kept apart from general ones. */
  readonly socialDeliveredToday?: { readonly day: number; readonly count: number };
  readonly reflection: { readonly dayFraction: number; readonly lastDay?: number };
  readonly nextCheckpointAt?: number;
};

/** The interrupt context for one resident; absent without the policy (the context stays unchanged). */
export function residentInterruptContext(
  state: OpenSocietyState,
  actorId: string,
  clock?: InterruptClock,
): ResidentInterruptContext | undefined {
  const policy: OpenAgentInterruptsPolicy | undefined = state.interrupts;
  if (policy === undefined) return;
  const attention = state.residents[actorId]?.attention;
  const next = nextCheckpointAt(state, actorId, state.world.clock.now, clock);
  const pending = [...(attention?.pending ?? [])]
    .sort(
      (a, b) =>
        Number(a.urgency === 'immediate' ? 0 : 1) - Number(b.urgency === 'immediate' ? 0 : 1) ||
        a.deliverAt - b.deliverAt ||
        a.type.localeCompare(b.type, 'en') ||
        a.key.localeCompare(b.key, 'en'),
    )
    .slice(0, policy.maxPendingSignals);
  return {
    pending: pending.map((signal) => ({
      type: signal.type,
      key: signal.key,
      urgency: signal.urgency,
      deliverAt: signal.deliverAt,
      summary: signal.summary,
    })),
    suppressed: attention?.suppressed ?? 0,
    deliveredToday: attention?.deliveredToday ?? { day: 0, count: 0 },
    ...(attention?.socialDeliveredToday === undefined
      ? {}
      : { socialDeliveredToday: attention.socialDeliveredToday }),
    reflection: attention?.reflection ?? { dayFraction: policy.reflectionDayFraction },
    ...(next === undefined ? {} : { nextCheckpointAt: next }),
  };
}

/** The signals one opportunity actually consumed, for the "why you woke" line Wave 2 writes. */
export function deliveredInterrupts(state: OpenSocietyState, actorId: string): readonly string[] {
  const attention = state.residents[actorId]?.attention;
  return attention === undefined
    ? []
    : attention.pending
        .filter((signal) => signal.deliverAt <= state.world.clock.now)
        .map((signal) => signal.summary);
}

/** The reflection point is the one daily checkpoint the resident can decline by doing nothing. */
export function reflectionDue(
  state: OpenSocietyState,
  actorId: string,
  dayLengthMs: number | undefined,
): boolean {
  const policy = state.interrupts;
  if (policy === undefined || dayLengthMs === undefined) return false;
  const now = state.world.clock.now;
  const day = Math.floor(now / dayLengthMs);
  const attention = state.residents[actorId]?.attention;
  const fraction = attention?.reflection.dayFraction ?? policy.reflectionDayFraction;
  const point = day * dayLengthMs + Math.min(dayLengthMs - 1, Math.round(fraction * dayLengthMs));
  return now >= point && (attention?.reflection.lastDay ?? -1) < day;
}
