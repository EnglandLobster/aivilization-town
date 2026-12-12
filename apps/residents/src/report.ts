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
