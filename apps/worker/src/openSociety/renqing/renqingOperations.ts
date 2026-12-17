/**
 * Generic activity operations (`activity-v1`) and the ledger read operation (`ledger.read`),
 * behind `feature.invoke`/menus. Activities are neutral facts (host, kind, time, place, invites,
 * responses); costs live in the ordinary agreements, service orders and transfers that refer to
 * them. A gift is just a generic payment (`payments.transfer`, purpose `gift`, ref activity id).
 */
import {
  applyActivityEvent,
  nextActivityId,
  type Activity,
  type ActivityEvent,
  type ActivityInvitation,
  type ActivityState,
} from '@aivilization/society';
import { PAYMENT_PURPOSES, type PaymentPurpose } from '@aivilization/commerce';
import type { ServiceOrder } from '@aivilization/services';
import { ToolRefusal } from '../arguments';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';
import { activityKindLabel, eligibleOccasions, renqingEnabled } from './renqingViews';
import { ledgerGoodsViewsFor, ledgerMoneyViewsFor } from '../ledger/ledger';

const refuse = (reason: string): FeatureOperationOutcome => ({ kind: 'refused', reason });
const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 160;
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function requireActivity(
  context: FeatureOperationContext,
):
  | { readonly ok: true; readonly state: ActivityState }
  | { readonly ok: false; readonly outcome: FeatureOperationOutcome } {
  if (!renqingEnabled(context.manifest) || context.state.activity === undefined)
    return { ok: false, outcome: refuse('activity:not-enabled') };
  return { ok: true, state: context.state.activity };
}

function livingResident(context: FeatureOperationContext, id: string): boolean {
  return (
    context.state.residents[id] !== undefined &&
    context.state.residents[id]?.deceased === undefined &&
    context.state.world.agents[id] !== undefined
  );
}

export function runRenqingFeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome {
  if (operation === 'ledger.read') return readLedger(context);
  if (!operation.startsWith('activity.')) return refuse(`activity:unknown-operation:${operation}`);
  const enabled = requireActivity(context);
  if (!enabled.ok) return enabled.outcome;
  try {
    switch (operation) {
      case 'activity.plan':
        return planActivity(context, enabled.state);
      case 'activity.invite':
        return inviteGuests(context, enabled.state);
      case 'activity.respond':
        return answerInvitation(context, enabled.state);
      case 'activity.hold':
        return holdActivity(context, enabled.state);
      case 'activity.cancel':
        return cancelActivity(context, enabled.state);
      default:
        return refuse(`activity:unknown-operation:${operation}`);
    }
  } catch (error) {
    if (error instanceof ToolRefusal) return refuse(error.reason);
    return refuse(error instanceof Error ? error.message : 'activity:failed');
  }
}

function planActivity(
  context: FeatureOperationContext,
  activityState: ActivityState,
): FeatureOperationOutcome {
  const p = context.payload;
  const now = context.state.world.clock.now;
  const terms = context.definition.gen2?.renqing;
  if (terms === undefined) return refuse('activity:not-defined');
  const occasionId = isName(p['occasionId']) ? p['occasionId'] : undefined;
  const occasion =
    occasionId === undefined
      ? undefined
      : eligibleOccasions(context.state, context.manifest, context.actorId, now).find(
          (entry) => entry.id === occasionId,
        );
  if (occasionId !== undefined && occasion === undefined)
    return refuse('activity:no-eligible-occasion');
  const kind = occasion?.kind ?? (typeof p['kind'] === 'string' ? p['kind'].trim() : '');
  if (kind === '') return refuse('activity:kind-required');
  const startInput = p['startAt'] ?? p['at'];
  const startAt =
    startInput === undefined
      ? now + terms.defaultCeremonyLeadMs
      : isTime(startInput)
        ? startInput
        : undefined;
  if (startAt === undefined) return refuse('activity:time-required');
  if (startAt < now) return refuse('activity:time-past');
  const endAt = p['endAt'] === undefined ? undefined : isTime(p['endAt']) ? p['endAt'] : undefined;
  if (p['endAt'] !== undefined && endAt === undefined) return refuse('activity:end-time');
  if (endAt !== undefined && endAt < startAt) return refuse('activity:end-before-start');
  const title =
    typeof p['title'] === 'string' && p['title'].trim() !== ''
      ? p['title'].trim()
      : occasion?.label;
  const placeId = isName(p['placeId']) ? p['placeId'] : undefined;
  const note =
    typeof p['note'] === 'string' && p['note'].trim() !== '' ? p['note'].trim() : undefined;
  const visibility = p['visibility'] === 'public' ? 'public' : 'invited';

  const events: ActivityEvent[] = [];
  let working = activityState;
  if (occasion !== undefined && working.occasions[occasion.id] === undefined) {
    const recorded: ActivityEvent = {
      type: 'ActivityOccasionRecorded',
      occasion: {
        id: occasion.id,
        kind: occasion.kind,
        hostIds: occasion.hostIds,
        sourceRef: occasion.sourceRef,
        at: occasion.at,
        label: occasion.label,
      },
    };
    working = applyActivityEvent(working, recorded);
    events.push(recorded);
  }
  const id = nextActivityId(working, 'A');
  const activity: Activity = {
    id,
    hostId: context.actorId,
    kind,
    ...(title === undefined ? {} : { title }),
    ...(placeId === undefined ? {} : { placeId }),
    startAt,
    ...(endAt === undefined ? {} : { endAt }),
    visibility,
    createdAt: now,
    ...(note === undefined ? {} : { note }),
    ...(occasion === undefined ? {} : { occasionId: occasion.id }),
    status: 'planned',
  };
  const event: ActivityEvent = { type: 'ActivityPlanned', activity };
  applyActivityEvent(working, event);
  events.push(event);
  return {
    kind: 'commit',
    capability: 'feature.activity-plan',
    effects: { activityEvents: events },
    data: {
      activityId: id,
      kind,
      kindLabel: activityKindLabel(kind),
      startAt,
      ...(occasion === undefined ? {} : { occasionId: occasion.id }),
    },
  };
}

