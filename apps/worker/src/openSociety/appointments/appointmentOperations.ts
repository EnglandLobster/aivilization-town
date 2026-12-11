/**
 * `appointments-v1` operations, reached through the town's mechanism entry (`town appointment.*`):
 * propose, respond, reschedule, cancel and list. A proposal binds nobody but its organizer; an
 * invitee's own `accept` is the only way it binds them, and any party may answer with a new time
 * (a reschedule closes the old appointment and needs everyone's answer again). Every change is one
 * commit of the whole table plus a plain experience for each person it concerns, so the person
 * cards' recorded facts between two people include their appointments.
 */
import { formatTownClock } from '@aivilization/society';
import type { OpenAgentAppointmentsPolicy } from '@aivilization/agent-runtime';
import { resolveTownTime } from '../body/bodyTerms';
import { digest } from '../journal';
import { residentIdentity } from '../residentIdentity';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';
import type { ResidentExperience } from '../types';
import {
  appointmentParties,
  appointmentStands,
  emptyAppointmentsState,
  withAppointment,
  type Appointment,
  type AppointmentsState,
} from './appointmentTypes';

export const APPOINTMENT_OPERATIONS = [
  'appointment.propose',
  'appointment.respond',
  'appointment.reschedule',
  'appointment.cancel',
  'appointment.list',
] as const;
export type AppointmentOperation = (typeof APPOINTMENT_OPERATIONS)[number];
export const isAppointmentOperation = (name: string): name is AppointmentOperation =>
  (APPOINTMENT_OPERATIONS as readonly string[]).includes(name);

const NOTE_CHARS = 200;
const refuse = (reason: string): FeatureOperationOutcome => ({ kind: 'refused', reason });
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= 96;

type Context = FeatureOperationContext & { readonly policy: OpenAgentAppointmentsPolicy };

const tableOf = (context: Context): AppointmentsState =>
  context.state.appointments ?? emptyAppointmentsState();

/** "Day 2 · 14:00" in a town with a calendar, else simulated milliseconds. */
export function appointmentTime(at: number, dayLengthMs: number | undefined): string {
  return dayLengthMs === undefined ? `${at}ms` : formatTownClock(at, dayLengthMs).label;
}

function describe(context: Pick<Context, 'state' | 'manifest'>, appointment: Appointment) {
  const name = (id: string) =>
    residentIdentity(context.state, context.manifest, id)?.displayName ?? id;
  const place = context.state.world.locations[appointment.placeId]?.name ?? appointment.placeId;
  const when = appointmentTime(appointment.startAt, context.manifest.rhythm?.dayLengthMs);
  return { name, place, when };
}

/** One plain experience per person, naming the others (person cards read them). */
export function appointmentExperiences(
  context: Pick<Context, 'state' | 'manifest'>,
  appointment: Appointment,
  event: string,
  lines: Readonly<Record<string, string>>,
): ResidentExperience[] {
  const people = [appointment.organizerId, ...appointment.inviteeIds];
  const at = context.state.world.clock.now;
  return Object.entries(lines).map(([ownerId, summary]) => ({
    id: `experience-${appointment.id}-${event}-${ownerId}`,
    ownerId,
    at,
    kind: 'observation' as const,
    summary,
    sourceIds: [appointment.id],
    people: people.filter((id) => id !== ownerId),
    provenance: 'firsthand' as const,
    occurredAt: at,
    locationIds: [appointment.placeId],
  }));
}

const isOpenFor = (appointment: Appointment, residentId: string) =>
  appointment.status === 'open' &&
  (appointment.organizerId === residentId ||
    (appointment.inviteeIds.includes(residentId) &&
      appointment.replies[residentId] !== 'declined'));

function openCount(table: AppointmentsState, residentId: string): number {
  return Object.values(table.items).filter((entry) => isOpenFor(entry, residentId)).length;
}

/** A standing appointment of this person that overlaps the window, if any (first one stays). */
function overlapping(
  table: AppointmentsState,
  residentId: string,
  window: { readonly startAt: number; readonly endAt: number; readonly id: string },
): Appointment | undefined {
  return Object.values(table.items)
    .filter(
      (entry) =>
        entry.id !== window.id &&
        appointmentStands(entry) &&
        appointmentParties(entry).includes(residentId) &&
        entry.startAt < window.endAt &&
        window.startAt < entry.endAt,
    )
    .sort((a, b) => a.startAt - b.startAt || a.id.localeCompare(b.id, 'en'))[0];
}

function living(context: Context, id: string): boolean {
  return (
    context.state.residents[id] !== undefined &&
    context.state.residents[id]?.deceased === undefined &&
    context.state.world.agents[id] !== undefined
  );
}

type Draft = {
  readonly kind: string;
  readonly inviteeIds: readonly string[];
  readonly placeId: string;
  readonly startAt: number;
  readonly note?: string;
};

