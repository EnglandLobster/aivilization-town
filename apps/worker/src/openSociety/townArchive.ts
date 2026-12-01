import type { PublicAction, PublicProposal } from '@aivilization/governance';
import type { WorldEvent } from '@aivilization/world';
import { numberArg, stringArg, ToolRefusal } from './arguments';
import { placeReadEffects } from './publicRegistries';
import type { OpenSocietyCommit, OpenSocietyEffects, OpenSocietyState } from './types';

/**
 * town-archive-v1: the town's own history as an official register. Public facts already committed
 * (elections and their results, office acts, public decisions and their reversals, rulings, arrivals
 * and deaths, enterprises founded and closed, associations listed, places of sale opened) each
 * become one line when their commit is applied: the time, a one-line fact, the people and record
 * IDs involved, and where the full record is read. Code records facts only: no summaries, no
 * ranking, nothing private; every list is newest first. Indexed by kind and by person in pages,
 * so recording a fact copies one page per index and a read is O(page).
 */
export const TOWN_ARCHIVE_POLICY = {
  version: 'town-archive-v1',
  /** Lines and index entries are kept in pages of this size. */
  itemsPerPage: 64,
  /** The most lines one read returns. */
  maxReadItems: 30,
} as const;
export type TownArchivePolicy = typeof TOWN_ARCHIVE_POLICY;
export function assertTownArchivePolicy(p: TownArchivePolicy) {
  if (
    p.version !== TOWN_ARCHIVE_POLICY.version ||
    !Number.isSafeInteger(p.itemsPerPage) ||
    p.itemsPerPage < 1 ||
    !Number.isSafeInteger(p.maxReadItems) ||
    p.maxReadItems < 1
  )
    throw Error('invalid-town-archive-policy');
}
export const HISTORY_KINDS = [
  'election',
  'office-act',
  'decision',
  'reversal',
  'ruling',
  'arrival',
  'death',
  'enterprise-founded',
  'enterprise-closed',
  'organization-listed',
  'shop-opened',
] as const;
export type HistoryKind = (typeof HISTORY_KINDS)[number];
export type HistoryItem = {
  /** `history-N`, in commit order; it never changes. */
  readonly id: string;
  readonly n: number;
  readonly kind: HistoryKind;
  readonly at: number;
  /** Journal revision of the commit that recorded the fact. */
  readonly revision: number;
  /** One line, made of committed facts only. */
  readonly fact: string;
  /** Residents the fact names. */
  readonly people: readonly string[];
  /** The full record: its ID and how to read it, where a command shows it. */
  readonly record: { readonly id: string; readonly readWith?: string };
};
type Paged<T> = { readonly total: number; readonly pages: Readonly<Record<string, readonly T[]>> };
export type TownArchiveState = {
  readonly policy: TownArchivePolicy;
  readonly items: Paged<HistoryItem>;
  readonly byKind: Readonly<Record<string, Paged<number>>>;
  readonly byPerson: Readonly<Record<string, Paged<number>>>;
};
const EMPTY: Paged<never> = { total: 0, pages: {} };
export function emptyTownArchive(policy: TownArchivePolicy): TownArchiveState {
  assertTownArchivePolicy(policy);
  return { policy, items: EMPTY, byKind: {}, byPerson: {} };
}
function append<T>(log: Paged<T>, value: T, size: number): Paged<T> {
  const page = String(Math.floor(log.total / size));
  return {
    total: log.total + 1,
    pages: { ...log.pages, [page]: [...(log.pages[page] ?? []), value] },
  };
}
function entry<T>(log: Paged<T>, i: number, size: number): T | undefined {
  return log.pages[String(Math.floor(i / size))]?.[i % size];
}

