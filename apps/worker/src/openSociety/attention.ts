import type { OpenAgentBrainTiersPolicy, OpenAgentPolicy } from '@aivilization/agent-runtime';
import { effectiveController } from '@aivilization/authority';
import { enterpriseMayOperate } from '@aivilization/enterprise';
import type { W4SignificantEventKind } from '@aivilization/world';
import type {
  OpenSocietyEffects,
  OpenSocietyManifest,
  OpenSocietyState,
  ResidentRuntimeState,
} from './types';
import type { BrainTierAssignment } from './brainTier/contracts';
import { BrainTierLedger } from './brainTier/ledger';
import { replayBrainSignificance } from './brainTier/recompute';
import {
  healthBelowThreshold,
  significantEventsOf,
  type SignificantHit,
} from './brainTier/significance';
import {
  brainTierOf,
  brainTierSeats,
  routedBrainTierOf,
  wakesByHistoricalRule,
  type BrainTierSeats,
} from './brainTier/tier';
import { MENTION, mentionedMember } from './publicRegistries';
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
 * Group messages, collective proposals and votes, public
 * governance, files and transfers address a group or nobody in particular and are not listed;
 * with public-registries-v1 an application to a listed collective (to its voters) and a group
 * message naming `@resident-id` (to that member) are.
 * Control handover offers (`resources.offer`) are not listed yet.
 */