function validateDraft(context: Context, draft: Draft, replacing?: string): string | undefined {
  const { policy, state, actorId } = context;
  if (!policy.kinds.includes(draft.kind)) return `appointment:kind:${policy.kinds.join('|')}`;
  if (draft.inviteeIds.length === 0) return 'appointment:invitee-required';
  if (draft.inviteeIds.length > policy.maxInvitees)
    return `appointment:too-many-invitees:${policy.maxInvitees}`;
  if (new Set(draft.inviteeIds).size !== draft.inviteeIds.length)
    return 'appointment:invitee-repeated';
  for (const id of draft.inviteeIds) {
    if (id === actorId) return 'appointment:cannot-invite-yourself';
    if (!living(context, id)) return `appointment:unknown-resident:${id}`;
  }
  if (state.world.locations[draft.placeId] === undefined) return 'appointment:unknown-place';
  const lead = draft.startAt - state.world.clock.now;
  if (lead < policy.minLeadMs) return `appointment:too-soon:min-lead-ms:${policy.minLeadMs}`;
  if (lead > policy.maxLeadMs) return `appointment:too-far:max-lead-ms:${policy.maxLeadMs}`;
  const table = tableOf(context);
  const replaced = replacing === undefined ? undefined : table.items[replacing];
  const without = (id: string) =>
    openCount(table, id) - (replaced !== undefined && isOpenFor(replaced, id) ? 1 : 0);
  for (const id of [actorId, ...draft.inviteeIds])
    if (without(id) >= policy.maxOpenPerResident)
      return `appointment:too-many-open:${id}:${policy.maxOpenPerResident}`;
  return undefined;
}

function draftOf(context: Context, payload: Readonly<Record<string, unknown>>): Draft | string {
  const raw =
    payload['inviteeIds'] ??
    (payload['inviteeId'] === undefined ? undefined : [payload['inviteeId']]);
  if (!Array.isArray(raw) || !raw.every(isName)) return 'appointment:inviteeIds';
  const kind = payload['kind'];
  const placeId = payload['placeId'];
  if (typeof kind !== 'string') return `appointment:kind:${context.policy.kinds.join('|')}`;
  if (!isName(placeId)) return 'appointment:placeId';
  const startAt = resolveTownTime(
    payload['startAt'] as number | string,
    context.state.world.clock.now,
    context.manifest.rhythm?.dayLengthMs,
  );
  if (startAt === undefined) return 'appointment:startAt';
  const note = payload['note'];
  if (note !== undefined && (typeof note !== 'string' || note.length > NOTE_CHARS))
    return `appointment:note:max-${NOTE_CHARS}-chars`;
  return {
    kind,
    inviteeIds: raw,
    placeId,
    startAt,
    ...(typeof note === 'string' && note.trim() !== '' ? { note: note.trim() } : {}),
  };
}

function open(context: Context, draft: Draft, rescheduledFrom?: string): Appointment {
  const now = context.state.world.clock.now;
  return {
    id: `appt-${digest([context.actorId, context.requestId]).slice(0, 16)}`,
    kind: draft.kind,
    organizerId: context.actorId,
    inviteeIds: draft.inviteeIds,
    placeId: draft.placeId,
    startAt: draft.startAt,
    endAt: draft.startAt + context.policy.durationMs,
    ...(draft.note === undefined ? {} : { note: draft.note }),
    proposedAt: now,
    replies: Object.fromEntries(draft.inviteeIds.map((id) => [id, 'pending' as const])),
    status: 'open',
    ...(rescheduledFrom === undefined ? {} : { rescheduledFrom }),
    departures: {},
  };
}

const view = (appointment: Appointment, dayLengthMs: number | undefined) => ({
  ...appointment,
  startLabel: appointmentTime(appointment.startAt, dayLengthMs),
});

function proposed(context: Context, appointment: Appointment, event: string, verb: string) {
  const { name, place, when } = describe(context, appointment);
  const others = appointment.inviteeIds.map(name).join('、');
  const lines: Record<string, string> = {
    [appointment.organizerId]: `你${verb}约见（${appointment.kind}）：与 ${others}，${when} 在 ${place}，等对方答复（${appointment.id}）。`,
  };
  for (const id of appointment.inviteeIds)
    lines[id] =
      `${name(appointment.organizerId)} ${verb}约你见面（${appointment.kind}）：${when} 在 ${place}${appointment.note === undefined ? '' : `，附言：${appointment.note}`}。你可以答应、拒绝或另提时间（${appointment.id}）。`;
  return appointmentExperiences(context, appointment, event, lines);
}

