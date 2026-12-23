import type { OpenAgentBrainTiersPolicy, OpenAgentPolicy } from '@aivilization/agent-runtime';
import { effectiveController } from '@aivilization/authority';
import { enterpriseMayOperate } from '@aivilization/enterprise';
import type {
  OpenSocietyEffects,
  OpenSocietyManifest,
  OpenSocietyState,
  ResidentRuntimeState,
} from './types';
import { deferredMessageWakeAt, nextCheckpointAt } from './interrupts/checkpoints';
import { agreementAddressedRequests } from './agreements/agreementCadence';

/**
 * A wake still owed to a remote private message (`message:ID`, or the interrupt hook's
 * `interrupt:addressed:message:ID`). These are the only wakes `deferRemoteMessagesDuringSleep`
 * moves to the end of a sleep; face-to-face speech and every other addressed request keep their
 * own pacing.
 */
function isRemoteMessageWake(reason: string | undefined): boolean {
  return (
    reason !== undefined &&
    (reason.startsWith('message:') || reason.startsWith('interrupt:addressed:message:'))
  );
}

/**
 * When a direct message should wake its recipient. Without a pacing policy this is the arrival
 * time (historical behavior). With `resident-message-pacing-v1`, a message waits until the
 * recipient's current activity or journey ends and until the minimum interval since the start of
 * their last opportunity has passed. It never moves an earlier wake later.
 *
 * With `resident-interrupts-v1` the "ends of their own activity" is the next checkpoint instead of
 * the end of the activity: a running sleep, shift or journey hands back at a safe point.
 */
export function messageWakeAt(
  state: OpenSocietyState,
  policy: OpenAgentPolicy,
  resident: ResidentRuntimeState,
  at: number,
): number {
  const pacing = policy.messageWake;
  if (!pacing) return at;
  // beginTurn names turns `turn-${ordinal}-${actorId}` with the same ordinal it records here.
  const lastTurn = state.turns[`turn-${resident.lastTurnOrdinal}-${resident.actorId}`];
  const busyUntil = pacing.deferDuringActivity
    ? ((isRemoteMessageWake(resident.wakeReason)
        ? deferredMessageWakeAt(
            state,
            policy.interrupts,
            resident.actorId,
            at,
            policy.wakeGrid?.quantumMs,
          )
        : undefined) ??
      (policy.interrupts === undefined
        ? residentBusyUntil(state, resident.actorId)
        : (nextCheckpointAt(state, resident.actorId, at, {
            ...(policy.wakeGrid === undefined
              ? {}
              : { wakeGridQuantumMs: policy.wakeGrid.quantumMs }),
          }) ?? residentBusyUntil(state, resident.actorId))))
    : 0;
  return Math.max(at, (lastTurn?.startedAt ?? -Infinity) + pacing.minIntervalMs, busyUntil);
}
/** End of the resident's own committed activity or journey; 0 when idle. */
export function residentBusyUntil(state: OpenSocietyState, actorId: string): number {
  return Math.max(
    state.world.activityTimeByAgent[actorId]?.availableAt ?? 0,
    state.world.transitByAgent?.[actorId]?.arrivesAt ?? 0,
  );
}

/**
 * A wake still owed to something addressed to the resident: a direct message (`message:ID`) or,
 * with `resident-addressed-wake-v1`, another addressed request (`addressed-KIND:ID`).
 */
export function isAttentionWake(reason: string): boolean {
  return (
    reason.startsWith('message:') ||
    reason.startsWith('addressed-') ||
    reason.startsWith('interrupt:')
  );
}

/**
 * A wake that a committed event owed the resident (a body commit finished or stopped, an activity
 * ended, a reminder came due, a booked transit was cancelled). Unlike a self-chosen wait, such a
 * wake must survive the end of an opportunity that was still running when the event happened.
 */
export function isEventWake(reason: string | undefined): boolean {
  return (
    reason !== undefined &&
    (isAttentionWake(reason) ||
      reason.startsWith('body-completed:') ||
      reason.startsWith('body-stopped:') ||
      reason.startsWith('activity-completed:') ||
      reason === 'arrived' ||
      reason.startsWith('reminder:') ||
      reason.startsWith('transit-cancelled:'))
  );
}

/** A wake that only means the resident is free again: their own time, or the end of an activity. */
export function isOwnPaceWake(reason: string | undefined): boolean {
  return (
    !isEventWake(reason) ||
    reason === 'arrived' ||
    reason?.startsWith('body-completed:') === true ||
    reason?.startsWith('activity-completed:') === true
  );
}

/**
 * The paced wake rule for one addressed event: bring the resident's wake forward to the paced
 * time, never later than it already is; during their own opportunity, only mark it so that
 * finishTurn schedules it. The first cause that sets the wake is the one recorded.
 */
function attentionWake(
  state: OpenSocietyState,
  policy: OpenAgentPolicy,
  resident: ResidentRuntimeState,
  at: number,
  reason: string,
  notBefore?: number,
): ResidentRuntimeState | undefined {
  // Something that becomes theirs later (a parcel arriving) cannot be marked for the end of an
  // opportunity that happens before it; they see it under way in their context.
  if (resident.wakeReason === 'turn-active')
    return notBefore !== undefined && notBefore > at
      ? undefined
      : { ...resident, wakeReason: reason };
  const wakeAt = messageWakeAt(state, policy, resident, Math.max(at, notBefore ?? at));
  return wakeAt < resident.nextWakeAt
    ? { ...resident, nextWakeAt: wakeAt, wakeReason: reason }
    : undefined;
}

