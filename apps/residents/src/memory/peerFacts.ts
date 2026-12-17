/**
 * Read-only parser for the `peerFacts` context slice (`peer-fact-ledger-v1`) that a
 * `resident-memory-v2` town may include. It never invents facts or queries the town: the dossier
 * and `memory.recall` read only this wake's frozen context. Objective ledger facts stay beside —
 * never merged into — the resident's own views, guesses and hearsay, and no score or automatic
 * debt settlement is derived here.
 */
import { staleNote } from './provenance';

export const RESIDENT_PEER_FACTS_VERSION = 'peer-fact-ledger-v1' as const;

export type ResidentPeerFact = {
  readonly sourceId: string;
  readonly channel: string;
  readonly occurredAt: number;
  readonly learnedAt: number;
  readonly invalidatedAt?: number;
  readonly summary: string;
};

export type ResidentPeerFactSummary = {
  readonly peerId: string;
  readonly peerName: string;
  readonly relationTags: readonly string[];
  readonly lastInteractionAt: number;
  readonly interactionCount: number;
  readonly facts: readonly ResidentPeerFact[];
};

export type ResidentPeerFacts = {
  readonly version: typeof RESIDENT_PEER_FACTS_VERSION;
  readonly viewerId: string;
  readonly peers: readonly ResidentPeerFactSummary[];
};

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;
const finite = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

function parseFact(raw: unknown): ResidentPeerFact | undefined {
  if (!isObject(raw)) return undefined;
  const sourceId = str(raw.sourceId);
  const channel = str(raw.channel);
  const summary = str(raw.summary);
  const occurredAt = finite(raw.occurredAt);
  const learnedAt = finite(raw.learnedAt);
  if (sourceId === undefined || channel === undefined || summary === undefined) return undefined;
  if (occurredAt === undefined || learnedAt === undefined) return undefined;
  const invalidatedAt = finite(raw.invalidatedAt);
  return {
    sourceId,
    channel,
    occurredAt,
    learnedAt,
    ...(invalidatedAt === undefined ? {} : { invalidatedAt }),
    summary,
  };
}

function parsePeer(raw: unknown): ResidentPeerFactSummary | undefined {
  if (!isObject(raw)) return undefined;
  const peerId = str(raw.peerId);
  const peerName = str(raw.peerName);
  const lastInteractionAt = finite(raw.lastInteractionAt);
  const interactionCount = finite(raw.interactionCount);
  if (peerId === undefined || peerName === undefined) return undefined;
  if (lastInteractionAt === undefined || interactionCount === undefined) return undefined;
  const relationTags = Array.isArray(raw.relationTags)
    ? raw.relationTags.filter((tag): tag is string => typeof tag === 'string' && tag !== '')
    : [];
  const facts: ResidentPeerFact[] = [];
  if (Array.isArray(raw.facts))
    for (const entry of raw.facts) {
      const fact = parseFact(entry);
      if (fact !== undefined) facts.push(fact);
    }
  return { peerId, peerName, relationTags, lastInteractionAt, interactionCount, facts };
}

/** Parse the frozen context's `peerFacts`; absent or malformed slices yield `undefined`. */
export function peerFactsOfContext(
  context: Readonly<Record<string, unknown>>,
): ResidentPeerFacts | undefined {
  const raw = context.peerFacts;
  if (!isObject(raw) || raw.version !== RESIDENT_PEER_FACTS_VERSION) return undefined;
  const viewerId = str(raw.viewerId);
  if (viewerId === undefined || !Array.isArray(raw.peers)) return undefined;
  const peers: ResidentPeerFactSummary[] = [];
  for (const entry of raw.peers) {
    const peer = parsePeer(entry);
    if (peer !== undefined) peers.push(peer);
  }
  return { version: RESIDENT_PEER_FACTS_VERSION, viewerId, peers };
}

/** Find the peer a `person` query names, by id or display name. */
export function peerFactsPeerFor(
  peerFacts: ResidentPeerFacts,
  query: {
    readonly raw?: string | undefined;
    readonly ids?: readonly string[];
    readonly names?: readonly string[];
  },
): ResidentPeerFactSummary | undefined {
  const ids = new Set(query.ids ?? []);
  if (query.raw !== undefined && query.raw !== '') ids.add(query.raw);
  const names = new Set((query.names ?? []).filter((name) => name !== ''));
  if (query.raw !== undefined && query.raw !== '') names.add(query.raw);
  return peerFacts.peers.find((peer) => ids.has(peer.peerId) || names.has(peer.peerName));
}

/** One objective fact as plain text; an ended relation keeps its stale marker. */
export function peerFactText(
  fact: ResidentPeerFact,
  options: { readonly dayLengthMs?: number | undefined } = {},
): string {
  const stale =
    fact.invalidatedAt === undefined
      ? ''
      : staleNote({
          invalidatedAt: fact.invalidatedAt,
          ...(options.dayLengthMs === undefined ? {} : { dayLengthMs: options.dayLengthMs }),
        });
  return stale === '' ? fact.summary : `${fact.summary} ${stale}`;
}
