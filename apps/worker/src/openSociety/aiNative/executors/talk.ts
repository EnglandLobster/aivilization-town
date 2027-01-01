/**
 * Executors of words: `talk` to people, `post_public` for everybody to read.
 */
import {
  civRouteTo,
  civTownText,
  isAgentOnOutwork,
  isInTown,
  readCivMigration,
} from '@aivilization/world';
import { resolveReviewFact } from '../../facts/factResolvers';
import { freshId } from '../../mechanicalArguments';
import { presentAtPlace } from '../../nearby/nearbyIndex';
import { noticesReadableAt } from '../../placeNotices/placeNoticesState';
import {
  aiErr,
  aiOk,
  type AiToolErr,
  type AiToolResult,
  dayLengthOfState,
  formatTownTime,
  refusedFor,
  residentNameOf,
  resolveResident,
} from '../selfHeal';
import {
  type AiNativeCallFn,
  featureCall,
  filePathSlug,
  resolveBoardSpace,
  type ToolContext,
  type ToolInput,
  wrapResult,
} from './shared';

type Words = ToolContext & { readonly args: ToolInput<'talk'>['args'] };
export type Person = { readonly id: string; readonly name: string };

export function execTalk(input: Words, call: AiNativeCallFn): AiToolResult {
  const { text, to_person: to, group_id: groupId, new_group: newGroup } = input.args;
  const found = to === undefined ? { ok: true as const, people: [] } : peopleNamed(input, to);
  if (!found.ok) return found.err;
  const { people } = found;
  if (newGroup !== undefined || groupId !== undefined) return talkInGroup(input, call, people);
  if (people.length === 0) {
    const said = call('nearby.speak', { content: text });
    // The town says it to those who are here: which, they have to know.
    const { recipientIds = [] } = (said.data ?? {}) as {
      readonly recipientIds?: readonly string[];
    };
    const names = recipientIds.map((id) => residentNameOf(input.state, id, input.manifest));
    return wrapResult(said, `没有说对谁，就对在场的 ${names.join('、')} 说`);
  }
  const present = people.filter(({ id }) => input.state.nearby !== undefined && isHere(input, id));
  const absent = people.filter((one) => !present.includes(one));
  const swaps = input.args.swap_contacts === true;
  if (swaps)
    for (const { id } of present) {
      const swapped = featureCall(call, 'contacts.exchange', { otherId: id });
      if (!swapped.ok) return wrapResult(swapped);
    }
  const told = [
    ...(present.length === 0
      ? []
      : [
          wrapResult(
            call('nearby.speak', { content: text, recipientIds: present.map(({ id }) => id) }),
            `当面对 ${namesOf(present)} 说${swaps ? '，并互换了联系方式，往后能互发私信' : ''}`,
          ),
        ]),
    ...absent.map((one) => writeTo(input, call, one, swaps)),
  ];
  const [only] = told;
  if (told.length === 1 || told.every((one) => !one.ok)) return only!;
  return aiOk(
    null,
    told.flatMap((one, index) =>
      one.ok
        ? (one.effects ?? [])
        : [
            `${absent[index - (told.length - absent.length)]?.name ?? namesOf(present)} 没有听到：${one.message}${one.next ?? ''}`,
          ],
    ),
  );
}

const namesOf = (people: readonly Person[]): string => people.map(({ name }) => name).join('、');

/** Everybody a list of names means, or why one of them cannot be told who it is. */
export function peopleNamed(
  input: ToolContext,
  names: string,
):
  | { readonly ok: true; readonly people: readonly Person[] }
  | { readonly ok: false; readonly err: AiToolErr } {
  const people: Person[] = [];
  for (const ref of names.split(/[,，、]/u).map((part) => part.trim())) {
    if (ref === '') continue;
    const person = resolveResident(input.state, ref, {
      excludeGone: true,
      elsewhereToo: true,
      manifest: input.manifest,
      preferColocatedFor: input.actorId,
    });
    if (!person.ok) return person;
    if (people.every(({ id }) => id !== person.id))
      people.push({ id: person.id, name: `${person.name}（${person.id}）` });
  }
  return { ok: true, people };
}

function writeTo(input: Words, call: AiNativeCallFn, person: Person, swaps: boolean): AiToolResult {
  const write = () => call('messages.send', { recipientId: person.id, content: input.args.text });
  let sent = write();
  if (refusedFor(sent, 'no-contact') !== undefined) {
    // Whoever stands before a notice takes down the contact it gives.
    const here = input.state.world.agents[input.actorId]?.locationId ?? null;
    const notice = noticesReadableAt(input.state.w2b?.families['placeNotices'] ?? {}, {
      placeId: here ?? '',
      readerPlaceId: here,
      at: input.state.world.clock.now,
    }).find((one) => one.contactId === person.id);
    if (
      notice !== undefined &&
      featureCall(call, 'contacts.exchange', { noticeId: notice.noticeId }).ok
    )
      sent = write();
  }
  // The way to somebody without a contact is to their face: not from out of town.
  const away =
    refusedFor(sent, 'no-contact') !== undefined &&
    isAgentOnOutwork(input.state.world, input.actorId);
  return wrapResult(
    sent,
    `${letterText(input, person)}${swaps ? '；对方不在这里，swap_contacts 没有用上，见了面才能换联系方式' : ''}`,
    away ? '等你回到镇上，再去找对方当面说。' : undefined,
  );
}

