import { refusal } from '@aivilization/sim-core';
import {
  canReadSpace,
  communicationBlocked,
  decideInformationCommand,
  documentKey,
  indexInformationDocuments,
  DOCUMENT_INDEX_VERSION,
  type InformationCommand,
} from '@aivilization/information';
import type {
  OpenSocietyEffects,
  OpenSocietyManifest,
  OpenSocietyState,
  ResidentExperience,
} from './types';
import { numberArg, pageItems, stringArg, stringArrayArg, ToolRefusal } from './arguments';
import { digest } from './journal';
import { messageWakeAt } from './attention';
import { assertDirectMessageReachable } from './communicationTools';
import { remoteMessagesUseInterruptHook } from './interrupts/socialPolicy';
import { placeReadEffects } from './publicRegistries';
import { yourPagesAbout } from './standing/personCards';

export type ToolExecution = { readonly data: unknown; readonly effects: OpenSocietyEffects };
/**
 * Unread direct messages a resident's inbox keeps, newest last. Older unread messages stay in
 * `messages.list`/`messages.read`; only the inbox preview and its count stop at this bound.
 */
const MAX_UNREAD_MESSAGES = 1000;
export function executeInformationTool(input: {
  state: OpenSocietyState;
  manifest: OpenSocietyManifest;
  actorId: string;
  requestId: string;
  name: string;
  args: Readonly<Record<string, unknown>>;
}): ToolExecution {
  const { state, manifest, actorId, requestId, name, args } = input;
  const info = state.information;
  const at = state.world.clock.now;
  const result = (data: unknown): ToolExecution => ({ data, effects: {} });
  const visible = (spaceId: string) => {
    const space = info.spaces[spaceId];
    return space !== undefined && canReadSpace(space, actorId);
  };
  if (name === 'files.index') {
    const filter: Record<string, string> = {};
    for (const key of ['spaceId', 'prefix', 'authorId', 'tag', 'relatedTo', 'query'])
      if (args[key] !== undefined) filter[key] = stringArg(args, key);
    if (filter.spaceId !== undefined && !visible(filter.spaceId))
      throw new ToolRefusal(refusal('not-found'));
    return {
      data: {
        indexVersion: DOCUMENT_INDEX_VERSION,
        ...pageItems(indexInformationDocuments(info, actorId, filter), args),
      },
      effects: placeReadEffects(state, actorId, 'posts'),
    };
  }
  if (name === 'spaces.list') {
    const query = stringArg(args, 'query').toLocaleLowerCase();
    return result(
      pageItems(
        Object.values(info.spaces).filter(
          (space) =>
            canReadSpace(space, actorId) &&
            `${space.id} ${space.title}`.toLocaleLowerCase().includes(query),
        ),
        args,
      ),
    );
  }
  if (name === 'files.read' || name === 'files.history') {
    const spaceId = stringArg(args, 'spaceId');
    if (!visible(spaceId)) throw new ToolRefusal(refusal('not-found'));
    const id = documentKey(spaceId, stringArg(args, 'path'));
    const document = info.documents[id];
    if (document === undefined || (document.deleted && name === 'files.read'))
      throw new ToolRefusal(refusal('not-found'));
    return result(name === 'files.history' ? pageItems(info.history[id] ?? [], args) : document);
  }
  if (name === 'files.list' || name === 'files.search') {
    const spaceId = stringArg(args, 'spaceId');
    if (spaceId && !visible(spaceId)) throw new ToolRefusal(refusal('not-found'));
    const query = stringArg(args, 'query').toLocaleLowerCase();
    const documents = Object.values(info.documents).filter(
      (doc) =>
        !doc.deleted &&
        visible(doc.spaceId) &&
        (!spaceId || doc.spaceId === spaceId) &&
        `${doc.path} ${doc.content}`.toLocaleLowerCase().includes(query),
    );
    return result(
      pageItems(
        documents.map((doc) => ({
          ...doc,
          content: doc.content.slice(0, 400),
          expandedBy: 'files.read',
        })),
        args,
      ),
    );
  }
  if (name === 'messages.list') {
    const direction = stringArg(args, 'direction', 'both');
    const messages = Object.values(info.messages).filter(
      (message) =>
        (direction !== 'outgoing' && message.recipientId === actorId) ||
        (direction !== 'incoming' && message.senderId === actorId),
    );
    return result(
      pageItems(
        [...messages].reverse().map((message) => ({
          ...message,
          content: message.content.slice(0, 400),
          provenance: 'message-claim',
          expandedBy: 'messages.read',
        })),
        args,
      ),
    );
  }
  let command: InformationCommand;
  const commonDocument = { spaceId: stringArg(args, 'spaceId'), path: stringArg(args, 'path') };
  const metadata = {
    ...(args.title === undefined ? {} : { title: stringArg(args, 'title') }),
    ...(args.tags === undefined ? {} : { tags: stringArrayArg(args, 'tags') }),
    ...(args.relatedTo === undefined ? {} : { relatedTo: stringArg(args, 'relatedTo') }),
  };
  switch (name) {
    case 'spaces.create':
      command = {
        type: 'space.create',
        id: stringArg(args, 'id'),
        title: stringArg(args, 'title'),
        visibility: stringArg(args, 'visibility') as 'public' | 'private',
        posting: stringArg(args, 'posting') as 'owner' | 'members' | 'everyone',
        members: stringArrayArg(args, 'members'),
      };
      break;
    case 'files.create':
      command = {
        type: 'file.create',
        ...commonDocument,
        content: stringArg(args, 'content'),
        ...metadata,
      };
      break;
    case 'files.update':
      command = {
        type: 'file.update',
        ...metadata,
        ...commonDocument,
        content: stringArg(args, 'content'),
        expectedRevision: numberArg(args, 'expectedRevision'),
      };
      break;
    case 'files.delete':
      command = {
        type: 'file.delete',
        ...commonDocument,
        expectedRevision: numberArg(args, 'expectedRevision'),
      };
      break;
    case 'messages.send':
      if (state.residents[stringArg(args, 'recipientId')]?.deceased)
        throw new ToolRefusal('recipient-deceased');
      if (communicationBlocked(state.communication, stringArg(args, 'recipientId'), actorId))
        throw new ToolRefusal(refusal('communication-blocked'));
      // `contact-book-v1`: the one send gate. Absent state means the feature is off, so the old
      // semantics and bytes are untouched; a refusal is a structured fact and changes no money.
      assertDirectMessageReachable(state, actorId, stringArg(args, 'recipientId'));
      command = {
        type: 'message.send',
        id: `msg-${digest([actorId, requestId]).slice(0, 24)}`,
        recipientId: stringArg(args, 'recipientId'),
        content: stringArg(args, 'content'),
      };
      break;
    case 'messages.read':
      command = { type: 'message.read', id: stringArg(args, 'id') };
      break;
    default:
      throw new ToolRefusal('unknown-information-tool');
  }
  const decision = decideInformationCommand({
    state: info,
    actorId,
    at,
    command,
    policy: manifest.informationPolicy,
    agentExists: (id) => state.world.agents[id] !== undefined,
  });
  if (!decision.accepted) throw new ToolRefusal(decision.reason);
  const experiences: ResidentExperience[] = [];
  const residents = [];
  const sent = decision.events.find((event) => event.type === 'MessageSent');
  if (sent?.type === 'MessageSent') {
    const message = sent.message;
    const receiver = state.residents[message.recipientId];
    if (receiver !== undefined) {
      const wakeAt = messageWakeAt(state, manifest.policy, receiver, at);
      // Without pacing, wakeAt === at: the historical immediate wake. With pacing, a message only
      // brings an existing wake forward, except during the recipient's own active opportunity,
      // where it marks a pending message that finishTurn schedules. With addressed wakes the
      // runtime applies the same rule to the committed message (attention.ts) instead. A town on
      // the Town G hotfix tier also hands the message to the interrupt hook, so sleep deferral
      // and the social cap are never bypassed by this legacy path.
      const wakes =
        manifest.policy.addressedWake === undefined &&
        !remoteMessagesUseInterruptHook(manifest.policy) &&
        state.communication?.preferences[message.recipientId]?.directWake !== false &&
        (manifest.policy.messageWake === undefined ||
          receiver.wakeReason === 'turn-active' ||
          wakeAt < receiver.nextWakeAt);
      residents.push({
        ...receiver,
        ...(wakes
          ? {
              nextWakeAt: manifest.policy.messageWake ? Math.min(receiver.nextWakeAt, wakeAt) : at,
              wakeReason: `message:${message.id}`,
            }
          : {}),
        unreadMessageIds: [...receiver.unreadMessageIds, message.id].slice(-MAX_UNREAD_MESSAGES),
      });
    }
    for (const ownerId of [...new Set([actorId, message.recipientId])])
      experiences.push({
        id: `experience-${message.id}-${ownerId}`,
        ownerId,
        at,
        kind: 'message',
        summary: `${actorId} said to ${message.recipientId}: ${message.content}`,
        sourceIds: [message.id],
        people: [actorId, message.recipientId],
        provenance: 'message-claim',
      });
  }
  if (command.type === 'message.read') {
    const resident = state.residents[actorId];
    if (resident !== undefined)
      residents.push({
        ...resident,
        unreadMessageIds: resident.unreadMessageIds.filter((id) => id !== command.id),
      });
  }
  const event = decision.events[0];
  const read = command.type === 'message.read' ? info.messages[command.id] : undefined;
  const found =
    event === undefined
      ? command.type === 'message.read'
        ? read
        : { unchanged: true }
      : 'space' in event
        ? event.space
        : 'document' in event
          ? event.document
          : event.message;
  // person-cards-v1: the reader's own page about the sender, when they wrote one.
  const data =
    read !== undefined && found !== null && typeof found === 'object'
      ? { ...found, ...yourPagesAbout(state, actorId, [read.senderId]) }
      : found;
  return {
    data,
    effects: {
      informationEvents: decision.events,
      experiences,
      residents,
    },
  };
}
