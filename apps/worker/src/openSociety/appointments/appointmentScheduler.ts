/**
 * `appointments-v1` in time: the body sets off for a standing appointment when the walk needs it,
 * and at start + grace the town records who is there. Nothing here decides for a resident: only an
 * appointment the person accepted themselves (or organized) moves their body, through the same body
 * contract as their own plans; a person who is busy (awake, mid-activity, on another errand) is
 * tried again at the next checkpoint, and one who never set off is simply not there.
 *
 * - lapse: an open appointment nobody accepted is closed at its start;
 * - departure (`seedAppointmentDepartures`, before the body executor runs): a walking `go` intent
 *   to the place, `departureBufferMs` before the estimated walk, valid until start + grace;
 * - settlement (`settleAppointments`, after a time advance): each party attended if at the place
 *   (not under way) at start + grace, otherwise missed; one commit, an experience for each.
 */
import { walkMsBetween } from '../body/bodyRoute';
import { bodyPolicyOf, bodyStateWithIntent, submitBodyIntent } from '../body/bodyContract';
import { residentBusyUntil } from '../attention';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { appointmentExperiences, appointmentTime } from './appointmentOperations';
import { residentIdentity } from '../residentIdentity';
import {
  appointmentParties,
  appointmentStands,
  withAppointment,
  type Appointment,
} from './appointmentTypes';

type Ports = {
  readonly state: () => OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly commit: (
    actorId: string,
    requestId: string,
    capability: string,
    effects: OpenSocietyEffects,
    data: unknown,
  ) => unknown;
};

const open = (state: OpenSocietyState) =>
  Object.values(state.appointments?.items ?? {})
    .filter((entry) => entry.status === 'open')
    .sort((a, b) => a.startAt - b.startAt || a.id.localeCompare(b.id, 'en'));

/** When a party's body should set off, from where they are now; undefined when no walk exists. */
function departAt(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  appointment: Appointment,
  residentId: string,
): number | undefined {
  const walk = walkMsBetween(
    state.world,
    state.world.agents[residentId]?.locationId,
    appointment.placeId,
  );
  if (walk === undefined) return undefined;
  return appointment.startAt - walk - (manifest.policy.appointments?.departureBufferMs ?? 0);
}

/** The next instant an appointment needs the clock to stop at, after now. */
export function nextAppointmentBoundary(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
): number | undefined {
  const policy = manifest.policy.appointments;
  if (policy === undefined || state.appointments === undefined) return undefined;
  const now = state.world.clock.now;
  let next: number | undefined;
  const consider = (at: number | undefined) => {
    if (at !== undefined && at > now && (next === undefined || at < next)) next = at;
  };
  for (const appointment of open(state)) {
    if (!appointmentStands(appointment)) {
      consider(appointment.startAt);
      continue;
    }
    consider(appointment.startAt + policy.graceMs);
    for (const party of appointmentParties(appointment))
      if (appointment.departures[party] === undefined)
        consider(departAt(state, manifest, appointment, party));
  }
  return next;
}

const isBusy = (state: OpenSocietyState, residentId: string, now: number) => {
  const resident = state.residents[residentId];
  if (resident === undefined) return true;
  if (resident.body?.intent?.status === 'active') return true;
  if (residentBusyUntil(state, residentId) > now) return true;
  const turn = resident.activeTurnId === undefined ? undefined : state.turns[resident.activeTurnId];
  return turn?.status === 'running';
};

