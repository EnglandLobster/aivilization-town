/**
 * `model-gateway-v1`: the one pool of model request slots that every caller in a process shares
 * (every resident of a town, every town of a civilization, every seed run in the process).
 *
 * - `maxConcurrent` requests are out at once, no more. Who answers, how fast and how often is the
 *   server's matter.
 * - Priority. A waiting request is served by class, then in arrival order: the next step of a wake
 *   already running (`continuation`) before the first request of a wake woken by someone
 *   (`reply`) before the first request of a wake the resident scheduled (`scheduled`) before what
 *   nobody waits for (`background`). A wake in progress finishes before new ones start, so fewer
 *   wakes are open at once and each one's conversation stays warm in the provider's prefix cache.
 * - Admission clock. A request tells its admission when it starts and stops waiting for a slot, so
 *   a wake's time budget counts only time it holds a slot or runs tools, never time queued here.
 */
export const GATEWAY_PRIORITIES = ['continuation', 'reply', 'scheduled', 'background'] as const;
export type GatewayPriority = (typeof GATEWAY_PRIORITIES)[number];

/** What a request brings to the gateway besides its abort signal. */
export type ModelAdmission = {
  /** Its class, read once when it joins the queue. */
  readonly priority: GatewayPriority;
  /** Told `true` when it starts waiting for a slot and `false` once it has one or gave up. */
  waiting?(waiting: boolean): void;
  /**
   * A request sets out to a server that queues and retries by itself: the asker's time does not run
   * while it is away. Told when it is back.
   */
  setsOut?(): () => void;
};

export type ModelGatewayConfig = {
  /** Requests in flight at once, at most. */
  readonly maxConcurrent: number;
};
export type GatewayLease = { release(): void };

export type ModelGateway = {
  readonly config: ModelGatewayConfig;
  /**
   * Waits for a slot and returns its lease; release it once the answer is read. Rejects with the
   * signal's reason if it aborts while waiting; nothing is taken then.
   */
  acquire(admission?: ModelAdmission, signal?: AbortSignal): Promise<GatewayLease>;
  /** Requests in flight now, and those waiting by class. */
  snapshot(): {
    readonly inFlight: number;
    readonly queued: Readonly<Record<GatewayPriority, number>>;
  };
};

export function createModelGateway(config: ModelGatewayConfig): ModelGateway {
  const { maxConcurrent } = config;
  if (!Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1)
    throw new Error('maxConcurrent must be a positive integer');
  let inFlight = 0;
  /** Each enters with its slot taken. */
  const queues: Record<GatewayPriority, (() => void)[]> = {
    continuation: [],
    reply: [],
    scheduled: [],
    background: [],
  };
  const letIn = () => {
    while (inFlight < maxConcurrent) {
      const queue = GATEWAY_PRIORITIES.map((one) => queues[one]).find((one) => one.length > 0);
      if (queue === undefined) return;
      inFlight++;
      queue.shift()!();
    }
  };
  const lease = (): GatewayLease => {
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        inFlight--;
        letIn();
      },
    };
  };
  return {
    config,
    acquire: async (admission, signal) => {
      signal?.throwIfAborted();
      const queue = queues[admission?.priority ?? 'scheduled'];
      admission?.waiting?.(true);
      try {
        await new Promise<void>((resolve, reject) => {
          const enter = () => {
            signal?.removeEventListener('abort', leave);
            resolve();
          };
          // A waiter that gives up leaves the queue at once, wherever it is.
          const leave = () => {
            queue.splice(queue.indexOf(enter), 1);
            reject(signal?.reason instanceof Error ? signal.reason : new Error('aborted'));
          };
          queue.push(enter);
          signal?.addEventListener('abort', leave, { once: true });
          letIn();
        });
      } finally {
        admission?.waiting?.(false);
      }
      // A slot taken is always returned, so the caller releases it even if the signal aborted
      // meanwhile.
      return lease();
    },
    snapshot: () => ({
      inFlight,
      queued: {
        continuation: queues.continuation.length,
        reply: queues.reply.length,
        scheduled: queues.scheduled.length,
        background: queues.background.length,
      },
    }),
  };
}
