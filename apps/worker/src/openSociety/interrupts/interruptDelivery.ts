import type { OpenAgentPolicy, OpenAgentInterruptsPolicy } from '@aivilization/agent-runtime';
import type {
  OpenSocietyEffects,
  OpenSocietyState,
  ResidentExperience,
  ResidentRuntimeState,
} from '../types';
import { interruptSourcesFor } from './sources';
import type {
  InterruptClock,
  InterruptSignal,
  InterruptUrgency,
  ResidentAttentionState,
} from './interruptTypes';
import { deferredMessageWakeAt, nextCheckpointAt, townDayIndex } from './checkpoints';
import { startedFrom, stopIntent } from '../body/bodyContract';

/** A private message from elsewhere: the only signal `deferRemoteMessagesDuringSleep` defers. */
const isRemoteMessage = (type: string, key: string): boolean =>
  type === 'addressed' && key.startsWith('message:');

/** A remote private message or face-to-face speech: what `maxSocialWakesPerDay` counts. */
const isSocialWake = (type: string, key: string): boolean =>
  type === 'in-person' || isRemoteMessage(type, key);

/** The social cap, never above the town's overall checkpoint budget. */
const socialWakeCap = (policy: OpenAgentInterruptsPolicy): number =>
  policy.maxSocialWakesPerDay === undefined
    ? policy.maxCheckpointWakesPerDay
    : Math.min(policy.maxCheckpointWakesPerDay, policy.maxSocialWakesPerDay);

/** How many recently delivered keys are remembered per resident (bounded deduplication). */
const deliveredWindow = (policy: OpenAgentPolicy): number =>
  Math.max(32, (policy.interrupts?.maxPendingSignals ?? 20) * 4);

/** The default attention record: no signals yet and the policy's reflection point. */
export function defaultAttention(policy: OpenAgentPolicy): ResidentAttentionState {
  return {
    pending: [],
    suppressed: 0,
    deliveredToday: { day: 0, count: 0 },
    delivered: [],
    reflection: { dayFraction: policy.interrupts?.reflectionDayFraction ?? 0 },
  };
}

export function attentionOf(
  state: OpenSocietyState,
  actorId: string,
  policy: OpenAgentPolicy,
): ResidentAttentionState {
  return state.residents[actorId]?.attention ?? defaultAttention(policy);
}

const align = (at: number, quantumMs: number | undefined): number =>
  quantumMs === undefined ? at : Math.ceil(at / quantumMs) * quantumMs;

const keyOf = (type: string, key: string): string => `${type}:${key}`;

/**
 * Wave 2: an immediate signal hands the resident's active body intent back through T1's shared
 * `stopIntent`, so stage, facts and the signal key have exactly the shape every other stop uses.
 * It never calls a stop command, moves money or edits another body file.
 */
function stopInterruptedIntent(
  resident: ResidentRuntimeState,
  at: number,
  signalKey: string,
  after?: OpenSocietyState,
): ResidentRuntimeState {
  const intent = resident.body?.intent;
  if (intent === undefined || intent.status !== 'active') return resident;
  const stopped = stopIntent(intent, 'interrupted', at, { signal: signalKey }, signalKey);
  // The interrupt lands in the same durable commit as the command that caused it. Capture the
  // activity/booking the step just started here, so a crash before `body.progressed` reopens with
  // ownership intact instead of a terminal intent that cannot stop its own production session.
  const started =
    intent.pending === undefined || after === undefined
      ? undefined
      : startedFrom(after, resident.actorId, intent.pending, at);
  return {
    ...resident,
    body: {
      ...resident.body,
      intent: started === undefined ? stopped : { ...stopped, started },
    },
  };
}

type NewSignal = {
  readonly residentId: string;
  readonly type: string;
  readonly urgency: InterruptUrgency;
  readonly key: string;
  readonly detectedAt: number;
  readonly summary: string;
  readonly sourceIds: readonly string[];
};

/**
 * `resident-interrupts-v1` delivery. Every source's new signals are deduplicated (`type:key`, against
 * both what is pending and what was delivered), throttled (`next-checkpoint` only, per resident per
 * day; `immediate` is never throttled), persisted on the resident's attention record and given a
 * delivery instant. A wake is moved earlier only; the first cause that sets it is recorded.
 *
 * Without the interrupt policy this is the identity: the commit's effects are returned untouched,
 * byte for byte, exactly as before the hook existed.
 */
