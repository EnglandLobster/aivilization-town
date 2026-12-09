/**
 * The real Track G port bindings (W2a.2 `w2aPorts.ts`).
 *
 * Two of the six frozen W2a questions are answered here:
 * - `charter`: may this actor act for this subject in this role under a grant (the kernel)?
 * - `directiveScope`: is one manager directive inside the written employment scope?
 *
 * The ports are thin adapters over pure decisions. They read only the kernel and the written
 * scopes passed in; no clock, randomness or I/O. A town binds its own kernel (definition plus
 * committed grants) at its composition root.
 */
import {
  checkDirectiveScope,
  decideCharterOperation,
  type CharterKernel,
} from '@aivilization/authority';
import type { DirectiveScope } from '@aivilization/authority';
import type { WorldProjection } from '../projection';
import type { CharterAuthorizationPort, DirectiveScopePort } from '../w2aPorts';
import { charterKernelWithCommitted } from './charter';

/** A charter port over one kernel snapshot. */
export function createCharterAuthorizationPort(kernel: CharterKernel): CharterAuthorizationPort {
  return {
    authorize: (request) =>
      decideCharterOperation(kernel, {
        subjectId: request.subjectId,
        actorId: request.actorId,
        roleId: request.roleId,
        operationId: request.operationId,
        at: request.at,
      }).allowed,
  };
}

/** A charter port over a definition kernel plus the projection's committed grants. */
export function createCommittedCharterAuthorizationPort(input: {
  readonly kernel: CharterKernel;
  readonly projection: WorldProjection;
}): CharterAuthorizationPort {
  return createCharterAuthorizationPort(charterKernelWithCommitted(input.kernel, input.projection));
}

/** A directive-scope port over the agreements' written scopes. */
export function createDirectiveScopePort(
  scopes: Readonly<Record<string, DirectiveScope>>,
): DirectiveScopePort {
  return {
    scopeFor: (agreementId) => scopes[agreementId],
    isWithinScope: (request) =>
      checkDirectiveScope(scopes[request.agreementId], {
        occupation: request.occupation,
        industryTag: request.industryTag,
        weekday: request.weekday,
        startMinute: request.startMinute,
        endMinute: request.endMinute,
        locationId: request.locationId,
        overtimeMs: request.overtimeMs,
      }).within,
  };
}

/** Both Track G questions in one binding, for a composition root that already has them. */
export function createGRealPorts(input: {
  readonly kernel: CharterKernel;
  readonly projection?: WorldProjection;
  readonly scopes: Readonly<Record<string, DirectiveScope>>;
}): {
  readonly charter: CharterAuthorizationPort;
  readonly directiveScope: DirectiveScopePort;
} {
  return {
    charter:
      input.projection === undefined
        ? createCharterAuthorizationPort(input.kernel)
        : createCommittedCharterAuthorizationPort({
            kernel: input.kernel,
            projection: input.projection,
          }),
    directiveScope: createDirectiveScopePort(input.scopes),
  };
}
