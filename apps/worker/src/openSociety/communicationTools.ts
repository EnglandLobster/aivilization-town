import {
  applyGroupEvent,
  canReadSpace,
  decideGroup,
  decideInformationCommand,
  type GroupCommand,
  type InformationMessage,
} from '@aivilization/information';
import { refusal } from '@aivilization/sim-core';
import { isAgentOnOutwork, readInterTownTradeState } from '@aivilization/world';
import { stringArg, stringArrayArg, ToolRefusal } from './arguments';
import { directMessageDecision } from './contacts/contactsState';
import { deliveredMessages, type ToolExecution } from './informationTools';
import { digest } from './journal';
import { presentAtPlace } from './nearby/nearbyIndex';
import type { OpenSocietyManifest, OpenSocietyState } from './types';

/**
 * Whether one resident can write to another now, by the contact book's rule. What it goes by are
 * records of the town, so it holds on replay. A town without contacts asks nobody for one.
 */
function reach(state: OpenSocietyState, senderId: string, recipientId: string) {
  const contacts = state.w2b?.families['contacts'];
  if (contacts === undefined) return { accepted: true as const };
  return directMessageDecision(contacts, {
    senderId,
    recipientId,
    isAnswer: hasAddressed(state, recipientId, senderId),
    isPublic: dealsWithPublic(state, recipientId, senderId),
  });
}

/** Whether somebody has said something to another's face, or written to them. */
const hasAddressed = (state: OpenSocietyState, from: string, to: string): boolean =>
  Object.values(state.information.messages).some(
    ({ senderId, recipientId }) => senderId === from && recipientId === to,
  ) ||
  Object.values(state.inPerson?.statements ?? {}).some(
    ({ speakerId, recipientIds }) => speakerId === from && recipientIds.includes(to),
  );

/** Whether anybody finds this one: in an office of the town, over their shop's counter, on a board. */
const dealsWithPublic = (state: OpenSocietyState, id: string, readerId: string): boolean =>
  Object.values(state.world.publicGovernance?.authority.offices?.seats ?? {}).some(
    (seat) => seat.holder?.residentId === id,
  ) ||
  Object.values(state.world.enterprises).some(
    (firm) => firm.status === 'active' && String(firm.ownerAgentId) === id,
  ) ||
  Object.values(state.information.documents).some((post) => {
    const board = state.information.spaces[post.spaceId];
    return (
      post.authorId === id && !post.deleted && board !== undefined && canReadSpace(board, readerId)
    );
  }) ||
  // The boards are one for all the towns.
  Object.values(readInterTownTradeState(state.world)?.elsewhere ?? {}).some(({ posts }) =>
    Object.values(posts).some(({ authorId }) => authorId === id),
  );

/** Refuses a direct message to somebody the sender cannot write to. */
export function assertDirectMessageReachable(
  state: OpenSocietyState,
  senderId: string,
  recipientId: string,
): void {
  const decision = reach(state, senderId, recipientId);
  if (decision.accepted) return;
  if (decision.reason === 'self') throw new ToolRefusal(refusal('cannot-speak-to-self'));
  // Whoever is out of town cannot go and see them.
  throw new ToolRefusal(
    isAgentOnOutwork(state.world, senderId) ? refusal('no-contact-from-away') : decision.reason,
  );
}

/** Whether this resident can send that one a private message now. */
export const canMessage = (
  state: OpenSocietyState,
  senderId: string,
  recipientId: string,
): boolean => reach(state, senderId, recipientId).accepted;

/**
 * Group chats: who is in one, and what is said in it. Whoever opens one or adds to it can reach
 * the people they add (a contact, a message from them, or face to face); what is said goes to
 * every other member as a message.
 */
export function executeGroupTool(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  requestId: string,
): ToolExecution {
  const at = state.world.clock.now;
  const id = stringArg(args, 'groupId');
  if (name === 'groups.say') return sayInGroup(state, manifest, actorId, id, args, requestId);
  const members = name === 'groups.leave' ? [] : stringArrayArg(args, 'members');
  for (const member of members) {
    if (member === actorId) continue;
    if (state.residents[member] === undefined || state.residents[member].gone)
      throw new ToolRefusal('recipient-gone');
    if (!faceToFace(state, actorId, member)) assertDirectMessageReachable(state, actorId, member);
  }
  const command: GroupCommand =
    name === 'groups.open'
      ? { type: 'open', id, title: stringArg(args, 'title'), members }
      : name === 'groups.add'
        ? { type: 'add', id, members }
        : { type: 'leave', id };
  const decision = decideGroup({ groups: state.groups, actorId, at, command });
  if (!decision.accepted) throw new ToolRefusal(decision.reason);
  return {
    data: applyGroupEvent(state.groups, decision.event)[id],
    effects: { groupEvents: [decision.event] },
  };
}

function faceToFace(state: OpenSocietyState, one: string, other: string): boolean {
  const here = state.world.agents[one]?.locationId;
  return (
    typeof here === 'string' &&
    presentAtPlace(state, one, here) &&
    presentAtPlace(state, other, here)
  );
}

function sayInGroup(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  groupId: string,
  args: Readonly<Record<string, unknown>>,
  requestId: string,
): ToolExecution {
  const group = state.groups[groupId];
  if (group === undefined || !group.members.includes(actorId))
    throw new ToolRefusal(refusal('group-not-found'));
  const others = group.members.filter((id) => id !== actorId);
  if (others.length === 0) throw new ToolRefusal(refusal('group-needs-others'));
  const messages = others.map((recipientId): InformationMessage => {
    const decision = decideInformationCommand({
      state: state.information,
      actorId,
      at: state.world.clock.now,
      command: {
        type: 'message.send',
        id: `msg-${digest([actorId, requestId, recipientId]).slice(0, 24)}`,
        recipientId,
        content: stringArg(args, 'content'),
        groupId,
      },
      policy: manifest.informationPolicy,
      agentExists: (id) => state.world.agents[id] !== undefined,
    });
    if (!decision.accepted) throw new ToolRefusal(decision.reason);
    const [sent] = decision.events;
    if (sent?.type !== 'MessageSent') throw new Error('group-message-not-sent');
    return sent.message;
  });
  return {
    data: { groupId, title: group.title, heardBy: others },
    effects: deliveredMessages(state, manifest, messages),
  };
}
