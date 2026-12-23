const record = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const personKeys = new Set([
  'authorId',
  'publisherId',
  'buyerId',
  'sellerId',
  'residentId',
  'ownerId',
  'providerId',
  'recipientId',
  'hostId',
  'tenantId',
  'targetId',
  'senderId',
  'requesterId',
  'partnerId',
]);
/** Extract only typed adapter metadata. Never parse personal text as authority or references. */
export function experiencePeople(
  state: { residents: Readonly<Record<string, unknown>> },
  value: unknown,
): string[] {
  const people = new Set<string>();
  function visit(v: unknown, depth: number) {
    if (depth > 4) return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item, depth + 1);
      return;
    }
    for (const [key, item] of Object.entries(record(v))) {
      if (personKeys.has(key) && typeof item === 'string' && Object.hasOwn(state.residents, item))
        people.add(item);
      if (['participants', 'payers', 'members', 'paidBy'].includes(key) && Array.isArray(item))
        for (const id of item)
          if (typeof id === 'string' && Object.hasOwn(state.residents, id)) people.add(id);
      if (typeof item === 'object') visit(item, depth + 1);
    }
  }
  visit(value, 0);
  return [...people].sort();
}
