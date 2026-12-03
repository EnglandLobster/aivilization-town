import { randomUUID } from 'node:crypto';
import {
  DEFAULT_PROVIDER_OUTAGE_POLICY,
  ProviderOutage,
  sleepUnlessAborted,
  type ProviderOutagePolicy,
} from './opportunityRunner';
import { runResidentPartitionOpportunity } from './partitionRunner';
import { resolveResidentDriver } from './residentDriver';
type OpportunityInput = Parameters<typeof runResidentPartitionOpportunity>[0];
/**
 * Persistent compute loop, never an alternative world scheduler. A provider failure before the
 * resident made any call is handed back by the authority; the worker then follows the same outage
 * policy as the single-process runner (wait with backoff and claim again, give up after the
 * outage limit), or stops at once with `stopOnProviderError`. A request the provider refused
 * ends the loop at once as `provider-rejected`, as it ends the single-process run.
 */
export async function runResidentPartitionWorker(
  input: Omit<OpportunityInput, 'claimId'> & {
    /** Opportunities in which a resident acted (handed-back turns do not count). */
    readonly maxOpportunities?: number;
    readonly pollMs?: number;
    readonly providerOutage?: Partial<ProviderOutagePolicy>;
    readonly stopOnProviderError?: boolean;
    /** Wall-clock wait between outage probes (tests replace it). */
    readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
    readonly onProgress?: (value: {
      status: string;
      opportunities: number;
      completed: number;
      requeued?: true;
      retryInMs?: number;
    }) => void;
  },
) {
  const poll = input.pollMs ?? 1000;
  if (
    !Number.isSafeInteger(poll) ||
    poll < 100 ||
    poll > 60000 ||
    (input.maxOpportunities !== undefined &&
      (!Number.isSafeInteger(input.maxOpportunities) || input.maxOpportunities < 1))
  )
    throw Error('invalid-partition-worker-budget');
  // One driver configuration for the whole loop, resolved before the first claim.
  const driver =
    input.createDriver === undefined
      ? (input.driver ?? resolveResidentDriver({ model: input.model }))
      : undefined;
  const outage = new ProviderOutage({ ...DEFAULT_PROVIDER_OUTAGE_POLICY, ...input.providerOutage });
  const sleep = input.sleep ?? sleepUnlessAborted;
  let opportunities = 0,
    completed = 0,
    claimId = randomUUID();
  while (
    !input.signal?.aborted &&
    (input.maxOpportunities === undefined || opportunities < input.maxOpportunities)
  ) {
    let result: Awaited<ReturnType<typeof runResidentPartitionOpportunity>>;
    try {
      result = await runResidentPartitionOpportunity({
        ...input,
        ...(driver === undefined ? {} : { driver }),
        claimId,
      });
    } catch (error) {
      if (input.signal?.aborted) break;
      throw error;
    }
    if (result.status === 'waiting') {
      await sleep(poll, input.signal);
      continue;
    }
    claimId = randomUUID();
    const requeued = result.finished.requeued === true;
    if (!requeued) opportunities++;
    if (result.status === 'completed') completed++;
    input.onProgress?.({
      status: result.status,
      opportunities,
      completed,
      ...(requeued ? { requeued: true as const } : {}),
    });
    if (input.signal?.aborted) break;
    if (result.status === 'provider-error' && input.stopOnProviderError)
      return { status: 'provider-error' as const, opportunities, completed };
    // A refused request is not an outage: waiting cannot make it succeed.
    if (result.rejected !== undefined)
      return {
        status: 'provider-rejected' as const,
        error: result.rejected,
        opportunities,
        completed,
      };
    if (!requeued) {
      outage.succeeded();
      continue;
    }
    // This worker runs one wake at a time, so its only wake failing is everyone failing.
    outage.failed();
    const next = outage.next();
    if (next.kind === 'give-up')
      return { status: 'provider-outage' as const, opportunities, completed };
    input.onProgress?.({
      status: 'provider-unavailable',
      opportunities,
      completed,
      retryInMs: next.waitMs,
    });
    await sleep(next.waitMs, input.signal);
  }
  return {
    status: input.signal?.aborted ? ('stopped' as const) : ('limit-reached' as const),
    opportunities,
    completed,
  };
}
