import {
  latestVersions,
  residentIdentity,
  residentIds,
  type OpenSocietyCommit,
  type OpenSocietyRuntime,
} from '@aivilization/worker';

/**
 * Administrator reads for a running town that never scan the journal from genesis: the health
 * and summary read the projected state in memory, commits are read a bounded page at a time,
 * and one resident's records are read on request. The full report (`residentReport`) reads every
 * commit and is for offline analysis of a stopped or quiet town. Caller must authenticate as
 * administrator before invoking any of these.
 */

/** A refusal of an administrator query, with its HTTP status. */
export class AdminQueryError extends Error {
  constructor(
    readonly status: 400 | 404,
    reason: string,
  ) {
    super(reason);
  }
}
const invalid = (reason = 'invalid-admin-query') => new AdminQueryError(400, reason);

export const ADMIN_COMMITS_DEFAULT_LIMIT = 100;
export const ADMIN_COMMITS_MAX_LIMIT = 500;
export const ADMIN_DOCUMENTS_MAX_LIMIT = 200;
/** Most recent experiences of one resident in `/admin/residents/:id`. */
export const ADMIN_RESIDENT_EXPERIENCES = 50;

function only(query: URLSearchParams, allowed: readonly string[]) {
  for (const key of query.keys())
    if (!allowed.includes(key) || query.getAll(key).length !== 1) throw invalid();
}
function integer(value: string | null, fallback: number, minimum: number, maximum: number) {
  if (value === null) return fallback;
  if (!/^(0|[1-9][0-9]*)$/.test(value)) throw invalid();
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < minimum || n > maximum) throw invalid();
  return n;
}
/** Residents in an opportunity now (their latest turn is running). */
export function activeTurns(runtime: OpenSocietyRuntime) {
  const { residents, turns } = runtime.state;
  return Object.values(residents).filter(
    (r) => r.activeTurnId !== undefined && turns[r.activeTurnId]?.status === 'running',
  ).length;
}

/** Whether the town answers, and where it stands. Constant time. */
export function adminHealth(runtime: OpenSocietyRuntime) {
  const state = runtime.state;
  return {
    ok: true,
    simulationId: runtime.manifest.simulationId,
    simulationTime: state.world.clock.now,
    revision: state.revision,
    commits: runtime.journal.commitCount,
    residents: Object.keys(state.residents).length,
    activeTurns: activeTurns(runtime),
  };
}

/** The town now, from the projected state alone: one entry per resident, and counts. */
export function adminSummary(runtime: OpenSocietyRuntime) {
  const state = runtime.state;
  const information = state.information;
  return {
    schemaVersion: runtime.manifest.schemaVersion,
    simulationId: runtime.manifest.simulationId,
    simulationTime: state.world.clock.now,
    revision: state.revision,
    moneySupply: state.world.moneySupply,
    provenance: runtime.manifest.provenance,
    cityApps: state.cityApps ?? null,
    counts: {
      commits: runtime.journal.commitCount,
      residents: residentIds(state).length,
      activeTurns: activeTurns(runtime),
      spaces: Object.keys(information.spaces).length,
      documents: Object.keys(information.documents).length,
      messages: Object.keys(information.messages).length,
      // Turns residents still refer to; every turn ever is in the journal.
      turnsInState: Object.keys(state.turns).length,
    },
    residents: residentIds(state).map((id) => {
      const identity = residentIdentity(state, runtime.manifest, id)!;
      return {
        id,
        displayName: identity.displayName,
        world: state.world.agents[id],
        runtime: state.residents[id],
        activity: state.world.activityTimeByAgent[id],
        transit: state.world.transitByAgent?.[id],
      };
    }),
  };
}

/** What `/admin/commits` and the full report show of one commit: no payloads. */
export function commitSummary(commit: OpenSocietyCommit) {
  return {
    sequence: commit.sequence,
    at: commit.at,
    actorId: commit.actorId,
    capability: commit.capability,
    ok: commit.result.ok,
    error: commit.result.error,
    worldEvents: commit.worldEvents?.map((event) => ({ id: event.id, type: event.type })),
    informationEvents: commit.informationEvents?.map((event) => event.type),
    sharedRecordsEvents: commit.sharedRecordsEvents?.map((event) => event.type),
    coordinationEvents: commit.coordinationEvents?.map((event) => event.type),
    hash: commit.hash,
  };
}

/**
 * A page of commits: `from` (1-based sequence; default the latest page) and `limit` (default
 * 100, at most 500). Reads only that range of the journal.
 */
export function adminCommits(runtime: OpenSocietyRuntime, query: URLSearchParams) {
  only(query, ['from', 'limit']);
  const total = runtime.journal.commitCount;
  const limit = integer(
    query.get('limit'),
    ADMIN_COMMITS_DEFAULT_LIMIT,
    1,
    ADMIN_COMMITS_MAX_LIMIT,
  );
  const from = integer(query.get('from'), Math.max(1, total - limit + 1), 1, total + 1);
  const commits = runtime.journal.readCommits(from, limit).map(commitSummary);
  const next = from + commits.length;
  return {
    total,
    from,
    limit,
    nextFrom: next <= total ? next : null,
    previousFrom: from > 1 ? Math.max(1, from - limit) : null,
    commits,
  };
}

/** One resident: identity, state, cognition, recent experiences and the turns the state keeps. */
export function adminResident(runtime: OpenSocietyRuntime, id: string) {
  const state = runtime.state;
  const identity = residentIdentity(state, runtime.manifest, id);
  if (identity === undefined || state.residents[id] === undefined)
    throw new AdminQueryError(404, 'unknown-resident');
  const experiences = runtime.experiences(id);
  return {
    simulationTime: state.world.clock.now,
    revision: state.revision,
    ...identity,
    world: state.world.agents[id],
    runtime: state.residents[id],
    activity: state.world.activityTimeByAgent[id],
    transit: state.world.transitByAgent?.[id],
    cognition: Object.fromEntries(
      latestVersions(runtime.history, 'cognition', id).map((entry) => [entry.key, entry]),
    ),
    experiences: {
      total: experiences.length,
      recent: experiences.slice(-ADMIN_RESIDENT_EXPERIENCES),
    },
    turns: Object.values(state.turns).filter((turn) => turn.actorId === id),
  };
}

/** Documents of one space, by creation time and ID: `spaceId`, `offset`, `limit` (≤ 200). */
export function adminDocuments(runtime: OpenSocietyRuntime, query: URLSearchParams) {
  only(query, ['spaceId', 'offset', 'limit']);
  const spaceId = query.get('spaceId');
  if (spaceId === null || spaceId === '') throw invalid();
  const offset = integer(query.get('offset'), 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = integer(query.get('limit'), 50, 1, ADMIN_DOCUMENTS_MAX_LIMIT);
  const documents = Object.values(runtime.state.information.documents)
    .filter((document) => document.spaceId === spaceId && !document.deleted)
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const items = documents.slice(offset, offset + limit);
  return {
    spaceId,
    total: documents.length,
    offset,
    nextOffset: offset + items.length < documents.length ? offset + items.length : null,
    items,
  };
}
