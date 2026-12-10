/**
 * The Track G world-event appliers (`charter-kernel-v1`, `employment-directive-v1`).
 *
 * The two families keep only the facts the projection must answer later: committed charter grants
 * and subject holdings, and the directives a manager issued or that returned to a person. Facts are
 * validated on replay; nothing is recomputed from current policy. Both slices are optional and are
 * created only by their own events, so a town whose features are off (and every v0/county-v1
 * journal) serializes byte-for-byte as before.
 *
 * `projection.ts` is not edited: this family registers itself in the central registry through
 * `worldAppliers.ts` (RFC §8).
 */
import type { DirectiveInertiaSpec } from '@aivilization/enterprise';
import {
  assertNoHoldingCycle,
  isAuthorizationSource,
  isAuthorizationStatus,
  type CharterGrant,
  type SubjectHolding,
} from '@aivilization/authority';
import type { DirectiveScope } from '@aivilization/authority';
import { registerWorldEventApplier } from './applierRegistry';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

/** Committed charter facts: grants by id and subject-holds-subject edges. */
export type CharterProjectionState = {
  readonly revision: number;
  readonly grants: Readonly<Record<string, CharterGrant>>;
  readonly holdings: readonly SubjectHolding[];
};

/** Committed directive facts: issued (inertia) and returned (ordinary request) alike. */
export type DirectiveProjectionRecord = {
  readonly directiveId: string;
  readonly managerId: string;
  readonly workerId: string;
  readonly agreementId: string;
  readonly at: number;
  readonly withinScope: boolean;
  readonly scope?: DirectiveScope;
  readonly reason?: string;
  /** The compiled work window an issued directive carries; absent on a returned directive. */
  readonly inertia?: DirectiveInertiaSpec;
};

export type DirectiveProjectionState = {
  readonly directives: Readonly<Record<string, DirectiveProjectionRecord>>;
};

/** The optional Track G slices; absence is the feature-off state. */
export type GProjectionSlice = {
  readonly w2aCharter?: CharterProjectionState;
  readonly w2aDirectives?: DirectiveProjectionState;
};

export type GProjection = WorldProjection & GProjectionSlice;

const asG = (projection: WorldProjection): GProjection => projection;

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function requireName(value: unknown, where: string): string {
  if (!isName(value)) throw new Error(`g-event-field-missing:${where}`);
  return value;
}

function requireTime(value: unknown, where: string): number {
  if (!isTime(value)) throw new Error(`g-event-field-invalid:${where}`);
  return value;
}

function assertGrant(value: CharterGrant, where: string): void {
  requireName(value.grantId, `${where}:grant-id`);
  requireName(value.roleId, `${where}:role`);
  requireName(value.actorId, `${where}:actor`);
  requireName(value.subjectId, `${where}:subject`);
  if (
    !Array.isArray(value.operationIds) ||
    value.operationIds.length === 0 ||
    !value.operationIds.every(isName) ||
    new Set(value.operationIds).size !== value.operationIds.length
  )
    throw new Error(`g-event-field-invalid:${where}:operations`);
  if (!isAuthorizationSource(value.source))
    throw new Error(`g-event-field-invalid:${where}:source`);
  if (!isAuthorizationStatus(value.status))
    throw new Error(`g-event-field-invalid:${where}:status`);
  requireTime(value.grantedAt, `${where}:granted-at`);
  if (!Number.isSafeInteger(value.revision) || value.revision < 1)
    throw new Error(`g-event-field-invalid:${where}:revision`);
}

function assertHoldings(value: readonly SubjectHolding[]): void {
  for (const [index, holding] of value.entries()) {
    requireName(holding.holderSubjectId, `holding:${index}:holder`);
    requireName(holding.heldSubjectId, `holding:${index}:held`);
    if (holding.holderSubjectId === holding.heldSubjectId)
      throw new Error(`g-event-field-invalid:holding:${index}:self`);
    if (
      holding.shareBps !== undefined &&
      (!Number.isSafeInteger(holding.shareBps) || holding.shareBps < 0 || holding.shareBps > 10_000)
    )
      throw new Error(`g-event-field-invalid:holding:${index}:share`);
  }
  assertNoHoldingCycle(value);
}

/** The committed charter slice, or `undefined` while the feature has produced no fact. */
export function charterProjectionOf(
  projection: WorldProjection,
): CharterProjectionState | undefined {
  return asG(projection).w2aCharter;
}

