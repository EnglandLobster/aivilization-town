import { OpenSocietyRuntime, residentIds } from '@aivilization/worker';
import type { BrainLayerProvider, MoneyFlowProvider } from './observer/live';
import { loadResidentCredentials } from './credentials';
import { waitForPendingConsolidations } from './memory/consolidationScheduler';
import {
  DEFAULT_PROVIDER_OUTAGE_POLICY,
  MAX_RESIDENT_CONCURRENCY,
  residentDriverFactory,
  runResidentOpportunities,
  type OpportunityEvent,
  type ProviderOutagePolicy,
  type ResidentDriverFactory,
} from './opportunityRunner';
import {
  residentDriverDirectory,
  resolveResidentDriver,
  type ResidentDriverConfig,
} from './residentDriver';
import type { IsolationReason } from './residentFailures';
import { startResidentServer } from './server';

export const RESIDENT_SOCIETY_DAEMON_VERSION = 'resident-society-daemon-v1';
export type ResidentSocietyDaemonOptions = {
  readonly root: string;
  readonly port?: number;
  /** Default: the agent driver from the environment (`model` overrides its model). */
  readonly driver?: ResidentDriverConfig;
  readonly model?: string;
  readonly timeoutMs?: number;
  /** Opportunities in which a resident acts (handed-back turns do not count). */
  readonly maxOpportunities?: number;
  /** Wakes running at once (default 1, at most `MAX_RESIDENT_CONCURRENCY`). */
  readonly concurrency?: number;
  /**
   * Default: a provider failure before any call is handed back and retried, with wall-clock
   * backoff while everyone fails, until the outage limit. `stopOnProviderError` ends the run at
   * the first provider failure instead.
   */
  readonly providerOutage?: Partial<ProviderOutagePolicy>;
  readonly stopOnProviderError?: boolean;
  /** Track C read modules for the mounted `/observer/v1/` routes; absent uses the fallback. */
  readonly observerProviders?: {
    readonly moneyFlowProvider?: MoneyFlowProvider;
    readonly brainLayerProvider?: BrainLayerProvider;
  };
  /** The built `apps/web` assets, supplied by the composition root for `/ui/society`. */
  readonly webAssets?: readonly {
    readonly path: string;
    readonly contentType: string;
    readonly body: string | Uint8Array;
    readonly cacheControl?: string;
  }[];
  readonly createDriver?: ResidentDriverFactory;
  readonly onProgress?: (event: {
    actorId: string;
    turnId: string;
    status: string;
    calls?: number;
    requeued?: true;
    /** The provider refused what the resident sent; their conversation was closed. */
    requestRejected?: true;
    /** With status `isolated`: why the resident's opportunity was finished instead of retried. */
    isolation?: IsolationReason;
  }) => void;
  /** The provider is failing for everyone: the daemon waits `retryInMs`, or gives up. */
  readonly onOutage?: (
    event: Extract<
      OpportunityEvent,
      { kind: 'provider-unavailable' | 'provider-outage' | 'provider-rejected' }
    >,
  ) => void;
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
  const concurrency = options.concurrency ?? 1;
  if (
    !Number.isSafeInteger(concurrency) ||
    concurrency < 1 ||
    concurrency > MAX_RESIDENT_CONCURRENCY
  )
    throw Error('invalid-daemon-concurrency');
  // Resolved before the town opens, so a missing provider setting fails before any opportunity.
  const driverConfig =
    options.createDriver === undefined
      ? (options.driver ?? resolveResidentDriver({ model: options.model }))
      : undefined;
  const createDriver = options.createDriver ?? residentDriverFactory(driverConfig!);
  const driverKind = driverConfig?.kind ?? 'agent';
  const runtime = new OpenSocietyRuntime(options.root);
  const controller = new AbortController();
  let server: Awaited<ReturnType<typeof startResidentServer>>;
  let credentials: ReturnType<typeof loadResidentCredentials>;
  try {
    credentials = loadResidentCredentials(options.root, residentIds(runtime.state));
    // The observer's own read-only token: separate from admin and every resident token. A live
    // daemon persists it once; nothing else uses it.
    credentials.ensureObserver();
    server = await startResidentServer(runtime, credentials, options.port ?? 0, {
      ownsScheduling: true,
      ...(options.observerProviders === undefined
        ? {}
        : { observerProviders: options.observerProviders }),
      ...(options.webAssets === undefined ? {} : { webAssets: options.webAssets }),
    });
  } catch (error) {
    runtime.close();
    throw error;
  }
  let closePromise: Promise<void> | undefined;
  const run = async () => {
    const outcome = await runResidentOpportunities({
      runtime,
      endpoint: server.url,
      token: (actorId) => credentials.issue(actorId),
      directory: (actorId) => residentDriverDirectory(options.root, driverKind, actorId),
      createDriver,
      concurrency,
      ...(options.maxOpportunities === undefined
        ? {}
        : { limit: { acted: options.maxOpportunities } }),
      timeoutMs: timeout,
      failure: options.stopOnProviderError
        ? { kind: 'stop' }
        : {
            kind: 'hand-back',
            outage: { ...DEFAULT_PROVIDER_OUTAGE_POLICY, ...options.providerOutage },
          },
      signal: controller.signal,
      onEvent: (event) => {
        if (event.kind === 'started')
          options.onProgress?.({ actorId: event.actorId, turnId: event.turnId, status: 'running' });
        else if (event.kind === 'finished')
          options.onProgress?.({
            actorId: event.actorId,
            turnId: event.turnId,
            status: event.status,
            calls: event.calls,
            ...(event.requeued ? { requeued: true as const } : {}),
            ...(event.requestRejected === undefined ? {} : { requestRejected: true as const }),
          });
        else if (event.kind === 'resident-isolated')
          options.onProgress?.({
            actorId: event.actorId,
            turnId: event.turnId,
            status: 'isolated',
            isolation: event.reason,
          });
        else if (
          event.kind === 'provider-unavailable' ||
          event.kind === 'provider-outage' ||
          event.kind === 'provider-rejected'
        )
          options.onOutage?.(event);
      },
    });
    return {
      status: outcome.status,
      opportunities: outcome.acted,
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
            await waitForPendingConsolidations();
            runtime.close();
          }
        }
      })();
      return closePromise;
    },
  };
}
