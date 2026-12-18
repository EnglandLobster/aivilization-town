import { closeSync, openSync, renameSync, rmSync, writeSync } from 'node:fs';
import {
  latestVersions,
  residentIdentity,
  residentIds,
  socialWakeReport,
  type OpenSocietyRuntime,
} from '@aivilization/worker';
import { commitSummary } from './adminObservation';

/**
 * Administrator projection; never served through a resident credential. Reads every commit and
 * every resident's history from disk: for offline analysis of a stopped or quiet town. A running
 * town is observed with `adminObservation.ts`.
 */
export function residentReport(runtime: OpenSocietyRuntime) {
  const state = runtime.state;
  return {
    schemaVersion: runtime.manifest.schemaVersion,
    simulationId: runtime.manifest.simulationId,
    simulationTime: state.world.clock.now,
    revision: state.revision,
    cityChannels: state.cityChannels ?? null,
    communication: state.communication ?? null,
    collaboration: state.collaboration ?? null,
    commerce: state.world.residentCommerce ?? null,
    sharedRecords: state.sharedRecords ?? null,
    collectives: state.collectives ?? null,
    commonAccounts: state.world.commonAccounts ?? null,
    coordination: state.coordination ?? null,
    provenance: runtime.manifest.provenance,
    moneySupply: state.world.moneySupply,
    // Everyone in town now: the initial residents and any who arrived later.
    residents: residentIds(state)
      .map((id) => residentIdentity(state, runtime.manifest, id)!)
      .map((identity) => ({
        ...identity,
        world: state.world.agents[identity.id],
        runtime: state.residents[identity.id],
        activity: state.world.activityTimeByAgent[identity.id],
        transit: state.world.transitByAgent?.[identity.id],
        // Every entry as it is now, archived ones included (the state keeps active ones).
        cognition: Object.fromEntries(
          latestVersions(runtime.history, 'cognition', identity.id).map((e) => [e.key, e]),
        ),
        experiences: runtime.experiences(identity.id),
      })),
    spaces: Object.values(state.information.spaces),
    documents: Object.values(state.information.documents),
    messages: Object.values(state.information.messages),
    turns: runtime.turnHistory(),
    // resident-harness-v2: wake reasons, conversation lengths, reply wakes and held lines.
    socialWakes: socialWakeReport(
      state,
      runtime.turnHistory(),
      runtime.manifest.policy.interrupts?.replyWake?.pairWindowMs,
    ),
    trace: runtime.journal.commits.map(commitSummary),
  };
}

const JSON_WRITE_CHUNK_CHARS = 1 << 20;

type PreparedJson = unknown;
const prepareJsonValue = (value: unknown, key: string): PreparedJson => {
  if (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as { toJSON?: unknown }).toJSON === 'function'
  )
    return (value as { toJSON: (key: string) => unknown }).toJSON(key);
  return value;
};
const omitJsonValue = (value: PreparedJson): boolean =>
  value === undefined || typeof value === 'function' || typeof value === 'symbol';

/**
 * Write a report as JSON without building one giant string. Long live towns carry every
 * resident's experiences, turns and commit summaries; `JSON.stringify(report)` can exceed V8's
 * maximum string length and also doubles peak memory. Primitives are still serialized by
 * `JSON.stringify` (so escaping is exact); containers are streamed in bounded chunks.
 */
