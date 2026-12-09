/**
 * The lightweight visitor runtime seam (Track V, RFC §4 D10).
 *
 * A passer-by runs one short session on the lowest model route; it is never billed as a full
 * resident brain and never wakes a resident. This module is the runtime binding of the pure
 * `visitorSessionPlan`: it only reports the route and budget, leaving every choice to the visitor.
 */
import {
  visitorSessionPlan,
  type VisitorIdentity,
  type VisitorSessionPolicy,
  type VisitorSessionPlan,
} from '@aivilization/society';

export const VISITOR_MODEL_ROUTE = 'lightweight' as const;
export type VisitorModelRoute = typeof VISITOR_MODEL_ROUTE;

export type VisitorCognitionPlan = {
  readonly visitorId: string;
  readonly profile: 'light';
  readonly route: VisitorModelRoute;
  readonly callsAllowed: number;
  readonly session: VisitorSessionPlan;
  readonly fullBrain: false;
};

/** The one session a visitor is allowed; `callsAllowed` is derived from the policy's turn cap. */
export function visitorCognitionPlan(
  visitor: VisitorIdentity,
  policy: VisitorSessionPolicy,
): VisitorCognitionPlan {
  const session = visitorSessionPlan(visitor, policy);
  return {
    visitorId: visitor.visitorId,
    profile: 'light',
    route: VISITOR_MODEL_ROUTE,
    callsAllowed: policy.maxTurns,
    session,
    fullBrain: false,
  };
}
