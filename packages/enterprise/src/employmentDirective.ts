/**
 * `employment-directive-v1` (W2a Track G, RFC §4 D5).
 *
 * A contract may write a full directive scope (occupation, shift, place, hours and overtime). A
 * manager holding the charter-granted role may issue schedules or production plans inside it; a
 * compliant directive compiles into the worker's inertia (source `directive`). Anything outside is
 * never executed and returns to the person as an ordinary request.
 *
 * Two hard rules are structural, not conventions:
 * - a directive carries no wage and no contract term, so it can never change either;
 * - the worker may resign at any time under the contract.
 *
 * Changing the scope is an exact-revision consent by both parties (the W1 consent value object).
 */
import { assertExactRevisionConsent, type ExactRevisionConsent } from '@aivilization/authority';
import type { DirectiveScope } from '@aivilization/authority';
import { checkDirectiveScope, type DirectiveScopeRequest } from '@aivilization/authority';
import type { CharterDecision } from '@aivilization/authority';

export const EMPLOYMENT_DIRECTIVE_VERSION = 'employment-directive-v1' as const;

/** The one operation a manager's role must grant in the enterprise context's closed set. */
export const EMPLOYMENT_DIRECTIVE_OPERATION = 'issue-directive';

export type EmploymentAgreement = {
  readonly agreementId: string;
  readonly enterpriseId: string;
  readonly workerId: string;
  readonly occupation: string;
  readonly wageOffer: number;
  readonly revision: number;
  readonly status: 'active' | 'resigned' | 'terminated';
  /** Absent means the contract wrote no scope; no directive may then be executed. */
  readonly directiveScope?: DirectiveScope;
};

/**
 * Change the written scope. Both parties must consent to this exact revision; the wage is not an
 * input, so a scope revision cannot hide a wage change.
 */
export function reviseEmploymentScope(input: {
  readonly agreement: EmploymentAgreement;
  readonly next: DirectiveScope;
  readonly consent: ExactRevisionConsent;
  readonly at: number;
}): EmploymentAgreement {
  assertExactRevisionConsent(input.consent);
  const { agreement, consent } = input;
  if (agreement.status !== 'active') throw new Error('employment-agreement-not-active');
  if (consent.agreementId !== agreement.agreementId)
    throw new Error('employment-scope-consent-agreement-mismatch');
  if (consent.revision !== agreement.revision + 1)
    throw new Error('employment-scope-consent-revision-mismatch');
  if (consent.partyIds.length !== 2) throw new Error('employment-scope-consent-party-count');
  if (
    !consent.partyIds.includes(agreement.workerId) ||
    consent.consentedAt.some((time) => time > input.at)
  )
    throw new Error('employment-scope-consent-not-yet-effective');
  return {
    ...agreement,
    revision: agreement.revision + 1,
    directiveScope: input.next,
  };
}

/** The worker may always leave under the contract; no manager approval is modeled. */
export function resignEmployment(agreement: EmploymentAgreement, at: number): EmploymentAgreement {
  if (!Number.isSafeInteger(at) || at < 0) throw new Error('employment-resignation-time');
  if (agreement.status !== 'active') throw new Error('employment-agreement-not-active');
  return { ...agreement, status: 'resigned' };
}

export type DirectiveRequest = DirectiveScopeRequest & {
  readonly directiveId: string;
  readonly agreementId: string;
  readonly managerId: string;
};

export type DirectiveOutcome =
  | { readonly decision: 'within-scope'; readonly reason: 'within-scope' }
  | {
      readonly decision: 'returned';
      readonly reason:
        | 'scope-not-written'
        | 'occupation-outside-scope'
        | 'industry-outside-scope'
        | 'weekday-outside-scope'
        | 'hours-outside-scope'
        | 'location-outside-scope'
        | 'overtime-above-scope'
        | 'manager-role-not-authorized'
        | 'manager-authorization-suspended'
        | 'manager-grant-suspended'
        | 'agreement-not-active'
        | 'worker-mismatch';
    };

/**
 * Decide one directive. The charter decision is supplied by the caller because the manager's role
 * and grant live in the charter kernel, not in the contract. A denied charter decision is never
 * retried as a request to the worker: only a scope boundary is handed back, while a manager who
 * is not authorized (or is suspended) is simply refused.
 */
export function decideEmploymentDirective(input: {
  readonly agreement: EmploymentAgreement;
  readonly request: DirectiveRequest;
  readonly charter: CharterDecision;
}): DirectiveOutcome {
  const { agreement, request, charter } = input;
  if (agreement.status !== 'active')
    return { decision: 'returned', reason: 'agreement-not-active' };
  if (request.agreementId !== agreement.agreementId || request.managerId === agreement.workerId)
    return { decision: 'returned', reason: 'worker-mismatch' };
  if (!charter.allowed) {
    if (charter.reason === 'charter-grant-suspended')
      return { decision: 'returned', reason: 'manager-grant-suspended' };
    return { decision: 'returned', reason: 'manager-role-not-authorized' };
  }
  const scope = checkDirectiveScope(agreement.directiveScope, request);
  return scope.within
    ? { decision: 'within-scope', reason: 'within-scope' }
    : { decision: 'returned', reason: scope.reason };
}

/**
 * A directive that reached the employee as a request. It carries only the clauses the manager
 * tried to direct; it has no wage, no contract revision and no acceptance field.
 */
export type ReturnedDirective = {
  readonly version: typeof EMPLOYMENT_DIRECTIVE_VERSION;
  readonly directiveId: string;
  readonly agreementId: string;
  readonly managerId: string;
  readonly workerId: string;
  readonly at: number;
  readonly reason: DirectiveOutcome['reason'];
};

export function returnedDirective(
  agreement: EmploymentAgreement,
  request: DirectiveRequest,
  at: number,
  reason: ReturnedDirective['reason'],
): ReturnedDirective {
  return {
    version: EMPLOYMENT_DIRECTIVE_VERSION,
    directiveId: request.directiveId,
    agreementId: agreement.agreementId,
    managerId: request.managerId,
    workerId: agreement.workerId,
    at,
    reason,
  };
}

/** Inertia the body executes at a checkpoint; its source is the directive, never the person. */
export type DirectiveInertiaSpec = {
  readonly version: typeof EMPLOYMENT_DIRECTIVE_VERSION;
  readonly directiveId: string;
  readonly memorandumId: string;
  readonly enterpriseId: string;
  readonly workerId: string;
  readonly managerId: string;
  readonly occupation: string;
  readonly placeId: string;
  readonly from: number;
  readonly until: number;
};

export function compileDirectiveInertia(input: {
  readonly agreement: EmploymentAgreement;
  readonly request: DirectiveRequest;
  readonly from: number;
  readonly until: number;
}): DirectiveInertiaSpec {
  const { agreement, request } = input;
  return {
    version: EMPLOYMENT_DIRECTIVE_VERSION,
    directiveId: request.directiveId,
    memorandumId: `directive-inertia-${request.directiveId}`,
    enterpriseId: agreement.enterpriseId,
    workerId: agreement.workerId,
    managerId: request.managerId,
    occupation: request.occupation,
    placeId: request.locationId,
    from: input.from,
    until: input.until,
  };
}
