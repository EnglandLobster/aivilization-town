import { sortEducationScores, type SortedEducationScores } from '@aivilization/society';
import { registerTableIndex } from '@aivilization/sim-core';

import type { WorldAgentState } from './projection';

/**
 * Population-wide read views that policy resolution and wages ask for on every command, derived
 * from the projection instead of recomputed per call. Each view is memoized on the immutable
 * record it is built from (reducers replace a record rather than mutate it), so it costs one pass
 * per record revision, never enters persisted state, and cannot change projection, event or
 * checkpoint bytes. The values are exactly what the full computation returns.
 */

type AgentsRecord = Readonly<Record<string, WorldAgentState>>;

const scoresByAgents = registerTableIndex(new WeakMap<AgentsRecord, readonly number[]>());

/**
 * Every agent's education score in projection order (the order of `Object.values(agents)`): the
 * array policies carry and record, unchanged. The same array is returned for the same record, so
 * it must be treated as read-only.
 */
export function populationEducationScores(agents: AgentsRecord): readonly number[] {
  let scores = scoresByAgents.get(agents);
  if (scores === undefined) {
    scores = Object.values(agents).map((agent) => agent.educationScore);
    scoresByAgents.set(agents, scores);
  }
  return scores;
}

const sortedByScores = new WeakMap<readonly number[], SortedEducationScores>();

/**
 * `scores` sorted once for knowledge-threshold quantiles, memoized on the array itself: the
 * population array of a world revision (above) is one array, so every wage and admission read
 * against that revision shares one sort. Arrays callers build themselves are sorted on first use.
 */
export function sortedPopulationEducationScores(scores: readonly number[]): SortedEducationScores {
  let sorted = sortedByScores.get(scores);
  if (sorted === undefined) {
    sorted = sortEducationScores(scores);
    sortedByScores.set(scores, sorted);
  }
  return sorted;
}