type Fact = Omit<HistoryItem, 'id' | 'n' | 'revision' | 'at'>;
const n = (v: number) => String(Number(v.toPrecision(10)));
/** The action of a decision or act in a few words: its kind and the IDs it names. */
function actionWords(a: PublicAction): string {
  switch (a.kind) {
    case 'pay':
      return `pay ${n(a.amount)} from ${a.source.kind === 'budget' ? `budget ${a.source.service}` : 'treasury'} to ${a.recipient.kind}${'id' in a.recipient ? ` ${a.recipient.id}` : ''}`;
    case 'remove-officer':
      return `remove-officer ${a.holderId} from ${a.officeId}`;
    case 'invalidate-decision':
      return `invalidate-decision ${a.proposalId}`;
    case 'rule-case':
      return `rule-case ${a.caseId} (${a.remedy.kind})`;
    default:
      return a.kind;
  }
}
const proposalRead = (id: string) => `town governance read --id ${id}`;
const ACTS = 'town governance offices --section acts';

/** The public facts of one world event, as lines. */
function worldFacts(before: OpenSocietyState, e: WorldEvent): Fact[] {
  const out: Fact[] = [];
  const gov = before.world.publicGovernance?.authority;
  switch (e.type) {
    case 'PublicOfficesSettled':
      for (const x of e.payload.settlement.elections) {
        const winner = x.tally.find((t) => t.candidateId === x.winnerId);
        out.push({
          kind: 'election',
          fact:
            x.winnerId === null
              ? `${x.officeId} election closed with no one seated (${x.validBallots} valid ballots); it closes again at ${x.electionClosesAt}`
              : `${x.officeId} election closed: ${x.winnerId} elected with ${winner?.votes ?? 0} of ${x.validBallots} valid ballots, term until ${x.electionClosesAt}`,
          people: x.tally.map((t) => t.candidateId),
          record: { id: x.officeId, readWith: 'town governance offices' },
        });
      }
      return out;
    case 'ResidentPublicGovernanceCommitted': {
      for (const g of e.payload.events) {
        if (g.type === 'PublicOfficeActed') {
          // A ruling is recorded once, as a ruling, from the court's own fact below.
          if (g.act.action.kind === 'rule-case') continue;
          out.push({
            kind: 'office-act',
            fact: `${g.act.holderId} as ${g.act.officeId} issued ${g.act.id}: ${actionWords(g.act.action)}`,
            people: [g.act.holderId],
            record: { id: g.act.id, readWith: ACTS },
          });
        } else if (g.type === 'PublicBallotClosed') {
          const p: PublicProposal | undefined = gov?.proposals[g.proposalId];
          out.push({
            kind: 'decision',
            fact: `proposal ${g.proposalId}${p ? ` (${actionWords(p.action)})` : ''} ${g.approved ? 'approved' : 'rejected'}: yes ${g.counts.yes}, no ${g.counts.no}, abstain ${g.counts.abstain}`,
            people: p ? [p.authorId] : [],
            record: { id: g.proposalId, readWith: proposalRead(g.proposalId) },
          });
        } else if (g.type === 'PublicDecisionExecuted') {
          const p = gov?.proposals[g.proposalId];
          out.push({
            kind: 'decision',
            fact: `decision ${g.proposalId}${p ? ` (${actionWords(p.action)})` : ''} executed by ${g.actorId}`,
            people: [g.actorId],
            record: { id: g.proposalId, readWith: proposalRead(g.proposalId) },
          });
        } else if (g.type === 'PublicDecisionInvalidated')
          out.push({
            kind: 'reversal',
            fact: `decision ${g.proposalId} invalidated by decision ${g.byProposalId}`,
            people: [],
            record: { id: g.proposalId, readWith: proposalRead(g.proposalId) },
          });
        else if (g.type === 'PublicOfficeActInvalidated') {
          const act = gov?.offices?.acts[g.actId];
          out.push({
            kind: 'reversal',
            fact: `${g.actId}${act ? ` (${actionWords(act.action)} by ${act.holderId} as ${act.officeId})` : ''} invalidated by decision ${g.byProposalId}`,
            people: act ? [act.holderId] : [],
            record: { id: g.actId, readWith: ACTS },
          });
        }
      }
      const ruled = e.payload.courtRuling?.event;
      const c = ruled ? before.world.publicCourts?.cases[ruled.caseId] : undefined;
      if (ruled && c) {
        const r = ruled.ruling;
        const what = r.escrow
          ? `escrow ${n(r.escrow.toClaimant)} to ${c.filerId}, ${n(r.escrow.toRespondent)} to ${c.respondentId}`
          : r.payment
            ? `${r.payment.payerId} to pay ${r.payment.payeeId} ${n(r.payment.ordered)} (paid ${n(r.payment.paid)}, shortfall ${n(r.payment.shortfall)})`
            : 'dismissed';
        out.push({
          kind: 'ruling',
          fact: `${c.id} (${c.filerId} v ${c.respondentId}, ${c.record.kind} ${c.record.id}) ruled by ${r.judgeId} in ${r.actId}: ${what}`,
          people: [r.judgeId, c.filerId, c.respondentId],
          record: { id: c.id, readWith: `town courts read --id ${c.id}` },
        });
      }
      return out;
    }
    case 'ResidentArrived':
      return [
        {
          kind: 'arrival',
          fact: `${e.payload.agentId} arrived and lives at ${e.payload.initialState.residenceLocationId}`,
          people: [e.payload.agentId],
          record: { id: e.payload.agentId },
        },
      ];
    case 'AgentDied':
      return [
        {
          kind: 'death',
          fact: `${e.payload.agentId} died (${e.payload.cause})`,
          people: [e.payload.agentId],
          record: { id: e.payload.agentId },
        },
      ];
    case 'EnterpriseFounded':
      return [
        {
          kind: 'enterprise-founded',
          fact: `${e.payload.ownerAgentId} founded ${e.payload.enterpriseId} (${e.payload.name}, ${e.payload.occupationName})`,
          people: [e.payload.ownerAgentId],
          record: { id: e.payload.enterpriseId, readWith: 'town city observe --view enterprises' },
        },
      ];
    case 'EnterpriseClosed':
      return [
        {
          kind: 'enterprise-closed',
          fact: `${e.payload.enterpriseId} of ${e.payload.ownerAgentId} closed (${e.payload.reason})`,
          people: [e.payload.ownerAgentId],
          record: { id: e.payload.enterpriseId, readWith: 'town city observe --view enterprises' },
        },
      ];
    case 'ResidentCommerceCommitted': {
      // market-street-v1: a seller's first active offer at a place opens a place of sale there.
      const market = before.world.residentCommerce?.market;
      if (!market) return out;
      const offers = before.world.residentCommerce.offers;
      const opened = new Set<string>();
      for (const c of e.payload.events) {
        if (c.type !== 'OfferChanged') continue;
        const o = c.offer;
        if (!o.active || o.placeId === undefined || offers[o.id]?.active) continue;
        const key = `${o.sellerId}|${o.placeId}`;
        const already = (market.sellerOffers[o.sellerId] ?? []).some(
          (id) => offers[id]?.placeId === o.placeId,
        );
        if (already || opened.has(key)) continue;
        opened.add(key);
        out.push({
          kind: 'shop-opened',
          fact: `${o.sellerId} opened a place of sale at ${o.placeId} (offer ${o.id}: ${o.commodity})`,
          people: [o.sellerId],
          record: { id: o.id, readWith: `town offers storefront --seller-id ${o.sellerId}` },
        });
      }
      return out;
    }
    default:
      return out;
  }
}

