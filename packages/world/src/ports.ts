/**
 * The two W1 domain ports (W1.2), with in-memory test doubles.
 *
 * A port isolates one changing axis: `LienPort` lets credit ask an asset's owning context whether a
 * pledged asset may move, and `ProcessSessionPort` lets dining (Track B) reserve process capacity
 * without importing Track A's session aggregate. No I/O, no clock, no randomness: the doubles are
 * plain deterministic state, safe in the pure layer.
 *
 * The production implementation is supplied by the owning context when its track lands; nothing in
 * this file decides money, quantities or legality beyond the port's own contract.
 */

/** The result of asking whether an asset may leave its owner's control. */
export type LienDecision =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly reason: 'pledged' | 'below-pledge-value';
      readonly pledgeId: string;
    };

/** One active lien, as the asset's context sees it. */
export type ActiveLien = {
  readonly pledgeId: string;
  readonly assetId: string;
  readonly debtorId: string;
  readonly lenderId: string;
  readonly value: number;
};

/**
 * Asked by the asset's own context before a transfer or a consumption that could take an asset
 * below its pledged value. The context owns the asset rule; credit owns the registration.
 */
export interface LienPort {
  activeLien(assetId: string): ActiveLien | undefined;
  /** `remainingValue` is the value the asset would keep after the move; absent means a full move. */
  mayMove(assetId: string, remainingValue?: number): LienDecision;
}

/**
 * The lien question an asset's owning context asks when it only knows quantities. The register
 * holds a money value; the owning context holds a quantity (units, durability). The only
 * verifiable valuation of the part the asset keeps is the registered value in proportion to the
 * quantity it keeps, so the port is asked with money, never with a raw quantity. A move that keeps
 * the whole quantity is always allowed; any other move of a pledged asset keeps less than the
 * pledged value and is refused, a full move included.
 */
export function lienAllowsQuantityMove(
  lien: Pick<LienPort, 'activeLien' | 'mayMove'>,
  assetId: string,
  remainingQuantity: number,
  wholeQuantity: number,
): boolean {
  const active = lien.activeLien(assetId);
  if (active === undefined) return lien.mayMove(assetId, Number.POSITIVE_INFINITY).allowed;
  if (
    !Number.isFinite(remainingQuantity) ||
    !Number.isFinite(wholeQuantity) ||
    wholeQuantity <= 0 ||
    remainingQuantity <= 0
  )
    return lien.mayMove(assetId).allowed;
  const kept = Math.min(1, remainingQuantity / wholeQuantity);
  return lien.mayMove(assetId, active.value * kept).allowed;
}

/** A process session's capacity request: site slot, worker and optional tools. */
export type ProcessSessionRequest = {
  readonly sessionId: string;
  readonly processId: string;
  readonly stationId: string;
  readonly actorId: string;
  readonly slot: number;
  readonly from: number;
  readonly to: number;
  readonly toolBatchIds?: readonly string[];
};

export type ProcessSessionDecision =
  | { readonly accepted: true }
  | {
      readonly accepted: false;
      readonly reason: 'station-slot-taken' | 'actor-busy' | 'tool-busy';
    };

/**
 * Asked by a process (and by dining, which is a process with a customer present) before a session
 * occupies a site slot, a person and a tool. The owning context supplies the real implementation.
 */
export interface ProcessSessionPort {
  request(request: ProcessSessionRequest): ProcessSessionDecision;
  release(sessionId: string): void;
  activeSessions(): readonly ProcessSessionRequest[];
}

/** A deterministic in-memory lien register, for tests and for a context without a real asset store. */
export function createInMemoryLienPort(initial: readonly ActiveLien[] = []): LienPort & {
  register(lien: ActiveLien): void;
  release(assetId: string): void;
} {
  const liens = new Map(initial.map((lien) => [lien.assetId, lien]));
  return {
    activeLien: (assetId) => liens.get(assetId),
    mayMove: (assetId, remainingValue) => {
      const lien = liens.get(assetId);
      if (lien === undefined) return { allowed: true };
      if (remainingValue === undefined)
        return { allowed: false, reason: 'pledged', pledgeId: lien.pledgeId };
      return remainingValue < lien.value
        ? { allowed: false, reason: 'below-pledge-value', pledgeId: lien.pledgeId }
        : { allowed: true };
    },
    register: (lien) => {
      liens.set(lien.assetId, lien);
    },
    release: (assetId) => {
      liens.delete(assetId);
    },
  };
}

const overlaps = (a: { from: number; to: number }, b: { from: number; to: number }): boolean =>
  a.from < b.to && b.from < a.to;

/** A deterministic in-memory session calendar, for tests and for a context without a real one. */
export function createInMemoryProcessSessionPort(): ProcessSessionPort & {
  reset(): void;
} {
  const sessions = new Map<string, ProcessSessionRequest>();
  return {
    request: (request) => {
      for (const active of sessions.values()) {
        if (
          active.stationId === request.stationId &&
          active.slot === request.slot &&
          overlaps(active, request)
        )
          return { accepted: false, reason: 'station-slot-taken' };
        if (active.actorId === request.actorId && overlaps(active, request))
          return { accepted: false, reason: 'actor-busy' };
        if (
          request.toolBatchIds !== undefined &&
          active.toolBatchIds !== undefined &&
          active.toolBatchIds.some((batch) => request.toolBatchIds!.includes(batch)) &&
          overlaps(active, request)
        )
          return { accepted: false, reason: 'tool-busy' };
      }
      sessions.set(request.sessionId, request);
      return { accepted: true };
    },
    release: (sessionId) => {
      sessions.delete(sessionId);
    },
    activeSessions: () => [...sessions.values()],
    reset: () => {
      sessions.clear();
    },
  };
}
