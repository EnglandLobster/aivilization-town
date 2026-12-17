/**
 * `activity-v1`: one neutral, generic event/activity fact for the town. An activity is who hosts
 * it, where, when, whether it is public or invitation-only, whom they invited and who came. What
 * it costs is never a second ledger: the activity is linked from the ordinary agreements, service
 * orders and transfers it produced (by their ids / purpose refs). This is the minimal shared
 * shape the county's banquets, market days, gatherings, games and meetings can all use.
 */

export const ACTIVITY_VERSION = 'activity-v1' as const;
export type ActivityVersion = typeof ACTIVITY_VERSION;

export type ActivityStatus = 'planned' | 'held' | 'cancelled';
export type ActivityVisibility = 'public' | 'invited';

export type Activity = {
  readonly id: string;
  readonly hostId: string;
  /** A stable kind: wedding, full-month, school, move, birthday, funeral, market-day, game … */
  readonly kind: string;
  readonly title?: string;
  readonly placeId?: string;
  readonly startAt: number;
  readonly endAt?: number;
  readonly visibility: ActivityVisibility;
  readonly createdAt: number;
  readonly note?: string;
  /** The life-event occasion this activity marks, when it came from one. */
  readonly occasionId?: string;
  readonly status: ActivityStatus;
  readonly heldAt?: number;
  readonly cancelledAt?: number;
};

export type ActivityInvitationStatus = 'pending' | 'attending' | 'declined';

export type ActivityInvitation = {
  readonly id: string;
  readonly activityId: string;
  readonly hostId: string;
  readonly guestId: string;
  readonly status: ActivityInvitationStatus;
  readonly invitedAt: number;
  readonly respondedAt?: number;
  readonly note?: string;
};

/** A derived life event a household may mark with an activity (banquet etc.). */
export type ActivityOccasion = {
  readonly id: string;
  readonly kind: string;
  readonly hostIds: readonly string[];
  readonly sourceRef: string;
  readonly at: number;
  readonly label: string;
};

export type ActivityState = {
  readonly version: typeof ACTIVITY_VERSION;
  readonly activities: Readonly<Record<string, Activity>>;
  readonly invitations: Readonly<Record<string, ActivityInvitation>>;
  readonly occasions: Readonly<Record<string, ActivityOccasion>>;
};

export type ActivityEvent =
  | { readonly type: 'ActivityOccasionRecorded'; readonly occasion: ActivityOccasion }
  | { readonly type: 'ActivityPlanned'; readonly activity: Activity }
  | { readonly type: 'ActivityInvited'; readonly invitation: ActivityInvitation }
  | {
      readonly type: 'ActivityAnswered';
      readonly invitationId: string;
      readonly guestId: string;
      readonly attend: boolean;
      readonly at: number;
    }
  | {
      readonly type: 'ActivityHeld';
      readonly activityId: string;
      readonly hostId: string;
      readonly at: number;
    }
  | {
      readonly type: 'ActivityCancelled';
      readonly activityId: string;
      readonly hostId: string;
      readonly at: number;
    };

