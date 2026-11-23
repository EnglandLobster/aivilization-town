import {
  decideCognitiveUpdate,
  type CognitiveEntry,
  type CognitiveState,
} from '@aivilization/memory';
import { numberArg, pageItems, stringArg, stringArrayArg, ToolRefusal } from './arguments';
import type { OpenSocietyState } from './types';
import type { ToolExecution } from './informationTools';
import { latestVersions, type HistoryReader } from './residentHistory';
export function executeCognitionTool(
  state: OpenSocietyState,
  history: HistoryReader,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  policyVersion = 'resident-cognition-v1',
): ToolExecution {
  if (name === 'memory.search') {
    const experiences = history.records('experience', actorId);
    const query = stringArg(args, 'query').toLocaleLowerCase();
    const person = stringArg(args, 'personId');
    const after = numberArg(args, 'after', -1);
    const before = numberArg(args, 'before', Number.MAX_SAFE_INTEGER);
    const source = stringArg(args, 'sourceId'),
      location = stringArg(args, 'locationId');
    const words = query.split(/\s+/).filter(Boolean);
    const items = [...experiences]
      .reverse()
      .filter(
        (entry) =>
          entry.at > after &&
          entry.at < before &&
          (!source || entry.sourceIds.includes(source)) &&
          (!location || entry.locationIds?.includes(location)) &&
          (!person || entry.people.includes(person)) &&
          words.every((word) => entry.summary.toLocaleLowerCase().includes(word)),
      );
    return {
      data: pageItems(
        items.map((entry) => ({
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
        })),
        args,
      ),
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
    return {
      data: pageItems(
        latestVersions(history, 'cognition', actorId).filter(
          (entry) =>
            (!kind || entry.kind === kind) &&
            (args.active === undefined || entry.active === args.active) &&
            (!args.personId || entry.people?.includes(stringArg(args, 'personId'))),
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
      confidence: numberArg(args, 'confidence'),
      evidenceIds,
      expectedRevision: numberArg(args, 'expectedRevision'),
      active: args.active === true,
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
