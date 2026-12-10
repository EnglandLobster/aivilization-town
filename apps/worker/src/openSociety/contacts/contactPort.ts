/**
 * The real contact-reachability binding (Track K2, RFC W2b §7 W2b.2).
 *
 * The frozen port takes a channel: `public` is always reachable, `counter` is a public stall
 * reachable by anyone, and `direct` is a message that needs a contact. The binding reads the
 * worker's committed contact family, so the answer is the same one the send gate gives.
 */
import type { ContactReachabilityPort } from '@aivilization/world';
import { directMessageDecision } from './contactsState';

export function contactReachabilityPortOf(
  families: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
): ContactReachabilityPort {
  const contacts = families['contacts'] ?? {};
  return {
    canReach: (request) =>
      directMessageDecision(contacts, {
        senderId: request.senderId,
        recipientId: request.recipientId,
        channel: request.channel,
      }).accepted,
  };
}
