/**
 * The lightweight visitor session (Track V, RFC §4 D10, core invariant 14).
 *
 * A visitor runs one short session on the lowest model route, never a full resident brain. The
 * plan is pure: it says which route the runtime must select and how long/whose one segment is, but
 * it never calls a model, never wakes a resident and never matches a place or a purchase.
 */
import type { VisitorIdentity } from '../visitors';

export const VISITOR_SESSION_VERSION = 'visitor-session-v1' as const;
export type VisitorSessionVersion = typeof VISITOR_SESSION_VERSION;

export type VisitorSessionPolicy = {
  readonly version: VisitorSessionVersion;
  /** The lowest model route the runtime exposes; never the full resident route. */
  readonly modelRoute: 'lightweight';
  readonly maxTurns: number;
  readonly maxMinutes: number;
  readonly singleSegment: true;
};

export const DEFAULT_VISITOR_SESSION_POLICY: VisitorSessionPolicy = {
  version: VISITOR_SESSION_VERSION,
  modelRoute: 'lightweight',
  maxTurns: 2,
  maxMinutes: 30,
  singleSegment: true,
};

export type VisitorSessionPlan = {
  readonly visitorId: string;
  readonly modelRoute: 'lightweight';
  readonly maxTurns: number;
  readonly maxMinutes: number;
  readonly singleSegment: true;
  readonly startsAt: number;
  readonly endsAt: number;
};

/** Throws `invalid-visitor-session:<detail>`. */
export function assertVisitorSessionPolicy(policy: VisitorSessionPolicy): void {
  if (policy === null || typeof policy !== 'object')
    throw new Error('invalid-visitor-session:policy');
  if (policy.version !== VISITOR_SESSION_VERSION)
    throw new Error(`invalid-visitor-session:version:${String(policy.version)}`);
  if (policy.modelRoute !== 'lightweight') throw new Error('invalid-visitor-session:route');
  if (!Number.isSafeInteger(policy.maxTurns) || policy.maxTurns <= 0)
    throw new Error('invalid-visitor-session:turns');
  if (!Number.isFinite(policy.maxMinutes) || policy.maxMinutes <= 0)
    throw new Error('invalid-visitor-session:minutes');
  if (policy.singleSegment !== true) throw new Error('invalid-visitor-session:segments');
}

/**
 * The one short session a visit runs: it starts when the visitor arrives and ends within the stay,
 * capped by the policy. A full resident brain is never selectable for a non-resident.
 */
export function visitorSessionPlan(
  visitor: VisitorIdentity,
  policy: VisitorSessionPolicy = DEFAULT_VISITOR_SESSION_POLICY,
): VisitorSessionPlan {
  assertVisitorSessionPolicy(policy);
  const maxMs = policy.maxMinutes * 60_000;
  const stayMs = visitor.leavesAt - visitor.arrivesAt;
  return {
    visitorId: visitor.visitorId,
    modelRoute: 'lightweight',
    maxTurns: policy.maxTurns,
    maxMinutes: policy.maxMinutes,
    singleSegment: true,
    startsAt: visitor.arrivesAt,
    endsAt: visitor.arrivesAt + Math.min(maxMs, stayMs),
  };
}
