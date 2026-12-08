import { communicationBlocked } from '@aivilization/information';
import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { page, text, tool } from '../capabilitySchema';
import { digest } from '../journal';
import { pageItems, stringArg, stringArrayArg, ToolRefusal } from '../arguments';
import type { ToolExecution } from '../informationTools';
import type { OpenSocietyState } from '../types';
import { emptyInPersonState, type InPersonState, type InPersonStatement } from './nearbyTypes';
import { nearbyAt, presentResidentIdsAt } from './nearbyIndex';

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
    'Say something face to face to up to the town limit of people who are standing here with you and not travelling. The words are private to you and the named recipients; anyone else nearby can see only that you are speaking with them, never the text. This is not a direct message and does not wake sleeping recipients until their next checkpoint. Leave recipientIds out to speak to everyone here who is not travelling and has not blocked you.',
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
    },
    ['content'],
  ),
  tool(
    'nearby.speech',
    'Read face-to-face statements you took part in (as speaker or recipient), newest first. Another resident’s statements are private; a nearby look only shows who is speaking with whom.',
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

/** Newest first; ties by statement ID ascending (the town's one deterministic order). */
const byNewest = (a: InPersonStatement, b: InPersonStatement): number =>
  b.at - a.at || a.id.localeCompare(b.id, 'en');

export function executeNearbyTool(
  state: OpenSocietyState,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  requestId: string,
): ToolExecution {
  if (state.nearby === undefined) throw new ToolRefusal('nearby-not-enabled');
  const locationId = standingAt(state, actorId);
  if (name === 'nearby.look') {
    const view = nearbyAt(state, locationId, actorId);
    if (view === undefined) throw new ToolRefusal('not-at-a-place');
    return { data: view, effects: {} };
  }
  if (name === 'nearby.speech') {
    const statements = Object.values(inPersonTable(state).statements)
      .filter((statement) => participates(statement, actorId))
      .sort(byNewest);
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
  // Left out means "everyone here I may speak to"; an explicit empty list stays a refusal.
  const autoRecipients = args.recipientIds === undefined;
  const recipientIds = autoRecipients
    ? presentResidentIdsAt(state, locationId, actorId).filter(
        (residentId) =>
          state.residents[residentId]?.deceased === undefined &&
          !communicationBlocked(state.communication, residentId, actorId),
      )
    : [...new Set(stringArrayArg(args, 'recipientIds'))];
  if (autoRecipients && recipientIds.length === 0) throw new ToolRefusal('no-one-nearby');
  if (recipientIds.length === 0) throw new ToolRefusal('no-recipients');
  if (recipientIds.length > policy.maxSpeakingTo)
    throw new ToolRefusal(
      autoRecipients ? 'nearby-speak-recipients-required' : 'too-many-recipients',
      {
        maxSpeakingTo: policy.maxSpeakingTo,
        ...(autoRecipients ? { nearbyResidentIds: recipientIds } : {}),
      },
    );
  const content = stringArg(args, 'content');
  if (content.trim().length === 0) throw new ToolRefusal('empty-statement');
  if (content.length > policy.maxSpokenChars)
    throw new ToolRefusal('statement-too-long', {
      currentChars: content.length,
      maxSpokenChars: policy.maxSpokenChars,
      overBy: content.length - policy.maxSpokenChars,
    });
  for (const recipientId of recipientIds) {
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
  const statement: InPersonStatement = {
    id: `spk-${digest([actorId, requestId]).slice(0, 24)}`,
    speakerId: actorId,
    recipientIds,
    locationId,
    at,
    chars: content.length,
    content,
  };
  const people = [actorId, ...recipientIds];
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
  return { data: statement, effects: { inPersonStatements: [statement], experiences } };
}