function inviteGuests(
  context: FeatureOperationContext,
  activityState: ActivityState,
): FeatureOperationOutcome {
  const p = context.payload;
  const now = context.state.world.clock.now;
  const activityId = p['activityId'] ?? p['ceremonyId'];
  if (!isName(activityId)) return refuse('activity:id-required');
  const activity = activityState.activities[activityId];
  if (activity === undefined) return refuse(`activity:unknown:${activityId}`);
  if (activity.hostId !== context.actorId) return refuse('activity:host-only');
  if (activity.status !== 'planned') return refuse('activity:already-over');
  const rawGuests = Array.isArray(p['guestIds'])
    ? p['guestIds']
    : typeof p['guestId'] === 'string'
      ? [p['guestId']]
      : [];
  const guestIds = [...new Set(rawGuests.filter(isName))];
  if (guestIds.length === 0) return refuse('activity:guest-required');
  const terms = context.definition.gen2?.renqing;
  const existing = Object.values(activityState.invitations).filter(
    (invitation) => invitation.activityId === activityId,
  );
  if (terms !== undefined && existing.length + guestIds.length > terms.maxInvitees)
    return refuse(`activity:too-many-guests:${terms.maxInvitees}`);
  const note =
    typeof p['note'] === 'string' && p['note'].trim() !== ''
      ? p['note'].trim().slice(0, 200)
      : undefined;
  let working = activityState;
  const events: ActivityEvent[] = [];
  const invitations: { readonly id: string; readonly guestId: string }[] = [];
  for (const guestId of guestIds) {
    if (guestId === context.actorId) return refuse('activity:cannot-invite-self');
    if (!livingResident(context, guestId)) return refuse(`activity:unknown-guest:${guestId}`);
    if (
      existing.some((invitation) => invitation.guestId === guestId) ||
      invitations.some((invitation) => invitation.guestId === guestId)
    )
      return refuse(`activity:already-invited:${guestId}`);
    const invitationId = nextActivityId(working, 'I');
    const invitation: ActivityInvitation = {
      id: invitationId,
      activityId,
      hostId: context.actorId,
      guestId,
      status: 'pending',
      invitedAt: now,
      ...(note === undefined ? {} : { note }),
    };
    const event: ActivityEvent = { type: 'ActivityInvited', invitation };
    working = applyActivityEvent(working, event);
    events.push(event);
    invitations.push({ id: invitationId, guestId });
  }
  return {
    kind: 'commit',
    capability: 'feature.activity-invite',
    effects: { activityEvents: events },
    data: { activityId, invitations },
  };
}

function answerInvitation(
  context: FeatureOperationContext,
  activityState: ActivityState,
): FeatureOperationOutcome {
  const p = context.payload;
  const invitationId = p['invitationId'];
  if (!isName(invitationId)) return refuse('activity:invitation-required');
  const attend = p['attend'];
  if (typeof attend !== 'boolean') return refuse('activity:attend-required');
  const invitation = activityState.invitations[invitationId];
  if (invitation === undefined) return refuse(`activity:unknown-invitation:${invitationId}`);
  if (invitation.guestId !== context.actorId) return refuse('activity:guest-only');
  const event: ActivityEvent = {
    type: 'ActivityAnswered',
    invitationId,
    guestId: context.actorId,
    attend,
    at: context.state.world.clock.now,
  };
  applyActivityEvent(activityState, event);
  return {
    kind: 'commit',
    capability: 'feature.activity-respond',
    effects: { activityEvents: [event] },
    data: { invitationId, attend, status: attend ? 'attending' : 'declined' },
  };
}