/** A letter to another town says when it is there. */
function letterText({ state }: Words, person: Person): string {
  const town = isInTown(state.world, person.id);
  const route =
    town === undefined
      ? undefined
      : civRouteTo(readCivMigration(state.world)!.federation!, town)?.messageLatencyMs;
  return route === undefined
    ? `私信 ${person.name}`
    : `写信给${civTownText(state.world, town!)}的 ${person.name}，${formatTownTime(state.world.clock.now + route, dayLengthOfState(state))} 到`;
}

/** Speaks in a group, new or old, with whoever is named added to it first. */
function talkInGroup(input: Words, call: AiNativeCallFn, people: readonly Person[]): AiToolResult {
  const { text, new_group: title, group_id: old } = input.args;
  const groupId = old ?? freshId('group', input.actorId, input.requestId);
  const already = input.state.groups[groupId]?.members ?? [];
  const added = people.filter(({ id }) => !already.includes(id));
  const there = people.filter(({ id }) => already.includes(id));
  if (title !== undefined || added.length > 0) {
    const members = added.map(({ id }) => id);
    const made = call(title === undefined ? 'groups.add' : 'groups.open', {
      groupId,
      members,
      ...(title === undefined ? {} : { title }),
    });
    if (!made.ok) return wrapResult(made);
  }
  const name = title ?? input.state.groups[groupId]?.title ?? groupId;
  const said = wrapResult(call('groups.say', { groupId, content: text }), `在群「${name}」里说`);
  if (!said.ok) return said;
  if (input.args.leave_group === true) {
    const left = call('groups.leave', { groupId });
    if (!left.ok) return wrapResult(left);
  }
  return aiOk(title === undefined ? null : { groupId }, [
    ...(title === undefined ? [] : [`建群「${title}」（${groupId}）`]),
    ...(added.length === 0 ? [] : [`${namesOf(added)} 进了群`]),
    ...(there.length === 0
      ? []
      : [`${namesOf(there)} 本来就在群里，to_person 没有用上，话是说给全群的`]),
    ...(said.effects ?? []),
    ...(input.args.leave_group === true ? ['你退了群'] : []),
  ]);
}

/** Whether someone is at the same place as the speaker, neither of them on the way. */
export function isHere(input: Pick<ToolContext, 'state' | 'actorId'>, otherId: string): boolean {
  const here = input.state.world.agents[input.actorId]?.locationId;
  return (
    typeof here === 'string' &&
    presentAtPlace(input.state, input.actorId, here) &&
    presentAtPlace(input.state, otherId, here)
  );
}

export function execPostPublic(
  input: ToolInput<'post_public'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { action, text, title, post_id: postId } = input.args;
  switch (action) {
    case 'post':
    case 'reply': {
      // A reply goes on the board its post is on.
      const board =
        postId === undefined
          ? resolveBoardSpace(input.state, input.args.board_id)
          : postAddress(input, postId);
      if (!board.ok) return board.err;
      return wrapResult(
        call('files.create', {
          spaceId: board.spaceId,
          path: filePathSlug('posts', input.actorId, input.requestId),
          title: title ?? text!.slice(0, 30),
          content: text,
          ...(postId === undefined ? {} : { relatedTo: postId }),
        }),
        postId === undefined ? `发帖到 ${board.spaceId}` : `回复帖子 ${postId}`,
      );
    }
    case 'edit':
    case 'delete': {
      const post = postAddress(input, postId!);
      if (!post.ok) return post.err;
      const address = { spaceId: post.spaceId, path: post.path };
      if (action === 'delete')
        return wrapResult(call('files.delete', address), `删除帖子 ${postId}`);
      return wrapResult(
        call('files.update', {
          ...address,
          content: text,
          ...(title === undefined ? {} : { title }),
        }),
        `修改帖子 ${postId}`,
      );
    }
    case 'notice':
      return wrapResult(
        featureCall(call, 'notice.post', { body: text, withContact: true }),
        '在这里张贴告示（附你的联系方式）',
      );
    case 'take_down_notice':
      return wrapResult(
        featureCall(call, 'notice.withdraw', { noticeId: input.args.notice_id }),
        `撤下告示 ${input.args.notice_id}`,
      );
    case 'review':
      return review(input, call);
  }
}

/** What can be reviewed, by the kind of record it is. */
const REVIEWED = ['order', 'employment', 'medical', 'office-act', 'ruling'] as const;

/** The record says itself what it is: an order, a job, a visit, an act or a ruling. */
function review(input: ToolInput<'post_public'>, call: AiNativeCallFn): AiToolResult {
  const sourceId = input.args.record_id!;
  const kind = REVIEWED.find(
    (one) => resolveReviewFact(input.state, { kind: one, sourceId }, input.actorId) !== undefined,
  );
  return wrapResult(
    call('reviews.attach', { kind: kind ?? 'order', sourceId, content: input.args.text }),
    `评价 ${sourceId}`,
  );
}

/** The post an ID means, whole or without the board it is on; an unknown one is not found there. */
function postAddress(
  input: ToolContext,
  postId: string,
):
  | { readonly ok: true; readonly spaceId: string; readonly path: string }
  | { readonly ok: false; readonly err: AiToolErr } {
  const { documents } = input.state.information;
  const post = Object.values(documents).find(({ id, path }) => id === postId || path === postId);
  if (post !== undefined) return { ok: true, spaceId: post.spaceId, path: post.path };
  const board = resolveBoardSpace(input.state, undefined);
  return board.ok ? { ok: true, spaceId: board.spaceId, path: postId } : board;
}
