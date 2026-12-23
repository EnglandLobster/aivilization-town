/**
 * The W2a cross-context port bindings (integration point, RFC §7 W2a.2).
 *
 * Six questions a later track must not answer itself:
 * - may this actor act for this subject in this role under a charter grant (`authority`)?
 * - who is a ward's statutory guardian, and may the guardian act for them (`society`/`authority`)?
 * - how much of a network good is available to a connection right now (`premises`)?
 * - what is the place-level field reading right now (`premises`)?
 * - should this message wake a sleeping resident (`worker` runtime)?
 *
 * W1's three real ports (`w1RealPorts`) stay unchanged and are reused as-is. This module only
 * freezes the interfaces; each owning context supplies its own real binding without editing another
 * context's handler.
 */
import type { EnvironmentFieldKind } from '@aivilization/premises';
import type { EmergencyCategory } from '@aivilization/society';

export type CharterAuthorizationRequest = {
  readonly subjectId: string;
  readonly actorId: string;
  readonly roleId: string;
  readonly operationId: string;
  readonly at: number;
};

export type CharterAuthorizationPort = {
  /** True only when an active grant covers the actor, role and operation for this subject. */
  authorize(request: CharterAuthorizationRequest): boolean;
};

export type NetworkAvailabilityPort = {
  /** Units of the carrier available to the connection at `at`; never negative. */
  available(connectionId: string, at: number): number;
};
