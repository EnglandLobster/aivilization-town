/**
 * The committed outbox (W5 Wave 0, RFC W5 D4, §6 S11). Read-only.
 *
 * A town sends an envelope by committing the fact that carries it, in the same commit as the act.
 * The coordinator reads the committed records after its cursor and collects every envelope a W5
 * fact carries (`envelope` or `envelopes`), in journal order. Nothing here writes or decides; a
 * record that is not yet complete is not a fact and is never read.
 */
import type { CivEnvelope } from '@aivilization/sim-core';
import { INTER_TOWN_EVENT_TYPES } from '@aivilization/world';
import type { OpenSocietyCommit } from '../types';

export type OutboxEntry = {
  /** The journal sequence of the commit that sent it. */
  readonly sequence: number;
  readonly envelope: CivEnvelope;
};

const W5_TYPES: ReadonlySet<string> = new Set(INTER_TOWN_EVENT_TYPES);

/** Every envelope committed after `sinceSequence`, in journal then payload order. */
export function outboxOfCommits(
  commits: Iterable<OpenSocietyCommit>,
  sinceSequence: number,
): OutboxEntry[] {
  const out: OutboxEntry[] = [];
  for (const commit of commits) {
    if (commit.sequence <= sinceSequence) continue;
    for (const event of commit.worldEvents ?? []) {
      if (!W5_TYPES.has(event.type)) continue;
      const payload = event.payload as {
        readonly envelope?: CivEnvelope;
        readonly envelopes?: readonly CivEnvelope[];
      };
      if (payload.envelope !== undefined)
        out.push({ sequence: commit.sequence, envelope: payload.envelope });
      for (const envelope of payload.envelopes ?? [])
        out.push({ sequence: commit.sequence, envelope });
    }
  }
  return out;
}
