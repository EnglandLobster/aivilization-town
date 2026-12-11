import { residentIdentity } from '../residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { appointmentTime } from './appointmentOperations';

/**
 * appointments-v1, the resident's own slice: the open appointments they organized or were invited
 * to, soonest first, each with who, where, when and where everyone's answer stands. Facts only.
 */
export function appointmentsContext(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  dayLengthMs: number | undefined,
) {
  const name = (id: string) => residentIdentity(state, manifest, id)?.displayName ?? id;
  const items = Object.values(state.appointments?.items ?? {})
    .filter(
      (entry) =>
        entry.status === 'open' &&
        (entry.organizerId === actorId || entry.inviteeIds.includes(actorId)),
    )
    .sort((a, b) => a.startAt - b.startAt || a.id.localeCompare(b.id, 'en'))
    .slice(0, 8)
    .map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      organizer: `${name(entry.organizerId)}（${entry.organizerId}）`,
      placeId: entry.placeId,
      startAt: entry.startAt,
      start: appointmentTime(entry.startAt, dayLengthMs),
      ...(entry.note === undefined ? {} : { note: entry.note }),
      replies: Object.fromEntries(
        entry.inviteeIds.map((id) => [`${name(id)}（${id}）`, entry.replies[id]]),
      ),
      ...(entry.inviteeIds.includes(actorId) ? { yourReply: entry.replies[actorId] } : {}),
    }));
  return {
    items,
    answerWith: 'town appointment.respond {"appointmentId", "answer": "accept"|"decline"}',
    moreWith: 'town appointment.list',
  };
}