/** The committed directive slice, or `undefined` while the feature has produced no fact. */
export function directiveProjectionOf(
  projection: WorldProjection,
): DirectiveProjectionState | undefined {
  return asG(projection).w2aDirectives;
}

/** One Track G event applied to the projection; `undefined` means "not a Track G event". */
export function applyGProjectionEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  switch (event.type) {
    case 'CharterGrantIssued': {
      const payload = event.payload;
      requireName(payload.grantId, 'charter-grant-id');
      requireTime(payload.at, 'charter-at');
      if (payload.grant === undefined) throw new Error('g-event-field-missing:charter-grant');
      assertGrant(payload.grant, 'charter-grant');
      if (payload.grant.grantId !== payload.grantId)
        throw new Error('g-event-field-invalid:charter-grant-id-mismatch');
      const current = charterProjectionOf(projection) ?? {
        revision: payload.revision,
        grants: {},
        holdings: [],
      };
      if (current.grants[payload.grantId] !== undefined)
        throw new Error(`g-event-duplicate-grant:${payload.grantId}`);
      const next: CharterProjectionState = {
        revision: Math.max(current.revision, payload.revision),
        grants: { ...current.grants, [payload.grantId]: payload.grant },
        holdings: current.holdings,
      };
      return { ...projection, w2aCharter: next } as GProjection;
    }
    case 'CharterGrantSuspended': {
      const payload = event.payload;
      requireName(payload.grantId, 'charter-grant-id');
      requireTime(payload.at, 'charter-at');
      const current = charterProjectionOf(projection);
      if (current === undefined) throw new Error('g-event-charter-not-established');
      const existing = current.grants[payload.grantId];
      if (existing === undefined) throw new Error(`g-event-grant-missing:${payload.grantId}`);
      const suspended: CharterGrant =
        payload.grant === undefined
          ? { ...existing, status: 'suspended' }
          : { ...existing, ...payload.grant, status: 'suspended' };
      assertGrant(suspended, 'charter-grant-suspended');
      const next: CharterProjectionState = {
        revision: Math.max(current.revision, payload.revision),
        grants: { ...current.grants, [payload.grantId]: suspended },
        holdings: current.holdings,
      };
      return { ...projection, w2aCharter: next } as GProjection;
    }
    case 'CharterAmended': {
      const payload = event.payload;
      requireName(payload.grantId, 'charter-amendment-id');
      requireTime(payload.at, 'charter-at');
      const current = charterProjectionOf(projection) ?? {
        revision: payload.revision,
        grants: {},
        holdings: [],
      };
      const holdings = payload.holdings ?? current.holdings;
      assertHoldings(holdings);
      const next: CharterProjectionState = {
        revision: Math.max(current.revision, payload.revision),
        grants: current.grants,
        holdings,
      };
      return { ...projection, w2aCharter: next } as GProjection;
    }
    case 'DirectiveIssued':
    case 'DirectiveReturned': {
      const payload = event.payload;
      const directiveId = requireName(payload.directiveId, 'directive-id');
      requireName(payload.managerId, 'directive-manager');
      requireName(payload.workerId, 'directive-worker');
      requireName(payload.agreementId, 'directive-agreement');
      requireTime(payload.at, 'directive-at');
      const withinScope = event.type === 'DirectiveIssued';
      if (payload.withinScope !== undefined && payload.withinScope !== withinScope)
        throw new Error(`g-event-field-invalid:directive-scope-flag:${event.type}`);
      if (!withinScope && !isName(payload.reason))
        throw new Error('g-event-field-missing:directive-return-reason');
      const current = directiveProjectionOf(projection) ?? { directives: {} };
      if (current.directives[directiveId] !== undefined)
        throw new Error(`g-event-duplicate-directive:${directiveId}`);
      const record: DirectiveProjectionRecord = {
        directiveId,
        managerId: payload.managerId,
        workerId: payload.workerId,
        agreementId: payload.agreementId,
        at: payload.at,
        withinScope,
        ...(payload.scope === undefined ? {} : { scope: payload.scope }),
        ...(payload.reason === undefined ? {} : { reason: payload.reason }),
        ...(payload.inertia === undefined ? {} : { inertia: payload.inertia }),
      };
      const next: DirectiveProjectionState = {
        directives: { ...current.directives, [directiveId]: record },
      };
      return { ...projection, w2aDirectives: next } as GProjection;
    }
    default:
      return undefined;
  }
}

// Registration is a side effect of importing this module; `worldAppliers.ts` imports it.
registerWorldEventApplier(applyGProjectionEvent);
