/**
 * A group chat is a named list of people. What is said in it goes to each of them as a message
 * (`InformationMessage.groupId`), read, answered and waited for like any other.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { validInformationId, type InformationMessage } from './model';

export type ResidentGroup = {
  readonly id: string;
  readonly title: string;
  readonly members: readonly string[];
  readonly revision: number;
  readonly at: number;
};
export type GroupsState = Readonly<Record<string, ResidentGroup>>;
export type GroupEvent = { readonly type: 'GroupChanged'; readonly group: ResidentGroup };
export type GroupCommand =
  | {
      readonly type: 'open';
      readonly id: string;
      readonly title: string;
      readonly members: readonly string[];
    }
  | { readonly type: 'add'; readonly id: string; readonly members: readonly string[] }
  | { readonly type: 'leave'; readonly id: string };

const MAX_TITLE = 120;

export function decideGroup(input: {
  readonly groups: GroupsState;
  readonly actorId: string;
  readonly at: number;
  readonly command: GroupCommand;
}):
  | { readonly accepted: true; readonly event: GroupEvent }
  | { readonly accepted: false; readonly reason: RefusalReason } {
  const { groups, actorId, at, command } = input;
  const no = (reason: RefusalReason) => ({ accepted: false as const, reason });
  const changed = (group: ResidentGroup) => ({
    accepted: true as const,
    event: { type: 'GroupChanged' as const, group },
  });
  const group = groups[command.id];
  if (command.type === 'open') {
    if (!validInformationId(command.id) || group !== undefined)
      return no('invalid-or-existing-group');
    if (command.title.trim() === '' || command.title.length > MAX_TITLE)
      return no(refusal('invalid-title'));
    const members = [...new Set([actorId, ...command.members])];
    if (members.length < 2) return no(refusal('group-needs-others'));
    return changed({ id: command.id, title: command.title, members, revision: 1, at });
  }
  if (group === undefined || !group.members.includes(actorId))
    return no(refusal('group-not-found'));
  const members =
    command.type === 'leave'
      ? group.members.filter((id) => id !== actorId)
      : [...new Set([...group.members, ...command.members])];
  return changed({ ...group, members, revision: group.revision + 1 });
}

export function applyGroupEvent(groups: GroupsState, { group }: GroupEvent): GroupsState {
  if (group.revision !== (groups[group.id]?.revision ?? 0) + 1)
    throw new Error('group-revision-gap');
  return { ...groups, [group.id]: group };
}

/** The dead are in no group. */
export function groupsWithoutDeceased(groups: GroupsState, id: string): readonly GroupEvent[] {
  return Object.values(groups)
    .filter((group) => group.members.includes(id))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((group) => ({
      type: 'GroupChanged',
      group: {
        ...group,
        members: group.members.filter((member) => member !== id),
        revision: group.revision + 1,
      },
    }));
}

/** What was said, each time once: the copies of one saying in a group count as one. */
export function sayings(
  messages: readonly InformationMessage[],
): readonly (Omit<InformationMessage, 'recipientId'> & { readonly heardBy: readonly string[] })[] {
  const said = new Map<string, InformationMessage[]>();
  for (const one of messages) {
    const key =
      one.groupId === undefined
        ? one.id
        : JSON.stringify([one.groupId, one.senderId, one.sentAt, one.content]);
    said.set(key, [...(said.get(key) ?? []), one]);
  }
  return [...said.values()].map((copies) => {
    const { recipientId, ...first } = copies[0]!;
    return { ...first, heardBy: [recipientId, ...copies.slice(1).map((one) => one.recipientId)] };
  });
}
