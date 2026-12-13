import { communicationBlocked } from '@aivilization/information';
import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { page, text, tool } from '../capabilitySchema';
import { digest } from '../journal';
import { pageItems, stringArg, stringArrayArg, ToolRefusal } from '../arguments';
import type { ToolExecution } from '../informationTools';
import type { OpenSocietyState } from '../types';
import { emptyInPersonState, type InPersonState, type InPersonStatement } from './nearbyTypes';
import { nearbyAt, presentResidentIdsAt } from './nearbyIndex';
import type {
  OpenAgentInterruptsPolicy,
  OpenAgentOverhearingPolicy,
  OpenAgentReplyWakePolicy,
} from '@aivilization/agent-runtime';
import { residentActivityStage } from '../body/activityStage';
import { interruptPreferencesOf } from '../interrupts/interruptFilter';
import { decideReplyWake } from '../interrupts/replyWake';
import { holdsAnyRole } from '../standing/residentStanding';
import { yourPagesAbout } from '../standing/personCards';

/**
 * Stage 2 presence tools (`resident-nearby-v1`): a bounded public look, a face-to-face statement
 * recorded with its place and instant, and the reader for statements you took part in. A statement
 * is not a direct message: both sides are physically at one place and not travelling.
 *
 * Evidence level: `脚本`.
 */

export const NEARBY_TOOLS: readonly OpenToolDefinition[] = [
  tool(
    'nearby.look',
    'Look around the place you are standing. Returns the people present (arrival order, capped with the real total), their pure activity stage, who is speaking with whom, active cash counters and public posts tied to this place, each capped with its total. It shows no one’s mood, stress, health, money or private words, and it cannot look at another place.',
    false,
    {},
    [],
  ),
  tool(
    'nearby.speak',
    'Say something face to face to up to the town limit of people who are standing here with you and not travelling. Where overhearing is on, the others here who are awake hear your words too, unless you whisper: a whisper reaches only the named recipients, and the others see only that you whispered. Where it is off, the words reach only the recipients and others see only that you are speaking with them. This is not a direct message and does not wake sleeping recipients until their next checkpoint. Leave recipientIds out to speak to everyone here who is not travelling and has not blocked you.',
    true,
    {
      recipientIds: {
        type: 'array',
        items: { type: 'string' },
        minItems: 1,
        maxItems: 20,
        description: 'Resident IDs present at your place; leave it out for everyone here',
      },
      content: text('Your words'),
      whisper: {
        type: 'boolean',
        description: 'Only the named recipients hear the words (where overhearing is on)',
      },
    },
    ['content'],
  ),
  tool(
    'nearby.speech',
    'Read face-to-face statements you took part in (as speaker or recipient) or overheard where you stood, newest first. A whisper you were not named in shows no words.',
    false,
    { id: text('One statement ID', 200), ...page },
    [],
  ),
];

export const NEARBY_TOOLS_BY_NAME: ReadonlyMap<string, OpenToolDefinition> = new Map(
  NEARBY_TOOLS.map((definition) => [definition.name, definition]),
);

function standingAt(state: OpenSocietyState, actorId: string): string {
  if (state.nearby === undefined) throw new ToolRefusal('nearby-not-enabled');
  const resident = state.residents[actorId];
  if (resident === undefined) throw new ToolRefusal('unknown-resident');
  if (resident.deceased) throw new ToolRefusal('resident-deceased');
  const agent = state.world.agents[actorId];
  if (agent === undefined || agent.locationId === null) throw new ToolRefusal('not-at-a-place');
  if (state.world.transitByAgent?.[actorId] !== undefined) throw new ToolRefusal('in-transit');
  const ride = state.world.publicTransit?.rides[actorId];
  if (ride !== undefined && ride.departureAt <= state.world.clock.now)
    throw new ToolRefusal('in-transit');
  return agent.locationId;
}

const inPersonTable = (state: OpenSocietyState): InPersonState =>
  state.inPerson ?? emptyInPersonState();

const participates = (statement: InPersonStatement, actorId: string): boolean =>
  statement.speakerId === actorId || statement.recipientIds.includes(actorId);
/** overhearing-v1: what a bystander may read of a statement they stood beside. */
const overheardBy = (statement: InPersonStatement, actorId: string): boolean =>
  statement.overheardBy?.includes(actorId) === true;
const asHeardBy = (statement: InPersonStatement, actorId: string): InPersonStatement =>
  participates(statement, actorId) || statement.whisper !== true
    ? statement
    : { ...statement, content: '', chars: 0 };

/** Newest first; ties by statement ID ascending (the town's one deterministic order). */
const byNewest = (a: InPersonStatement, b: InPersonStatement): number =>
  b.at - a.at || a.id.localeCompare(b.id, 'en');

/** reply-wake-v1 terms a speaker's receipt reads, so it says when each listener will hear. */
export type NearbyReplyTerms = {
  readonly policy: OpenAgentReplyWakePolicy;
  readonly interrupts: OpenAgentInterruptsPolicy;
  readonly dayLengthMs: number | undefined;
  readonly quantumMs: number | undefined;
};

