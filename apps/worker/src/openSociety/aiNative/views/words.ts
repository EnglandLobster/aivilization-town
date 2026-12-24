/**
 * The `messages` and `board` tables.
 */
import { canReadSpace, sayings } from '@aivilization/information';
import { civTownText, readInterTownTradeState } from '@aivilization/world';
import { buildSellerReputationIndex } from '../../marketReputation/view';
import { formatTownTime, residentNameOf } from '../selfHeal';
import { type AiQueryArgs, type AiQueryInput, dayMsOf, matchesText } from './shared';

export function queryMessages(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const dayMs = dayMsOf(input.policies);
  const direct = Object.values(state.information.messages)
    .filter((m) => m.groupId === undefined && (m.senderId === actorId || m.recipientId === actorId))
    .filter(
      (m) =>
        args.filter === undefined ||
        m.senderId === args.filter ||
        m.recipientId === args.filter ||
        matchesText(residentNameOf(state, m.senderId, input.manifest), args.filter) ||
        matchesText(residentNameOf(state, m.recipientId, input.manifest), args.filter),
    )
    .sort((a, b) => b.sentAt - a.sentAt)
    .map((m) => ({
      id: m.id,
      from: m.senderId,
      fromName: residentNameOf(state, m.senderId, input.manifest),
      to: m.recipientId,
      toName: residentNameOf(state, m.recipientId, input.manifest),
      content: m.content,
      at: formatTownTime(m.sentAt, dayMs),
    }));

  const groups = Object.values(state.groups)
    .filter((g) => g.members.includes(actorId))
    .filter(
      (g) => args.filter === undefined || g.id === args.filter || matchesText(g.title, args.filter),
    )
    .map((g) => ({
      groupId: g.id,
      title: g.title,
      members: g.members.map((id) => `${residentNameOf(state, id, input.manifest)}（${id}）`),
      messages: [
        ...sayings(
          Object.values(state.information.messages).filter(
            (m) => m.groupId === g.id && (m.senderId === actorId || m.recipientId === actorId),
          ),
        ),
      ]
        .sort((a, b) => b.sentAt - a.sentAt)
        .map((m) => ({
          id: m.id,
          from: m.senderId,
          fromName: residentNameOf(state, m.senderId, input.manifest),
          content: m.content,
          at: formatTownTime(m.sentAt, dayMs),
        })),
    }));

  return {
    topic: 'messages',
    asOf: formatTownTime(state.world.clock.now, dayMs),
    direct,
    groups,
  };
}

export function queryBoard(input: AiQueryInput, args: AiQueryArgs) {
  const { state, manifest, actorId } = input;
  const dayMs = dayMsOf(input.policies);
  const info = state.information;
  const reputationIndex = buildSellerReputationIndex(state, manifest, actorId, input.policies);
  const spaces = Object.values(info.spaces)
    .filter((s) => canReadSpace(s, actorId))
    .filter(
      (s) => args.filter === undefined || s.id === args.filter || matchesText(s.title, args.filter),
    )
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
    .map((s) => ({
      spaceId: s.id,
      title: s.title,
      visibility: s.visibility,
    }));
  const spaceIds = new Set(spaces.map((s) => s.spaceId));
  const posts = Object.values(info.documents)
    .filter((d) => !d.deleted && spaceIds.has(d.spaceId))
    .filter(
      (d) =>
        args.filter === undefined ||
        d.spaceId === args.filter ||
        d.id === args.filter ||
        matchesText(d.title, args.filter) ||
        matchesText(d.content, args.filter),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((d) => ({
      id: d.id,
      spaceId: d.spaceId,
      title: d.title ?? null,
      authorId: d.authorId,
      authorName: residentNameOf(state, d.authorId, input.manifest),
      content: d.content,
      updatedAt: formatTownTime(d.updatedAt, dayMs),
    }));
  // The boards are online: what people in the other towns post is read here too.
  const otherTownsPosts = Object.entries(readInterTownTradeState(state.world)?.elsewhere ?? {})
    .flatMap(([town, heard]) =>
      Object.values(heard.posts).map((post) => ({ ...post, town: civTownText(state.world, town) })),
    )
    .filter(
      (post) =>
        spaceIds.has(post.boardId) ||
        (args.filter !== undefined &&
          (matchesText(post.title, args.filter) ||
            matchesText(post.text, args.filter) ||
            matchesText(post.town, args.filter))),
    )
    .sort((a, b) => b.postedAt - a.postedAt)
    .map((post) => ({
      town: post.town,
      board: info.spaces[post.boardId]?.title ?? null,
      title: post.title,
      authorName: post.authorName,
      content: post.text,
      updatedAt: formatTownTime(post.postedAt, dayMs),
    }));
  return {
    topic: 'board',
    asOf: formatTownTime(state.world.clock.now, dayMs),
    recentPromos: reputationIndex.hotPromosAndMovers.recentPromos,
    merchantHighlights: reputationIndex.merchantHighlights,
    spaces,
    posts,
    ...(otherTownsPosts.length === 0 ? {} : { otherTownsPosts }),
  };
}
