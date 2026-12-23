/**
 * `partnership-v1` feature.invoke operations (form, distribute, dissolve) with per-enterprise
 * charter kernels. Forming one takes every member's contribution and dissolving it shares out the
 * firm's cash, so both need the signature of every other member (`consentGate`).
 *
 * Root-cause fix: `runtime.ts` previously passed `definition.w2.charter` (which only names one
 * opening subjectId) for every enterprise and had no consent gate or dissolution path. Each
 * enterprise now resolves its own `CharterKernel` (overlaying committed charter grants and
 * respecting insolvency custody suspension).
 */
import { refusal } from '@aivilization/sim-core';
import {
  CHARTER_KERNEL_VERSION,
  type CharterGrant,
  type CharterKernel,
} from '@aivilization/authority';
import type { PartnershipTerms } from '@aivilization/enterprise';
import {
  charterProjectionOf,
  handlePartnershipDissolveCommand,
  handlePartnershipDistributionCommand,
  handlePartnershipFormCommand,
  partnershipProjectionOf,
  PARTNERSHIP_OPERATIONS,
  readW3InstitutionState,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';
import {
  consentGate,
  sequenced,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from './featureOperations';

export const PARTNERSHIP_FEATURE_OPERATIONS = new Set([
  'partnership.form',
  'partnership.distribute',
  'partnership.dissolve',
]);

export function isPartnershipFeatureOperation(operation: string): boolean {
  return PARTNERSHIP_FEATURE_OPERATIONS.has(operation);
}

const refuse = (reason: string): FeatureOperationOutcome => ({ kind: 'refused', reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/**
 * Resolve the effective `CharterKernel` for `enterpriseId`.
 *
 * When `definition.w2.charter` targets this exact `enterpriseId` (e.g. a golden-town fixture),
 * its declared roles/grants govern (extending `form-partnership` holders with `dissolve-partnership`
 * and overlaying committed charter grants). For any other active enterprise (such as all founded
 * enterprises in `county-g2`), synthesize its enterprise charter giving its `ownerAgentId` the
 * `owner` role unless the enterprise is under active judicial insolvency custody.
 */
export function charterKernelForEnterprise(
  world: WorldProjection,
  definition: TownDefinition | undefined,
  enterpriseId: string,
): CharterKernel | undefined {
  const base = definition?.w2?.charter;
  const committed = charterProjectionOf(world);
  const committedGrants = Object.values(committed?.grants ?? {}).filter(
    (grant) => grant.subjectId === enterpriseId,
  );
  const insolvencyActive = Object.values(readW3InstitutionState(world)?.insolvency ?? {}).some(
    (entry) =>
      entry.record.debtorId === enterpriseId &&
      entry.custodyId !== undefined &&
      entry.record.status !== 'closed' &&
      entry.record.status !== 'dismissed',
  );
  const allOps = [
    PARTNERSHIP_OPERATIONS.form,
    PARTNERSHIP_OPERATIONS.distributeProfit,
    PARTNERSHIP_OPERATIONS.dissolve,
  ] as const;

  if (base !== undefined && base.subjectId === enterpriseId) {
    const roles = base.roles.map((role) =>
      role.operationIds.includes(PARTNERSHIP_OPERATIONS.form) &&
      !role.operationIds.includes(PARTNERSHIP_OPERATIONS.dissolve)
        ? { ...role, operationIds: [...role.operationIds, PARTNERSHIP_OPERATIONS.dissolve] }
        : role,
    );
    const mergedGrants = new Map<string, CharterGrant>();
    for (const grant of base.grants) {
      const ops =
        grant.operationIds.includes(PARTNERSHIP_OPERATIONS.form) &&
        !grant.operationIds.includes(PARTNERSHIP_OPERATIONS.dissolve)
          ? [...grant.operationIds, PARTNERSHIP_OPERATIONS.dissolve]
          : grant.operationIds;
      mergedGrants.set(grant.grantId, {
        ...grant,
        operationIds: ops,
        status: insolvencyActive && grant.source !== 'adjudicated' ? 'suspended' : grant.status,
      });
    }
    for (const grant of committedGrants) mergedGrants.set(grant.grantId, grant);
    return {
      ...base,
      roles,
      grants: [...mergedGrants.values()],
    };
  }

  const enterprise = world.enterprises[enterpriseId];
  if (enterprise === undefined || enterprise.status === 'closed') return undefined;
  const ownerGrant: CharterGrant = {
    grantId: `enterprise-owner:${enterpriseId}:${enterprise.ownerAgentId}`,
    roleId: 'owner',
    actorId: enterprise.ownerAgentId,
    subjectId: enterpriseId,
    operationIds: [...allOps],
    source: 'charter-grant',
    status: insolvencyActive ? 'suspended' : 'active',
    grantedAt: 0,
    revision: 1,
  };
  const mergedGrants = new Map<string, CharterGrant>([[ownerGrant.grantId, ownerGrant]]);
  for (const grant of committedGrants) mergedGrants.set(grant.grantId, grant);
  return {
    version: CHARTER_KERNEL_VERSION,
    subjectId: enterpriseId,
    revision: 1,
    roles: [
      {
        roleId: 'owner',
        subjectId: enterpriseId,
        operationIds: [...allOps],
        delegable: false,
      },
    ],
    grants: [...mergedGrants.values()],
    appointments: [
      {
        appointmentId: `enterprise-owner-appt:${enterpriseId}`,
        roleId: 'owner',
        holderId: enterprise.ownerAgentId,
        from: 0,
      },
    ],
    holdings: [],
    amendment: {
      revision: 1,
      proposerRoles: ['owner'],
      consentBps: 10_000,
      maxDelegationDepth: 0,
    },
  };
}

function normalizeFormPayload(context: FeatureOperationContext): {
  readonly partnershipId: string;
  readonly enterpriseId: string;
  readonly requesterRoleId: string;
  readonly terms: PartnershipTerms;
} | null {
  const p = context.payload;
  const enterpriseId = p['enterpriseId'];
  if (!isName(enterpriseId)) return null;
  const partnershipId = isName(p['partnershipId'])
    ? p['partnershipId']
    : `partnership:${enterpriseId}:${context.requestId}`;
  const requesterRoleId = isName(p['requesterRoleId']) ? p['requesterRoleId'] : 'owner';

  const terms = p['terms'] as PartnershipTerms | undefined;
  if (typeof terms !== 'object' || terms === null || !Array.isArray(terms.members)) return null;
  return { partnershipId, enterpriseId, requesterRoleId, terms };
}

export function runPartnershipFeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  if (!isPartnershipFeatureOperation(operation)) return undefined;
  if (context.manifest.townDefinition?.w2 === undefined)
    return refuse(refusal('feature-not-enabled'));
  const commandBase = {
    id: context.requestId,
    simulationId: context.manifest.simulationId,
    issuedAt: context.state.world.clock.now,
    actorId: context.actorId,
  };

  if (operation === 'partnership.form') {
    const normalized = normalizeFormPayload(context);
    if (normalized === null) return refuse('partnership:invalid-payload');
    const kernel = charterKernelForEnterprise(
      context.state.world,
      context.definition,
      normalized.enterpriseId,
    );
    if (kernel === undefined)
      return refuse(`partnership:unknown-enterprise:${normalized.enterpriseId}`);
    const existingActive = Object.values(
      partnershipProjectionOf(context.state.world)?.partnerships ?? {},
    ).find(
      (entry) => entry.enterpriseId === normalized.enterpriseId && entry.dissolvedAt === undefined,
    );
    if (existingActive !== undefined) return refuse('partnership:enterprise-already-partnered');

    const gate = consentGate(
      context,
      'partnership.form',
      normalized.terms.members.map((m) => m.memberId).filter((id) => id !== context.actorId),
      {
        enterpriseId: normalized.enterpriseId,
        members: normalized.terms.members,
        form: normalized.terms.form,
      },
    );
    if (!gate.ready) return gate.outcome;

    const result = handlePartnershipFormCommand({
      command: { ...commandBase, payload: normalized },
      kernel,
      projection: context.state.world,
      nextSequence: context.state.worldSequence + 1,
    });
    if (result.status !== 'accepted') return refuse(result.reason);
    return {
      kind: 'commit',
      capability: 'feature.partnership.form',
      effects: { worldEvents: sequenced(context, result.events) },
      data: { operation, partnershipId: normalized.partnershipId },
    };
  }

  if (operation === 'partnership.distribute') {
    const p = context.payload;
    const partnershipId = p['partnershipId'];
    if (!isName(partnershipId)) return refuse('partnership:invalid-id');
    const partnership = partnershipProjectionOf(context.state.world)?.partnerships[partnershipId];
    if (partnership === undefined) return refuse(`partnership:unknown:${partnershipId}`);
    const kernel = charterKernelForEnterprise(
      context.state.world,
      context.definition,
      partnership.enterpriseId,
    );
    if (kernel === undefined) return refuse('partnership:unknown-enterprise');
    const total = typeof p['amount'] === 'number' ? p['amount'] : p['total'];
    const requesterRoleId = isName(p['requesterRoleId']) ? p['requesterRoleId'] : 'owner';
    const result = handlePartnershipDistributionCommand({
      command: { ...commandBase, payload: { partnershipId, total, requesterRoleId } },
      kernel,
      projection: context.state.world,
      nextSequence: context.state.worldSequence + 1,
    });
    if (result.status !== 'accepted') return refuse(result.reason);
    return {
      kind: 'commit',
      capability: 'feature.partnership.distribute',
      effects: { worldEvents: sequenced(context, result.events) },
      data: { operation, partnershipId, total },
    };
  }

  return dissolve(context);
}

function dissolve(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  const partnershipId = p['partnershipId'];
  if (!isName(partnershipId)) return refuse('partnership:invalid-id');
  const partnership = partnershipProjectionOf(context.state.world)?.partnerships[partnershipId];
  if (partnership === undefined) return refuse(`partnership:unknown:${partnershipId}`);
  if (partnership.dissolvedAt !== undefined) return refuse('partnership:already-dissolved');
  const kernel = charterKernelForEnterprise(
    context.state.world,
    context.definition,
    partnership.enterpriseId,
  );
  if (kernel === undefined) return refuse('partnership:unknown-enterprise');
  const gate = consentGate(
    context,
    'partnership.dissolve',
    partnership.members.map((m) => m.memberId).filter((id) => id !== context.actorId),
    { partnershipId },
  );
  if (!gate.ready) return gate.outcome;
  const requesterRoleId = isName(p['requesterRoleId']) ? p['requesterRoleId'] : 'owner';
  const result = handlePartnershipDissolveCommand({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      issuedAt: context.state.world.clock.now,
      actorId: context.actorId,
      payload: { partnershipId, requesterRoleId },
    },
    kernel,
    projection: context.state.world,
    nextSequence: context.state.worldSequence + 1,
  });
  if (result.status !== 'accepted') return refuse(result.reason);
  return {
    kind: 'commit',
    capability: 'feature.partnership.dissolve',
    effects: { worldEvents: sequenced(context, result.events) },
    data: { operation: 'partnership.dissolve', partnershipId },
  };
}
