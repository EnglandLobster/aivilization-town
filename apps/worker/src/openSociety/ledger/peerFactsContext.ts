/**
 * Bounded read-side slice of `PeerFactLedger` for `resident-memory-v2` wakes.
 *
 * Only people who appear in one of this wake's social channels are candidates: people here,
 * face-to-face statements, unread/recent private messages, pending counterparties and open
 * agreements/appointments, household members, follows, contacts, encounter recall, recent gifts
 * or banquets, and employment. Each candidate gets at most a handful of objective facts from
 * the viewer's own ledger; the total number of peers is fixed. The slice is deterministic,
 * read-only and, in an old town without `resident-memory-v2`, never built.
 */
import type { ContactEntry } from '@aivilization/information';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { pendingCounterparties } from '../residentMemory';
import {
  buildPeerFactLedger,
  PEER_FACT_LEDGER_VERSION,
  type PeerFactChannel,
  type PeerFactSummary,
} from './peerFactLedger';
import { ledgerMoneyViewsFor } from './ledger';

export const PEER_FACTS_CONTEXT_MAX_PEERS = 7;
export const PEER_FACTS_CONTEXT_FACTS_PER_PEER = 4;
/** The most private messages scanned for recent counterparties; output is bounded regardless. */
const RECENT_MESSAGE_WINDOW = 12;

export type PeerFactsContext = {
  readonly version: typeof PEER_FACT_LEDGER_VERSION;
  readonly viewerId: string;
  readonly peers: readonly PeerFactSummary[];
};

