import { personallyControls } from '@aivilization/authority';
import type { CommunicationEvent, CommunicationState } from './communication';

/**
 * resident-vitality-v1: at a death the dead leave every group they are in. A group the dead
 * resident controlled has nobody left who may invite, admit or close it; group control can be held
 * only by a resident or a collective, never by the public, so the group closes (its messages stay
 * readable to its members) and its pending invitations and requests are resolved as closed.
 * Members are free to start another group.
 */
export function groupsWithoutDeceased(
  s: CommunicationState,
  id: string,
  at: number,
): CommunicationEvent[] {
  const byId = <T extends { id: string }>(items: readonly T[]) =>
    [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const events: CommunicationEvent[] = [];
  for (const g of byId(Object.values(s.groups))) {
    if (g.closed) continue;
    const controls = personallyControls(g, id);
    if (!controls && !g.members.includes(id)) continue;
    events.push({
      type: 'GroupChanged',
      group: {
        ...g,
        members: g.members.filter((m) => m !== id),
        revision: g.revision + 1,
        ...(controls ? { closed: true } : {}),
      },
    });
    if (controls)
      for (const i of byId(
        Object.values(s.invitations).filter((v) => v.groupId === g.id && v.status === 'pending'),
      ))
        events.push({
          type: 'GroupInvitationChanged',
          invitation: {
            ...i,
            status: 'rejected',
            ...(g.control
              ? { resolvedBy: 'system', resolvedAt: at, resolution: 'group-closed' as const }
              : {}),
          },
        });
  }
  return events;
}
