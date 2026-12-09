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
 * W1's three real ports (`w1RealPorts`) stay unchanged and are reused as-is. This module freezes
 * the interfaces and deterministic test doubles; each Wave 1 track supplies its own real binding
 * without editing another track's handler. The doubles take only their construction data and the
 * arguments of each call: no clock, no randomness, no I/O.
 */
import type { CharterGrant, DirectiveScope } from '@aivilization/authority';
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

export type W2aPorts = {
  readonly charter: CharterAuthorizationPort;
  readonly directiveScope: DirectiveScopePort;
  readonly guardianship: GuardianshipPort;
  readonly network: NetworkAvailabilityPort;
  readonly environment: EnvironmentFieldPort;
  readonly interruptFilter: InterruptFilterPort;
};

/** Construction data for the deterministic doubles; every value is explicit. */
export type W2aPortDoubleOptions = {
  readonly grants?: readonly CharterGrant[];
  readonly scopes?: Readonly<Record<string, DirectiveScope>>;
  readonly guardians?: Readonly<Record<string, string>>;
  readonly guardianOperations?: readonly GuardianshipRequest[];
  readonly availability?: Readonly<Record<string, number>>;
  readonly fieldReadings?: Readonly<Record<string, number>>;
  readonly interruptPreferences?: Readonly<
    Record<
      string,
      {
        readonly exceptionIds: readonly string[];
        readonly emergencyCategories: readonly EmergencyCategory[];
      }
    >
  >;
};

const includes = <T>(values: readonly T[], value: T): boolean => values.includes(value);

/**
 * Deterministic doubles for the six W2a ports. They answer from the construction data only, so a
 * test can pin every branch without a clock, a random draw or a ledger.
 */
export function createW2aPortDoubles(options: W2aPortDoubleOptions = {}): W2aPorts {
  const grants = options.grants ?? [];
  const scopes = options.scopes ?? {};
  const guardians = options.guardians ?? {};
  const guardianOperations = options.guardianOperations ?? [];
  const availability = options.availability ?? {};
  const fieldReadings = options.fieldReadings ?? {};
  const interruptPreferences = options.interruptPreferences ?? {};

  return {
    charter: {
      authorize: (request) =>
        grants.some(
          (grant) =>
            grant.subjectId === request.subjectId &&
            grant.actorId === request.actorId &&
            grant.roleId === request.roleId &&
            grant.status === 'active' &&
            includes(grant.operationIds, request.operationId) &&
            grant.grantedAt <= request.at,
        ),
    },
    directiveScope: {
      scopeFor: (agreementId) => scopes[agreementId],
      isWithinScope: (request) => {
        const scope = scopes[request.agreementId];
        if (scope === undefined) return false;
        if (scope.occupations.length > 0 && !includes(scope.occupations, request.occupation))
          return false;
        if (scope.industryTags.length > 0 && !includes(scope.industryTags, request.industryTag))
          return false;
        if (request.overtimeMs > scope.maxOvertimeMs) return false;
        return scope.shifts.some(
          (shift) =>
            includes(shift.weekdays, request.weekday) &&
            includes(shift.locationIds, request.locationId) &&
            request.startMinute >= shift.startMinute &&
            request.endMinute <= shift.endMinute,
        );
      },
    },
    guardianship: {
      guardianOf: (wardId) => guardians[wardId],
      authorizes: (request) =>
        guardians[request.wardId] === request.guardianId &&
        guardianOperations.some(
          (entry) =>
            entry.guardianId === request.guardianId &&
            entry.wardId === request.wardId &&
            entry.operationId === request.operationId,
        ),
    },
    network: {
      available: (connectionId) => Math.max(0, availability[connectionId] ?? 0),
    },
    environment: {
      readingAt: (locationId) => Math.max(0, fieldReadings[locationId] ?? 0),
    },
    interruptFilter: {
      shouldWake: (request) => {
        if (!request.asleep) return true;
        const preferences = interruptPreferences[request.residentId];
        if (preferences === undefined) return false;
        if (includes(preferences.exceptionIds, request.senderId)) return true;
        return (
          request.category !== 'ordinary' &&
          includes(preferences.emergencyCategories, request.category)
        );
      },
    },
  };
}
