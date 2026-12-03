/**
 * A client-side limit on requests to one provider, shared by every caller of a client: at most
 * `maxConcurrent` requests in flight, and at most `requestsPerMinute` started per minute, spread
 * evenly (a token bucket refilled continuously, holding at most `burst` tokens). A provider that
 * limits a key's rate or concurrency answers 429 past it; many residents waking together would
 * otherwise all start at once and be refused together. Waiters are served in arrival order. With
 * no limit set nothing waits.
 */
export type RequestLimits = {
  /** Requests started per minute, at most (default: no limit). */
  readonly requestsPerMinute?: number;
  /** Requests started at once from an idle bucket (default 1: evenly spaced). */
  readonly burst?: number;
  /** Requests in flight at once, at most (default: no limit). */
  readonly maxConcurrent?: number;
};
export type RequestLimiter = {
  readonly limits: RequestLimits;
  /**
   * Waits for a turn and returns the function that ends it (call it once the answer is read).
   * Rejects with the signal's reason if it aborts while waiting; nothing is taken then.
   */
  acquire(signal?: AbortSignal): Promise<() => void>;
};

const positiveInteger = (value: number | undefined, name: string) => {
  if (value !== undefined && (!Number.isSafeInteger(value) || value < 1))
    throw new Error(`${name} must be a positive integer`);
};

export function createRequestLimiter(
  limits: RequestLimits,
  clock: {
    readonly now?: () => number;
    /** Wall-clock wait (tests replace it); resolves early when `signal` aborts. */
    readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  } = {},
): RequestLimiter {
  positiveInteger(limits.requestsPerMinute, 'requestsPerMinute');
  positiveInteger(limits.burst, 'burst');
  positiveInteger(limits.maxConcurrent, 'maxConcurrent');
  const now = clock.now ?? Date.now;
  const sleep = clock.sleep ?? sleepUnlessAborted;
  const rate =
    limits.requestsPerMinute === undefined ? undefined : limits.requestsPerMinute / 60_000;
  const capacity = limits.burst ?? 1;
  let tokens = capacity;
  let refilledAt = now();
  let inFlight = 0;
  // Waiters in arrival order; the head is the only one that takes a token or a slot.
  type Waiter = {
    readonly signal: AbortSignal | undefined;
    /** Set when the waiter was given its turn (a token and a slot). */
    taken: boolean;
    readonly resolve: () => void;
  };
  const queue: Waiter[] = [];
  let pumping = false;

  const refill = () => {
    if (rate === undefined) return;
    const at = now();
    tokens = Math.min(capacity, tokens + (at - refilledAt) * rate);
    refilledAt = at;
  };
  const release = () => {
    inFlight--;
    void pump();
  };
  const pump = async () => {
    if (pumping) return;
    pumping = true;
    try {
      while (queue.length > 0) {
        const head = queue[0]!;
        if (head.signal?.aborted) {
          queue.shift();
          head.resolve();
          continue;
        }
        if (limits.maxConcurrent !== undefined && inFlight >= limits.maxConcurrent) return;
        refill();
        if (rate !== undefined && tokens < 1) {
          await sleep(Math.ceil((1 - tokens) / rate), head.signal);
          continue;
        }
        if (rate !== undefined) tokens -= 1;
        inFlight++;
        queue.shift();
        head.taken = true;
        head.resolve();
      }
    } finally {
      pumping = false;
    }
  };

  return {
    limits,
    acquire: async (signal) => {
      signal?.throwIfAborted();
      if (rate === undefined && limits.maxConcurrent === undefined) return () => undefined;
      const waiter: Waiter = await new Promise<Waiter>((resolve) => {
        const entry: Waiter = {
          signal,
          taken: false,
          resolve: () => {
            signal?.removeEventListener('abort', onAbort);
            resolve(entry);
          },
        };
        // A waiter that gives up leaves the queue at once, wherever it is.
        const onAbort = () => {
          const index = queue.indexOf(entry);
          if (index >= 0) queue.splice(index, 1);
          entry.resolve();
          void pump();
        };
        queue.push(entry);
        signal?.addEventListener('abort', onAbort, { once: true });
        void pump();
      });
      // Woken by an abort while waiting: no turn was taken. A turn taken is always returned, so
      // its slot is released by the caller even if the signal aborted meanwhile.
      if (!waiter.taken)
        throw signal?.reason instanceof Error ? signal.reason : new Error('aborted');
      let released = false;
      return () => {
        if (released) return;
        released = true;
        release();
      };
    },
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
