/**
 * `appointments-v1` records (see `OpenAgentAppointmentsPolicy`). The whole table is committed as
 * one record whenever it changes, like the follow edges, so a replay folds exactly what the live
 * commit wrote. Held, lapsed and cancelled appointments are kept for a week of simulated time after
 * they end, then dropped from the table; their facts stay in the journal and in each party's
 * experiences.
 */
export type AppointmentReply = 'pending' | 'accepted' | 'declined';

export type Appointment = {
  readonly id: string;
  readonly kind: string;
  readonly organizerId: string;
  readonly inviteeIds: readonly string[];
  readonly placeId: string;
  readonly startAt: number;
  readonly endAt: number;
  /** The organizer's own words, at most 200 characters; never read by a rule. */
  readonly note?: string;
  readonly proposedAt: number;
  /** Each invitee's own answer; only they can change it. */
  readonly replies: Readonly<Record<string, AppointmentReply>>;
  /**
   * `open` until it is held (start + grace passed with someone accepted), lapses (nobody accepted
   * by the start), or the organizer cancels it.
   */
  readonly status: 'open' | 'held' | 'lapsed' | 'cancelled';
  /** The appointment this one replaced with a new time, when it was a reschedule. */
  readonly rescheduledFrom?: string;
  /** When each party's body set off (the intent it started), or why it could not. */
  readonly departures: Readonly<
    Record<string, { readonly at: number; readonly intentId?: string; readonly skipped?: string }>
  >;
  /** Who was at the place at start + grace; set once, when the appointment is held. */
  readonly attendance?: Readonly<Record<string, 'attended' | 'missed'>>;
  readonly closedAt?: number;
};

export type AppointmentsState = {
  readonly version: 'appointments-v1';
  readonly items: Readonly<Record<string, Appointment>>;
};

export const emptyAppointmentsState = (): AppointmentsState => ({
  version: 'appointments-v1',
  items: {},
});

/** The organizer and every invitee who accepted: the people the appointment binds. */
export function appointmentParties(appointment: Appointment): readonly string[] {
  return [
    appointment.organizerId,
    ...appointment.inviteeIds.filter((id) => appointment.replies[id] === 'accepted'),
  ];
}

/** It stands: open, and at least one invitee accepted it themselves. */
export const appointmentStands = (appointment: Appointment) =>
  appointment.status === 'open' &&
  appointment.inviteeIds.some((id) => appointment.replies[id] === 'accepted');

const KEEP_CLOSED_MS = 7 * 86_400_000;

/** The table with one record replaced, and closed records older than a week dropped. */
export function withAppointment(
  state: AppointmentsState,
  appointment: Appointment,
  now: number,
): AppointmentsState {
  const items: Record<string, Appointment> = {};
  for (const [id, entry] of Object.entries({ ...state.items, [appointment.id]: appointment }))
    if (entry.closedAt === undefined || now - entry.closedAt <= KEEP_CLOSED_MS) items[id] = entry;
  return { ...state, items };
}
