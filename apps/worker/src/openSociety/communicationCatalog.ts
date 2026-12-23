import { strings, text, tool } from './capabilitySchema';
const groupId = text('Group ID', 96);
export const COMMUNICATION_TOOLS = [
  tool('groups.open', 'Open a group chat with people you can reach.', true, {
    groupId,
    title: text('Name of the group', 120),
    members: strings,
  }),
  tool('groups.add', 'Add people you can reach to a group you are in.', true, {
    groupId,
    members: strings,
  }),
  tool('groups.leave', 'Leave a group.', true, { groupId }),
  tool('groups.say', 'Say something to everybody in a group you are in.', true, {
    groupId,
    content: text('Original message'),
  }),
];