/** One `appointment.*` operation. */
export function runAppointmentOperation(
  operation: AppointmentOperation,
  context: FeatureOperationContext,
): FeatureOperationOutcome {
  const policy = context.manifest.policy.appointments;
  if (policy === undefined) return refuse('feature-not-enabled');
  const ctx: Context = { ...context, policy };
  const table = tableOf(ctx);
  const now = context.state.world.clock.now;
  const dayLengthMs = context.manifest.rhythm?.dayLengthMs;
  const { actorId, payload } = context;
  if (operation === 'appointment.list') {
    const mine = Object.values(table.items)
      .filter((entry) => entry.organizerId === actorId || entry.inviteeIds.includes(actorId))
      .sort((a, b) => a.startAt - b.startAt || a.id.localeCompare(b.id, 'en'))
      .map((entry) => view(entry, dayLengthMs));
    return { kind: 'read', data: { appointments: mine, kinds: policy.kinds } };
  }
  if (operation === 'appointment.propose') {
    const draft = draftOf(ctx, payload);
    if (typeof draft === 'string') return refuse(draft);
    const invalid = validateDraft(ctx, draft);
    if (invalid !== undefined) return refuse(invalid);
    const appointment = open(ctx, draft);
    return {
      kind: 'commit',
      capability: 'feature.appointment-propose',
      effects: {
        appointments: withAppointment(table, appointment, now),
        experiences: proposed(ctx, appointment, 'proposed', ''),
      },
      data: view(appointment, dayLengthMs),
    };
  }
  const id = payload['appointmentId'];
  if (!isName(id)) return refuse('appointment:appointmentId');
  const appointment = table.items[id];
  if (appointment === undefined) return refuse('appointment:unknown');
  const party = appointment.organizerId === actorId || appointment.inviteeIds.includes(actorId);
  if (!party) return refuse('appointment:not-yours');
  if (appointment.status !== 'open') return refuse(`appointment:${appointment.status}`);
  if (now >= appointment.startAt) return refuse('appointment:already-started');
  const { name } = describe(ctx, appointment);

  if (operation === 'appointment.respond') {
    if (!appointment.inviteeIds.includes(actorId))
      return refuse('appointment:only-invitees-answer');
    const answer = payload['answer'];
    if (answer !== 'accept' && answer !== 'decline')
      return refuse('appointment:answer:accept|decline');
    const reply = answer === 'accept' ? 'accepted' : 'declined';
    if (appointment.replies[actorId] === reply)
      return { kind: 'read', data: view(appointment, dayLengthMs) };
    if (reply === 'accepted') {
      const clash = overlapping(table, actorId, appointment);
      if (clash !== undefined) return refuse(`appointment:overlaps:${clash.id}`);
    }
    const next: Appointment = {
      ...appointment,
      replies: { ...appointment.replies, [actorId]: reply },
    };
    const said = reply === 'accepted' ? '答应了' : '拒绝了';
    const { place, when } = describe(ctx, next);
    return {
      kind: 'commit',
      capability: 'feature.appointment-respond',
      effects: {
        appointments: withAppointment(table, next, now),
        experiences: appointmentExperiences(
          ctx,
          next,
          `${reply}-${digest(context.requestId).slice(0, 8)}`,
          {
            [actorId]: `你${said} ${name(appointment.organizerId)} 的约见（${next.kind}，${when} 在 ${place}）。`,
            [appointment.organizerId]: `${name(actorId)} ${said}你的约见（${next.kind}，${when} 在 ${place}）。`,
          },
        ),
      },
      data: view(next, dayLengthMs),
    };
  }

  if (operation === 'appointment.cancel') {
    if (appointment.organizerId !== actorId)
      return refuse('appointment:only-the-organizer-cancels:invitees-answer-decline');
    const next: Appointment = { ...appointment, status: 'cancelled', closedAt: now };
    const { place, when } = describe(ctx, next);
    const lines: Record<string, string> = {
      [actorId]: `你取消了约见（${next.kind}，${when} 在 ${place}）。`,
    };
    for (const invitee of appointment.inviteeIds)
      lines[invitee] = `${name(actorId)} 取消了约见（${next.kind}，${when} 在 ${place}）。`;
    return {
      kind: 'commit',
      capability: 'feature.appointment-cancel',
      effects: {
        appointments: withAppointment(table, next, now),
        experiences: appointmentExperiences(ctx, next, 'cancelled', lines),
      },
      data: view(next, dayLengthMs),
    };
  }

  // appointment.reschedule: a party offers a new time; the old one closes and everyone answers anew.
  const startAt = resolveTownTime(payload['startAt'] as number | string, now, dayLengthMs);
  if (startAt === undefined) return refuse('appointment:startAt');
  const draft: Draft = {
    kind: appointment.kind,
    inviteeIds: [appointment.organizerId, ...appointment.inviteeIds].filter((p) => p !== actorId),
    placeId: isName(payload['placeId']) ? payload['placeId'] : appointment.placeId,
    startAt,
    ...(appointment.note === undefined ? {} : { note: appointment.note }),
  };
  const invalid = validateDraft(ctx, draft, appointment.id);
  if (invalid !== undefined) return refuse(invalid);
  const replacement = open(ctx, draft, appointment.id);
  const closed: Appointment = { ...appointment, status: 'cancelled', closedAt: now };
  return {
    kind: 'commit',
    capability: 'feature.appointment-reschedule',
    effects: {
      appointments: withAppointment(withAppointment(table, closed, now), replacement, now),
      experiences: proposed(ctx, replacement, 'rescheduled', '改了时间，重新'),
    },
    data: { replaced: appointment.id, appointment: view(replacement, dayLengthMs) },
  };
}
