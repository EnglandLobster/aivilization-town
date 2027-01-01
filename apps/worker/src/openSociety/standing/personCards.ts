/**
 * `person-cards-v1`: the people a wake involves, each with the facts the town recorded between the
 * two (resident-harness-v2, module 3): a mechanical list, newest first: how often and where they
 * last met (the encounter fold) and the resident's recent experiences that name the other person
 * (messages, speech, trades, hiring). Nothing is generated or ranked.
 *
 * Which people: whoever caused this wake, then senders of unread messages, then the other party of
 * a decision waiting for the resident, then people here with whom there are facts. At most
 * `PERSON_CARDS` people. The cards are the caller's own context only.
 */
import { formatTownClock } from '@aivilization/society';
import type { WorldCommandPolicies } from '@aivilization/world';
import { speakerOfKey } from '../interrupts/replyWake';
import { residentIdentity } from '../residentIdentity';
import { canMessage } from '../communicationTools';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
export const PERSON_CARDS = 5;
const FACTS = 5;
const FACT_CHARS = 140;

type Sightings = Readonly<
  Record<
    string,
    Readonly<
      Record<
        string,
        { readonly metCount: number; readonly lastSeenAt: number; readonly lastPlaceId?: string }
      >
    >
  >
>;

/** The resident ID a wake reason names as its cause: a speaker, or a message's sender. */
export function wakeCausePerson(state: OpenSocietyState, reason: string | undefined) {
  if (reason === undefined) return undefined;
  const speaker = /(?:^|:)speaker:(.+)$/u.exec(reason)?.[1];
  if (speaker !== undefined) return speakerOfKey(speaker);
  const message = /(?:^|:)message:([^:]+)$/u.exec(reason)?.[1];
  return message === undefined ? undefined : state.information.messages[message]?.senderId;
}

export type InvolvedPeople = {
  readonly cause?: string | undefined;
  readonly unreadSenders: readonly string[];
  readonly pendingCounterparties: readonly string[];
  readonly here: readonly string[];
};

/** The cards for the people this wake involves, in priority order; empty when nobody is. */
export function personCards(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  involved: InvolvedPeople,
  policies: WorldCommandPolicies,
) {
  const dayLengthMs = policies.calendar?.dayLengthMs;
  const when = (at: number) =>
    dayLengthMs === undefined ? at : formatTownClock(at, dayLengthMs).label;
  const why = new Map<string, string[]>();
  const add = (id: string | undefined, reason: string) => {
    if (id === undefined || id === actorId || state.residents[id] === undefined) return;
    const reasons = why.get(id) ?? [];
    if (!reasons.includes(reason)) why.set(id, [...reasons, reason]);
  };
  add(involved.cause, 'woke-you');
  for (const id of involved.unreadSenders) add(id, 'unread-message');
  for (const id of involved.pendingCounterparties) add(id, 'pending-decision');
  for (const id of involved.here) add(id, 'here');
  const sightings = state.w2b?.families['encounters']?.['sightings'] as Sightings | undefined;
  const recent = [...(state.memories[actorId]?.recent ?? [])].reverse();
  const cards = [];
  for (const [id, reasons] of why) {
    if (cards.length >= PERSON_CARDS) break;
    const facts = recent
      .filter((entry) => entry.people.includes(id))
      .slice(0, FACTS)
      .map((entry) => ({
        at: when(entry.at),
        kind: entry.kind,
        fact: entry.summary.slice(0, FACT_CHARS),
        ...(entry.summary.length > FACT_CHARS ? { truncated: true } : {}),
      }));
    const met = sightings?.[actorId]?.[id];
    // Someone here with whom the resident has no recorded fact is not a card.
    if (reasons.length === 1 && reasons[0] === 'here' && facts.length === 0 && met === undefined)
      continue;
    cards.push({
      id,
      name: residentIdentity(state, manifest, id)?.displayName ?? id,
      why: reasons,
      // Whether a private message reaches them now (a contact or a reply right), as a phone
      // book tells: live runs 5 and 6 refused 80 messages to people the sender could not reach.
      // Only where messages need a contact: elsewhere every message reaches, and the card is as it
      // was.
      ...(state.w2b?.families['contacts'] === undefined
        ? {}
        : {
            reach: canMessage(state, actorId, id) ? ('message' as const) : ('in-person' as const),
          }),
      facts,
      ...(met === undefined
        ? {}
        : {
            met: {
              count: met.metCount,
              lastAt: when(met.lastSeenAt),
              ...(met.lastPlaceId === undefined ? {} : { lastPlace: met.lastPlaceId }),
            },
          }),
    });
  }
  return cards;
}