export function withInterruptSignals(
  state: OpenSocietyState,
  policy: OpenAgentPolicy,
  effects: OpenSocietyEffects,
  actorId: string,
  at: number,
  after?: OpenSocietyState,
  clock: InterruptClock = {},
): OpenSocietyEffects {
  if (policy.interrupts === undefined || state.interrupts === undefined) return effects;
  const detected = new Map<string, NewSignal>();
  for (const source of interruptSourcesFor(policy)) {
    for (const hit of source.detect({
      state,
      effects,
      ...(after ? { after } : {}),
      actorId,
      at,
      policy,
      clock,
    })) {
      const resident = state.residents[hit.residentId];
      if (resident === undefined || state.world.agents[hit.residentId] === undefined) continue;
      const key = keyOf(source.type, hit.signal.key);
      const unique = `${hit.residentId}|${key}`;
      // Same key in one batch: keep the latest cumulative summary and delivery facts.
      detected.set(unique, {
        residentId: hit.residentId,
        type: source.type,
        urgency: source.urgency,
        key: hit.signal.key,
        detectedAt: hit.signal.detectedAt,
        summary: hit.signal.summary,
        sourceIds: hit.signal.sourceIds,
      });
    }
  }
  if (detected.size === 0) return effects;

  const own = new Map((effects.residents ?? []).map((resident) => [resident.actorId, resident]));
  const updated = new Map<string, ResidentRuntimeState>();
  const hasStage2SocialBudget =
    policy.nearby !== undefined || policy.mood !== undefined || policy.household !== undefined;
  const current = (id: string): ResidentRuntimeState =>
    updated.get(id) ?? own.get(id) ?? state.residents[id]!;
  for (const signal of detected.values()) {
    const resident = current(signal.residentId);
    const attention = resident.attention ?? defaultAttention(policy);
    const key = keyOf(signal.type, signal.key);
    if (
      attention.delivered.includes(key) ||
      attention.pending.some((pending) => keyOf(pending.type, pending.key) === key)
    )
      continue;
    const base = Math.max(at, signal.detectedAt);
    // A remote private message does not cut a sleep short: it waits for the natural end. Emergency
    // sources are `immediate` and never reach this branch.
    const deferred =
      signal.urgency === 'next-checkpoint' && isRemoteMessage(signal.type, signal.key)
        ? deferredMessageWakeAt(
            state,
            policy.interrupts,
            signal.residentId,
            base,
            clock.wakeGridQuantumMs,
          )
        : undefined;
    const deliverAt =
      signal.urgency === 'immediate'
        ? align(base, clock.wakeGridQuantumMs)
        : (deferred ??
          nextCheckpointAt(state, signal.residentId, base, clock) ??
          align(base, clock.wakeGridQuantumMs));

    // `day` is the delivery day, used for reservation checks only. Never replace the persisted
    // counter here: a notice scheduled for tomorrow must not zero today's used budget early.
    const day = townDayIndex(deliverAt, clock.dayLengthMs);
    if (attention.pending.length >= policy.interrupts.maxPendingSignals) {
      // Keep a reserved lane for immediate signals (a physiological crossing must never be
      // dropped by a queue of checkpoint notices). Only notices are capped.
      const pendingNotices = attention.pending.filter(
        (pending) => pending.urgency !== 'immediate',
      ).length;
      if (signal.urgency !== 'immediate' && pendingNotices >= policy.interrupts.maxPendingSignals) {
        updated.set(signal.residentId, {
          ...resident,
          attention: { ...attention, suppressed: attention.suppressed + 1 },
        });
        continue;
      }
    }
    let throttled = false;
    if (day !== undefined) {
      const used = attention.deliveredToday.day === day ? attention.deliveredToday.count : 0;
      const stage2 =
        policy.nearby !== undefined || policy.mood !== undefined || policy.household !== undefined;
      const social = (pending: InterruptSignal) =>
        pending.urgency === 'next-checkpoint' ||
        (pending.urgency === 'immediate' && pending.type === 'in-person');
      if (!stage2) {
        // Stage 1 towns keep the pinned delivery semantics, including the old coalescing order.
        const pendingInstants = new Set(
          attention.pending
            .filter(
              (pending) =>
                pending.urgency === 'next-checkpoint' &&
                townDayIndex(pending.deliverAt, clock.dayLengthMs) === day,
            )
            .map((pending) => pending.deliverAt),
        );
        if (
          signal.urgency === 'next-checkpoint' &&
          used + pendingInstants.size >=
            (isSocialWake(signal.type, signal.key)
              ? socialWakeCap(policy.interrupts)
              : policy.interrupts.maxCheckpointWakesPerDay)
        )
          throttled = true;
      } else if (signal.urgency === 'next-checkpoint' || signal.type === 'in-person') {
        // One set of actual reserved social wake instants for both awake in-person speech and
        // addressed checkpoint notices. A signal that lands on an already reserved instant joins
        // that wake; a new instant is charged to the shared cap. Queued throttled notices carry no
        // reservation. Physiological illness/threshold lanes never enter this set.
        const reservedInstants = new Set(
          attention.pending
            .filter(
              (pending) =>
                social(pending) &&
                pending.budgetSuppressed !== true &&
                townDayIndex(pending.deliverAt, clock.dayLengthMs) === day,
            )
            .map((pending) => pending.deliverAt),
        );
        if (
          !reservedInstants.has(deliverAt) &&
          used + reservedInstants.size >=
            (isSocialWake(signal.type, signal.key)
              ? socialWakeCap(policy.interrupts)
              : policy.interrupts.maxCheckpointWakesPerDay)
        )
          throttled = true;
      }
    }
    const persisted: InterruptSignal = {
      type: signal.type,
      key: signal.key,
      urgency: signal.urgency,
      detectedAt: base,
      deliverAt,
      summary: signal.summary,
      sourceIds: signal.sourceIds,
      ...(throttled && hasStage2SocialBudget ? { budgetSuppressed: true as const } : {}),
    };
    const nextAttention: ResidentAttentionState = {
      ...attention,
      pending: [...attention.pending, persisted],
      suppressed: attention.suppressed + (throttled ? 1 : 0),
      deliveredToday: attention.deliveredToday,
    };
    let next: ResidentRuntimeState = { ...resident, attention: nextAttention };
    if (signal.urgency === 'immediate' && !throttled)
      next = stopInterruptedIntent(next, at, key, after);
    if (!throttled) {
      const reason = `interrupt:${signal.type}:${signal.key}`;
      if (next.wakeReason === 'turn-active') {
        next = { ...next, wakeReason: reason };
      } else if (deliverAt < next.nextWakeAt) {
        next = { ...next, nextWakeAt: deliverAt, wakeReason: reason };
      }
    }
    // Keep the newest keys only; the window bounds memory without reopening a recent wake.
    updated.set(signal.residentId, next);
  }
  if (updated.size === 0) return effects;
  return {
    ...effects,
    residents: [
      ...(effects.residents ?? []).filter((resident) => !updated.has(resident.actorId)),
      ...updated.values(),
    ],
  };
}