export function executeNearbyTool(
  state: OpenSocietyState,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  requestId: string,
  reply?: NearbyReplyTerms,
  overhearing?: OpenAgentOverhearingPolicy,
): ToolExecution {
  if (state.nearby === undefined) throw new ToolRefusal('nearby-not-enabled');
  const locationId = standingAt(state, actorId);
  if (name === 'nearby.look') {
    const view = nearbyAt(state, locationId, actorId);
    if (view === undefined) throw new ToolRefusal('not-at-a-place');
    // person-cards-v1: the caller's own pages about the people here, when they wrote any.
    const pages = yourPagesAbout(
      state,
      actorId,
      view.people.map((person) => person.residentId),
    );
    return { data: { ...view, ...pages }, effects: {} };
  }
  if (name === 'nearby.speech') {
    const statements = Object.values(inPersonTable(state).statements)
      .filter((statement) => participates(statement, actorId) || overheardBy(statement, actorId))
      .sort(byNewest)
      .map((statement) => asHeardBy(statement, actorId));
    const id = stringArg(args, 'id');
    if (id.length > 0) {
      const statement = statements.find((entry) => entry.id === id);
      if (statement === undefined) throw new ToolRefusal('statement-not-found');
      return { data: statement, effects: {} };
    }
    return { data: pageItems(statements, args, 50), effects: {} };
  }
  if (name !== 'nearby.speak') throw new ToolRefusal('unknown-nearby-tool');
  const policy = state.nearby;
  // Left out means "the people here": the first `maxSpeakingTo` of them in arrival order, awake
  // ones first (asleep ones hear it when they wake), as one greets a room; the others here who
  // are awake overhear it (overhearing-v1). An explicit empty list stays a refusal. Live run 2:
  // 35 greetings to a room of more than three were refused for want of naming three.
  const autoRecipients = args.recipientIds === undefined;
  const present = autoRecipients
    ? presentResidentIdsAt(state, locationId, actorId).filter(
        (residentId) =>
          state.residents[residentId]?.deceased === undefined &&
          !communicationBlocked(state.communication, residentId, actorId),
      )
    : [];
  const asleep = (id: string) => residentActivityStage(state, id).stage === 'sleeping';
  const named = autoRecipients ? [] : [...new Set(stringArrayArg(args, 'recipientIds'))];
  // Named beyond `maxSpeakingTo` (a table of people): the first ones, awake first, are spoken to
  // and the rest hear it as bystanders, not woken, when the town has overhearing-v1. The cap bounds
  // who is woken and answers, not who may hear; live run 4 refused 15 greetings to a table of four
  // to six for naming them all. Without overhearing the cap stays a refusal.
  const awakeFirst = (ids: readonly string[]) => [
    ...ids.filter((id) => !asleep(id)),
    ...ids.filter(asleep),
  ];
  const overflowHeard = overhearing !== undefined && named.length > policy.maxSpeakingTo;
  const recipientIds = autoRecipients
    ? awakeFirst(present).slice(0, policy.maxSpeakingTo)
    : overflowHeard
      ? awakeFirst(named).slice(0, policy.maxSpeakingTo)
      : named;
  if (autoRecipients && recipientIds.length === 0) throw new ToolRefusal('no-one-nearby');
  if (recipientIds.length === 0) throw new ToolRefusal('no-recipients');
  if (recipientIds.length > policy.maxSpeakingTo)
    throw new ToolRefusal('too-many-recipients', { maxSpeakingTo: policy.maxSpeakingTo });
  const alsoNamed = overflowHeard ? named.filter((id) => !recipientIds.includes(id)) : [];
  const content = stringArg(args, 'content');
  if (content.trim().length === 0) throw new ToolRefusal('empty-statement');
  if (content.length > policy.maxSpokenChars)
    throw new ToolRefusal('statement-too-long', {
      currentChars: content.length,
      maxSpokenChars: policy.maxSpokenChars,
      overBy: content.length - policy.maxSpokenChars,
    });
  // Everyone named is checked alike: the ones beyond the cap must be here to hear it too.
  for (const recipientId of [...recipientIds, ...alsoNamed]) {
    if (recipientId === actorId) throw new ToolRefusal('cannot-speak-to-self');
    const recipient = state.residents[recipientId];
    if (recipient === undefined) throw new ToolRefusal(`unknown-recipient:${recipientId}`);
    if (recipient.deceased) throw new ToolRefusal(`recipient-deceased:${recipientId}`);
    const agent = state.world.agents[recipientId];
    if (agent === undefined || agent.locationId !== locationId)
      throw new ToolRefusal(`recipient-not-here:${recipientId}`);
    if (state.world.transitByAgent?.[recipientId] !== undefined)
      throw new ToolRefusal(`recipient-in-transit:${recipientId}`);
    const ride = state.world.publicTransit?.rides[recipientId];
    if (ride !== undefined && ride.departureAt <= state.world.clock.now)
      throw new ToolRefusal(`recipient-in-transit:${recipientId}`);
    if (communicationBlocked(state.communication, recipientId, actorId))
      throw new ToolRefusal(`communication-blocked:${recipientId}`);
  }
  const at = state.world.clock.now;
  const whisper = args.whisper === true;
  // overhearing-v1: the others here who are awake and not travelling, in arrival order.
  // The people named beyond the cap come first, so the cap on bystanders never leaves them out.
  const awakeHere = (id: string) =>
    !recipientIds.includes(id) &&
    state.residents[id]?.deceased === undefined &&
    residentActivityStage(state, id).stage !== 'sleeping';
  const namedHearers = alsoNamed.filter(awakeHere);
  const bystanders =
    overhearing === undefined
      ? []
      : [
          ...namedHearers,
          ...presentResidentIdsAt(state, locationId, actorId).filter(
            (id) => awakeHere(id) && !namedHearers.includes(id),
          ),
        ].slice(0, Math.max(overhearing.maxOverhearers, namedHearers.length));
  const statement: InPersonStatement = {
    id: `spk-${digest([actorId, requestId]).slice(0, 24)}`,
    speakerId: actorId,
    recipientIds,
    locationId,
    at,
    chars: content.length,
    content,
    ...(overhearing !== undefined && whisper ? { whisper: true as const } : {}),
    ...(bystanders.length === 0 ? {} : { overheardBy: bystanders }),
  };
  const people = [actorId, ...recipientIds];
  const heard = bystanders.map((ownerId) => ({
    id: `overheard-${statement.id}-${ownerId}`,
    ownerId,
    at,
    kind: 'message' as const,
    summary: whisper
      ? `${actorId} whispered to ${recipientIds.join(', ')} beside you; you did not catch the words`
      : `${actorId} said to ${recipientIds.join(', ')} beside you: ${content}`,
    sourceIds: [statement.id],
    people: [actorId, ...recipientIds],
    locationIds: [locationId],
    provenance: 'message-claim' as const,
  }));
  const experiences = people.map((ownerId) => ({
    id: `experience-${statement.id}-${ownerId}`,
    ownerId,
    at,
    kind: 'message' as const,
    summary:
      ownerId === actorId
        ? `You said to ${recipientIds.join(', ')}: ${content}`
        : `${actorId} said to you: ${content}`,
    sourceIds: [statement.id],
    people,
    provenance: ownerId === actorId ? ('firsthand' as const) : ('message-claim' as const),
  }));
  // What became of the people named beyond the cap, said to the speaker plainly.
  const beyond =
    alsoNamed.length === 0
      ? {}
      : {
          alsoHeard: namedHearers,
          ...(namedHearers.length < alsoNamed.length
            ? { asleepDidNotHear: alsoNamed.filter((id) => !namedHearers.includes(id)) }
            : {}),
          note: `Spoken to the first ${policy.maxSpeakingTo} (awake first); the others you named heard it standing by and are not woken to answer.`,
        };
  return {
    data: {
      ...(reply === undefined
        ? statement
        : { ...statement, ...whenHeard(state, statement, reply) }),
      ...beyond,
    },
    effects: { inPersonStatements: [statement], experiences: [...experiences, ...heard] },
  };
}

