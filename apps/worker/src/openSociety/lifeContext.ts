import { canReadGroup, communicationBlocked } from '@aivilization/information';
import { canReadGroupInvitation } from './groupInvitationAccess';
import type { OpenSocietyState } from './types';
import { unreadMentions } from './publicRegistries';
import { newReviewsOfMe } from './marketStreet';
import {
  liveOrdersOf,
  openProposalsOf,
  openRequestsOf,
  pendingInvitations,
} from './contextIndexes';
import { signpostLinesFor } from './cityApps/signpostRegistry';
export function residentLifeInbox(s: OpenSocietyState, actorId: string, limit: number) {
  const items: {
    kind: string;
    id: string;
    at: number;
    readWith: string;
    section?: 'decisions' | 'appointments' | 'messages';
    dueAt?: number;
  }[] = [];
  for (const i of pendingInvitations(s))
    if (canReadGroupInvitation(s, i, actorId))
      items.push({
        kind: 'group-invitation',
        id: i.id,
        at: i.at,
        readWith: 'town groups invitations',
      });
  // public-registries-v1: only a group message that names me is pushed; the rest are a count in
  // the signposts. Without it, every unread message of my groups is listed (historical behavior).
  if (s.publicRegistries)
    for (const m of unreadMentions(s, actorId))
      items.push({
        kind: 'group-mention',
        id: m.id,
        at: m.at,
        readWith: `town groups messages --group-id ${m.groupId}`,
      });
  else
    for (const m of Object.values(s.communication?.messages ?? {}))
      if (
        s.communication &&
        m.authorId !== actorId &&
        !s.communication.readMessageIds?.[actorId]?.includes(m.id) &&
        canReadGroup(s.communication, actorId, m.groupId) &&
        !communicationBlocked(s.communication, actorId, m.authorId)
      )
        items.push({
          kind: 'group-message',
          id: m.id,
          at: m.at,
          readWith: `town groups messages --group-id ${m.groupId}`,
        });
  // market-street-v1: a new review of something I sold is addressed to me (it does not wake me).
  for (const r of newReviewsOfMe(s, actorId, 6))
    items.push({
      kind: 'review-of-your-sale',
      id: r.id,
      at: r.at,
      section: 'messages',
      readWith:
        s.reviews === undefined
          ? `town orders reviews --seller-id ${actorId}`
          : `town reviews list --subject-id ${actorId}`,
    });
  for (const p of openProposalsOf(s, actorId))
    if (p.consents[actorId] !== true)
      items.push({
        kind: 'proposal',
        id: p.id,
        at: p.at,
        dueAt: p.expiresAt,
        readWith: `town proposals read --id ${p.id}`,
      });
  for (const o of liveOrdersOf(s.world, actorId))
    items.push({ kind: 'order', id: o.id, at: o.at, readWith: `town orders read --id ${o.id}` });
  for (const r of openRequestsOf(s.world, actorId))
    if (!r.paidBy.includes(actorId))
      items.push({
        kind: 'payment-request',
        id: r.id,
        at: r.at,
        readWith: `town payments read --id ${r.id}`,
      });
  const sections = ['decisions', 'appointments', 'messages'] as const;
  const queues = sections.map((section) =>
    items
      .map((item) => ({
        ...item,
        section:
          item.section ??
          (item.kind === 'group-message' || item.kind === 'group-mention'
            ? ('messages' as const)
            : ('decisions' as const)),
      }))
      .filter((item) => item.section === section)
      .sort(
        (a, b) =>
          (a.dueAt ?? Number.MAX_SAFE_INTEGER) - (b.dueAt ?? Number.MAX_SAFE_INTEGER) ||
          b.at - a.at ||
          a.kind.localeCompare(b.kind, 'en') ||
          a.id.localeCompare(b.id, 'en'),
      ),
  );
  const selected: typeof items = [];
  // Round-robin reserves room for each nonempty channel without a subjective importance score.
  for (let row = 0; selected.length < Math.min(6, limit) && row < items.length; row++) {
    for (const queue of queues) {
      if (selected.length >= Math.min(6, limit)) break;
      if (queue[row]) selected.push(queue[row]!);
    }
  }
  return {
    version: 'resident-attention-v2',
    items: selected,
    total: items.length,
    // city-apps-v2: the six app signposts merged with this resident's one follow line. Absent in
    // towns that run city-apps-v1, so their wake context stays byte-for-byte unchanged.
    ...(s.cityLedgers === undefined
      ? {}
      : { cityApps: { signposts: signpostLinesFor({ actorId, state: s }) } }),
    sections: sections.map((section, i) => ({
      section,
      total: queues[i]!.length,
      shown: selected.filter((item) => item.section === section).length,
    })),
    note: s.publicRegistries
      ? 'Separate bounded channels for pending decisions, accepted appointments and unread group messages that @-mention you (other group messages are a count in signposts). Deadlines are factual, not obligations. You may ignore or defer; query the relevant CLI for omitted items.'
      : 'Separate bounded channels for pending decisions, accepted appointments and unread group messages. Deadlines are factual, not obligations. You may ignore or defer; query the relevant CLI for omitted items.',
  };
}
