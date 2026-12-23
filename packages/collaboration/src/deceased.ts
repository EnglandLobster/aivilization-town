import type { CollectiveEvent, CollectivesState } from './collectiveModel';
import type { CollaborationEvent, CollaborationState } from './proposals';

/**
 * resident-vitality-v1: from the instant of a death the dead stop counting. These are system facts
 * recorded with the death, never a vote or a consent on the dead resident's behalf.
 */
const sorted = <T extends { id: string }>(table: Readonly<Record<string, T>>) =>
  Object.values(table).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
/** A count can never ask for more people than are left to count; while anyone is left, at least 1. */
const capped = (n: number, people: number) => (people > 0 ? Math.min(n, people) : n);

/**
 * Collectives: the dead leave every active charter and every open decision, their ballots with them.
 * Where the charter's or a decision's quorum or threshold now exceeds the living voters it is
 * lowered to their number (only then: a count the living can still reach is unchanged). The charter
 * version is unchanged, so decisions already passed stay executable; pending charters (which need
 * each named member's own consent) are left to expire.
 */
export function collectivesWithoutDeceased(s: CollectivesState, id: string): CollectiveEvent[] {
  const events: CollectiveEvent[] = [];
  for (const c of sorted(s.charters)) {
    if (c.status !== 'active' || !c.members.includes(id)) continue;
    const voters = c.voters.filter((v) => v !== id);
    const quorum = capped(c.quorum, voters.length);
    events.push({
      type: 'CollectiveCharterChanged',
      charter: {
        ...c,
        revision: c.revision + 1,
        members: c.members.filter((v) => v !== id),
        voters,
        quorum,
        threshold: Math.min(c.threshold, quorum),
      },
    });
  }
  for (const d of sorted(s.decisions)) {
    if (d.status !== 'open' || !d.voters.includes(id)) continue;
    const voters = d.voters.filter((v) => v !== id);
    const quorum = capped(d.quorum, voters.length);
    const votes = { ...d.votes };
    delete votes[id];
    events.push({
      type: 'CollectiveDecisionChanged',
      decision: {
        ...d,
        revision: d.revision + 1,
        voters,
        votes,
        quorum,
        threshold: Math.min(d.threshold, quorum),
      },
    });
  }
  return events;
}

/**
 * Proposals hold no money or goods: an open one the dead wrote, or that waits on their consent,
 * can no longer be agreed by everyone it names and is withdrawn.
 */
export function proposalsWithoutDeceased(
  s: CollaborationState,
  id: string,
  at: number,
): CollaborationEvent[] {
  return sorted(s.proposals)
    .filter((p) => p.status === 'open' && (p.authorId === id || p.participants.includes(id)))
    .map((p) => ({
      type: 'ProposalChanged' as const,
      proposal: { ...p, status: 'withdrawn' as const, revision: p.revision + 1, at },
    }));
}
