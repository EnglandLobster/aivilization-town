import type { OpenAgentMemoryPolicy } from '@aivilization/agent-runtime';
import type { CognitiveEntry } from '@aivilization/memory';
import { residentIdentity } from './residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from './types';

/**
 * `resident-memory-v1`: the resident's own notebook (their active cognition entries) as it reaches
 * a fresh opportunity. Only literal text the resident wrote is selected and cut to fixed lengths;
 * nothing is generated, summarized, scored or ranked. Every part has a fixed count, so the size
 * does not depend on how many pages or experiences a resident has.
 */
const READ_PAGE = 'town cognition list --key KEY';
const LIST_PAGES =
  'town cognition list [--kind self|goal|note|belief] [--person-id ID] [--query WORDS] [--active false]';

/** A page's first line, as the resident wrote it, is its title in the index. */
function indexLine(entry: CognitiveEntry, titleChars: number) {
  return {
    key: entry.key,
    kind: entry.kind,
    title: (entry.statement.trim().split('\n', 1)[0] ?? '').slice(0, titleChars),
    updatedAt: entry.updatedAt,
    revision: entry.revision,
    ...(entry.pinned ? { pinned: true } : {}),
  };
}

/** Who this opportunity involves: unread direct messages, my pending items, people here. */
type InvolvedPeople = {
  readonly unreadSenders: readonly string[];
  readonly pendingCounterparties: readonly string[];
  readonly here: readonly string[];
};
/** Counterparties of the pending items the life inbox shows (`resident-attention-v2`). */
export function pendingCounterparties(
  state: OpenSocietyState,
  actorId: string,
  items: readonly { readonly kind: string; readonly id: string }[],
): string[] {
  return items.flatMap((item) => {
    if (item.kind === 'proposal') {
      const proposal = state.collaboration?.proposals[item.id];
      return proposal ? [proposal.authorId, ...proposal.participants] : [];
    }
    if (item.kind === 'order') {
      const order = state.world.residentCommerce?.orders[item.id];
      return order ? [order.buyerId === actorId ? order.sellerId : order.buyerId] : [];
    }
    if (item.kind === 'payment-request') {
      const request = state.world.residentCommerce?.requests[item.id];
      return request ? [request.requesterId] : [];
    }
    return [];
  });
}

export function residentNotebook(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  policy: OpenAgentMemoryPolicy,
  involved: InvolvedPeople,
) {
  // At most 256 active entries (resident-cognition-v2); archived pages stay in the history store.
  const pages = Object.values(state.cognition[actorId] ?? {})
    .filter((entry) => entry.active)
    .sort(
      (a, b) =>
        Number(b.pinned ?? false) - Number(a.pinned ?? false) ||
        b.updatedAt - a.updatedAt ||
        a.key.localeCompare(b.key, 'en'),
    );
  // Read and write share the page kind. Pages written before kinds were set are ordinary note
  // pages under the exact alias key (`self`, `goal`); keep showing them as those fixed pages.
  const self = pages.find(
    (entry) => entry.kind === 'self' || (entry.kind === 'note' && entry.key === 'self'),
  );
  const goals = pages.filter(
    (entry) => entry.kind === 'goal' || (entry.kind === 'note' && entry.key === 'goal'),
  );
  const shownGoals = goals.slice(0, policy.goals);
  const shown = new Set([...(self ? [self.key] : []), ...shownGoals.map((goal) => goal.key)]);
  const rest = pages.filter((entry) => !shown.has(entry.key));
  const about = new Map<string, CognitiveEntry[]>();
  for (const entry of pages)
    for (const person of new Set(entry.people ?? []))
      if (person !== actorId) {
        const notes = about.get(person);
        if (notes) notes.push(entry);
        else about.set(person, [entry]);
      }
  const reasons = new Map<string, string[]>();
  for (const [reason, ids] of [
    ['unread-message', involved.unreadSenders],
    ['pending', involved.pendingCounterparties],
    ['here', involved.here],
  ] as const)
    for (const id of ids)
      if (about.has(id) && !reasons.get(id)?.includes(reason))
        reasons.set(id, [...(reasons.get(id) ?? []), reason]);
  const people = [...reasons].slice(0, policy.people).map(([id, why]) => {
    const notes = about.get(id)!;
    return {
      id,
      name: residentIdentity(state, manifest, id)?.displayName ?? id,
      ...(state.residents[id]?.deceased ? { died: state.residents[id].deceased } : {}),
      why,
      notes: notes.slice(0, policy.notesPerPerson).map((e) => indexLine(e, policy.titleChars)),
      notesTotal: notes.length,
    };
  });
  return {
    version: policy.version,
    note: 'Your own notebook: pages you wrote with town cognition update. Shown in part; nothing here was written, summarized or ranked for you. A page title is its first line.',
    selfPage: self
      ? {
          key: self.key,
          statement: self.statement.slice(0, policy.selfChars),
          truncated: self.statement.length > policy.selfChars,
          updatedAt: self.updatedAt,
          revision: self.revision,
        }
      : null,
    ...(self
      ? {}
      : {
          selfPageNote:
            'You have not written a self page. Your identity is only the founding record; who you are is yours to write: town cognition update --kind self.',
        }),
    goals: {
      items: shownGoals.map((goal) => ({
        key: goal.key,
        statement: goal.statement.slice(0, policy.goalChars),
        truncated: goal.statement.length > policy.goalChars,
        updatedAt: goal.updatedAt,
        revision: goal.revision,
      })),
      total: goals.length,
    },
    index: {
      items: rest.slice(0, policy.indexLines).map((entry) => indexLine(entry, policy.titleChars)),
      total: rest.length,
      order:
        'pinned first, then most recently updated; the self page and goals above are not repeated',
      readWith: READ_PAGE,
      listWith: LIST_PAGES,
    },
    people: {
      items: people,
      note: 'Your notes about people this opportunity involves (an unread message from them, something pending with them, or here with you); only notes you tagged with --people. Read a whole page with town cognition list --key KEY, or all with --person-id ID.',
    },
    activePages: pages.length,
    archiveWith: 'town memory search / town memory read',
  };
}