function holdActivity(
  context: FeatureOperationContext,
  activityState: ActivityState,
): FeatureOperationOutcome {
  const p = context.payload;
  const activityId = p['activityId'] ?? p['ceremonyId'];
  if (!isName(activityId)) return refuse('activity:id-required');
  const now = context.state.world.clock.now;
  const activity = activityState.activities[activityId];
  if (activity === undefined) return refuse(`activity:unknown:${activityId}`);
  if (activity.hostId !== context.actorId) return refuse('activity:host-only');
  if (activity.status !== 'planned') return refuse('activity:already-over');
  if (now < activity.startAt) return refuse('activity:not-started');
  const event: ActivityEvent = {
    type: 'ActivityHeld',
    activityId,
    hostId: context.actorId,
    at: now,
  };
  applyActivityEvent(activityState, event);
  return {
    kind: 'commit',
    capability: 'feature.activity-hold',
    effects: { activityEvents: [event] },
    data: { activityId, status: 'held', heldAt: now },
  };
}

function cancelActivity(
  context: FeatureOperationContext,
  activityState: ActivityState,
): FeatureOperationOutcome {
  const p = context.payload;
  const activityId = p['activityId'] ?? p['ceremonyId'];
  if (!isName(activityId)) return refuse('activity:id-required');
  const now = context.state.world.clock.now;
  const activity = activityState.activities[activityId];
  if (activity === undefined) return refuse(`activity:unknown:${activityId}`);
  if (activity.hostId !== context.actorId) return refuse('activity:host-only');
  if (activity.status !== 'planned') return refuse('activity:already-over');
  const event: ActivityEvent = {
    type: 'ActivityCancelled',
    activityId,
    hostId: context.actorId,
    at: now,
  };
  applyActivityEvent(activityState, event);
  return {
    kind: 'commit',
    capability: 'feature.activity-cancel',
    effects: { activityEvents: [event] },
    data: { activityId, status: 'cancelled', cancelledAt: now },
  };
}

function readLedger(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  const query =
    typeof p['query'] === 'string' && p['query'].trim() !== '' ? p['query'].trim() : undefined;
  const purposeInput = typeof p['purpose'] === 'string' ? p['purpose'].trim() : undefined;
  let purpose: PaymentPurpose | undefined =
    purposeInput !== undefined && (PAYMENT_PURPOSES as readonly string[]).includes(purposeInput)
      ? (purposeInput as PaymentPurpose)
      : undefined;
  if (purposeInput !== undefined && purpose === undefined) return refuse('ledger:unknown-purpose');
  let withPartyId =
    typeof p['withPartyId'] === 'string' && p['withPartyId'].trim() !== ''
      ? p['withPartyId'].trim()
      : undefined;
  if (query !== undefined && purpose === undefined && withPartyId === undefined) {
    if ((PAYMENT_PURPOSES as readonly string[]).includes(query)) purpose = query as PaymentPurpose;
    else if (query.startsWith('purpose:')) {
      const candidate = query.slice('purpose:'.length);
      if ((PAYMENT_PURPOSES as readonly string[]).includes(candidate))
        purpose = candidate as PaymentPurpose;
      else return refuse('ledger:unknown-purpose');
    } else withPartyId = query;
  }
  const limit =
    typeof p['limit'] === 'number' && Number.isSafeInteger(p['limit']) && p['limit'] > 0
      ? Math.min(100, p['limit'])
      : 30;
  const money = ledgerMoneyViewsFor(context.state, context.actorId, {
    ...(withPartyId === undefined ? {} : { withPartyId }),
    ...(purpose === undefined ? {} : { purpose }),
  });
  const goods = ledgerGoodsViewsFor(context.state, context.actorId, {
    ...(withPartyId === undefined ? {} : { withPartyId }),
  });
  const totalsByPurpose: Record<string, { in: number; out: number }> = {};
  for (const entry of money) {
    const bucket = (totalsByPurpose[entry.purpose] ??= { in: 0, out: 0 });
    bucket[entry.direction] += entry.amountCents;
  }
  return read({
    version: 'ledger-v1',
    total: money.length,
    entries: money.slice(-limit).reverse(),
    goods: goods.slice(-limit).reverse(),
    totalsByPurpose,
    ...(withPartyId === undefined ? {} : { withPartyId }),
    ...(purpose === undefined ? {} : { purpose }),
  });
}

/**
 * When a host confirms a fulfilled service order that carries an activityId, that activity is
 * marked held in the same commit. Absent when the order has no activity link or the activity is
 * already closed.
 */
export function cateringConfirmRenqingEvents(
  state: FeatureOperationContext['state'],
  order: ServiceOrder,
  actorId: string,
  at: number,
): readonly ActivityEvent[] {
  if (order.effect.kind !== 'catering' || state.activity === undefined) return [];
  const activity = state.activity.activities[order.effect.activityId];
  if (activity === undefined || activity.status !== 'planned') return [];
  if (activity.hostId !== actorId || activity.hostId !== order.customerId) return [];
  if (at < activity.startAt) return [];
  return [
    {
      type: 'ActivityHeld',
      activityId: activity.id,
      hostId: activity.hostId,
      at,
    },
  ];
}