export type PeerFactsContextInput = {
  readonly wakeCause?: string | undefined;
  readonly here?: readonly string[];
  readonly unreadSenders?: readonly string[];
  readonly pendingCounterparties?: readonly string[];
  readonly lifeInboxItems?: readonly { readonly kind: string; readonly id: string }[];
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function ownerOfEnterprise(state: OpenSocietyState, partyId: string): string | undefined {
  const key = partyId.startsWith('enterprise:') ? partyId.slice('enterprise:'.length) : partyId;
  const firm = state.world.enterprises[key];
  return firm === undefined ? undefined : String(firm.ownerAgentId);
}

function isResidentish(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  id: string,
): boolean {
  return (
    state.residents[id] !== undefined ||
    state.world.agents[id] !== undefined ||
    manifest.residents.some((resident) => resident.id === id) ||
    state.arrivedResidents?.[id] !== undefined
  );
}

function viewerParty(state: OpenSocietyState, actorId: string, partyId: string): boolean {
  if (partyId === actorId) return true;
  return ownerOfEnterprise(state, partyId) === actorId;
}

function residentPeerOf(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  partyId: string,
): string | undefined {
  if (partyId === actorId || partyId === 'public' || partyId.startsWith('public:'))
    return undefined;
  const owner = ownerOfEnterprise(state, partyId);
  if (owner !== undefined) return owner === actorId ? undefined : owner;
  return isResidentish(state, manifest, partyId) ? partyId : undefined;
}

type CandidateMap = Map<string, number>;

function makeCandidateAdder(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  candidates: CandidateMap,
) {
  return (rawId: unknown, priority: number): void => {
    if (typeof rawId !== 'string' || rawId === '') return;
    const peerId = residentPeerOf(state, manifest, actorId, rawId);
    if (peerId === undefined || peerId === actorId) return;
    if (!isResidentish(state, manifest, peerId)) return;
    if (!candidates.has(peerId)) candidates.set(peerId, priority);
  };
}

/**
 * Deterministic candidates in priority order. Every channel named by the memory-v2 wiring is
 * represented; a candidate's first appearance fixes its priority.
 */
function collectCandidates(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  input: PeerFactsContextInput,
): CandidateMap {
  const candidates: CandidateMap = new Map();
  const add = makeCandidateAdder(state, manifest, actorId, candidates);

  add(input.wakeCause, 5);
  for (const id of input.here ?? []) add(id, 10);
  for (const id of input.unreadSenders ?? []) add(id, 20);
  for (const id of input.pendingCounterparties ?? []) add(id, 25);
  if (input.lifeInboxItems !== undefined)
    for (const id of pendingCounterparties(state, actorId, input.lifeInboxItems)) add(id, 25);

  // Face-to-face statements: both sides and a bystander's seen/heard speaker.
  for (const statement of Object.values(state.inPerson?.statements ?? {})) {
    const isSpeaker = statement.speakerId === actorId;
    const isRecipient = statement.recipientIds.includes(actorId);
    const isOverhearer =
      !isSpeaker && !isRecipient && (statement.overheardBy ?? []).includes(actorId);
    if (isSpeaker) for (const id of statement.recipientIds) add(id, 30);
    else if (isRecipient || isOverhearer) add(statement.speakerId, 30);
  }

  // Recent private messages involving the viewer (unread senders were already added above).
  const recentMessages = Object.values(state.information?.messages ?? {})
    .filter((message) => message.senderId === actorId || message.recipientId === actorId)
    .sort((a, b) => b.sentAt - a.sentAt || b.id.localeCompare(a.id, 'en'))
    .slice(0, RECENT_MESSAGE_WINDOW);
  for (const message of recentMessages)
    add(message.senderId === actorId ? message.recipientId : message.senderId, 35);

  // Appointments the viewer organizes or is invited to.
  for (const appointment of Object.values(state.appointments?.items ?? {})) {
    if (appointment.organizerId === actorId) {
      for (const id of appointment.inviteeIds) add(id, 40);
    } else if (appointment.inviteeIds.includes(actorId)) {
      add(appointment.organizerId, 40);
      for (const id of appointment.inviteeIds) add(id, 40);
    }
  }

  const agreements = state.agreements;
  if (agreements !== undefined) {
    for (const agreement of Object.values(agreements.agreements)) {
      if (viewerParty(state, actorId, agreement.proposerId)) add(agreement.counterpartyId, 50);
      else if (viewerParty(state, actorId, agreement.counterpartyId)) add(agreement.proposerId, 50);
    }
    for (const obligation of Object.values(agreements.obligations)) {
      if (viewerParty(state, actorId, obligation.creditorId)) add(obligation.debtorId, 50);
      else if (viewerParty(state, actorId, obligation.debtorId)) add(obligation.creditorId, 50);
    }
    for (const c of Object.values(agreements.cases)) {
      const isFiler = viewerParty(state, actorId, c.filerId);
      const isRespondent = viewerParty(state, actorId, c.respondentId);
      const isJudge =
        c.judgeId !== undefined &&
        viewerParty(state, actorId, c.judgeId) &&
        !isFiler &&
        !isRespondent;
      if (isFiler && !isRespondent) add(c.respondentId, 50);
      else if (isRespondent && !isFiler) add(c.filerId, 50);
      else if (isJudge) {
        add(c.filerId, 50);
        add(c.respondentId, 50);
      }
    }
  }

  const households = state.households;
  if (households !== undefined) {
    for (const partnership of Object.values(households.partnerships))
      if (partnership.memberIds.includes(actorId))
        for (const id of partnership.memberIds) add(id, 60);
    for (const kin of Object.values(households.kin))
      if (kin.memberIds.includes(actorId)) for (const id of kin.memberIds) add(id, 60);
    for (const agreement of Object.values(households.agreements))
      if (agreement.memberIds.includes(actorId)) for (const id of agreement.memberIds) add(id, 60);
    for (const proposal of Object.values(households.proposals)) {
      if (proposal.proposerId === actorId) add(proposal.counterpartId, 60);
      else if (proposal.counterpartId === actorId) add(proposal.proposerId, 60);
    }
  }

  // Activity invitations, public banquets of others, and recent gift transfers.
  const activity = state.activity;
  if (activity !== undefined) {
    for (const invitation of Object.values(activity.invitations)) {
      if (invitation.hostId === actorId) add(invitation.guestId, 70);
      else if (invitation.guestId === actorId) add(invitation.hostId, 70);
    }
    for (const item of Object.values(activity.activities)) {
      if (item.visibility !== 'public' || item.hostId === actorId) continue;
      add(item.hostId, 70);
    }
  }
  for (const view of ledgerMoneyViewsFor(state, actorId, { purpose: 'gift' })) {
    if (view.counterparty.kind === 'resident') add(view.counterparty.id, 75);
    else if (view.counterparty.kind === 'enterprise') add(view.counterparty.id, 75);
  }

  const contactEntries = state.w2b?.families['contacts']?.['entries'];
  if (isRecord(contactEntries))
    for (const entry of Object.values(contactEntries) as ContactEntry[])
      if (isRecord(entry) && entry.ownerId === actorId) add(entry.contactId, 80);

  const follow = state.followEdges;
  if (follow !== undefined) {
    for (const [subjectId, followers] of Object.entries(follow.followers)) {
      if (subjectId === actorId) for (const id of followers) add(id, 90);
      else if (followers.includes(actorId)) add(subjectId, 90);
    }
  }

  const sightings = state.w2b?.families['encounters']?.['sightings'];
  if (isRecord(sightings)) {
    const own = sightings[actorId];
    if (isRecord(own)) for (const otherId of Object.keys(own)) add(otherId, 100);
  }

  // Employment, including firms that closed or contracts that ended (their facts carry
  // `invalidatedAt` and appear with an explicit 已离职 status).
  for (const agreement of Object.values(agreements?.agreements ?? {})) {
    for (const leg of agreement.legs) {
      if (leg.kind !== 'employ') continue;
      if (leg.from === actorId) add(leg.to, 110);
      else if (leg.to === actorId) add(leg.from, 110);
    }
  }
  for (const firm of Object.values(state.world.enterprises)) {
    const ownerId = String(firm.ownerAgentId);
    const employeeIds = firm.employeeAgentIds.map(String);
    if (ownerId === actorId) {
      for (const id of employeeIds) add(id, 110);
    } else if (employeeIds.includes(actorId)) {
      add(ownerId, 110);
      for (const id of employeeIds) add(id, 110);
    }
  }

  return candidates;
}

/**
 * Build the bounded peer-fact slice for one wake. Returns `undefined` when no candidate has any
 * objective fact in the viewer's ledger, so callers can omit the context key cleanly.
 */
export function buildPeerFactsContext(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  input: PeerFactsContextInput = {},
): PeerFactsContext | undefined {
  const candidates = collectCandidates(state, manifest, actorId, input);
  if (candidates.size === 0) return undefined;
  const ledger = buildPeerFactLedger(state, manifest, actorId, {
    peerIds: [...candidates.keys()],
    limitPerPeer: PEER_FACTS_CONTEXT_FACTS_PER_PEER,
  });
  const peers = [...ledger.peers]
    .sort((a, b) => {
      const priority = (candidates.get(a.peerId) ?? 999) - (candidates.get(b.peerId) ?? 999);
      if (priority !== 0) return priority;
      if (a.lastInteractionAt !== b.lastInteractionAt)
        return b.lastInteractionAt - a.lastInteractionAt;
      return a.peerId.localeCompare(b.peerId, 'en');
    })
    .slice(0, PEER_FACTS_CONTEXT_MAX_PEERS);
  if (peers.length === 0) return undefined;
  return { version: PEER_FACT_LEDGER_VERSION, viewerId: actorId, peers };
}

export type { PeerFactChannel };
