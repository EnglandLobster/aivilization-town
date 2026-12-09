/**
 * Enterprise charter mapping (W2a Track G, RFC §4 D4).
 *
 * An enterprise keeps its own aggregate. This adapter maps its existing management source — the
 * owner for a legacy firm, or the explicit `ResourceControl` controller — onto the shared charter
 * kernel's role/grant/appointment shape. The kernel only answers the authorization question; the
 * enterprise still owns hiring, payroll and closure.
 *
 * The mapping is decision-equivalent with `enterpriseMayOperate` for every operation: a legacy
 * firm's owner and employees, a resident controller, and a collective controller presenting a
 * valid exact decision all answer the same yes/no before and after the mapping.
 */
import {
  decideCharterOperation,
  type CharterGrant,
  type CharterKernel,
  type CharterOperationId,
} from '@aivilization/authority';
import {
  enterpriseControlVersion,
  enterpriseRequiresManagement,
  type EnterpriseManagementOperation,
} from './control';
import { enterpriseControlResource, enterpriseMayOperate } from './control';
import type { ControlAuthorizationPort } from '@aivilization/authority';
import type { EnterpriseState } from './model';

/** The one role a firm's charter grants. Role ids are definition-neutral. */
export const ENTERPRISE_MANAGEMENT_ROLE = 'enterprise-management';

/** Every operation the firm's management role bundles, in the owning context's closed set. */
export const ENTERPRISE_MANAGEMENT_OPERATIONS: readonly EnterpriseManagementOperation[] = [
  'resource-control',
  'activate-capital',
  'post-job',
  'offer-labor-terms',
  'layoff',
  'close',
  'trade',
  'export',
  'import',
  'produce',
  'authorize-production',
  'authorize-service',
  'revoke-service',
  'fund-service',
  'cancel-service',
];

const grantFor = (
  enterprise: EnterpriseState,
  actorId: string,
  roleRevision: number,
  grantId?: string,
): CharterGrant => ({
  grantId: grantId ?? `enterprise-management:${actorId}`,
  roleId: ENTERPRISE_MANAGEMENT_ROLE,
  actorId,
  subjectId: enterprise.enterpriseId,
  operationIds: [...ENTERPRISE_MANAGEMENT_OPERATIONS],
  source: 'charter-grant',
  status: 'active',
  grantedAt: enterprise.foundedAt,
  revision: roleRevision,
});

/**
 * Build the enterprise-side kernel for one actor. A legacy firm (no explicit control) grants both
 * its owner and every employee, matching `enterpriseMayOperate`; an explicit controller grants the
 * resident controller, while a collective controller is only granted through the exact decision
 * port the application supplies.
 */
export function enterpriseCharterKernel(
  enterprise: EnterpriseState,
  actorId: string,
  authorize?: ControlAuthorizationPort,
): CharterKernel {
  const revision = enterpriseControlVersion(enterprise);
  const grants: CharterGrant[] = [];
  if (!enterpriseRequiresManagement(enterprise)) {
    for (const holder of [enterprise.ownerAgentId, ...enterprise.employeeAgentIds])
      grants.push(grantFor(enterprise, String(holder), revision));
  } else {
    const controller = enterpriseControlResource(enterprise).control?.controller;
    if (controller === undefined) {
      // `enterpriseRequiresManagement` guarantees control; a malformed record authorizes nobody.
    } else if (controller.kind === 'resident') {
      if (controller.id === actorId) grants.push(grantFor(enterprise, actorId, revision));
    } else {
      const decision = authorize?.(controller);
      if (decision !== undefined && decision.actorId === actorId && decision.decisionId)
        grants.push(grantFor(enterprise, actorId, revision, decision.decisionId));
    }
  }
  return {
    version: 'charter-kernel-v1',
    subjectId: enterprise.enterpriseId,
    revision,
    roles: [
      {
        roleId: ENTERPRISE_MANAGEMENT_ROLE,
        subjectId: enterprise.enterpriseId,
        operationIds: [...ENTERPRISE_MANAGEMENT_OPERATIONS],
        delegable: false,
      },
    ],
    grants,
    appointments: grants.map((grant) => ({
      appointmentId: `enterprise-appointment:${grant.actorId}`,
      roleId: ENTERPRISE_MANAGEMENT_ROLE,
      holderId: grant.actorId,
      from: enterprise.foundedAt,
    })),
    holdings: [],
    amendment: {
      revision,
      proposerRoles: [ENTERPRISE_MANAGEMENT_ROLE],
      consentBps: 10_000,
      maxDelegationDepth: 0,
    },
  };
}

/** The kernel's answer for one operation, using the same construction as the legacy path. */
export function enterpriseCharterAuthorizes(
  enterprise: EnterpriseState,
  actorId: string,
  operation: EnterpriseManagementOperation,
  authorize?: ControlAuthorizationPort,
): boolean {
  const kernel = enterpriseCharterKernel(enterprise, actorId, authorize);
  return decideCharterOperation(kernel, {
    subjectId: enterprise.enterpriseId,
    actorId,
    roleId: ENTERPRISE_MANAGEMENT_ROLE,
    operationId: operation satisfies CharterOperationId,
    at: Math.max(enterprise.foundedAt, 0),
  }).allowed;
}

/**
 * True when the legacy decision and the kernel agree for this actor and operation. Exposed so the
 * equivalence test can sweep every operation without duplicating the construction.
 */
export function enterpriseAuthorizationAgrees(
  enterprise: EnterpriseState,
  actorId: string,
  operation: EnterpriseManagementOperation,
  authorize?: ControlAuthorizationPort,
): boolean {
  return (
    enterpriseMayOperate(enterprise, actorId, operation, authorize) ===
    enterpriseCharterAuthorizes(enterprise, actorId, operation, authorize)
  );
}