export function writeResidentReportJson(
  path: string,
  report: unknown,
  options: { readonly mode?: number; readonly indent?: number } = {},
): void {
  const indent = options.indent ?? 2;
  const mode = options.mode ?? 0o600;
  const temporary = `${path}.tmp-${process.pid}`;
  const fd = openSync(temporary, 'w', mode);
  let pending: string[] = [];
  let pendingChars = 0;
  let completed = false;
  const flush = () => {
    if (pending.length === 0) return;
    const buffer = Buffer.from(pending.join(''), 'utf8');
    pending = [];
    pendingChars = 0;
    let offset = 0;
    while (offset < buffer.length) offset += writeSync(fd, buffer, offset, buffer.length - offset);
  };
  const emit = (text: string) => {
    if (text.length === 0) return;
    pending.push(text);
    pendingChars += text.length;
    if (pendingChars >= JSON_WRITE_CHUNK_CHARS) flush();
  };
  const pad = (depth: number) => ' '.repeat(depth * indent);
  const writePrepared = (value: PreparedJson, depth: number): void => {
    if (value === null) {
      emit('null');
      return;
    }
    if (typeof value !== 'object') {
      const text = JSON.stringify(value);
      emit(text === undefined ? 'null' : text);
      return;
    }
    if (Array.isArray(value)) {
      if (value.length === 0) {
        emit('[]');
        return;
      }
      emit('[\n');
      for (let index = 0; index < value.length; index++) {
        emit(pad(depth + 1));
        const item = prepareJsonValue(value[index], String(index));
        if (omitJsonValue(item)) emit('null');
        else writePrepared(item, depth + 1);
        emit(index + 1 < value.length ? ',\n' : '\n');
      }
      emit(`${pad(depth)}]`);
      return;
    }
    const object = value as Record<string, unknown>;
    const keys = Object.keys(object);
    let wrote = 0;
    for (const key of keys) {
      const child = prepareJsonValue(object[key], key);
      if (omitJsonValue(child)) continue;
      if (wrote === 0) emit('{\n');
      else emit(',\n');
      emit(`${pad(depth + 1)}${JSON.stringify(key)}: `);
      writePrepared(child, depth + 1);
      wrote++;
    }
    if (wrote === 0) emit('{}');
    else emit(`\n${pad(depth)}}`);
  };
  try {
    const root = prepareJsonValue(report, '');
    if (omitJsonValue(root)) emit('null');
    else writePrepared(root, 0);
    flush();
    completed = true;
  } finally {
    try {
      closeSync(fd);
    } finally {
      if (!completed) {
        try {
          rmSync(temporary, { force: true });
        } catch {
          // ignore cleanup failure; the original error is more useful
        }
      }
    }
  }
  renameSync(temporary, path);
}

/** Acceptance is evaluated from durable effects, never the model's narrative. */
export function verifyResidentChain(runtime: OpenSocietyRuntime) {
  const allTurns = runtime.turnHistory();
  // One read of the journal: `journal.commits` reads and checks every commit on each access.
  const journal = runtime.journal.commits;
  const checks = runtime.manifest.residents.map(({ id }) => {
    const commits = journal.filter((commit) => commit.actorId === id && commit.result.ok);
    const did = (capability: string) => commits.some((commit) => commit.capability === capability);
    const turns = allTurns.filter((turn) => turn.actorId === id);
    const facts = {
      repeatedOpportunity:
        turns.filter((turn) => turn.status !== 'running' && turn.status !== 'provider-error')
          .length >= 2,
      observedWorld: did('world.observe'),
      retrievedMemory: did('memory.search') || did('memory.read'),
      updatedCognition: commits.some((commit) => (commit.cognitiveEvents?.length ?? 0) > 0),
      authoredDocument: Object.values(runtime.state.information.documents).some(
        (document) => document.authorId === id,
      ),
      sentMessage: Object.values(runtime.state.information.messages).some(
        (message) => message.senderId === id && message.recipientId !== id,
      ),
      readMessage: did('messages.read'),
      startedJourney: did('world.move'),
      waited: did('schedule.wait'),
      arrived: journal.some((commit) =>
        commit.worldEvents?.some(
          (event) => event.type === 'AgentLocationChanged' && event.payload.agentId === id,
        ),
      ),
    };
    return {
      actorId: id,
      checks: facts,
      missing: Object.entries(facts)
        .filter(([, passed]) => !passed)
        .map(([name]) => name),
    };
  });
  return {
    mode: 'prompted-integration-verification',
    passed: checks.length >= 2 && checks.every((check) => check.missing.length === 0),
    residents: checks,
  };
}
