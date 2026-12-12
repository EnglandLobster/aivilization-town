import type { ChatCompletionClient } from './chatCompletions';
import type { ModelGateway } from './modelGateway';

/**
 * Several model servers as one client (`model-endpoints-v1`): each endpoint keeps its own client
 * and its own gateway (its slots, its AIMD), and a conversation stays on one endpoint so the
 * server's prefix cache keeps it. A new conversation goes to the healthy endpoint with the fewest
 * conversations per unit of weight (its slots, by default). An endpoint that answers "queue full"
 * or fails is cooling for a while: the next wake of a conversation placed there moves to another
 * endpoint (its cache is lost, its wake runs); a request in the middle of a wake never moves.
 * Requests without a session ID are spread by load (in flight per slot) and are never sticky.
 */
export const MODEL_ENDPOINTS_VERSION = 'model-endpoints-v1';

export type RoutedEndpoint = {
  readonly client: ChatCompletionClient;
  readonly gateway: ModelGateway;
  /** Share of conversations; default the gateway's ceiling (its slots). */
  readonly weight?: number;
};

export type EndpointRouter = {
  readonly client: ChatCompletionClient;
  /** Mark an endpoint as cooling (its client's backpressure hook calls this). */
  cool(index: number, forMs: number): void;
  /** Conversations placed on each endpoint, for the record. */
  placements(): readonly number[];
};

/** How long an endpoint that failed a completion takes no new wakes. */
const FAILURE_COOLING_MS = 30_000;
/** A full queue cools an endpoint for this many times the delay it stated, at least. */
const BACKPRESSURE_COOLING_FACTOR = 5;

export function createEndpointRouter(
  endpoints: readonly RoutedEndpoint[],
  clock: { readonly now?: () => number } = {},
): EndpointRouter {
  if (endpoints.length === 0) throw new Error('at least one endpoint');
  const now = clock.now ?? Date.now;
  const weights = endpoints.map((endpoint) => {
    const weight = endpoint.weight ?? endpoint.gateway.config.maxConcurrent ?? 1;
    if (!(weight > 0)) throw new Error('endpoint weight must be positive');
    return weight;
  });
  const coolingUntil = endpoints.map(() => 0);
  const placed = endpoints.map(() => 0);
  const placement = new Map<string, number>();
  const healthy = (index: number) => coolingUntil[index]! <= now();
  const candidates = () => {
    const ready = endpoints.map((_, index) => index).filter(healthy);
    return ready.length > 0 ? ready : endpoints.map((_, index) => index);
  };
  const leastBy = (score: (index: number) => number) =>
    candidates().reduce((best, index) => (score(index) < score(best) ? index : best));
  const load = (index: number) => {
    const snapshot = endpoints[index]!.gateway.snapshot();
    return (
      (snapshot.inFlight + Object.values(snapshot.queued).reduce((a, b) => a + b, 0)) /
      weights[index]!
    );
  };
  const place = (sessionId: string, from?: number) => {
    if (from !== undefined) placed[from]!--;
    const index = leastBy((i) => placed[i]! / weights[i]! + load(i) / 1000);
    placed[index]!++;
    placement.set(sessionId, index);
    return index;
  };
  const route = (sessionId: string | undefined, continuing: boolean): number => {
    if (sessionId === undefined) return leastBy(load);
    const current = placement.get(sessionId);
    if (current === undefined) return place(sessionId);
    // A wake in progress stays where its conversation is cached; a new wake leaves a cooling one.
    if (continuing || healthy(current) || candidates().every((i) => i === current)) return current;
    return place(sessionId, current);
  };
  const router: EndpointRouter = {
    cool: (index, forMs) => {
      coolingUntil[index] = Math.max(coolingUntil[index]!, now() + forMs);
    },
    placements: () => [...placed],
    client: {
      url: endpoints[0]!.client.url,
      complete: async (request) => {
        const continuing = request.admission?.priority === 'continuation';
        const index = route(request.sessionId, continuing);
        try {
          return await endpoints[index]!.client.complete(request);
        } catch (error) {
          if (!request.signal?.aborted) router.cool(index, FAILURE_COOLING_MS);
          throw error;
        }
      },
    },
  };
  return router;
}

/** The cooling a full queue's stated delay earns its endpoint. */
export function backpressureCoolingMs(retryAfterMs: number): number {
  return Math.max(1000, retryAfterMs * BACKPRESSURE_COOLING_FACTOR);
}
