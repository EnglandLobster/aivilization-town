/**
 * `social-need-v1`: company as a state of the body, folded from committed facts only.
 *
 * Over the policy's window (starting from 0) the level falls `decayPerHour` for every simulated
 * hour and rises, capped at 100, for each committed act of company: a face-to-face statement
 * between the resident and someone who also spoke to them face to face within the window (talk
 * both ways, so greeting a crowd alone refills nothing), and an appointment the resident attended.
 * Messages, posts, notes and anything a resident writes about themselves change nothing.
 *
 * It is the resident's own state, shown only to them in their status line as a plain fact (when
 * they last had company, and the level); it is no score, no ranking and no advice, and no rule
 * reads it.
 */
import type { OpenAgentSocialNeedPolicy } from '@aivilization/agent-runtime';
import { formatTownClock } from '@aivilization/society';
import type { OpenSocietyState } from '../types';

export type SocialNeedView = {
  readonly version: 'social-need-v1';
  /** 0–100, one decimal. */
  readonly company: number;
  readonly lastCompanyAt?: number;
  readonly lastCompanyLabel?: string;
  readonly windowHours: number;
};

const HOUR = 3_600_000;

/** The acts of company in the window, oldest first: their instants and what each adds. */
export function companyEvents(
  state: OpenSocietyState,
  actorId: string,
  policy: OpenAgentSocialNeedPolicy,
  now: number,
): readonly { readonly at: number; readonly add: number }[] {
  const from = now - policy.windowHours * HOUR;
  const statements = Object.values(state.inPerson?.statements ?? {}).filter(
    (statement) =>
      statement.at >= from &&
      statement.at <= now &&
      (statement.speakerId === actorId || statement.recipientIds.includes(actorId)),
  );
  const spokeTo = new Set<string>();
  const heardFrom = new Set<string>();
  for (const statement of statements)
    if (statement.speakerId === actorId) for (const id of statement.recipientIds) spokeTo.add(id);
    else heardFrom.add(statement.speakerId);
  const events: { at: number; add: number }[] = [];
  for (const statement of statements) {
    const both =
      statement.speakerId === actorId
        ? statement.recipientIds.some((id) => heardFrom.has(id))
        : spokeTo.has(statement.speakerId);
    if (both) events.push({ at: statement.at, add: policy.perStatement });
  }
  for (const appointment of Object.values(state.appointments?.items ?? {}))
    if (
      appointment.attendance?.[actorId] === 'attended' &&
      appointment.startAt >= from &&
      appointment.startAt <= now
    )
      events.push({ at: appointment.startAt, add: policy.perAppointment });
  return events.sort((a, b) => a.at - b.at || a.add - b.add);
}

/** The resident's company level now, from the facts in the window. */
export function socialNeedView(
  state: OpenSocietyState,
  actorId: string,
  policy: OpenAgentSocialNeedPolicy,
  dayLengthMs: number | undefined,
): SocialNeedView {
  const now = state.world.clock.now;
  let level = 0;
  let at = now - policy.windowHours * HOUR;
  const events = companyEvents(state, actorId, policy, now);
  for (const event of events) {
    level = Math.min(
      100,
      Math.max(0, level - ((event.at - at) / HOUR) * policy.decayPerHour) + event.add,
    );
    at = event.at;
  }
  level = Math.max(0, level - ((now - at) / HOUR) * policy.decayPerHour);
  const last = events.at(-1)?.at;
  return {
    version: 'social-need-v1',
    company: Math.round(level * 10) / 10,
    ...(last === undefined
      ? {}
      : {
          lastCompanyAt: last,
          ...(dayLengthMs === undefined
            ? {}
            : { lastCompanyLabel: formatTownClock(last, dayLengthMs).label }),
        }),
    windowHours: policy.windowHours,
  };
}