/**
 * reply-wake-v1: when each listener hears the words, by the same rule the interrupt hook applies:
 * a short reply wake once the words are said, or their next ordinary wake (asleep, or held by the
 * crowd, pair, fuse or allowance rule). Only that fact about each listener is told, no reason
 * that would reveal their schedule.
 */
function whenHeard(state: OpenSocietyState, statement: InPersonStatement, reply: NearbyReplyTerms) {
  const listeners = statement.recipientIds.map((id) => {
    const resident = state.residents[id];
    if (residentActivityStage(state, id).stage === 'sleeping')
      return { id, hears: 'next-wake' as const };
    const { decision } = decideReplyWake({
      policy: reply.policy,
      ledger: resident?.attention?.replyWake,
      speakerId: statement.speakerId,
      listeners: statement.recipientIds.length,
      chars: statement.chars,
      at: statement.at,
      dayLengthMs: reply.dayLengthMs,
      quantumMs: reply.quantumMs,
      duty: holdsAnyRole(state, id),
      exception:
        interruptPreferencesOf(
          reply.interrupts,
          id,
          state.interruptPreferences,
        )?.exceptionIds.includes(statement.speakerId) === true,
    });
    return decision.action === 'wake'
      ? { id, hears: 'now' as const, canAnswerFrom: decision.deliverAt }
      : { id, hears: 'next-wake' as const };
  });
  const later = listeners.filter((listener) => listener.hears === 'next-wake').length;
  return {
    listeners,
    note:
      later === 0
        ? 'They hear you once the words are said and may answer, or stay silent.'
        : '对方现在没空，稍后会听到: a listener marked next-wake hears your words at their next ordinary wake; nothing is lost.',
  };
}
