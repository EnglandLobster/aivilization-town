/**
 * `person-cards-v1`: the people a wake involves, each with the resident's own page about them and
 * the facts the town recorded between the two (resident-harness-v2, module 3).
 *
 * Two parts, never mixed and never merged into a judgement:
 * - the page: the resident's own words, the notebook page keyed `person-<their id>` (written with
 *   cognition.update like any page; nobody else writes, reads, summarizes or scores it);
 * - the facts: a mechanical list of committed facts between the two, newest first: how often and
 *   where they last met (the encounter fold) and the resident's recent experiences that name the
 *   other person (messages, speech, trades, hiring). Nothing is generated or ranked.
 *
 * Which people: whoever caused this wake, then senders of unread messages, then the other party of
 * a decision waiting for the resident, then people here with a page (people here without one only
 * when facts exist). At most `PERSON_CARDS` people. The W3 150-resident soak wrote only 3 of 358
 * notebook pages about a named person: a page that is shown when the person matters is the reason
 * to write one. The cards are the caller's own context only.
 */
import { formatTownClock } from '@aivilization/society';
import type { WorldCommandPolicies } from '@aivilization/world';
import { speakerOfKey } from '../interrupts/replyWake';
import { residentIdentity } from '../residentIdentity';
import { canMessage } from '../communicationTools';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

export const PERSON_CARDS_VERSION = 'person-cards-v1';
export const PERSON_CARDS = 5;
/** Characters of a page shown in a card, and in a tool result's `yourPages`. */
export const PERSON_PAGE_CHARS = 400;
export const TOOL_PAGE_CHARS = 300;
const FACTS = 5;
const FACT_CHARS = 140;

/** The stable notebook key of the page about a person (the object-reference scheme `person-`, `place-`, `enterprise-`, `org-`; only `person-` is read so far). */
export const personPageKey = (personId: string) => `person-${personId}`;

/** The resident's own active page about a person, cut to `chars`. */
export function personPage(
  state: OpenSocietyState,
  actorId: string,
  personId: string,
  chars = PERSON_PAGE_CHARS,
) {
  const entry = state.cognition[actorId]?.[personPageKey(personId)];
  if (entry === undefined || !entry.active) return undefined;
  return {
    key: entry.key,
    text: entry.statement.slice(0, chars),
    truncated: entry.statement.length > chars,
    revision: entry.revision,
    updatedAt: entry.updatedAt,
  };
}

/**
 * The caller's own pages about the people a tool result names (nearby.look, messages.read), for
 * those they have one about; empty when none. Never anyone else's pages.
 */
export function yourPagesAbout(
  state: OpenSocietyState,
  actorId: string,
  personIds: readonly string[],
): { readonly yourPages?: readonly Record<string, unknown>[] } {
  const pages = [...new Set(personIds)]
    .filter((id) => id !== actorId)
    .flatMap((id) => {
      const page = personPage(state, actorId, id, TOOL_PAGE_CHARS);
      return page === undefined ? [] : [{ personId: id, ...page }];
    })
    .slice(0, PERSON_CARDS);
  return pages.length === 0 ? {} : { yourPages: pages };
}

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
    const page = personPage(state, actorId, id);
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
    // Someone here who has no page and no recorded fact with the resident is not a card.
    if (reasons.length === 1 && reasons[0] === 'here' && page === undefined) {
      if (facts.length === 0 && met === undefined) continue;
    }
    cards.push({
      id,
      name: residentIdentity(state, manifest, id)?.displayName ?? id,
      why: reasons,
      ...(page === undefined ? {} : { page }),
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