/** Start the walk for every party whose departure time has come and who is free to go. */
export function seedAppointmentDepartures(ports: Ports): void {
  const policy = ports.manifest.policy.appointments;
  const body = bodyPolicyOf(ports.manifest);
  if (policy === undefined || body === undefined || ports.state().appointments === undefined)
    return;
  for (const appointment of open(ports.state())) {
    if (!appointmentStands(appointment)) continue;
    for (const party of appointmentParties(appointment)) {
      const state = ports.state();
      const current = state.appointments!.items[appointment.id]!;
      const now = state.world.clock.now;
      if (current.departures[party] !== undefined || now >= current.startAt + policy.graceMs)
        continue;
      const resident = state.residents[party];
      if (resident === undefined || resident.deceased !== undefined) continue;
      const leaveAt = departAt(state, ports.manifest, current, party);
      const here = state.world.agents[party]?.locationId === current.placeId;
      if (leaveAt !== undefined && now < leaveAt && !here) continue;
      if (!here && leaveAt !== undefined && isBusy(state, party, now)) continue;
      const record = (departure: Appointment['departures'][string]) =>
        withAppointment(
          state.appointments!,
          { ...current, departures: { ...current.departures, [party]: departure } },
          now,
        );
      if (here) {
        ports.commit(
          party,
          `appointment:${current.id}:depart:${party}`,
          'appointment.departed',
          { appointments: record({ at: now, skipped: 'already-there' }) },
          { appointmentId: current.id, residentId: party, skipped: 'already-there' },
        );
        continue;
      }
      const intentId = `appointment-${current.id}-${party}`;
      const submitted =
        leaveAt === undefined
          ? { ok: false as const, reason: 'route-unavailable' }
          : submitBodyIntent(
              state,
              party,
              {
                id: intentId,
                note: `约见（${current.kind}）`,
                validUntil: current.startAt + policy.graceMs,
                legs: [{ kind: 'go', to: current.placeId, travel: { mode: 'walk' } }],
                origin: { kind: 'appointment', appointmentId: current.id },
              },
              body,
              `${intentId}-intent`,
            );
      if (!submitted.ok) {
        const place = state.world.locations[current.placeId]?.name ?? current.placeId;
        ports.commit(
          party,
          `appointment:${current.id}:depart:${party}`,
          'appointment.departed',
          {
            appointments: record({ at: now, skipped: submitted.reason }),
            experiences: appointmentExperiences(
              { state, manifest: ports.manifest },
              current,
              `skipped-${party}`,
              {
                [party]: `你没能动身去约见（${current.kind}，${place}）：${submitted.reason}。`,
              },
            ),
          },
          { appointmentId: current.id, residentId: party, skipped: submitted.reason },
        );
        continue;
      }
      ports.commit(
        party,
        `appointment:${current.id}:depart:${party}`,
        'appointment.departed',
        {
          appointments: record({ at: now, intentId: submitted.intent.id }),
          residents: [{ ...resident, body: bodyStateWithIntent(resident.body, submitted.intent) }],
        },
        { appointmentId: current.id, residentId: party, intentId: submitted.intent.id },
      );
    }
  }
}

/** Close appointments nobody accepted, and record attendance of the ones that stood. */
export function settleAppointments(ports: Ports): void {
  const policy = ports.manifest.policy.appointments;
  if (policy === undefined || ports.state().appointments === undefined) return;
  for (const appointment of open(ports.state())) {
    const state = ports.state();
    const now = state.world.clock.now;
    const context = { state, manifest: ports.manifest };
    const name = (id: string) => residentIdentity(state, ports.manifest, id)?.displayName ?? id;
    const place = state.world.locations[appointment.placeId]?.name ?? appointment.placeId;
    const when = appointmentTime(appointment.startAt, ports.manifest.rhythm?.dayLengthMs);
    if (!appointmentStands(appointment)) {
      if (now < appointment.startAt) continue;
      const next: Appointment = { ...appointment, status: 'lapsed', closedAt: now };
      ports.commit(
        'system',
        `appointment:${appointment.id}:lapsed`,
        'appointment.lapsed',
        {
          appointments: withAppointment(state.appointments!, next, now),
          experiences: appointmentExperiences(context, next, 'lapsed', {
            [appointment.organizerId]: `你提的约见（${appointment.kind}，${when} 在 ${place}）到时间没有人答应，没有成。`,
          }),
        },
        { appointmentId: appointment.id },
      );
      continue;
    }
    if (now < appointment.startAt + policy.graceMs) continue;
    const parties = appointmentParties(appointment);
    const attendance = Object.fromEntries(
      parties.map((id) => [
        id,
        state.world.agents[id]?.locationId === appointment.placeId &&
        state.world.transitByAgent?.[id] === undefined
          ? ('attended' as const)
          : ('missed' as const),
      ]),
    );
    const attended = parties.filter((id) => attendance[id] === 'attended');
    const missed = parties.filter((id) => attendance[id] === 'missed');
    const next: Appointment = { ...appointment, status: 'held', attendance, closedAt: now };
    const lines = Object.fromEntries(
      parties.map((id) => {
        const others = parties.filter((other) => other !== id);
        const came = others.filter((other) => attendance[other] === 'attended').map(name);
        const absent = others.filter((other) => attendance[other] === 'missed').map(name);
        return [
          id,
          `约见（${appointment.kind}，${when} 在 ${place}）：你${attendance[id] === 'attended' ? '到了' : '没到'}` +
            `${came.length === 0 ? '' : `；到场：${came.join('、')}`}${absent.length === 0 ? '' : `；没来：${absent.join('、')}`}。`,
        ];
      }),
    );
    ports.commit(
      'system',
      `appointment:${appointment.id}:settled`,
      'appointment.settled',
      {
        appointments: withAppointment(state.appointments!, next, now),
        experiences: appointmentExperiences(context, next, 'settled', lines),
      },
      { appointmentId: appointment.id, attended, missed },
    );
  }
}
