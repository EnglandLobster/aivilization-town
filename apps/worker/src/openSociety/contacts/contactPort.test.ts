import { describe, expect, test } from 'vitest';
import { contactReachabilityPortOf } from './contactPort';

const entry = (ownerId: string, contactId: string) => ({
  version: 'contact-book-v1',
  ownerId,
  contactId,
  source: 'family',
  sourceFactId: `f:${ownerId}:${contactId}`,
  addedAt: 0,
});

describe('contact reachability port binding', () => {
  test('direct needs a contact while a counter and a public path never do', () => {
    const port = contactReachabilityPortOf({
      contacts: { entries: { 'r-a/r-b': entry('r-a', 'r-b') } },
    });
    expect(port.canReach({ senderId: 'r-a', recipientId: 'r-b', channel: 'direct' })).toBe(true);
    expect(port.canReach({ senderId: 'r-c', recipientId: 'r-b', channel: 'direct' })).toBe(false);
    expect(port.canReach({ senderId: 'r-c', recipientId: 'shop', channel: 'counter' })).toBe(true);
    expect(port.canReach({ senderId: 'r-c', recipientId: 'r-b', channel: 'public' })).toBe(true);
  });

  test('a missing contact family answers with the off-state flat rules', () => {
    const port = contactReachabilityPortOf({});
    expect(port.canReach({ senderId: 'r-a', recipientId: 'r-b', channel: 'direct' })).toBe(false);
    expect(port.canReach({ senderId: 'r-a', recipientId: 'r-b', channel: 'public' })).toBe(true);
  });
});