type AddressedRequest = {
  readonly kind: string;
  readonly id: string;
  readonly to: readonly string[];
  /** Not before this instant (town-logistics-v1: a parcel's arrival). */
  readonly notBefore?: number;
};
const SETTLED_ORDER = new Set(['completed', 'cancelled', 'refunded', 'settled']);
const residentTarget = (value: unknown): string | undefined => {
  const target = value as { kind?: unknown; id?: unknown } | null;
  return target !== null &&
    typeof target === 'object' &&
    target.kind === 'resident' &&
    typeof target.id === 'string'
    ? target.id
    : undefined;
};

/**
 * Everything in a commit that asks specific residents for their own response, with whom it asks.
 * `state` is the state before the commit, to tell a new request from a later step of an old one.
 * Public governance, files and transfers address nobody in particular and are not listed.
 */
export function addressedRequests(
  state: OpenSocietyState,
  effects: OpenSocietyEffects,
): AddressedRequest[] {
  const out: AddressedRequest[] = [];
  for (const e of effects.informationEvents ?? [])
    if (e.type === 'MessageSent')
      out.push({ kind: 'message', id: e.message.id, to: [e.message.recipientId] });
  // agreements-v1 (gen2): offers, defaults and cases, through the one addressed-request port.
  if (effects.agreementEvents?.length)
    out.push(...agreementAddressedRequests(state, effects.agreementEvents));
  for (const e of effects.worldEvents ?? []) {
    // town-courts-v1: a case filed against me, and a ruling on a case I am a party to.
    if (e.type === 'ResidentCourtCommitted' && e.payload.event.type === 'CourtCaseFiled')
      out.push({
        kind: 'court-case',
        id: e.payload.event.case.id,
        to: [e.payload.event.case.respondentId],
      });
    if (e.type === 'ResidentPublicGovernanceCommitted' && e.payload.courtRuling) {
      const c = state.world.publicCourts?.cases[e.payload.courtRuling.event.caseId];
      if (c) out.push({ kind: 'court-ruling', id: c.id, to: [c.filerId, c.respondentId] });
    }
    if (e.type === 'ResidentCommerceCommitted')
      for (const c of e.payload.events) {
        // Every unsettled order step leaves the next move to the other side. An enterprise order
        // is the current management's, not only the resident who signed it.
        if (c.type === 'OrderChanged' && !SETTLED_ORDER.has(c.order.status)) {
          const sellerSide = c.order.sellerAccount
            ? Object.keys(state.world.agents).filter((id) => {
                const e = state.world.enterprises[c.order.sellerAccount!.id];
                return e !== undefined && enterpriseMayOperate(e, id, 'trade');
              })
            : [c.order.sellerId];
          out.push({
            kind: 'order',
            id: c.order.id,
            to: [...new Set([c.order.buyerId, ...sellerSide])],
          });
        } else if (
          c.type === 'PaymentRequestChanged' &&
          !c.request.closed &&
          state.world.residentCommerce?.requests[c.request.id] === undefined
        )
          out.push({
            kind: 'payment-request',
            id: c.request.id,
            to: c.request.payers.filter((id) => !c.request.paidBy.includes(id)),
          });
      }
    // town-logistics-v1: a parcel sent to someone else is theirs to collect once it arrives.
    else if (e.type === 'ResidentLogisticsCommitted')
      for (const l of e.payload.events)
        if (l.type === 'ParcelSent' && l.parcel.recipientId !== l.parcel.senderId)
          out.push({
            kind: 'parcel',
            id: l.parcel.id,
            to: [l.parcel.recipientId],
            notBefore: l.parcel.arrivesAt,
          });
  }
  return out;
}

/**
 * With `resident-addressed-wake-v1`, wakes the residents a commit personally asks for a response,
 * under message pacing. Each addressee is a point update of the commit's own resident records;
 * a request to more than `maxAddressees` residents (after leaving out the actor) wakes none of
 * them. Without the policy the effects are returned unchanged.
 */
export function withAddressedWakes(
  state: OpenSocietyState,
  policy: OpenAgentPolicy,
  effects: OpenSocietyEffects,
  actorId: string,
  at: number,
): OpenSocietyEffects {
  // resident-interrupts-v1: addressed requests are signals through the one hook, not direct wakes.
  if (policy.interrupts !== undefined) return effects;
  const cap = policy.addressedWake?.maxAddressees;
  if (cap === undefined) return effects;
  // The commit's own record of a resident (the last one, as the journal applies them in order).
  const updated = new Map<string, ResidentRuntimeState>();
  const own = new Map((effects.residents ?? []).map((r) => [r.actorId, r]));
  const current = (id: string) => updated.get(id) ?? own.get(id) ?? state.residents[id]!;
  for (const request of addressedRequests(state, effects)) {
    const to = [...new Set(request.to)].filter(
      (id) =>
        id !== actorId && state.residents[id] !== undefined && state.world.agents[id] !== undefined,
    );
    if (to.length > cap) continue;
    const reason =
      request.kind === 'message'
        ? `message:${request.id}`
        : `addressed-${request.kind}:${request.id}`;
    for (const id of to) {
      const next = attentionWake(state, policy, current(id), at, reason, request.notBefore);
      if (next) updated.set(id, next);
    }
  }
  if (updated.size === 0) return effects;
  return {
    ...effects,
    residents: [
      ...(effects.residents ?? []).filter((r) => !updated.has(r.actorId)),
      ...updated.values(),
    ],
  };
}