export function emptyActivityState(): ActivityState {
  return {
    version: ACTIVITY_VERSION,
    activities: {},
    invitations: {},
    occasions: {},
  };
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 160;
const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 500 && !/[\n\r]/u.test(value);
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function fail(reason: string): never {
  throw new Error(reason);
}

function assertOccasion(o: ActivityOccasion): void {
  if (
    !isName(o.id) ||
    !isName(o.kind) ||
    !isName(o.sourceRef) ||
    !isName(o.label) ||
    !isTime(o.at) ||
    !Array.isArray(o.hostIds) ||
    o.hostIds.length === 0 ||
    o.hostIds.some((id) => !isName(id)) ||
    new Set(o.hostIds).size !== o.hostIds.length
  )
    fail('invalid-activity-occasion');
}

function assertActivity(a: Activity): void {
  if (
    !isName(a.id) ||
    !isName(a.hostId) ||
    !isName(a.kind) ||
    !isTime(a.startAt) ||
    !isTime(a.createdAt) ||
    (a.endAt !== undefined && (!isTime(a.endAt) || a.endAt < a.startAt)) ||
    (a.title !== undefined && !isText(a.title)) ||
    (a.placeId !== undefined && !isName(a.placeId)) ||
    (a.note !== undefined && !isText(a.note)) ||
    (a.occasionId !== undefined && !isName(a.occasionId)) ||
    (a.visibility !== 'public' && a.visibility !== 'invited') ||
    !['planned', 'held', 'cancelled'].includes(a.status) ||
    (a.heldAt !== undefined && !isTime(a.heldAt)) ||
    (a.cancelledAt !== undefined && !isTime(a.cancelledAt))
  )
    fail('invalid-activity');
}

function assertInvitation(i: ActivityInvitation): void {
  if (
    !isName(i.id) ||
    !isName(i.activityId) ||
    !isName(i.hostId) ||
    !isName(i.guestId) ||
    i.hostId === i.guestId ||
    !['pending', 'attending', 'declined'].includes(i.status) ||
    !isTime(i.invitedAt) ||
    (i.respondedAt !== undefined && !isTime(i.respondedAt)) ||
    (i.note !== undefined && !isText(i.note))
  )
    fail('invalid-activity-invitation');
}

export function nextActivityId(state: ActivityState, prefix: 'A' | 'I'): string {
  let max = 0;
  const table = prefix === 'A' ? state.activities : state.invitations;
  for (const key of Object.keys(table)) {
    if (!key.startsWith(prefix)) continue;
    const n = Number(key.slice(prefix.length));
    if (Number.isSafeInteger(n) && n > max) max = n;
  }
  return `${prefix}${max + 1}`;
}

export function applyActivityEvent(state: ActivityState, event: ActivityEvent): ActivityState {
  switch (event.type) {
    case 'ActivityOccasionRecorded': {
      const occasion = event.occasion;
      assertOccasion(occasion);
      if (state.occasions[occasion.id] !== undefined) return state;
      return { ...state, occasions: { ...state.occasions, [occasion.id]: occasion } };
    }
    case 'ActivityPlanned': {
      const activity = event.activity;
      assertActivity(activity);
      if (
        activity.status !== 'planned' ||
        activity.heldAt !== undefined ||
        activity.cancelledAt !== undefined
      )
        fail('activity-must-start-planned');
      if (state.activities[activity.id] !== undefined) fail('activity-id-taken');
      if (activity.createdAt > activity.startAt) fail('activity-planned-after-it-starts');
      return { ...state, activities: { ...state.activities, [activity.id]: activity } };
    }
    case 'ActivityInvited': {
      const invitation = event.invitation;
      assertInvitation(invitation);
      if (invitation.status !== 'pending' || invitation.respondedAt !== undefined)
        fail('activity-invitation-must-start-pending');
      if (state.invitations[invitation.id] !== undefined) fail('activity-invitation-id-taken');
      const activity = state.activities[invitation.activityId];
      if (activity === undefined) fail('unknown-activity');
      if (activity.hostId !== invitation.hostId) fail('activity-invitation-host-mismatch');
      if (activity.status !== 'planned') fail('activity-already-over');
      if (
        Object.values(state.invitations).some(
          (entry) =>
            entry.activityId === invitation.activityId && entry.guestId === invitation.guestId,
        )
      )
        fail('activity-guest-already-invited');
      return {
        ...state,
        invitations: { ...state.invitations, [invitation.id]: invitation },
      };
    }
    case 'ActivityAnswered': {
      const invitation = state.invitations[event.invitationId];
      if (invitation === undefined) fail('unknown-activity-invitation');
      if (invitation.guestId !== event.guestId) fail('not-the-activity-guest');
      if (invitation.status !== 'pending') fail('activity-invitation-already-answered');
      if (!isTime(event.at)) fail('activity-answer-time');
      const activity = state.activities[invitation.activityId];
      if (activity === undefined) fail('unknown-activity');
      if (activity.status !== 'planned') fail('activity-already-over');
      return {
        ...state,
        invitations: {
          ...state.invitations,
          [invitation.id]: {
            ...invitation,
            status: event.attend ? 'attending' : 'declined',
            respondedAt: event.at,
          },
        },
      };
    }
    case 'ActivityHeld': {
      const activity = state.activities[event.activityId];
      if (activity === undefined) fail('unknown-activity');
      if (activity.hostId !== event.hostId) fail('not-the-activity-host');
      if (activity.status !== 'planned') fail('activity-already-over');
      if (!isTime(event.at)) fail('activity-held-time');
      if (event.at < activity.startAt) fail('activity-held-too-early');
      return {
        ...state,
        activities: {
          ...state.activities,
          [activity.id]: { ...activity, status: 'held', heldAt: event.at },
        },
      };
    }
    case 'ActivityCancelled': {
      const activity = state.activities[event.activityId];
      if (activity === undefined) fail('unknown-activity');
      if (activity.hostId !== event.hostId) fail('not-the-activity-host');
      if (activity.status !== 'planned') fail('activity-already-over');
      if (!isTime(event.at)) fail('activity-cancelled-time');
      return {
        ...state,
        activities: {
          ...state.activities,
          [activity.id]: { ...activity, status: 'cancelled', cancelledAt: event.at },
        },
      };
    }
  }
}
