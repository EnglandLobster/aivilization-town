import { canReadGroupInvitation } from './groupInvitationAccess';
import {
  applyCommunicationEvent,
  canReadGroup,
  communicationBlocked,
  decideCommunication,
  type CommunicationCommand,
} from '@aivilization/information';
import { stringArg, numberArg, pageItems, ToolRefusal } from './arguments';
import { directMessageDecision } from './contacts/contactsState';
import type { OpenSocietyState } from './types';
import type { ToolExecution } from './informationTools';
import { digest } from './journal';
import { placeReadEffects } from './publicRegistries';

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
    state.affordanceMenu !== undefined &&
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
  // When `nearby.speak` is not enabled in this town, two living residents standing at the same
  // physical location can still talk face-to-face without exchanging remote contact cards.
  if (!decision.accepted && state.nearby === undefined) {
    const meLoc = state.world.agents[senderId]?.locationId;
    const themLoc = state.world.agents[recipientId]?.locationId;
    const now = state.world.clock.now;
    const meInTransit =
      state.world.transitByAgent?.[senderId] !== undefined ||
      (state.world.publicTransit?.rides[senderId]?.departureAt ?? Infinity) <= now;
    const themInTransit =
      state.world.transitByAgent?.[recipientId] !== undefined ||
      (state.world.publicTransit?.rides[recipientId]?.departureAt ?? Infinity) <= now;
    if (
      meLoc !== undefined &&
      meLoc !== null &&
      meLoc === themLoc &&
      !meInTransit &&
      !themInTransit &&
      state.residents[recipientId]?.deceased === undefined
    ) {
      return;
    }
  }
  if (!decision.accepted)
    throw new ToolRefusal(
      `direct-message-${decision.reason}:fallbacks=${decision.alternatives.join('|')}`,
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

export function executeCommunicationTool(
  state: OpenSocietyState,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  requestId: string,
): ToolExecution {
  const s = state.communication;
  if (!s) throw new ToolRefusal('communication-not-enabled');
  const result = (data: unknown): ToolExecution => ({ data, effects: {} });
  const id = stringArg(args, 'id');
  const groupId = stringArg(args, 'groupId');
  if (name === 'notifications.settings')
    return result(s.preferences[actorId] ?? { directWake: true, subscriptionContext: true });
  if (name === 'blocks.list') return result(pageItems(s.blocked[actorId] ?? [], args));
  if (name === 'groups.list')
    return result(
      pageItems(
        Object.values(s.groups)
          .filter((g) => g.members.includes(actorId))
          .map(({ members, ...g }) => ({ ...g, memberCount: members.length })),
        args,
      ),
    );
  if (name === 'groups.invitations')
    return result(
      pageItems(
        Object.values(s.invitations)
          .filter((i) => canReadGroupInvitation(state, i, actorId))
          .map((i) => ({
            ...i,
            groupRevision: s.groups[i.groupId]!.revision,
            groupTitle: s.groups[i.groupId]!.title,
            groupClosed: s.groups[i.groupId]!.closed,
          })),
        args,
      ),
    );
  if (name === 'groups.members' || name === 'groups.messages') {
    if (!canReadGroup(s, actorId, groupId)) throw new ToolRefusal('member-required');
    if (name === 'groups.members') return result(pageItems(s.groups[groupId]!.members, args));
    const data = pageItems(
      Object.values(s.messages)
        .filter((m) => m.groupId === groupId && !communicationBlocked(s, actorId, m.authorId))
        .sort((a, b) => b.sequence - a.sequence),
      args,
    );
    const decision = decideCommunication({
      state: s,
      actorId,
      at: state.world.clock.now,
      command: { type: 'read', messageIds: data.items.map((m) => m.id) },
      exists: (id) => Object.hasOwn(state.residents, id),
    });
    if (!decision.accepted) throw new ToolRefusal(decision.reason);
    return {
      data,
      effects: {
        communicationEvents: decision.events,
        ...placeReadEffects(state, actorId, `group:${groupId}`),
      },
    };
  }

  const operation = name.split('.')[1];
  const unique = `comm-${digest([actorId, requestId]).slice(0, 32)}`;
  let command: CommunicationCommand;
  if (name === 'blocks.add' || name === 'blocks.remove')
    command = {
      type: operation === 'add' ? 'block' : 'unblock',
      targetId: stringArg(args, 'targetId'),
    };
  else if (name === 'notifications.configure')
    command = {
      type: 'preferences',
      directWake: args.directWake === true,
      subscriptionContext: args.subscriptionContext === true,
    };
  else if (operation === 'create')
    command = { type: 'create', id, title: stringArg(args, 'title') };
  else if (operation === 'invite' || operation === 'join-request')
    command = {
      type: operation,
      id: unique,
      groupId,
      residentId: stringArg(args, 'residentId', actorId),
    };
  else if (
    operation === 'accept' ||
    operation === 'reject' ||
    operation === 'withdraw-request' ||
    operation === 'withdraw-invitation'
  )
    command = { type: operation, id, expectedRevision: numberArg(args, 'expectedRevision') };
  else if (operation === 'send')
    command = { type: 'send', id: unique, groupId, content: stringArg(args, 'content') };
  else if (operation === 'leave' || operation === 'close' || operation === 'transfer')
    command = {
      type: operation,
      groupId,
      expectedRevision: numberArg(args, 'expectedRevision'),
      ...(args.targetId === undefined ? {} : { targetId: stringArg(args, 'targetId') }),
    };
  else throw new ToolRefusal('unknown-communication-command');
  const decision = decideCommunication({
    state: s,
    actorId,
    at: state.world.clock.now,
    command,
    ...(state.resourceControlPolicy ? { resourceControlPolicy: state.resourceControlPolicy } : {}),
    exists: (id) => Object.hasOwn(state.residents, id),
  });
  if (!decision.accepted) throw new ToolRefusal(decision.reason);
  const after = decision.events.reduce(applyCommunicationEvent, s);
  const event = decision.events[0];
  const data =
    event && 'invitation' in event
      ? event.invitation
      : event && 'message' in event
        ? event.message
        : event && 'group' in event
          ? after.groups[event.group.id]
          : { changed: decision.events.length > 0 };
  return { data, effects: { communicationEvents: decision.events } };
}