/**
 * Records the public facts of one commit. `before` is the state the commit applied to and `after`
 * the state it produced. O(events in the commit); nothing here scans the town or the journal.
 */
export function recordArchiveFacts(
  before: OpenSocietyState,
  after: OpenSocietyState,
  commit: Pick<OpenSocietyCommit, 'sequence' | 'at'> & OpenSocietyEffects,
): OpenSocietyState {
  const archive = after.townArchive;
  if (!archive) return after;
  const facts: { fact: Fact; at: number }[] = [];
  for (const e of commit.worldEvents ?? [])
    for (const fact of worldFacts(before, e)) facts.push({ fact, at: e.occurredAt });
  for (const e of commit.collectiveEvents ?? []) {
    if (e.type !== 'CollectiveCharterChanged') continue;
    const c = e.charter,
      was = before.collectives?.charters[c.id];
    if (!(c.status === 'active' && c.listed === true)) continue;
    if (was?.status === 'active' && was.listed === true) continue;
    facts.push({
      at: commit.at,
      fact: {
        kind: 'organization-listed',
        fact: `association ${c.id} (${c.title}) listed in the directory with ${c.members.length} members`,
        people: [...c.members],
        record: { id: c.id, readWith: `town collectives directory --id ${c.id}` },
      },
    });
  }
  if (!facts.length) return after;
  const size = archive.policy.itemsPerPage;
  let { items } = archive;
  const byKind: Record<string, Paged<number>> = { ...archive.byKind };
  const byPerson: Record<string, Paged<number>> = { ...archive.byPerson };
  for (const { fact, at } of facts) {
    const number = items.total + 1;
    const people = [...new Set(fact.people)];
    items = append(
      items,
      { id: `history-${number}`, n: number, at, revision: commit.sequence, ...fact, people },
      size,
    );
    byKind[fact.kind] = append(byKind[fact.kind] ?? EMPTY, number, size);
    for (const id of people) byPerson[id] = append(byPerson[id] ?? EMPTY, number, size);
  }
  return { ...after, townArchive: { ...archive, items, byKind, byPerson } };
}

