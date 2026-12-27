import type { OpenAgentInterruptsPolicy } from '@aivilization/agent-runtime';
import type { OpenSocietyManifest, ResidentRuntimeState } from '../types';
import type { InterruptSignal, ResidentAttentionState } from '../interrupts/interruptTypes';
import { dayIndexAt, routineDayLength } from './routineSpec';

/**
 * habit-v3 (gen2): the body never decides outside the resident's written terms. When a buy habit
 * cannot run inside them (the counter is sold out, the price is above the written limit, the
 * account is short, or the counter drifted), it stops and hands the decision back to the brain
 * with an immediate `habit-exception` signal and a wake at once. The signal carries facts only;
 * what to do next (raise the limit, change supplier, wait, cancel) is the resident's choice.
 */
const EXCEPTION_REASONS = new Set([
  'price-out-of-bounds',
  'out-of-stock',
  'insufficient-funds',
  'state-drifted',
  'terms-changed',
]);

export function isHabitExceptionReason(reason: string): boolean {
  return EXCEPTION_REASONS.has(reason);
}

export type HabitHandbackInput = {
  readonly routineId: string;
  readonly occurrence: string;
  readonly reason: string;
  readonly at: number;
  readonly good?: string;
  readonly supplierId?: string;
  readonly facts?: Readonly<Record<string, unknown>>;
  /** True when the resident is in an active opportunity right now. */
  readonly activeTurn?: boolean;
};

function describeHandback(input: HabitHandbackInput): string {
  const facts = input.facts ?? {};
  const good = input.good ?? (typeof facts.commodity === 'string' ? facts.commodity : 'the good');
  const supplier =
    input.supplierId ?? (typeof facts.supplierId === 'string' ? facts.supplierId : undefined);
  const from = supplier === undefined ? '' : ` from supplier ${supplier}`;
  const detail = Object.entries(facts)
    .filter(([, value]) => typeof value === 'string' || typeof value === 'number')
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(', ');
  const head = `Your buy habit for ${good}${from} stopped (${input.reason})`;
  return `${detail === '' ? head : `${head}: ${detail}`}. The next move is yours: change or cancel the habit, or act yourself.`;
}

/**
 * Add the immediate exception signal to the resident's attention record and move their wake to
 * `now` (never later), returning the updated resident. The body/routines callers fold this into
 * their own durable commit, so the stop, the facts and the wake are one journal entry.
 */
export function handBackHabit(
  resident: ResidentRuntimeState,
  policy: OpenAgentInterruptsPolicy,
  manifest: OpenSocietyManifest,
  input: HabitHandbackInput,
): ResidentRuntimeState {
  const key = `${input.routineId}:${input.occurrence}:${input.reason}:${input.good ?? ''}`;
  const signalKey = `habit-exception:${key}`;
  const dayLengthMs = routineDayLength(manifest);
  const attention: ResidentAttentionState = resident.attention ?? {
    pending: [],
    suppressed: 0,
    deliveredToday: { day: dayIndexAt(input.at, dayLengthMs), count: 0 },
    delivered: [],
    reflection: { dayFraction: policy.reflectionDayFraction },
  };
  const already =
    attention.delivered.includes(signalKey) ||
    attention.pending.some((pending) => pending.type === 'habit-exception' && pending.key === key);
  const signal: InterruptSignal = {
    type: 'habit-exception',
    key,
    urgency: 'immediate',
    detectedAt: input.at,
    deliverAt: input.at,
    summary: describeHandback(input),
    sourceIds: [input.routineId],
  };
  const nextAttention = already
    ? attention
    : { ...attention, pending: [...attention.pending, signal] };
  const wakeReason = `interrupt:${signalKey}`;
  const activeTurn = input.activeTurn === true || resident.wakeReason === 'turn-active';
  const wake = activeTurn
    ? { wakeReason }
    : { nextWakeAt: Math.min(resident.nextWakeAt, input.at), wakeReason };
  return { ...resident, attention: nextAttention, ...wake };
}
