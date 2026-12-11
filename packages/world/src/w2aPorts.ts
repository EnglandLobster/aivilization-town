/**
 * The W2a cross-context port bindings (integration point, RFC §7 W2a.2).
 *
 * Six questions a later track must not answer itself:
 * - may this actor act for this subject in this role under a charter grant (`authority`)?
 * - is one manager directive inside the agreed employment scope (`authority`)?
 * - who is a ward's statutory guardian, and may the guardian act for them (`society`/`authority`)?
 * - how much of a network good is available to a connection right now (`premises`)?
 * - what is the place-level field reading right now (`premises`)?
 * - should this message wake a sleeping resident (`worker` runtime)?
 *
 * W1's three real ports (`w1RealPorts`) stay unchanged and are reused as-is. This module only
 * freezes the interfaces; each owning context supplies its own real binding without editing another
 * context's handler.
 */
import type { DirectiveScope } from '@aivilization/authority';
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

export type DirectiveRequest = {
  readonly agreementId: string;
  readonly managerId: string;
  readonly workerId: string;
  readonly occupation: string;
  readonly industryTag: string;
  readonly weekday: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly locationId: string;
  readonly overtimeMs: number;
};

export type DirectiveScopePort = {
  scopeFor(agreementId: string): DirectiveScope | undefined;
  /** True only when every clause of the request falls inside the agreement's written scope. */
  isWithinScope(request: DirectiveRequest): boolean;
};

export type GuardianshipRequest = {
  readonly guardianId: string;
  readonly wardId: string;
  readonly operationId: string;
};

export type GuardianshipPort = {
  guardianOf(wardId: string): string | undefined;
  /** True only when the guardian's statutory authority covers this operation for this ward. */
  authorizes(request: GuardianshipRequest): boolean;
};

export type NetworkAvailabilityPort = {
  /** Units of the carrier available to the connection at `at`; never negative. */
  available(connectionId: string, at: number): number;
};

export type EnvironmentFieldPort = {
  /** The bounded reading at a place, or 0 when no field exists there. */
  readingAt(locationId: string, kind: EnvironmentFieldKind, at: number): number;
};

export type InterruptFilterRequest = {
  readonly residentId: string;
  readonly senderId: string;
  readonly category: EmergencyCategory | 'ordinary';
  readonly asleep: boolean;
};

export type InterruptFilterPort = {
  /** True when the message may wake the resident now. */
  shouldWake(request: InterruptFilterRequest): boolean;
};
