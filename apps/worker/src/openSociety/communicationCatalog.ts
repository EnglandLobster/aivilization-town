import { tool, text, integer, page } from './capabilitySchema';
const groupId = text('Group ID', 96),
  id = text('Record ID', 96),
  expectedRevision = integer('Current group revision');
export const COMMUNICATION_TOOLS = [
  tool('groups.create', 'Create a group with only yourself as initial member.', true, {
    id,
    title: text('Original title', 120),
  }),
  tool('groups.invite', 'Invite a resident; they must independently accept.', true, {
    groupId,
    residentId: text('Resident ID', 96),
  }),
  tool('groups.send', 'Send your original message as a current member.', true, {
    groupId,
    content: text('Original message'),
  }),
];
