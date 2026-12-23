import {
  applyGroupEvent,
  decideGroup,
  decideInformationCommand,
  type GroupCommand,
  type InformationMessage,
} from '@aivilization/information';
import { refusal } from '@aivilization/sim-core';
import { isAgentOnOutwork } from '@aivilization/world';
import { stringArg, stringArrayArg, ToolRefusal } from './arguments';
import { directMessageDecision } from './contacts/contactsState';
import { deliveredMessages, type ToolExecution } from './informationTools';
import { digest } from './journal';
import { presentAtPlace } from './nearby/nearbyIndex';
import type { OpenSocietyManifest, OpenSocietyState } from './types';

/**
 * `contact-book-v1` direct-message guard: the single call point into the contact aggregate.
 *
 * When the town carries no contact family the feature is off and this is a no-op, so a legacy
 * town's send semantics (and its bytes) are unchanged. When it is on, a direct message without a
 * contact is refused with a stable code that names the fallbacks the sender may still take.
 */
export function assertDirectMessageReachable(
  state: OpenSocietyState,
  senderId: string,
  recipientId: string,
): void {
  const contacts = state.w2b?.families['contacts'];
  if (contacts === undefined) return;
  // gen2: the town government's officials are publicly reachable (信访), contact or not.
  if (
    Object.values(state.world.publicGovernance?.authority.offices?.seats ?? {}).some(
      (seat) => seat.holder?.residentId === recipientId,
    )
  )
    return;
  const decision = directMessageDecision(contacts, {
    senderId,
    recipientId,
    channel: 'direct',
  });
  if (!decision.accepted && hasReplyRight(state, senderId, recipientId)) return;
  // Whoever is out of town cannot go and see them.
  if (!decision.accepted && decision.reason !== 'self' && isAgentOnOutwork(state.world, senderId))
    throw new ToolRefusal(refusal('no-contact-from-away'));
  if (!decision.accepted)
    throw new ToolRefusal(
      decision.reason === 'self' ? refusal('cannot-speak-to-self') : decision.reason,
    );
}
/**
 * `contact-book-v1`'s reply right: a message received carries its sender's address, so the
 * recipient may write back without having exchanged contacts (the contact aggregate's own rule,
 * "a reply to an inbound message never needs a contact", which nothing applied). Live runs 5 and
 * 6: 30 of 37 refused private messages in the 40-resident town were replies to a message just
 * received ("谢谢你的消息…"). Derived from the committed messages, so it holds on replay.
 */
export function hasReplyRight(state: OpenSocietyState, senderId: string, recipientId: string) {
  return Object.values(state.information.messages).some(
    (message) => message.senderId === recipientId && message.recipientId === senderId,
  );
}

/** Whether this resident can send that one a private message now (a contact or a reply right). */
export function canMessage(state: OpenSocietyState, senderId: string, recipientId: string) {
  const contacts = state.w2b?.families['contacts'];
  if (contacts === undefined) return true;
  return (
    directMessageDecision(contacts, { senderId, recipientId, channel: 'direct' }).accepted ||
    hasReplyRight(state, senderId, recipientId)
  );
}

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
