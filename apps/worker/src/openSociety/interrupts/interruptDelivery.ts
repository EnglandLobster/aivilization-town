import type { InterruptDueIndexes } from './dueIndexes';
import type { OpenAgentPolicy } from '@aivilization/agent-runtime';
import { isResidentPresent, type FirmRecipe } from '@aivilization/world';
import type {
  OpenSocietyEffects,
  OpenSocietyManifest,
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
import { deferredMessageWakeAt, nextCheckpointAt, sleepEndAt, townDayIndex } from './checkpoints';
import { socialWakePolicyEnabled } from './socialPolicy';
import {
  decideSleepFilter,
  interruptCategoryOf,
  interruptPreferencesOf,
  interruptSenderOf,
  type SleepFilterDecision,
} from './interruptFilter';
import { startedFrom, stopIntent } from '../body/bodyContract';
import { holdsAnyRole } from '../standing/residentStanding';
import { decideReplyWake } from './replyWake';
import {
  emergencySleepWakeAt,
  isLifeEmergencySignal,
  isMajorLifeSignal,
  lifeSchedulerEnabled,
  lifeSchedulerQuantum,
  majorSignalWakeAt,
  ordinarySignalWakeAt,
  sleepHoldDeliverAt,
} from './lifeScheduler';

/** A private message from elsewhere: the only signal `deferRemoteMessagesDuringSleep` defers. */
const isRemoteMessage = (type: string, key: string): boolean =>
  type === 'addressed' && key.startsWith('message:');

/** A remote private message or face-to-face speech: what `maxSocialWakesPerDay` counts. */
const isSocialWake = (type: string, key: string): boolean =>
  type === 'in-person' || isRemoteMessage(type, key);

const isReflection = (type: string): boolean => type === 'daily-reflection';

/** The reflection point of the day that contains `atMs`, aligned to the wake grid. */
const reflectionPointOf = (
  atMs: number,
  dayLengthMs: number | undefined,
  dayFraction: number,
  quantumMs: number | undefined,
): number | undefined => {
  if (dayLengthMs === undefined) return undefined;
  const day = Math.floor(atMs / dayLengthMs);
  const point =
    day * dayLengthMs + Math.min(dayLengthMs - 1, Math.round(dayFraction * dayLengthMs));
  return align(Math.max(atMs, point), quantumMs);
};

/** How many recently delivered keys are remembered per resident (bounded deduplication). */
const deliveredWindow = (policy: OpenAgentPolicy): number =>
  Math.max(32, (policy.interrupts?.maxPendingSignals ?? 20) * 4);

/** The default attention record: no signals yet and the policy's reflection point. */
function defaultAttention(policy: OpenAgentPolicy): ResidentAttentionState {
  return {
    pending: [],
    suppressed: 0,
    deliveredToday: { day: 0, count: 0 },
    delivered: [],
    reflection: { dayFraction: policy.interrupts?.reflectionDayFraction ?? 0 },
  };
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
  /** scale-engine-v3 E6: the runtime's due indexes (same signals, fewer residents read). */
  indexes?: InterruptDueIndexes,
  /** Firm recipes so `firm-stockout` detects fractional input exhaustion below 1 batch. */
  firmRecipes?: readonly FirmRecipe[],
  /** Optional manifest so care signals can resolve founding residents' real display names. */
  manifest?: OpenSocietyManifest,
): OpenSocietyEffects {
  if (policy.interrupts === undefined || state.interrupts === undefined) return effects;
  const lifeScheduler = lifeSchedulerEnabled(policy);
  const schedulerQuantum = lifeScheduler ? lifeSchedulerQuantum(policy, clock) : undefined;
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
      ...(indexes === undefined ? {} : { indexes }),
      ...(firmRecipes === undefined ? {} : { firmRecipes }),
      ...(manifest === undefined ? {} : { manifest }),
    })) {
      const resident = state.residents[hit.residentId];
      if (resident === undefined || state.world.agents[hit.residentId] === undefined) continue;
      // W5 S5: nothing is delivered to a resident away from or departed from this town.
      if (!isResidentPresent(state.world, hit.residentId)) continue;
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
  // Town G hotfix tier: the social cap is tracked on its own counter and the reflection keeps its
  // own queue slot and wake decision. Undefined is the historical single-budget town, unchanged.
  const socialCap = policy.interrupts.maxSocialWakesPerDay;
  const hotfixTier = socialWakePolicyEnabled(policy);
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
    const major = lifeScheduler && isMajorLifeSignal(signal);
    // reply-wake-v1: an awake listener spoken to face to face gets a short wake to answer, after
    // the words take their time, unless the shared rule holds the line for their next ordinary
    // wake (a crowd, a pair's long back-and-forth, the hourly fuse, the day's allowance).
    const replyPolicy = policy.interrupts.replyWake;
    if (
      replyPolicy !== undefined &&
      signal.type === 'in-person' &&
      signal.urgency === 'immediate'
    ) {
      if (attention.pending.length >= policy.interrupts.maxPendingSignals) {
        updated.set(signal.residentId, {
          ...resident,
          attention: { ...attention, suppressed: attention.suppressed + 1 },
        });
        continue;
      }
      const statement = effects.inPersonStatements?.find((s) => s.id === signal.sourceIds[0]);
      const speakerId = statement?.speakerId ?? '';
      const { decision, ledger } = decideReplyWake({
        policy: replyPolicy,
        ledger: attention.replyWake,
        speakerId,
        listeners: statement?.recipientIds.length ?? 1,
        chars: statement?.chars ?? 0,
        at: base,
        dayLengthMs: clock.dayLengthMs,
        quantumMs: clock.wakeGridQuantumMs,
        duty: holdsAnyRole(state, signal.residentId),
        exception:
          interruptPreferencesOf(
            policy.interrupts,
            signal.residentId,
            state.interruptPreferences,
          )?.exceptionIds.includes(speakerId) === true,
      });
      const persisted: InterruptSignal = {
        type: signal.type,
        key: signal.key,
        urgency: signal.urgency,
        detectedAt: base,
        // A held line is due at once: the next opportunity, whenever it comes, delivers it.
        deliverAt: decision.action === 'wake' ? decision.deliverAt : base,
        summary: signal.summary,
        sourceIds: signal.sourceIds,
        ...(decision.action === 'hold' ? { budgetSuppressed: true as const } : {}),
      };
      let next: ResidentRuntimeState = {
        ...resident,
        attention: {
          ...attention,
          pending: [...attention.pending, persisted],
          suppressed: attention.suppressed + (decision.action === 'hold' ? 1 : 0),
          replyWake: ledger,
        },
      };
      if (decision.action === 'wake') {
        next = stopInterruptedIntent(next, at, key, after);
        const reason = `interrupt:${signal.type}:${signal.key}`;
        if (next.wakeReason === 'turn-active') next = { ...next, wakeReason: reason };
        else if (decision.deliverAt < next.nextWakeAt)
          next = { ...next, nextWakeAt: decision.deliverAt, wakeReason: reason };
      }
      updated.set(signal.residentId, next);
      continue;
    }
    // Track C: while the person sleeps only their own exception list and the closed emergency
    // categories may wake them. Everything else is held for one natural-wake batch. With the
    // filter policy absent, `sleepFilter` stays undefined and every later branch is historical —
    // unless `life-scheduler-v1` adds the same sleep protection with its own safety-emergency set.
    let sleepFilter: SleepFilterDecision | undefined;
    let filterWake = false;
    let lifeEmergencyWakeAt: number | undefined;
    if (policy.interrupts.interruptFilter !== undefined) {
      const sleepEnd = sleepEndAt(after ?? state, signal.residentId, base);
      if (sleepEnd !== undefined) {
        sleepFilter = decideSleepFilter({
          preferences: interruptPreferencesOf(
            policy.interrupts,
            signal.residentId,
            state.interruptPreferences,
          ),
          senderId: interruptSenderOf(state, signal, effects),
          category: interruptCategoryOf(policy.interrupts, signal),
          asleep: true,
          at: base,
          sleepEnd,
          wakeGridQuantumMs: clock.wakeGridQuantumMs,
        });
        filterWake = sleepFilter.action === 'wake';
      }
    } else if (lifeScheduler) {
      const sleepEnd = sleepEndAt(after ?? state, signal.residentId, base);
      if (sleepEnd !== undefined) {
        const emergencyCategory = interruptCategoryOf(policy.interrupts, signal);
        if (
          isLifeEmergencySignal({
            type: signal.type,
            ...(emergencyCategory === undefined ? {} : { category: emergencyCategory }),
          })
        ) {
          lifeEmergencyWakeAt = emergencySleepWakeAt({ at: base, quantumMs: schedulerQuantum });
          sleepFilter = {
            action: 'wake',
            deliverAt: lifeEmergencyWakeAt,
            ...(emergencyCategory === undefined ? {} : { category: emergencyCategory }),
          };
          filterWake = true;
        } else {
          sleepFilter = {
            action: 'hold',
            deliverAt: sleepHoldDeliverAt({
              at: base,
              sleepEnd,
              quantumMs: schedulerQuantum,
            }),
          };
        }
      }
    }
    // A remote private message does not cut a sleep short: it waits for the natural end. Emergency
    // sources are `immediate` and never reach this branch.
    const deferred =
      sleepFilter === undefined &&
      signal.urgency === 'next-checkpoint' &&
      isRemoteMessage(signal.type, signal.key)
        ? deferredMessageWakeAt(
            state,
            policy.interrupts,
            signal.residentId,
            base,
            clock.wakeGridQuantumMs,
          )
        : undefined;
    // The daily reflection is its own wake decision: it is due at the reflection point, not at a
    // social message's deferred instant or a later checkpoint.
    const reflection =
      sleepFilter === undefined && socialCap !== undefined && isReflection(signal.type)
        ? reflectionPointOf(
            base,
            clock.dayLengthMs,
            attention.reflection.dayFraction,
            clock.wakeGridQuantumMs,
          )
        : undefined;
    // `life-scheduler-v1`: major events interrupt an awake resident promptly; ordinary events
    // merge into the resident's regular wake window instead of creating a new fragmented wake.
    const interruptingMajor = major && sleepFilter?.action !== 'hold';
    const majorDeliverAt =
      lifeScheduler && major && sleepFilter === undefined && !filterWake
        ? signal.urgency === 'immediate'
          ? majorSignalWakeAt({ at: base, quantumMs: schedulerQuantum })
          : (nextCheckpointAt(state, signal.residentId, base, clock) ??
            majorSignalWakeAt({ at: base, quantumMs: schedulerQuantum }))
        : undefined;
    const ordinaryDeliverAt =
      lifeScheduler && !major && sleepFilter === undefined && !filterWake
        ? ordinarySignalWakeAt({ at: base, resident, quantumMs: schedulerQuantum })
        : undefined;
    const deliverAt =
      sleepFilter?.action === 'hold'
        ? sleepFilter.deliverAt
        : lifeEmergencyWakeAt !== undefined
          ? lifeEmergencyWakeAt
          : filterWake
            ? align(base, clock.wakeGridQuantumMs)
            : majorDeliverAt !== undefined
              ? majorDeliverAt
              : ordinaryDeliverAt !== undefined
                ? ordinaryDeliverAt
                : signal.urgency === 'immediate'
                  ? align(base, clock.wakeGridQuantumMs)
                  : (reflection ??
                    deferred ??
                    nextCheckpointAt(state, signal.residentId, base, clock) ??
                    align(base, clock.wakeGridQuantumMs));

    // `day` is the delivery day, used for reservation checks only. Never replace the persisted
    // counter here: a notice scheduled for tomorrow must not zero today's used budget early.
    const day = townDayIndex(deliverAt, clock.dayLengthMs);
    let throttled = false;
    if (sleepFilter !== undefined || interruptingMajor) {
      // A held batch reserves no wake and a person's own exception wakes without a social charge;
      // a major life-scheduler event may interrupt promptly and is not spent from ordinary caps.
    } else if (day !== undefined && socialCap !== undefined) {
      // The day's social allowance never exceeds the town's overall checkpoint allowance.
      const effectiveSocialCap = Math.min(policy.interrupts.maxCheckpointWakesPerDay, socialCap);
      if (isReflection(signal.type)) {
        // Its own lane: never charged to the social cap and never held back by it.
      } else if (isSocialWake(signal.type, signal.key)) {
        const socialUsed =
          attention.socialDeliveredToday?.day === day ? attention.socialDeliveredToday.count : 0;
        const reservedSocial = new Set(
          attention.pending
            .filter(
              (pending) =>
                isSocialWake(pending.type, pending.key) &&
                pending.budgetSuppressed !== true &&
                townDayIndex(pending.deliverAt, clock.dayLengthMs) === day,
            )
            .map((pending) => pending.deliverAt),
        );
        if (
          !reservedSocial.has(deliverAt) &&
          socialUsed + reservedSocial.size >= effectiveSocialCap
        )
          throttled = true;
      } else if (signal.urgency === 'next-checkpoint') {
        const used = attention.deliveredToday.day === day ? attention.deliveredToday.count : 0;
        const reservedGeneral = new Set(
          attention.pending
            .filter(
              (pending) =>
                pending.urgency === 'next-checkpoint' &&
                pending.budgetSuppressed !== true &&
                !isSocialWake(pending.type, pending.key) &&
                !isReflection(pending.type) &&
                townDayIndex(pending.deliverAt, clock.dayLengthMs) === day,
            )
            .map((pending) => pending.deliverAt),
        );
        if (used + reservedGeneral.size >= policy.interrupts.maxCheckpointWakesPerDay)
          throttled = true;
      }
    } else if (day !== undefined) {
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
          used + pendingInstants.size >= policy.interrupts.maxCheckpointWakesPerDay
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
          used + reservedInstants.size >= policy.interrupts.maxCheckpointWakesPerDay
        )
          throttled = true;
      }
    }
    // The reflection owns a reserved queue slot in the hotfix tier: a full notice queue may not
    // drop the one daily checkpoint the resident can still take.
    const reservedReflection = socialCap !== undefined && isReflection(signal.type);
    let pendingBefore: readonly InterruptSignal[] = attention.pending;
    // A held sleep batch is never dropped for queue size: the task guarantees every message is
    // delivered once at natural wake (the cap may still bound ordinary notices).
    if (
      sleepFilter?.action !== 'hold' &&
      !reservedReflection &&
      !interruptingMajor &&
      attention.pending.length >= policy.interrupts.maxPendingSignals
    ) {
      // Keep a reserved lane for immediate signals (a physiological crossing must never be
      // dropped by a queue of checkpoint notices). Only notices are capped.
      const pendingNotices = attention.pending.filter(
        (pending) => pending.urgency !== 'immediate',
      ).length;
      if (signal.urgency !== 'immediate' && pendingNotices >= policy.interrupts.maxPendingSignals) {
        // A suppressed notice holds no wake. In the hotfix tier it must not take the slot a
        // wake-eligible checkpoint needs: evict the oldest suppressed notice instead. Towns
        // without the new policy keep the historical drop path exactly.
        const evictable =
          hotfixTier && !throttled
            ? attention.pending.findIndex((pending) => pending.budgetSuppressed === true)
            : -1;
        if (evictable >= 0) {
          pendingBefore = attention.pending.filter((_, index) => index !== evictable);
        } else {
          updated.set(signal.residentId, {
            ...resident,
            attention: { ...attention, suppressed: attention.suppressed + 1 },
          });
          continue;
        }
      }
    }
    const senderId = interruptSenderOf(state, signal, effects);
    const category = interruptCategoryOf(policy.interrupts, signal);
    const persisted: InterruptSignal = {
      type: signal.type,
      key: signal.key,
      urgency: signal.urgency,
      detectedAt: base,
      deliverAt,
      summary: signal.summary,
      sourceIds: signal.sourceIds,
      ...(throttled && (socialCap !== undefined || hasStage2SocialBudget)
        ? { budgetSuppressed: true as const }
        : {}),
      ...(sleepFilter?.action === 'hold' ? { filterBatch: true as const } : {}),
      ...(policy.interrupts.interruptFilter === undefined || senderId === undefined
        ? {}
        : { senderId }),
      ...(policy.interrupts.interruptFilter === undefined || category === undefined
        ? {}
        : { category }),
    };
    const nextAttention: ResidentAttentionState = {
      ...attention,
      pending: [...pendingBefore, persisted],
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

/**
 * The wake still owed to a resident whose opportunity ends, by what happened after it opened and
 * they do not know of: words said to their face or sent to them, and whatever stopped what their
 * body was doing for them (a journey they were told they would be woken at the end of). Whatever
 * they decided to wait for, they are woken for it when it was due.
 */
export function owedWake(
  { attention, body }: Pick<ResidentRuntimeState, 'attention' | 'body'>,
  unreadMessageIds: readonly string[],
  at: number,
): { readonly at: number; readonly reason: string } | undefined {
  let owed: { readonly at: number; readonly reason: string } | undefined;
  for (const { type, key, deliverAt, budgetSuppressed, filterBatch } of attention?.pending ?? []) {
    if (budgetSuppressed === true || filterBatch === true) continue;
    const unread =
      type === 'in-person' ||
      (body?.intent?.status === 'stopped' && body.intent.stop?.signal === keyOf(type, key)) ||
      (isRemoteMessage(type, key) && unreadMessageIds.includes(key.slice('message:'.length)));
    const wakeAt = Math.max(at, deliverAt);
    if (unread && (owed === undefined || wakeAt < owed.at))
      owed = { at: wakeAt, reason: `interrupt:${type}:${key}` };
  }
  return owed;
}

type ConsumedInterrupts = {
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
  // What was said to their face is in this opportunity's opening, however soon after it was said.
  const isDue = (signal: InterruptSignal) => signal.deliverAt <= at || signal.type === 'in-person';
  const due = attention.pending.filter(isDue);
  const remaining = attention.pending.filter((signal) => !isDue(signal));
  const day = townDayIndex(at, clock.dayLengthMs);
  const socialCap = policy.interrupts.maxSocialWakesPerDay;
  let deliveredToday = attention.deliveredToday;
  let socialDeliveredToday = attention.socialDeliveredToday;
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
    const bump = (counter: { readonly day: number; readonly count: number }) =>
      counter.day === day ? { day, count: counter.count + 1 } : { day, count: 1 };
    if (socialCap === undefined) {
      if (caused) deliveredToday = bump(attention.deliveredToday);
    } else {
      // Social turns and general checkpoint/reflection turns have separate counters, so neither
      // can spend the other's daily allowance.
      const causedSocial = due.some(
        (signal) =>
          isSocialWake(signal.type, signal.key) &&
          (signal.urgency === 'next-checkpoint' || signal.type === 'in-person') &&
          wakeReason !== undefined &&
          wakeReason.includes(`${signal.type}:${signal.key}`),
      );
      const causedGeneral = due.some(
        (signal) =>
          !isSocialWake(signal.type, signal.key) &&
          signal.urgency === 'next-checkpoint' &&
          wakeReason !== undefined &&
          wakeReason.includes(`${signal.type}:${signal.key}`),
      );
      if (causedSocial)
        socialDeliveredToday = bump(attention.socialDeliveredToday ?? { day, count: 0 });
      if (causedGeneral) deliveredToday = bump(attention.deliveredToday);
    }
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
    ...(socialDeliveredToday === undefined ? {} : { socialDeliveredToday }),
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
    socialDeliveredToday === attention.socialDeliveredToday &&
    deliveredToday.day === attention.deliveredToday.day &&
    deliveredToday.count === attention.deliveredToday.count;
  if (unchanged) return;
  return { attention: nextAttention, delivered: due, experiences };
}