export function addressedRequests(
  state: OpenSocietyState,
  effects: OpenSocietyEffects,
): AddressedRequest[] {
  const out: AddressedRequest[] = [];
  for (const e of effects.informationEvents ?? [])
    if (e.type === 'MessageSent')
      out.push({ kind: 'message', id: e.message.id, to: [e.message.recipientId] });
  for (const e of effects.communicationEvents ?? []) {
    // public-registries-v1: a group message that names `@resident-id` is addressed to them.
    if (e.type === 'GroupMessageSent' && state.publicRegistries && state.communication) {
      const members = state.communication.groups[e.message.groupId]?.members ?? [];
      const named = [...e.message.content.matchAll(MENTION)]
        .map((m) => mentionedMember(m[1]!, members))
        .filter(
          (id): id is string =>
            id !== undefined && !state.communication?.blocked[id]?.includes(e.message.authorId),
        );
      if (named.length)
        out.push({
          kind: 'group-mention',
          id: e.message.id,
          to: [...new Set(named)].slice(0, state.publicRegistries.policy.mentionsPerMessage),
        });
    }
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
    } else if (e.type === 'CollectiveApplicationChanged') {
      // public-registries-v1: an application asks the voters, who can propose the admission.
      const c = state.collectives?.charters[e.application.collectiveId];
      if (c) out.push({ kind: 'collective-application', id: c.id, to: c.voters });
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

// --- heterogeneous-brain-v1: tiers decide only when a tier-C resident wakes (RFC W4 §4) ---------
//
// AC3: the runtime reaches `brainTier/` only through these functions; no world rule, reducer or
// tool reads a tier. Without `brainTiers` in the policy every function below is the identity.

/** The live brain-tier state of one open town: its policy and operator ledger. */
export type BrainAttention = {
  readonly policy: OpenAgentBrainTiersPolicy;
  readonly ledger: BrainTierLedger;
};

/** Opens the operator ledger of a town whose policy carries `brainTiers`; else undefined. */
export function openBrainAttention(input: {
  readonly rootDir: string;
  readonly manifest: OpenSocietyManifest;
  readonly journalRevision: number;
  readonly townStartAt: number;
}): BrainAttention | undefined {
  const policy = input.manifest.policy.brainTiers;
  if (policy === undefined) return undefined;
  const ledger = new BrainTierLedger({
    rootDir: input.rootDir,
    policy,
    townStartAt: input.townStartAt,
    journalRevision: input.journalRevision,
    rebuild: () =>
      input.journalRevision === 0
        ? []
        : replayBrainSignificance({
            rootDir: input.rootDir,
            manifest: input.manifest,
            policy,
            throughRevision: input.journalRevision,
          }),
  });
  return { policy, ledger };
}

const BRAIN_DAY_MS = 86_400_000;
/** Seat holders per committed state: one advance evaluates many residents on the same state. */
const seatMemo = new WeakMap<OpenSocietyState, BrainTierSeats>();
const seatsOn = (brain: BrainAttention, state: OpenSocietyState): BrainTierSeats => {
  let seats = seatMemo.get(state);
  if (seats === undefined) {
    seats = brainTierSeats(state, brain.policy);
    seatMemo.set(state, seats);
  }
  return seats;
};

/**
 * The wake a finished opportunity plans, under the resident's tier: A and B keep `planned` (the
 * historical rule); C sleeps on its own inertia until the daily check, one simulated day after the
 * opportunity began, unless something wakes it earlier (an interrupt, a failed routine boundary,
 * a promotion). The evaluation is recorded in the operator ledger.
 */
export function brainPlannedWakeAt(
  brain: BrainAttention | undefined,
  state: OpenSocietyState,
  actorId: string,
  planned: number,
  turnStartedAt: number,
): number {
  if (brain === undefined) return planned;
  const at = state.world.clock.now;
  const assignment = brainTierOf({
    residentId: actorId,
    policy: brain.policy,
    at,
    state,
    history: brain.ledger.history,
    seats: seatsOn(brain, state),
  });
  brain.ledger.recordTier(assignment, state.revision, 'wake-rule');
  return wakesByHistoricalRule(assignment.tier)
    ? planned
    : Math.max(planned, turnStartedAt + BRAIN_DAY_MS);
}

/** Whether a tier-C resident's activity end passes without a wake (their inertia carries on). */
export function brainSuppressesActivityWake(
  brain: BrainAttention | undefined,
  state: OpenSocietyState,
  actorId: string,
  at: number,
): boolean {
  if (brain === undefined) return false;
  const assignment = brainTierOf({
    residentId: actorId,
    policy: brain.policy,
    at,
    state,
    history: brain.ledger.history,
    seats: seatsOn(brain, state),
  });
  brain.ledger.recordTier(assignment, state.revision, 'wake-rule');
  return !wakesByHistoricalRule(assignment.tier);
}

/** The significant events of a commit about to be journalled (read on the state before it). */
export function brainSignificantHits(
  brain: BrainAttention | undefined,
  before: OpenSocietyState,
  effects: OpenSocietyEffects,
): readonly SignificantHit[] {
  return brain === undefined ? [] : significantEventsOf({ before, effects, policy: brain.policy });
}

/**
 * AC5: after commit `revision`, every resident last planned on tier C who was hit by a significant
 * event (or, after a time advance, whose health fell below the threshold) and whose next wake lies
 * beyond tier B's interrupt latency gets that wake brought forward to the latency. A resident in
 * their own opportunity is left alone: finishing it plans the next wake on the new tier.
 */
export function brainPromotions(
  brain: BrainAttention | undefined,
  state: OpenSocietyState,
  hits: readonly SignificantHit[],
  input: { readonly revision: number; readonly afterAdvance: boolean },
  quantumMs: number | undefined,
): ResidentRuntimeState[] {
  if (brain === undefined) return [];
  brain.ledger.observeCommit(hits, input.revision, state.world.clock.now);
  const at = state.world.clock.now;
  const causes = new Map<string, W4SignificantEventKind>();
  for (const hit of hits) if (!causes.has(hit.residentId)) causes.set(hit.residentId, hit.event);
  if (input.afterAdvance)
    for (const residentId of brain.ledger.residentsOnTier('C'))
      if (!causes.has(residentId) && healthBelowThreshold(state, residentId, brain.policy))
        causes.set(residentId, 'health-below-threshold');
  const latest = at + brain.policy.tierBInterruptLatencyMs;
  const bound = quantumMs === undefined ? latest : Math.floor(latest / quantumMs) * quantumMs;
  const updated: ResidentRuntimeState[] = [];
  for (const [residentId, event] of [...causes].sort(([x], [y]) => (x < y ? -1 : 1))) {
    if (brain.ledger.tierOf(residentId) !== 'C') continue;
    const resident = state.residents[residentId];
    if (resident === undefined || resident.deceased || state.world.agents[residentId] === undefined)
      continue;
    if (resident.wakeReason === 'turn-active' || resident.nextWakeAt <= bound) continue;
    const wakeAt = Math.max(at, bound);
    updated.push({
      ...resident,
      nextWakeAt: wakeAt,
      wakeReason: `interrupt:event:${event}`,
    });
    brain.ledger.recordPromotion({ residentId, event, at, wakeAt, revision: input.revision + 1 });
  }
  return updated;
}

/** A wake's routing assignment (the cap applies), recorded in the operator ledger. */
export function brainRoutingAssignment(
  brain: BrainAttention | undefined,
  state: OpenSocietyState,
  actorId: string,
): BrainTierAssignment | undefined {
  if (brain === undefined) return undefined;
  const assignment = routedBrainTierOf({
    residentId: actorId,
    state,
    policy: brain.policy,
    at: state.world.clock.now,
    history: brain.ledger.history,
  });
  if (assignment !== undefined) brain.ledger.recordTier(assignment, state.revision, 'routing');
  return assignment;
}
