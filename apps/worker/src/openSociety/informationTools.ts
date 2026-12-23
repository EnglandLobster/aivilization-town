import { refusal } from '@aivilization/sim-core';
import {
  canReadSpace,
  decideInformationCommand,
  documentKey,
  indexInformationDocuments,
  DOCUMENT_INDEX_VERSION,
  type InformationCommand,
  type InformationMessage,
} from '@aivilization/information';
import type {
  OpenSocietyEffects,
  OpenSocietyManifest,
  OpenSocietyState,
  ResidentExperience,
} from './types';
import { numberArg, pageItems, stringArg, stringArrayArg, ToolRefusal } from './arguments';
import { isInTown, readCivMigration, townMailSentEvent } from '@aivilization/world';
import { digest } from './journal';
import { introduced } from './migration/people';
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
      if (
        state.residents[stringArg(args, 'recipientId')]?.gone &&
        isInTown(state.world, stringArg(args, 'recipientId')) === undefined
      )
        throw new ToolRefusal('recipient-gone');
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
  const event = decision.events[0];
  const data =
    event === undefined
      ? { unchanged: true }
      : 'space' in event
        ? event.space
        : 'document' in event
          ? event.document
          : event.message;
  return {
    data,
    effects:
      event?.type === 'MessageSent'
        ? isInTown(state.world, event.message.recipientId) === undefined
          ? deliveredMessages(state, manifest, [event.message])
          : letterEffects(state, manifest, event.message, requestId)
        : { informationEvents: decision.events },
  };
}

/** A message to somebody in another town: written down here, and in the post. */
function letterEffects(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  message: InformationMessage,
  requestId: string,
): OpenSocietyEffects {
  const { senderId, recipientId, content } = message;
  const { residents: _unread, ...written } = deliveredMessages(state, manifest, [message]);
  void _unread;
  return {
    ...written,
    worldEvents: [
      townMailSentEvent({
        projection: state.world,
        federation: readCivMigration(state.world)!.federation!,
        simulationId: manifest.simulationId,
        requestId,
        nextSequence: state.worldSequence + 1,
        kind: 'people.letter',
        toTown: isInTown(state.world, recipientId)!,
        payload: {
          personId: recipientId,
          messageId: message.id,
          content,
          sender: introduced({ state, manifest }, senderId),
        },
      }),
    ],
  };
}

/** One saying on its way: the message to each who gets it, theirs to read, and what all remember. */
export function deliveredMessages(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  messages: readonly InformationMessage[],
): OpenSocietyEffects {
  const [first] = messages;
  if (first === undefined) return {};
  const { senderId, sentAt: at, content, groupId } = first;
  const heardBy = messages.map((message) => message.recipientId);
  const residents = messages.flatMap((message) => {
    const receiver = state.residents[message.recipientId];
    if (receiver === undefined) return [];
    const wakeAt = messageWakeAt(state, manifest.policy, receiver, at);
    // Without pacing, wakeAt === at: an immediate wake. With pacing, a message only brings an
    // existing wake forward, except during the recipient's own active opportunity, where it marks
    // a pending message that finishTurn schedules. With addressed wakes the runtime applies the
    // same rule to the committed message (attention.ts) instead. A town with the interrupt hook
    // hands the message to it, so sleep and the social cap are never bypassed here.
    const wakes =
      manifest.policy.addressedWake === undefined &&
      !remoteMessagesUseInterruptHook(manifest.policy) &&
      (manifest.policy.messageWake === undefined ||
        receiver.wakeReason === 'turn-active' ||
        wakeAt < receiver.nextWakeAt);
    return [
      {
        ...receiver,
        ...(wakes
          ? {
              nextWakeAt: manifest.policy.messageWake ? Math.min(receiver.nextWakeAt, wakeAt) : at,
              wakeReason: `message:${message.id}`,
            }
          : {}),
        unreadMessageIds: [...receiver.unreadMessageIds, message.id].slice(-MAX_UNREAD_MESSAGES),
      },
    ];
  });
  const group = groupId === undefined ? undefined : state.groups[groupId];
  const summary =
    group === undefined
      ? `${senderId} 发私信给 ${heardBy.join('、')}：${content}`
      : `${senderId} 在群「${group.title}」（${group.id}）里说：${content}`;
  const people = [senderId, ...heardBy];
  return {
    informationEvents: messages.map((message) => ({ type: 'MessageSent' as const, message })),
    residents,
    experiences: [...new Set(people)].map((ownerId): ResidentExperience => {
      const { id } = messages.find((message) => message.recipientId === ownerId) ?? first;
      return {
        id: `experience-${id}-${ownerId}`,
        ownerId,
        at,
        kind: 'message',
        summary,
        sourceIds: [id],
        people,
        provenance: 'message-claim',
      };
    }),
  };
}
