/**
 * `model-gateway-v1`: the one pool of model request slots that every caller in a process shares
 * (every resident of a town, every town of a civilization, every seed run in the process). It
 * replaces the FIFO request limiter and adds what a scheduler needs from the model side:
 *
 * - Priority. A waiting request is served by class, then in arrival order: the next step of a wake
 *   already running (`continuation`) before the first request of a wake woken by someone
 *   (`reply`) before the first request of a wake the resident scheduled (`scheduled`). A wake in
 *   progress finishes before new ones start, so fewer wakes are open at once and each one's
 *   conversation stays warm in the provider's prefix cache.
 * - Admission clock. A request tells its admission when it starts and stops waiting for a slot, so
 *   a wake's time budget counts only time it holds a slot or runs tools, never time queued here.
 * - Adaptive concurrency (AIMD). The pool's limit starts at `maxConcurrent`; an overloaded answer
 *   (HTTP 429 or 503, or a latency above `targetLatencyMs`) cuts it to `decreaseFactor` of itself,
 *   at most once per round of requests in flight, and every success adds `1 / limit` back, about
 *   one slot per round, up to `maxConcurrent` again. It never goes below `minConcurrent`.
 * - Tail hedging. Once `minSamples` latencies are known, a request still running after their
 *   `quantile` may be sent a second time on a slot that is free right now (a hedge never queues and
 *   never takes a slot someone waits for); the first good answer wins and the other is aborted. A
 *   completion has no effect until its caller acts on it, so a duplicate is harmless.
 * - Requests per minute: a token bucket refilled continuously, holding at most `burst` tokens.
 *
 * With no limit configured nothing waits, and nothing is hedged unless `hedge` is set.
 */
export const MODEL_GATEWAY_VERSION = 'model-gateway-v1';

export const GATEWAY_PRIORITIES = ['continuation', 'reply', 'scheduled', 'background'] as const;
export type GatewayPriority = (typeof GATEWAY_PRIORITIES)[number];

/** What a request brings to the gateway besides its abort signal. */
export type ModelAdmission = {
  /** Its class, read once when it joins the queue. */
  readonly priority: GatewayPriority;
  /** Told `true` when it starts waiting for a slot and `false` once it has one or gave up. */
  waiting?(waiting: boolean): void;
  /** How much of its time the asker has used, where it is counted. */
  usedMs?(): number;
  /** So much of it was not the asker's to spend: a request that was lost on its way. */
  giveBack?(ms: number): void;
  /**
   * A request sets out to a server that queues and retries by itself: the asker's time does not run
   * out while it is away. Told whether it was answered: a lost one took none of their time.
   */
  setsOut?(): (answered: boolean) => void;
};

export type ModelGatewayConfig = {
  /** Requests started per minute, at most (default: no limit). */
  readonly requestsPerMinute?: number;
  /** Requests started at once from an idle bucket (default 1: evenly spaced). */
  readonly burst?: number;
  /** Requests in flight at once, at most: the pool's ceiling (default: no limit). */
  readonly maxConcurrent?: number;
  /** Adaptive concurrency between `minConcurrent` and `maxConcurrent` (needs `maxConcurrent`). */
  readonly adaptive?: {
    readonly minConcurrent: number;
    /** A success slower than this counts as overload (default: only 429 and 503 do). */
    readonly targetLatencyMs?: number;
    /** Share of the limit kept after an overload (default 0.7). */
    readonly decreaseFactor?: number;
  };
  /** Tail hedging: a second send after the `quantile` of recent latencies (e.g. 0.95). */
  readonly hedge?: { readonly quantile: number; readonly minSamples: number };
};

/** How a request that held a slot ended; absent when it was aborted (no signal either way). */
export type GatewayOutcome = { readonly latencyMs: number; readonly overloaded: boolean };
export type GatewayLease = { release(outcome?: GatewayOutcome): void };

export type GatewaySnapshot = {
  readonly version: typeof MODEL_GATEWAY_VERSION;
  /** Current limit on requests in flight; undefined without `maxConcurrent`. */
  readonly limit: number | undefined;
  readonly inFlight: number;
  readonly queued: Readonly<Record<GatewayPriority, number>>;
  readonly served: number;
  readonly overloads: number;
  readonly hedges: number;
  /** Milliseconds requests waited for a slot, in total. */
  readonly queuedMs: number;
};

