/**
 * The `messages` and `board` tables.
 */
import { canReadSpace, sayings } from '@aivilization/information';
import { civTownText, readInterTownTradeState } from '@aivilization/world';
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

/** How a board says a thing it was not asked for by name: its beginning. */
const HEAD_CHARS = 60;
const GUIDES: ReadonlySet<string> = new Set(['README.md', 'TEMPLATE.md', 'index.md']);

export function queryBoard(input: AiQueryInput, args: AiQueryArgs) {
  const { state, manifest, actorId } = input;
  const dayMs = dayMsOf(input.policies);
  const info = state.information;
  const { filter } = args;
  const spaces = Object.values(info.spaces)
    .filter((s) => canReadSpace(s, actorId))
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
    .map((s) => ({ spaceId: s.id, title: s.title, visibility: s.visibility }));
  const readable = new Set(spaces.map(({ spaceId }) => spaceId));
  // A look at the boards names what is there; what is asked for is given whole.
  const isWhole = filter !== undefined;
  const asked = (exact: readonly string[], texts: readonly (string | undefined)[]): boolean =>
    filter === undefined ||
    exact.includes(filter) ||
    texts.some((text) => text !== undefined && matchesText(text, filter));
  const told = (content: string) =>
    isWhole || content.length <= HEAD_CHARS ? content : `${content.slice(0, HEAD_CHARS)}…`;
  const posts = Object.values(info.documents)
    .filter((d) => !d.deleted && readable.has(d.spaceId))
    // What the boards themselves say of how they work is read by asking for it.
    .filter((d) => !GUIDES.has(d.path) || filter === d.spaceId)
    .filter((d) => args.scope !== 'mine' || d.authorId === actorId)
    .map((d) => ({ ...d, author: residentNameOf(state, d.authorId, manifest) }))
    .filter((d) =>
      asked(
        [d.id, d.spaceId, d.authorId, ...(d.relatedTo === undefined ? [] : [d.relatedTo])],
        [d.author, info.spaces[d.spaceId]?.title, d.title, d.content],
      ),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((d) => ({
      id: d.id,
      spaceId: d.spaceId,
      title: d.title ?? null,
      ...(d.relatedTo === undefined ? {} : { replyTo: d.relatedTo }),
      authorId: d.authorId,
      authorName: d.author,
      content: told(d.content),
      updatedAt: formatTownTime(d.updatedAt, dayMs),
    }));
  // The boards are online: what people in the other towns post is read here too.
  const otherTownsPosts = Object.entries(readInterTownTradeState(state.world)?.elsewhere ?? {})
    .flatMap(([town, heard]) =>
      Object.values(heard.posts).map((post) => ({ ...post, town: civTownText(state.world, town) })),
    )
    .filter(
      (post) =>
        args.scope !== 'mine' &&
        readable.has(post.boardId) &&
        asked(
          [post.postId, post.boardId, post.authorId],
          [post.authorName, post.town, post.title, post.text],
        ),
    )
    .sort((a, b) => b.postedAt - a.postedAt)
    .map((post) => ({
      id: post.postId,
      town: post.town,
      board: info.spaces[post.boardId]?.title ?? null,
      title: post.title,
      authorId: post.authorId,
      authorName: post.authorName,
      content: told(post.text),
      updatedAt: formatTownTime(post.postedAt, dayMs),
    }));
  return {
    topic: 'board',
    asOf: formatTownTime(state.world.clock.now, dayMs),
    ...(isWhole
      ? {}
      : { note: '这里只列每帖开头；看全文或找人、找货：filter 填帖子 ID、人名、商品或板块。' }),
    ...(isWhole ? {} : { spaces }),
    posts,
    ...(otherTownsPosts.length === 0 ? {} : { otherTownsPosts }),
  };
}
