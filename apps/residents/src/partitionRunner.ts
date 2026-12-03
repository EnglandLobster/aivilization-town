import {
  bindPartitionComputeDirectory,
  readPartitionResult,
  writePartitionResult,
  observedPartitionSession,
} from './partitionCheckpoint';
import { join } from 'node:path';
import type { OpenToolResult } from '@aivilization/agent-runtime';
import {
  residentDriverFactory,
  runResidentWake,
  type ResidentDriverFactory,
  type ResidentWakeResult,
} from './opportunityRunner';
import type { ResidentPartitionExecution } from './partitionExecution';
import { townRequest, type TownConnection } from './townConnection';
import { resolveResidentDriver, type ResidentDriverConfig } from './residentDriver';
import type { IsolationReason } from './residentFailures';
/** One remote compute opportunity. Only a short-lived actor token reaches the resident driver. */
export async function runResidentPartitionOpportunity(input: {
  readonly connection: TownConnection;
  readonly directory: string;
  readonly claimId: string;
  /** Default: the agent driver from the environment (`model` overrides its model). */
  readonly driver?: ResidentDriverConfig;
  readonly model?: string;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly createDriver?: ResidentDriverFactory;
  /**
   * Whether a failed wake isolates its resident (finished instead of handed back); see
   * `ResidentFailures`. Not asked for a refusal about access.
   */
  readonly isolate?: (
    actorId: string,
    result: ResidentWakeResult,
    at: number,
  ) => IsolationReason | undefined;
}) {
  input.signal?.throwIfAborted();
  const timeout = input.timeoutMs ?? 180000;
  if (!Number.isSafeInteger(timeout) || timeout < 1000 || timeout > 600000)
    throw Error('invalid-partition-timeout');
  // Resolved before claiming, so a missing provider setting never takes an opportunity.
  const createDriver =
    input.createDriver ??
    residentDriverFactory(input.driver ?? resolveResidentDriver({ model: input.model }));
  const identity = (await townRequest(input.connection, '/partition/identity')) as ReturnType<
    ResidentPartitionExecution['identity']
  >;
  bindPartitionComputeDirectory(input.directory, identity.authorityId, identity.partitionId);
  // Authenticated authority response. No replica projection or resident-supplied actor is trusted here.
  const claim = (await townRequest(input.connection, '/partition/claim', {
    claimId: input.claimId,
    authorityId: identity.authorityId,
  })) as ReturnType<ResidentPartitionExecution['claim']>;
  if (claim.status === 'waiting') return claim;
  bindPartitionComputeDirectory(input.directory, claim.authorityId, claim.partitionId);
  const directory = join(input.directory, claim.actorId);
  const checkpoint = readPartitionResult(directory, claim.actorId, claim.turnId, claim.authorityId);
  const observed = observedPartitionSession(
    directory,
    claim.actorId,
    claim.turnId,
    claim.authorityId,
  );
  const sessionId = observed ?? claim.sessionId;
  const connection = { endpoint: input.connection.endpoint, token: claim.token };
  let result: ResidentWakeResult;
  if (checkpoint) {
    result = checkpoint;
  } else if (claim.turn.status === 'waiting' || claim.turn.status === 'budget-exhausted') {
    result = {
      status: 'completed',
      summary: claim.turn.summary,
      ...(sessionId ? { sessionId } : {}),
    };
  } else {
    const driverInput = {
      actorId: claim.actorId,
      sessionScope: claim.authorityId,
      connection,
      directory,
      ...(sessionId ? { sessionId } : {}),
    };
    result = await runResidentWake({
      // A driver that cannot be created fails this wake like a provider error.
      driver: {
        id: 'partition-wake',
        run: (wake) => createDriver(driverInput).run(wake),
      },
      actorId: claim.actorId,
      turnId: claim.turnId,
      context: claim.context,
      // The wake ends before the grant's lease does.
      timeoutMs: Math.min(timeout, Math.max(1, claim.remainingLeaseMs - 250)),
      ...(input.signal ? { signal: input.signal } : {}),
      invoke: async (request) =>
        (await townRequest(connection, '/invoke', request)) as OpenToolResult,
      recover: () => {
        const observedSession = observedPartitionSession(
          directory,
          claim.actorId,
          claim.turnId,
          claim.authorityId,
        );
        return observedSession ? { sessionId: observedSession } : {};
      },
    });
  }
  writePartitionResult(directory, claim.actorId, claim.turnId, result, claim.authorityId);
  const isolated =
    result.status === 'provider-error' && result.rejected === undefined
      ? input.isolate?.(claim.actorId, result, claim.turn.startedAt)
      : undefined;
  // The authority hands back a provider failure before any call (see finishResidentWake),
  // unless the resident is isolated.
  const finished = (await townRequest(input.connection, '/partition/finish', {
    token: claim.token,
    status: result.status,
    summary: result.summary,
    ...(result.sessionId ? { sessionId: result.sessionId } : {}),
    ...(isolated === undefined ? {} : { handBack: false }),
  })) as ReturnType<ResidentPartitionExecution['finish']>;
  return {
    status: result.status,
    actorId: claim.actorId,
    turnId: claim.turnId,
    finished,
    // The provider refused the request (a wrong key, a missing setting): no retry can succeed.
    ...(result.rejected === undefined ? {} : { rejected: result.rejected }),
    // The provider refused what this resident sent: theirs alone.
    ...(result.requestRejected === undefined ? {} : { requestRejected: result.requestRejected }),
    ...(isolated === undefined ? {} : { isolated }),
  };
}
