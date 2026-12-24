import type { OpenAgentPolicy } from '@aivilization/agent-runtime';
import type { ResidentRuntimeState } from '../types';
import type { InterruptClock, InterruptSignal } from './interruptTypes';

/**
 * `life-scheduler-v1`: the resident scheduler's life-like rules.
 *
 * - Major events (own/ward safety, sudden illness, an important face-to-face meeting, a firm
 *   stockout/default or a watched price crossing, family change) may interrupt an awake
 *   resident promptly.
 * - Ordinary small events merge into the resident's regular wake window instead of creating a
 *   new fragmented wake.
 * - A sleeping resident is only woken by their own/ward emergency (or, when the explicit
 *   `interrupt-filter-v1` policy is on, by that person's own exception list and accepted
 *   categories); ordinary events wait in one natural-wake batch until sleep ends.
 *
 * Pure classification and instants only. The delivery hook owns persistence, pacing and dedupe.
 * Without `policy.lifeScheduler`, the hook keeps its historical path byte for byte.
 */
export function lifeSchedulerEnabled(policy: OpenAgentPolicy): boolean {
  return policy.lifeScheduler?.version === 'life-scheduler-v1';
}

/**
 * Sources that are a safety emergency by their own nature: the sleeper's own body in danger and
 * a ward in their care. These are the only sources that wake a sleeping resident when the town
 * has `life-scheduler-v1` without an explicit interrupt-filter list.
 */
const LIFE_EMERGENCY_SOURCES = new Set(['body-threshold', 'food-out', 'illness', 'household-care']);

/**
 * Major signals that may interrupt an awake resident promptly instead of waiting for the regular
 * wake window. The closed set keeps future source additions explicit (unknown sources default to
 * ordinary, never silently waking everyone).
 */
const MAJOR_SIGNAL_SOURCES = new Set([
  ...LIFE_EMERGENCY_SOURCES,
  'wage-unpaid',
  'firm-stockout',
  'building-finished',
  'building-stalled',
  'lease-ended',
  'mortgage-short',
  'self-condition',
  // Forward-compatible names for the life-like triggers (they are ordinary until a source emits
  // them with these exact names).
  'firm-default',
  'agreement-default',
  'appointment-due',
  'price-jump',
  'rent-increase',
  'order-cancelled',
  'family-change',
  'opportunity',
]);

export function isLifeEmergencySignal(signal: Pick<InterruptSignal, 'type' | 'category'>): boolean {
  return (
    LIFE_EMERGENCY_SOURCES.has(signal.type) ||
    signal.category === 'medical-emergency' ||
    signal.category === 'ward-in-danger'
  );
}

export function isMajorLifeSignal(
  signal: Pick<InterruptSignal, 'type' | 'urgency' | 'key' | 'category'>,
): boolean {
  if (isLifeEmergencySignal(signal)) return true;
  if (MAJOR_SIGNAL_SOURCES.has(signal.type)) return true;
  // A face-to-face meeting with an awake resident is an important encounter; an asleep listener
  // arrives as next-checkpoint and is held by sleep protection instead.
  return signal.type === 'in-person' && signal.urgency === 'immediate';
}

const align = (at: number, quantumMs: number | undefined): number =>
  quantumMs === undefined ? at : Math.ceil(at / quantumMs) * quantumMs;

/** The quantum the scheduler uses: the clock's wake grid, else the policy's wake grid. */
export function lifeSchedulerQuantum(
  policy: OpenAgentPolicy,
  clock: InterruptClock,
): number | undefined {
  return clock.wakeGridQuantumMs ?? policy.wakeGrid?.quantumMs;
}

/** Prompt instant for a major signal that may interrupt an awake resident promptly. */
export function majorSignalWakeAt(input: {
  readonly at: number;
  readonly quantumMs: number | undefined;
}): number {
  return align(input.at, input.quantumMs);
}

/**
 * Regular wake window an ordinary signal merges into: the resident's already-planned next wake,
 * aligned to the grid if it is still ahead; otherwise the current/next grid instant (a resident
 * already due now simply sees the event at this opportunity).
 */
export function ordinarySignalWakeAt(input: {
  readonly at: number;
  readonly resident: Pick<ResidentRuntimeState, 'nextWakeAt'>;
  readonly quantumMs: number | undefined;
}): number {
  const { at, resident, quantumMs } = input;
  if (resident.nextWakeAt > at) return resident.nextWakeAt;
  const nowGrid = align(at, quantumMs);
  return nowGrid > at ? nowGrid : at;
}

/**
 * Instant a held sleep batch is delivered: the natural end of sleep, on the wake grid. Never
 * earlier than the signal's own instant.
 */
export function sleepHoldDeliverAt(input: {
  readonly at: number;
  readonly sleepEnd: number;
  readonly quantumMs: number | undefined;
}): number {
  return align(Math.max(input.at, input.sleepEnd), input.quantumMs);
}

/** Prompt instant for a major signal that interrupted a sleeper (only safety emergencies here). */
export function emergencySleepWakeAt(input: {
  readonly at: number;
  readonly quantumMs: number | undefined;
}): number {
  return align(input.at, input.quantumMs);
}