export type ModelGateway = {
  readonly config: ModelGatewayConfig;
  /**
   * Waits for a slot and returns its lease; release it once the answer is read. Rejects with the
   * signal's reason if it aborts while waiting; nothing is taken then.
   */
  acquire(admission?: ModelAdmission, signal?: AbortSignal): Promise<GatewayLease>;
  /** A slot free right now with nobody waiting for it, for a hedge; never waits. */
  tryAcquireHedge(): GatewayLease | undefined;
  /** How long a request runs before it may be hedged; undefined while hedging is off or unready. */
  hedgeAfterMs(): number | undefined;
  snapshot(): GatewaySnapshot;
};

const LATENCY_SAMPLES = 256;

const positiveInteger = (value: number | undefined, name: string) => {
  if (value !== undefined && (!Number.isSafeInteger(value) || value < 1))
    throw new Error(`${name} must be a positive integer`);
};

export function createModelGateway(
  config: ModelGatewayConfig,
  clock: {
    readonly now?: () => number;
    /** Wall-clock wait (tests replace it); resolves early when `signal` aborts. */
    readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  } = {},
): ModelGateway {
  positiveInteger(config.requestsPerMinute, 'requestsPerMinute');
  positiveInteger(config.burst, 'burst');
  positiveInteger(config.maxConcurrent, 'maxConcurrent');
  const adaptive = config.adaptive;
  if (adaptive !== undefined) {
    if (config.maxConcurrent === undefined) throw new Error('adaptive needs maxConcurrent');
    positiveInteger(adaptive.minConcurrent, 'minConcurrent');
    if (adaptive.minConcurrent > config.maxConcurrent)
      throw new Error('minConcurrent must not exceed maxConcurrent');
    positiveInteger(adaptive.targetLatencyMs, 'targetLatencyMs');
    const factor = adaptive.decreaseFactor;
    if (factor !== undefined && !(factor > 0 && factor < 1))
      throw new Error('decreaseFactor must be between 0 and 1');
  }
  const hedge = config.hedge;
  if (hedge !== undefined) {
    if (!(hedge.quantile > 0 && hedge.quantile < 1)) throw new Error('hedge quantile in (0, 1)');
    positiveInteger(hedge.minSamples, 'minSamples');
    if (hedge.minSamples > LATENCY_SAMPLES)
      throw new Error(`hedge minSamples at most ${LATENCY_SAMPLES}`);
  }
  const now = clock.now ?? Date.now;
  const sleep = clock.sleep ?? sleepUnlessAborted;
  const rate =
    config.requestsPerMinute === undefined ? undefined : config.requestsPerMinute / 60_000;
  const capacity = config.burst ?? 1;
  let tokens = capacity;
  let refilledAt = now();
  let limit = config.maxConcurrent;
  let inFlight = 0;
  let served = 0;
  let overloads = 0;
  let hedges = 0;
  let queuedMs = 0;
  // Cuts so far: a lease remembers the count it started under, and only the first overload
  // answered under the current count cuts again (one cut per round of requests in flight).
  let cuts = 0;
  const latencies: number[] = [];
  let latencyCursor = 0;

  type Waiter = {
    readonly signal: AbortSignal | undefined;
    readonly since: number;
    taken: boolean;
    readonly resolve: () => void;
  };
  const queues: Record<GatewayPriority, Waiter[]> = {
    continuation: [],
    reply: [],
    scheduled: [],
    background: [],
  };
  const head = (): { readonly waiter: Waiter; readonly queue: Waiter[] } | undefined => {
    for (const priority of GATEWAY_PRIORITIES) {
      const queue = queues[priority];
      if (queue.length > 0) return { waiter: queue[0]!, queue };
    }
    return undefined;
  };
  const waiting = () => GATEWAY_PRIORITIES.some((priority) => queues[priority].length > 0);
  const capacityFree = () => limit === undefined || inFlight < Math.floor(limit);
  let pumping = false;

  const refill = () => {
    if (rate === undefined) return;
    const at = now();
    tokens = Math.min(capacity, tokens + (at - refilledAt) * rate);
    refilledAt = at;
  };
  const lease = (): GatewayLease => {
    const round = cuts;
    inFlight++;
    let released = false;
    return {
      release: (outcome) => {
        if (released) return;
        released = true;
        inFlight--;
        if (outcome !== undefined) feedback(round, outcome);
        void pump();
      },
    };
  };
  const feedback = (round: number, outcome: GatewayOutcome) => {
    served++;
    const overloaded =
      outcome.overloaded ||
      (adaptive?.targetLatencyMs !== undefined && outcome.latencyMs > adaptive.targetLatencyMs);
    if (!outcome.overloaded) {
      latencies[latencyCursor % LATENCY_SAMPLES] = outcome.latencyMs;
      latencyCursor++;
    }
    if (overloaded) overloads++;
    if (adaptive === undefined || limit === undefined) return;
    const ceiling = config.maxConcurrent!;
    if (overloaded) {
      // One cut per round: requests that started before the last cut saw the old limit.
      if (round !== cuts) return;
      limit = Math.max(adaptive.minConcurrent, limit * (adaptive.decreaseFactor ?? 0.7));
      cuts++;
    } else limit = Math.min(ceiling, limit + 1 / limit);
  };
  const pump = async () => {
    if (pumping) return;
    pumping = true;
    try {
      for (let next = head(); next !== undefined; next = head()) {
        const { waiter, queue } = next;
        if (waiter.signal?.aborted) {
          queue.shift();
          waiter.resolve();
          continue;
        }
        if (!capacityFree()) return;
        refill();
        if (rate !== undefined && tokens < 1) {
          await sleep(Math.ceil((1 - tokens) / rate), waiter.signal);
          continue;
        }
        if (rate !== undefined) tokens -= 1;
        queue.shift();
        waiter.taken = true;
        waiter.resolve();
      }
    } finally {
      pumping = false;
    }
  };

  const quantile = (q: number) => {
    const known = latencies.slice(0, Math.min(latencyCursor, LATENCY_SAMPLES));
    known.sort((a, b) => a - b);
    return known[Math.min(known.length - 1, Math.floor(q * known.length))]!;
  };

  return {
    config,
    acquire: async (admission, signal) => {
      signal?.throwIfAborted();
      if (rate === undefined && limit === undefined) return lease();
      const priority = admission?.priority ?? 'scheduled';
      admission?.waiting?.(true);
      const waiter: Waiter = await new Promise<Waiter>((resolve) => {
        const entry: Waiter = {
          signal,
          since: now(),
          taken: false,
          resolve: () => {
            signal?.removeEventListener('abort', onAbort);
            resolve(entry);
          },
        };
        // A waiter that gives up leaves the queue at once, wherever it is.
        const onAbort = () => {
          const queue = queues[priority];
          const index = queue.indexOf(entry);
          if (index >= 0) queue.splice(index, 1);
          entry.resolve();
          void pump();
        };
        queues[priority].push(entry);
        signal?.addEventListener('abort', onAbort, { once: true });
        void pump();
      });
      queuedMs += now() - waiter.since;
      admission?.waiting?.(false);
      // Woken by an abort while waiting: no slot was taken. A slot taken is always returned, so
      // the caller releases it even if the signal aborted meanwhile.
      if (!waiter.taken)
        throw signal?.reason instanceof Error ? signal.reason : new Error('aborted');
      return lease();
    },
    tryAcquireHedge: () => {
      if (hedge === undefined || waiting() || !capacityFree()) return undefined;
      refill();
      if (rate !== undefined) {
        if (tokens < 1) return undefined;
        tokens -= 1;
      }
      hedges++;
      return lease();
    },
    hedgeAfterMs: () =>
      hedge === undefined || latencyCursor < hedge.minSamples
        ? undefined
        : quantile(hedge.quantile),
    snapshot: () => ({
      version: MODEL_GATEWAY_VERSION,
      limit: limit === undefined ? undefined : Math.floor(limit),
      inFlight,
      queued: {
        continuation: queues.continuation.length,
        reply: queues.reply.length,
        scheduled: queues.scheduled.length,
        background: queues.background.length,
      },
      served,
      overloads,
      hedges,
      queuedMs,
    }),
  };
}

function sleepUnlessAborted(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}
