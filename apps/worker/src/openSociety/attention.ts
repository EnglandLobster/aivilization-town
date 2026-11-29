import type { OpenAgentPolicy } from '@aivilization/agent-runtime';
import { effectiveController } from '@aivilization/authority';
import type { OpenSocietyEffects, OpenSocietyState, ResidentRuntimeState } from './types';

/**
 * When a direct message should wake its recipient. Without a pacing policy this is the arrival
 * time (historical behavior). With `resident-message-pacing-v1`, a message waits until the
 * recipient's current activity or journey ends and until the minimum interval since the start of
 * their last opportunity has passed. It never moves an earlier wake later.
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
  const busyUntil = pacing.deferDuringActivity ? residentBusyUntil(state, resident.actorId) : 0;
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
  return reason.startsWith('message:') || reason.startsWith('addressed-');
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
): ResidentRuntimeState | undefined {
  if (resident.wakeReason === 'turn-active') return { ...resident, wakeReason: reason };
  const wakeAt = messageWakeAt(state, policy, resident, at);
  return wakeAt < resident.nextWakeAt
    ? { ...resident, nextWakeAt: wakeAt, wakeReason: reason }
    : undefined;
}

type AddressedRequest = {
  readonly kind: string;
  readonly id: string;
  readonly to: readonly string[];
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
 * Control handovers offered to a resident in this commit (between the clock before it and `at`).
 * Offers have one shape on every kind of resource (groups, spaces, registers, enterprises,
 * stocks, premises, principals), so the committed events are searched for it rather than
 * enumerating each payload; the search is bounded by the size of the commit, not the town.
 */
function controlOffers(
  value: unknown,
  since: number,
  at: number,
  id: string,
  out: AddressedRequest[],
): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) controlOffers(item, since, at, id, out);
    return;
  }
  const record = value as Record<string, unknown>;
  const own =
    typeof record.id === 'string'
      ? record.id
      : typeof record.resourceId === 'string'
        ? record.resourceId
        : id;
  const target = residentTarget(record.target);
  const offeredAt = record.offeredAt;
  if (
    target !== undefined &&
    typeof offeredAt === 'number' &&
    offeredAt >= since &&
    offeredAt <= at &&
    typeof record.expiresAt === 'number'
  )
    out.push({ kind: 'control-offer', id, to: [target] });
  for (const child of Object.values(record)) controlOffers(child, since, at, own, out);
}

/**
 * Everything in a commit that asks specific residents for their own response, with whom it asks.
 * `state` is the state before the commit, to tell a new request from a later step of an old one;
 * `at` is the clock the commit ends at. Group messages, collective proposals and votes, public
 * governance, files and transfers address a group or nobody in particular and are not listed.
 */
function addressedRequests(
  state: OpenSocietyState,
  effects: OpenSocietyEffects,
  at: number,
): AddressedRequest[] {
  const out: AddressedRequest[] = [];
  for (const e of effects.informationEvents ?? [])
    if (e.type === 'MessageSent')
      out.push({ kind: 'message', id: e.message.id, to: [e.message.recipientId] });
  for (const e of effects.communicationEvents ?? []) {
    if (e.type !== 'GroupInvitationChanged') continue;
    const i = e.invitation;
    if (i.status !== 'pending' || state.communication?.invitations[i.id] !== undefined) continue;
    const group = state.communication?.groups[i.groupId];
    // A join request goes to the group's controller, when that is one resident.
    const to =
      i.kind === 'invite' ? i.residentId : group && residentTarget(effectiveController(group));
    if (to !== undefined)
      out.push({
        kind: i.kind === 'invite' ? 'group-invitation' : 'group-join-request',
        id: i.id,
        to: [to],
      });
  }
  for (const e of effects.collaborationEvents ?? []) {
    if (e.type !== 'ProposalChanged' || e.proposal.status !== 'open') continue;
    const p = e.proposal;
    // New terms (creation or revision) need everyone's consent again; a response does not.
    if (state.collaboration?.proposals[p.id]?.termsRevision === p.termsRevision) continue;
    out.push({
      kind: 'proposal',
      id: p.id,
      to: p.participants.filter((id) => p.consents[id] !== true),
    });
  }
  for (const e of effects.collectiveEvents ?? []) {
    if (e.type === 'CollectiveCharterChanged') {
      const c = e.charter;
      if (c.status === 'pending' && state.collectives?.charters[c.id] === undefined)
        out.push({
          kind: 'collective-charter',
          id: c.id,
          to: c.members.filter((id) => c.consents[id]?.accepted !== true),
        });
    } else if (e.type === 'CollectiveDecisionChanged') {
      // A passed amendment that admits new members waits for each of them to join.
      const d = e.decision;
      if (
        d.status === 'passed' &&
        d.invitedMembers.length > 0 &&
        state.collectives?.decisions[d.id]?.status !== 'passed'
      )
        out.push({
          kind: 'collective-join',
          id: d.id,
          to: d.invitedMembers.filter((id) => d.joinConsents[id] !== true),
        });
    }
  }
  for (const e of effects.sharedRecordsEvents ?? [])
    if (
      e.type === 'SharedRegisterChanged' &&
      e.register.successorId !== undefined &&
      state.sharedRecords?.registers[e.register.id]?.successorId !== e.register.successorId
    )
      out.push({ kind: 'register-nomination', id: e.register.id, to: [e.register.successorId] });
  for (const e of effects.coordinationEvents ?? [])
    if (e.type === 'ResidentProgramChanged' && e.program.active) {
      // Each revision needs fresh mandates from the principals of its steps.
      const p = e.program;
      out.push({
        kind: 'program-mandate',
        id: p.id,
        to: [...new Set(p.steps.map((s) => s.principalId))],
      });
    }
  for (const e of effects.worldEvents ?? []) {
    if (e.type === 'ResidentCommerceCommitted')
      for (const c of e.payload.events) {
        // Every unsettled order step leaves the next move to the other side.
        if (c.type === 'OrderChanged' && !SETTLED_ORDER.has(c.order.status))
          out.push({ kind: 'order', id: c.order.id, to: [c.order.buyerId, c.order.sellerId] });
        else if (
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
  }
  for (const events of [
    effects.worldEvents,
    effects.communicationEvents,
    effects.informationEvents,
    effects.sharedRecordsEvents,
  ])
    controlOffers(events ?? [], state.world.clock.now, at, '', out);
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
  const cap = policy.addressedWake?.maxAddressees;
  if (cap === undefined) return effects;
  // The commit's own record of a resident (the last one, as the journal applies them in order).
  const updated = new Map<string, ResidentRuntimeState>();
  const own = new Map((effects.residents ?? []).map((r) => [r.actorId, r]));
  const current = (id: string) => updated.get(id) ?? own.get(id) ?? state.residents[id]!;
  for (const request of addressedRequests(state, effects, at)) {
    const to = [...new Set(request.to)].filter(
      (id) =>
        id !== actorId && state.residents[id] !== undefined && state.world.agents[id] !== undefined,
    );
    if (to.length > cap) continue;
    // The existing private-message preference still applies to direct messages.
    if (
      request.kind === 'message' &&
      state.communication?.preferences[to[0] ?? '']?.directWake === false
    )
      continue;
    const reason =
      request.kind === 'message'
        ? `message:${request.id}`
        : `addressed-${request.kind}:${request.id}`;
    for (const id of to) {
      const next = attentionWake(state, policy, current(id), at, reason);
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
