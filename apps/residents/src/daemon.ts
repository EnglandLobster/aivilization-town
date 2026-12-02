import { randomUUID } from 'node:crypto';
import type { OpenAgentDriver } from '@aivilization/agent-runtime';
import {
  OpenSocietyRuntime,
  planResidentRound,
  postRoundAdvanceMs,
  residentIds,
  residentSessionId,
} from '@aivilization/worker';
import { loadResidentCredentials } from './credentials';
import {
  createResidentDriver,
  residentDriverDirectory,
  resolveResidentDriver,
  type ResidentDriverConfig,
} from './residentDriver';
import { startResidentServer } from './server';
import type { TownConnection } from './townConnection';

export const RESIDENT_SOCIETY_DAEMON_VERSION = 'resident-society-daemon-v1';
type DriverFactory = (input: {
  actorId: string;
  connection: TownConnection;
  directory: string;
  sessionId?: string;
}) => OpenAgentDriver;
export type ResidentSocietyDaemonOptions = {
  readonly root: string;
  readonly port?: number;
  /** Default: the agent driver from the environment (`model` overrides its model). */
  readonly driver?: ResidentDriverConfig;
  readonly model?: string;
  readonly timeoutMs?: number;
  readonly maxOpportunities?: number;
  readonly createDriver?: DriverFactory;
  readonly onProgress?: (event: {
    actorId: string;
    turnId: string;
    status: string;
    calls?: number;
  }) => void;
};
/** Adapter orchestration only: one world clock/writer, the original application decides every effect. */
export async function startResidentSocietyDaemon(options: ResidentSocietyDaemonOptions) {
  const timeout = options.timeoutMs ?? 180000;
  if (!Number.isSafeInteger(timeout) || timeout < 1000 || timeout > 600000)
    throw Error('invalid-daemon-timeout');
  if (
    options.maxOpportunities !== undefined &&
    (!Number.isSafeInteger(options.maxOpportunities) || options.maxOpportunities < 1)
  )
    throw Error('invalid-daemon-opportunity-limit');
  // Resolved before the town opens, so a missing provider setting fails before any opportunity.
  const driverConfig =
    options.createDriver === undefined
      ? (options.driver ?? resolveResidentDriver({ model: options.model }))
      : undefined;
  const runtime = new OpenSocietyRuntime(options.root);
  const controller = new AbortController();
  let server: Awaited<ReturnType<typeof startResidentServer>>;
  let credentials: ReturnType<typeof loadResidentCredentials>;
  try {
    credentials = loadResidentCredentials(options.root, residentIds(runtime.state));
    server = await startResidentServer(runtime, credentials, options.port ?? 0, {
      ownsScheduling: true,
    });
  } catch (error) {
    runtime.close();
    throw error;
  }
  let closePromise: Promise<void> | undefined;
  const advance = (delta: number) => {
    const result = runtime.advanceTime(delta, randomUUID());
    if (!result.ok) throw Error(result.error ?? 'daemon-clock-refused');
  };
  const run = async () => {
    let opportunities = 0;
    while (
      !controller.signal.aborted &&
      (options.maxOpportunities === undefined || opportunities < options.maxOpportunities)
    ) {
      const plan = planResidentRound(runtime.state, runtime.manifest.policy, 1);
      if (plan.kind === 'idle') return { status: 'idle' as const, opportunities };
      if (plan.kind === 'advance') {
        advance(plan.deltaMs);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        continue;
      }
      const actorId = plan.actorIds[0]!;
      const sessionId = residentSessionId(runtime.state, actorId);
      const turn = runtime.beginTurn(actorId);
      options.onProgress?.({ actorId, turnId: turn.id, status: 'running' });
      let result: Awaited<ReturnType<OpenAgentDriver['run']>>;
      try {
        const driverInput = {
          actorId,
          // A newcomer who arrived during this run gets their token here, before their first turn.
          connection: { endpoint: server.url, token: credentials.issue(actorId) },
          directory: residentDriverDirectory(options.root, driverConfig?.kind ?? 'agent', actorId),
          ...(sessionId ? { sessionId } : {}),
        };
        const driver =
          options.createDriver?.(driverInput) ?? createResidentDriver(driverConfig!, driverInput);
        result = await driver.run({
          actorId,
          turnId: turn.id,
          context: runtime.context(actorId),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]),
          invoke: (request) => Promise.resolve(runtime.invoke(actorId, request)),
        });
      } catch (error) {
        result = {
          status: 'provider-error',
          summary: error instanceof Error ? error.message : 'driver-failed',
        };
      }
      const finished = runtime.finishTurn(actorId, result);
      opportunities++;
      options.onProgress?.({
        actorId,
        turnId: finished.id,
        status: result.status,
        calls: finished.calls,
      });
      if (controller.signal.aborted) return { status: 'stopped' as const, opportunities };
      if (result.status === 'provider-error')
        return { status: 'provider-error' as const, opportunities };
      const cadence = postRoundAdvanceMs(runtime.manifest.policy);
      if (cadence !== undefined) advance(cadence);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    return {
      status: controller.signal.aborted ? ('stopped' as const) : ('limit-reached' as const),
      opportunities,
    };
  };
  // Give the caller the stop handle before starting a provider or completing a turn.
  const done = Promise.resolve().then(run);
  return {
    version: RESIDENT_SOCIETY_DAEMON_VERSION,
    url: server.url,
    done,
    stop: () => {
      controller.abort('daemon-stopped');
      closePromise ??= (async () => {
        try {
          await done;
        } finally {
          try {
            await server.close();
          } finally {
            runtime.close();
          }
        }
      })();
      return closePromise;
    },
  };
}