/**
 * `town history list`: the archive newest first, paged, optionally one kind and/or one person.
 * O(page) for one filter; with both, O(that person's lines). Reading it moves the reader's history
 * signpost count to 0.
 */
export function executeHistoryTool(
  state: OpenSocietyState,
  actorId: string,
  args: Readonly<Record<string, unknown>>,
): { readonly data: unknown; readonly effects: OpenSocietyEffects } {
  const a = state.townArchive;
  if (!a) throw new ToolRefusal('town-archive-not-enabled');
  const size = a.policy.itemsPerPage;
  const offset = Math.max(0, Math.floor(numberArg(args, 'offset')));
  const limit = Math.max(
    1,
    Math.min(Math.floor(numberArg(args, 'limit', 10)), a.policy.maxReadItems),
  );
  const kind = stringArg(args, 'kind');
  const person = stringArg(args, 'residentId');
  if (kind && !(HISTORY_KINDS as readonly string[]).includes(kind))
    throw new ToolRefusal('unknown-history-kind');
  const item = (number: number) => entry(a.items, number - 1, size)!;
  const index: Paged<number> | undefined = person
    ? a.byPerson[person]
    : kind
      ? a.byKind[kind]
      : undefined;
  const numbers = index ?? (person || kind ? EMPTY : undefined);
  const page: HistoryItem[] = [];
  let total: number;
  if (person && kind) {
    // Both filters: walk that person's lines newest first.
    const own = numbers!;
    let matched = 0;
    for (let i = own.total - 1; i >= 0; i--) {
      const line = item(entry(own, i, size)!);
      if (line.kind !== kind) continue;
      if (matched >= offset && page.length < limit) page.push(line);
      matched++;
    }
    total = matched;
  } else {
    total = numbers ? numbers.total : a.items.total;
    for (let i = total - 1 - offset; i >= 0 && page.length < limit; i--)
      page.push(numbers ? item(entry(numbers, i, size)!) : entry(a.items, i, size)!);
  }
  return {
    data: {
      items: page,
      total,
      nextOffset: offset + limit < total ? offset + limit : null,
      kinds: HISTORY_KINDS,
      source: 'committed-public-facts',
      note: 'The town’s public history as committed, newest first: each line is a fact with its time, the people and record IDs involved, and where the full record is read. Not a summary or a ranking; what it means is for you to judge.',
    },
    effects: placeReadEffects(state, actorId, 'history'),
  };
}
