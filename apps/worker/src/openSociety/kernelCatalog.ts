import { tool, text, integer, choice, strings, page } from './capabilitySchema';
const id = text('Stable resident-chosen ID', 96),
  revision = integer('Exact current revision');
const json = (description: string) => ({ type: 'object' as const, description });
const acl = { visibility: choice(['public', 'private']), readers: strings, editors: strings };
export const KERNEL_TOOLS = [
  tool(
    'rules.list',
    'Discover world assumptions, initial institutions and resident-controlled rules. No social scoring.',
    false,
    { ...page },
    [],
  ),
  tool(
    'rules.read',
    'Read rule ownership, real capability entry points, version sources and limits.',
    false,
    { id },
  ),
  tool(
    'rules.capabilities',
    'List reviewed capability boundaries: which effects are real, which records are claims, and who may authorize them. Details are read on demand.',
    false,
    { category: text('Optional exact capability category', 96), ...page },
    [],
  ),
  tool(
    'rules.capability',
    'Read one capability boundary, rule sources, change authority, personal participation, delegation limits and actual argument schema. This query grants no authority.',
    false,
    { name: text('Exact capability name, for example records.put or world.study', 96) },
  ),
  tool(
    'registers.create',
    'Create a shared record schema. Its entries are resident claims, never authoritative balances or ownership.',
    true,
    {
      id,
      title: text('Original title', 120),
      ...acl,
      fields: json('JSON object mapping field names to string, number or boolean'),
    },
  ),
  tool(
    'registers.configure',
    'Owner changes current read/edit permissions; this does not make anyone join a social group.',
    true,
    { id, expectedRevision: revision, ...acl },
  ),
  tool(
    'registers.nominate',
    'Offer ownership to a resident; they must independently accept this exact revision.',
    true,
    { id, expectedRevision: revision, successorId: id },
  ),
  tool('registers.accept', 'Personally accept a nominated ownership handover.', true, {
    id,
    expectedRevision: revision,
  }),
  tool(
    'registers.list',
    'List visible register metadata, without record contents.',
    false,
    { ...page },
    [],
  ),
  tool('registers.read', 'Read current schema and permissions; use records for contents.', false, {
    id,
  }),
  tool(
    'records.put',
    'Create or replace an entry at its exact revision; 0 creates. Records remain attributed resident claims.',
    true,
    {
      registerId: id,
      key: id,
      expectedRevision: revision,
      values: json('Flat JSON matching every field of the register schema'),
    },
  ),
  tool(
    'records.append',
    'Append an entry with a server-generated stable key; retries do not append twice.',
    true,
    { registerId: id, values: json('Flat JSON matching the register schema') },
  ),
  tool(
    'records.delete',
    'Tombstone a record at its current revision; retain historical originals.',
    true,
    { registerId: id, key: id, expectedRevision: revision },
  ),
  tool(
    'records.list',
    'List entry metadata only; open chosen entries with town records read.',
    false,
    { registerId: id, ...page },
    ['registerId'],
  ),
  tool(
    'records.read',
    'Read a current record as an attributed claim, not a verified world fact.',
    false,
    { registerId: id, key: id },
  ),
  tool(
    'records.history',
    'Read preserved record versions under current register permissions.',
    false,
    { registerId: id, key: id, ...page },
    ['registerId', 'key'],
  ),
];
