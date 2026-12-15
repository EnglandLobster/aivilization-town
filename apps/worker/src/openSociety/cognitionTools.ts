import {
  decideCognitiveUpdate,
  type CognitiveEntry,
  type CognitiveState,
} from '@aivilization/memory';
import { numberArg, pageItems, stringArg, stringArrayArg, ToolRefusal } from './arguments';
import type { OpenAgentMemoryPolicy } from '@aivilization/agent-runtime';
import type { OpenSocietyState, ResidentExperience } from './types';
import type { ToolExecution } from './informationTools';
import { latestVersions, type HistoryReader } from './residentHistory';
import { lastFinishedTurn } from './residentTurns';
export function executeCognitionTool(
  state: OpenSocietyState,
  history: HistoryReader,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  policyVersion = 'resident-cognition-v1',
  memory?: OpenAgentMemoryPolicy,
): ToolExecution {
  if (name === 'memory.search') {
    const query = stringArg(args, 'query').toLocaleLowerCase();
    const person = stringArg(args, 'personId');
    const after = numberArg(args, 'after', -1);
    const before = numberArg(args, 'before', Number.MAX_SAFE_INTEGER);
    const source = stringArg(args, 'sourceId'),
      location = stringArg(args, 'locationId');
    const words = query.split(/\s+/).filter(Boolean);
    const matches = (entry: ResidentExperience) =>
      entry.at > after &&
      entry.at < before &&
      (!source || entry.sourceIds.includes(source)) &&
      (!location || entry.locationIds?.includes(location)) &&
      (!person || entry.people.includes(person)) &&
      words.every((word) => entry.summary.toLocaleLowerCase().includes(word));
    const item = (entry: ResidentExperience) => ({
      id: entry.id,
      ownerId: entry.ownerId,
      at: entry.at,
      kind: entry.kind,
      sourceIds: entry.sourceIds,
      people: entry.people,
      provenance: entry.provenance,
      ...(entry.occurredAt === undefined ? {} : { occurredAt: entry.occurredAt }),
      ...(entry.locationIds === undefined ? {} : { locationIds: entry.locationIds }),
      summary: entry.summary.slice(0, 700),
      expandedBy: 'memory.read',
    });
    if (memory === undefined) {
      if (args.cursor !== undefined) throw new ToolRefusal('memory-search-cursor-not-enabled');
      const items = [...history.records('experience', actorId)].reverse().filter(matches);
      return { data: pageItems(items.map(item), args), effects: {} };
    }
    // resident-memory-v1: one call reads a fixed window of the archive, newest first.
    if (numberArg(args, 'offset') !== 0) throw new ToolRefusal('memory-search-uses-cursor');
    const limit = Math.min(numberArg(args, 'limit', 10), 30);
    const cursor = args.cursor === undefined ? undefined : numberArg(args, 'cursor');
    const window = history.newest('experience', actorId, cursor, memory.searchScan);
    const found = window.records.filter(({ record }) => matches(record));
    const page = found.slice(0, limit);
    const nextCursor = found.length > limit ? page.at(-1)!.position : window.next;
    return {
      data: {
        items: page.map(({ record }) => item(record)),
        scanned: window.records.length,
        nextCursor,
        complete: nextCursor === null,
        archiveTotal: state.memories[actorId]?.total ?? 0,
        note: `Newest first; one search reads at most ${memory.searchScan} archive lines. When nextCursor is not null, older experiences remain: repeat the search with --cursor nextCursor.`,
      },
      effects: {},
    };
  }
  if (name === 'memory.read') {
    const entry = history.latest('experience', actorId, stringArg(args, 'id'));
    if (entry === undefined) throw new ToolRefusal('not-found');
    return { data: entry, effects: {} };
  }
  // The state keeps active entries; archived ones (and every version) are in the history store.
  const active = state.cognition[actorId] ?? {};
  if (name === 'cognition.list') {
    const kind = stringArg(args, 'kind');
    const key = stringArg(args, 'key');
    const words = stringArg(args, 'query').toLocaleLowerCase().split(/\s+/).filter(Boolean);
    // One page by key is an indexed read; otherwise every page as it is now. The saved handoff of
    // the last finished wake stays readable by its reserved key (`交接` maps to `handoff`) for
    // compatibility; the dossier shows a bounded line of it without demanding a read-back.
    const handoffTurn = key === 'handoff' ? lastFinishedTurn(state, actorId) : undefined;
    const handoffText = handoffTurn?.summary.trim() ? handoffTurn.summary : undefined;
    const pages: readonly CognitiveEntry[] =
      key === 'handoff' && handoffText !== undefined
        ? [
            {
              ownerId: actorId,
              key: 'handoff',
              kind: 'note',
              statement: handoffText,
              confidence: 1,
              evidenceIds: [],
              revision: 1,
              updatedAt: handoffTurn?.startedAt ?? state.world.clock.now,
              active: true,
            },
          ]
        : key
          ? [history.latest('cognition', actorId, key)].filter((entry) => entry !== undefined)
          : latestVersions(history, 'cognition', actorId);
    return {
      data: pageItems(
        pages.filter(
          (entry) =>
            (!kind || entry.kind === kind) &&
            (args.active === undefined || entry.active === args.active) &&
            (!args.personId || entry.people?.includes(stringArg(args, 'personId'))) &&
            words.every((word) => entry.statement.toLocaleLowerCase().includes(word)),
        ),
        args,
      ),
      effects: {},
    };
  }
  if (name !== 'cognition.update') throw new ToolRefusal('unknown-cognition-tool');
  const key = stringArg(args, 'key');
  const v2 = policyVersion === 'resident-cognition-v2';
  // v2 limits active entries and needs only the entry being updated besides them; v1 limits all
  // entries (at most 256 by that same rule), so it gets every one.
  const archived = active[key] ? undefined : history.latest('cognition', actorId, key);
  const cognition: CognitiveState = v2
    ? { ...active, ...(archived ? { [key]: archived } : {}) }
    : Object.fromEntries(latestVersions(history, 'cognition', actorId).map((e) => [e.key, e]));
  // The notebook has one writer, its owner: a write needs only key, kind and statement.
  const current = cognition[key];
  const evidenceIds = stringArrayArg(args, 'evidenceIds');
  // Evidence is any of the resident's experience IDs or their source IDs. Only membership of the
  // cited IDs matters, so look those up, reading every experience only for cited source IDs.
  const visible = new Set(evidenceIds.filter((id) => history.has('experience', actorId, id)));
  const rest = new Set(evidenceIds.filter((id) => !visible.has(id)));
  if (rest.size && evidenceIds.length <= 30)
    for (const entry of history.records('experience', actorId))
      for (const id of entry.sourceIds) if (rest.has(id)) visible.add(id);
  const decision = decideCognitiveUpdate({
    state: cognition,
    policyVersion: v2 ? 'resident-cognition-v2' : 'resident-cognition-v1',
    ownerId: actorId,
    at: state.world.clock.now,
    update: {
      key,
      kind: stringArg(args, 'kind') as CognitiveEntry['kind'],
      statement: stringArg(args, 'statement'),
      confidence: numberArg(args, 'confidence', current?.confidence ?? 0.5),
      evidenceIds,
      expectedRevision: numberArg(args, 'expectedRevision', current?.revision ?? 0),
      active: args.active !== false,
      ...(args.pinned === undefined ? {} : { pinned: args.pinned === true }),
      ...(args.people === undefined ? {} : { people: stringArrayArg(args, 'people') }),
    },
    visibleEvidenceIds: new Set([
      ...visible,
      // An immutable message personally sent is firsthand evidence, even before rereading it.
      // Other members' unread messages remain unavailable; this grants no raw-content access.
      ...evidenceIds.filter((id) => state.communication?.messages[id]?.authorId === actorId),
    ]),
  });
  if (!decision.accepted) throw new ToolRefusal(decision.reason);
  return { data: decision.event.entry, effects: { cognitiveEvents: [decision.event] } };
}