export type ConsumedInterrupts = {
  readonly attention: ResidentAttentionState;
  readonly delivered: readonly InterruptSignal[];
  readonly experiences: readonly ResidentExperience[];
};

/**
 * The opportunity start consumes every pending signal whose delivery instant has come: its key
 * enters the recent-delivery window, it leaves `pending`, the day's checkpoint count grows and one
 * observation records why the resident woke. The resident's own reflection point is marked as
 * taken here too, so an opportunity that spans it is not woken again for it.
 *
 * Pure; `beginTurn` folds the returned attention and experience into its own system commit. It is
 * exported for that single Wave 2 wiring point and for replay tests.
 */
export function consumeDeliveredInterrupts(
  state: OpenSocietyState,
  actorId: string,
  at: number,
  policy: OpenAgentPolicy,
  turnId: string,
  clock: InterruptClock = {},
  wakeReason?: string,
): ConsumedInterrupts | undefined {
  const resident = state.residents[actorId];
  if (policy.interrupts === undefined || state.interrupts === undefined || resident === undefined)
    return;
  const attention = resident.attention ?? defaultAttention(policy);
  const due = attention.pending.filter((signal) => signal.deliverAt <= at);
  const remaining = attention.pending.filter((signal) => signal.deliverAt > at);
  const day = townDayIndex(at, clock.dayLengthMs);
  let deliveredToday = attention.deliveredToday;
  if (day !== undefined && due.length > 0) {
    // Only an opportunity actually caused by a checkpoint signal spends the daily budget. A
    // regular wake that happens to consume a suppressed notice does not become a checkpoint wake.
    const stage2 =
      policy.nearby !== undefined || policy.mood !== undefined || policy.household !== undefined;
    const caused = due.some(
      (signal) =>
        (stage2
          ? signal.urgency === 'next-checkpoint' ||
            (signal.urgency === 'immediate' && signal.type === 'in-person')
          : signal.urgency === 'next-checkpoint') &&
        wakeReason !== undefined &&
        wakeReason.includes(`${signal.type}:${signal.key}`),
    );
    if (caused)
      deliveredToday =
        attention.deliveredToday.day === day
          ? { day, count: attention.deliveredToday.count + 1 }
          : { day, count: 1 };
  }
  let reflection = attention.reflection;
  if (day !== undefined && clock.dayLengthMs !== undefined) {
    const fraction = attention.reflection.dayFraction;
    const point =
      day * clock.dayLengthMs +
      Math.min(clock.dayLengthMs - 1, Math.round(fraction * clock.dayLengthMs));
    if (at >= point && (attention.reflection.lastDay ?? -1) < day)
      reflection = { ...attention.reflection, lastDay: day };
  }
  const delivered =
    due.length === 0
      ? attention.delivered
      : [...attention.delivered, ...due.map((s) => keyOf(s.type, s.key))].slice(
          -deliveredWindow(policy),
        );
  const nextAttention: ResidentAttentionState = {
    ...attention,
    pending: remaining,
    delivered,
    deliveredToday,
    reflection,
  };
  const experiences: ResidentExperience[] =
    due.length === 0
      ? []
      : [
          {
            id: `interrupt-${turnId}`,
            ownerId: actorId,
            at,
            kind: 'observation',
            summary: `You woke for: ${due.map((signal) => signal.summary).join(' ')}`.slice(
              0,
              1000,
            ),
            sourceIds: due.map((signal) => `${signal.type}:${signal.key}`),
            people: [],
            provenance: 'firsthand',
          },
        ];
  const unchanged =
    due.length === 0 &&
    reflection === attention.reflection &&
    deliveredToday.day === attention.deliveredToday.day &&
    deliveredToday.count === attention.deliveredToday.count;
  if (unchanged) return;
  return { attention: nextAttention, delivered: due, experiences };
}
