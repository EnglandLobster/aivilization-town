import {
  SUCCESSION_CONTROL_EXECUTION_POLICY as POLICY,
  applySuccessionControlExecutionEvent,
  assertSuccessionControlExecutionsState,
  assertSuccessionControlOfferSource,
  applySuccessionEvent,
  type SuccessionEvent,
  type SuccessionControlExecutionEvent,
} from '@aivilization/society';
import {
  successionControlOfferTerms,
  SUCCESSION_CONTROL_OFFER_SOURCE_VERSION,
  samePrincipalRequest,
  type PrincipalControlChanged,
  type PrincipalControlRequest,
  type PrincipalAuthorization,
} from '@aivilization/authority';
import { decideMaterialPrincipalControl } from '@aivilization/materials';
import { decidePremisesPrincipalControl } from '@aivilization/premises';
import { tradeFactsEqual as equal } from '@aivilization/commerce';
import { createEventEnvelope, reasonOfError } from '@aivilization/sim-core';
import type { WorldProjection } from './projection';
import type { WorldEvent } from './events';
import { assertResidentExitSnapshot } from './residentExitPreservation';
import { residentSuccessionPorts } from './residentSuccessionResources';
import { applyPrincipalResourceControlEffects } from './resourcePrincipalControlEffects';
import { worldPrincipalAvailable } from './resourcePrincipalAuthority';
export type ResidentSuccessionPayload =
  | {
      readonly policyVersion: typeof POLICY.version;
      readonly kind: 'enable';
      readonly actorId: 'system';
      readonly event: Extract<
        SuccessionControlExecutionEvent,
        { type: 'SuccessionControlExecutionsEnabled' | 'SuccessionPersonalCashEnabled' }
      >;
      /** Explicit compatible activation after unrelated deaths; preserves every exit record. */
      readonly compatibleWithExits?: true;
    }
  | {
      readonly policyVersion: typeof POLICY.version;
      readonly kind: 'arrangement';
      readonly actorId: string;
      readonly event: SuccessionEvent;
    }
  | {
      readonly policyVersion: typeof POLICY.version;
      readonly kind: 'control-offer';
      readonly actorId: string;
      readonly event: Extract<
        SuccessionControlExecutionEvent,
        { type: 'SuccessionControlOfferRecorded' }
      >;
      readonly change: PrincipalControlChanged;
    };
function enabled(w: WorldProjection) {
  if (!w.residentExits || !w.successionControlExecutions)
    throw Error('succession-control-executions-not-enabled');
  assertResidentExitSnapshot(w);
  assertResidentSuccessionSnapshot(w);
  return w.residentExits;
}
export function assertResidentSuccessionSnapshot(w: WorldProjection) {
  if (!w.successionControlExecutions) return;
  if (!w.residentExits) throw Error('succession-real-exit-state-required');
  assertSuccessionControlExecutionsState(w.successionControlExecutions);
  for (const r of Object.values(w.successionControlExecutions.records)) {
    const a = w.residentExits.arrangements.arrangements[r.arrangementId],
      departure = w.residentExits.records[r.ownerId];
    if (
      !a ||
      a.status !== 'triggered' ||
      a.revision !== r.arrangementRevision ||
      a.termsRevision !== r.termsRevision ||
      a.ownerId !== r.ownerId ||
      a.executorId !== r.executorId ||
      a.beneficiaryId !== r.beneficiaryId ||
      a.trigger?.fact.eventId !== r.populationEventId ||
      !departure ||
      departure.populationEventId !== r.populationEventId ||
      departure.at > r.at ||
      !a.bindings.some(
        (b) =>
          b.kind === r.kind &&
          b.id === r.resourceId &&
          b.entitlementVersion === r.controlVersion &&
          b.duty === 'control-handover',
      )
    )
      throw Error('succession-execution-actual-arrangement-and-population-required');
  }
}
/** The persisted enablement, not a caller's ad-hoc flag, decides whether cash instructions exist. */
function personalCashEnabled(w: WorldProjection) {
  return w.successionControlExecutions?.personalCash === true;
}
function proofFor(
  w: WorldProjection,
  event: Extract<SuccessionControlExecutionEvent, { type: 'SuccessionControlOfferRecorded' }>,
) {
  const r = event.record,
    a = w.residentExits!.arrangements.arrangements[r.arrangementId]!;
  const source = {
    kind: 'succession' as const,
    policyVersion: SUCCESSION_CONTROL_OFFER_SOURCE_VERSION,
    executionId: r.id,
    arrangementId: r.arrangementId,
    arrangementRevision: r.arrangementRevision,
    termsRevision: r.termsRevision,
    populationEventId: r.populationEventId,
    beneficiaryId: r.beneficiaryId,
    executedAt: r.at,
    executeBefore: a.trigger!.executeBefore,
  };
  const request: PrincipalControlRequest = {
    resourceKind: r.kind,
    resourceId: r.resourceId,
    resourceRevision: r.sourceRevision,
    controlVersion: r.controlVersion,
    command: {
      type: 'offer',
      target: { kind: 'resident', id: r.beneficiaryId },
      expiresAt: r.expiresAt,
      terms: successionControlOfferTerms(source),
    },
  };
  const authorization: PrincipalAuthorization = {
    actorId: r.executorId,
    principal: { kind: 'resident', id: r.ownerId },
    request,
    source,
  };
  return { request, authorization };
}
function assertArrangementSource(
  w: WorldProjection,
  p: Extract<ResidentSuccessionPayload, { kind: 'arrangement' }>,
) {
  if (!w.agents[p.actorId]) throw Error('succession-current-personal-actor-required');
  const e = p.event,
    ports = residentSuccessionPorts(w, undefined, personalCashEnabled(w));
  if (e.type === 'SuccessionArrangementCreated' || e.type === 'SuccessionArrangementRevised') {
    const terms = e.type === 'SuccessionArrangementCreated' ? e.arrangement : e.terms,
      sources =
        e.type === 'SuccessionArrangementCreated' ? e.arrangement.ownershipAtConsent : e.ownership;
    if (
      terms.ownerId !== p.actorId ||
      !ports.residentAvailable(terms.executorId) ||
      !ports.residentAvailable(terms.beneficiaryId) ||
      sources.length !== terms.bindings.length ||
      sources.some((f, i) => !equal(f, ports.resource(terms.bindings[i]!)))
    )
      throw Error('succession-arrangement-actual-resource-source-required');
    if ((e.type === 'SuccessionArrangementCreated' ? e.arrangement.at : e.at) !== w.clock.now)
      throw Error('succession-actual-arrangement-time-required');
  } else if (e.type === 'SuccessionConsentRecorded') {
    const a = w.residentExits!.arrangements.arrangements[e.id];
    if (
      e.consent.actorId !== p.actorId ||
      e.consent.at !== w.clock.now ||
      !a ||
      !ports.residentAvailable(a.ownerId)
    )
      throw Error('succession-actual-independent-consent-required');
  } else if (e.type === 'SuccessionArrangementWithdrawn') {
    if (e.actorId !== p.actorId || e.at !== w.clock.now)
      throw Error('succession-actual-owner-withdrawal-required');
  } else throw Error('succession-population-facts-need-atomic-exit');
}
export function applyResidentSuccessionProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'ResidentSuccessionCommitted') return undefined;
  const p = e.payload;
  if (
    p.policyVersion !== POLICY.version ||
    e.occurredAt !== w.clock.now ||
    !equal(
      Object.keys(p).sort(),
      [
        'policyVersion',
        'kind',
        'actorId',
        'event',
        ...(p.kind === 'control-offer' ? ['change'] : []),
        ...(p.kind === 'enable' && p.compatibleWithExits === true ? ['compatibleWithExits'] : []),
      ].sort(),
    )
  )
    throw Error('invalid-succession-world-packet');
  if (p.kind === 'enable') {
    const isFull = p.event.type === 'SuccessionControlExecutionsEnabled';
    const isCash = p.event.type === 'SuccessionPersonalCashEnabled';
    if (
      p.actorId !== 'system' ||
      !w.residentExits ||
      (isFull &&
        (w.successionControlExecutions ||
          (Object.keys(w.residentExits.records).length > 0 && p.compatibleWithExits !== true))) ||
      (isCash && !w.successionControlExecutions)
    )
      throw Error('succession-explicit-empty-activation-required');
    const next = {
      ...w,
      successionControlExecutions: applySuccessionControlExecutionEvent(
        isFull ? undefined : w.successionControlExecutions,
        p.event,
      ),
    };
    assertResidentSuccessionSnapshot(next);
    return next;
  }
  const state = enabled(w);
  if (p.kind === 'arrangement') {
    assertArrangementSource(w, p);
    const next = {
      ...w,
      residentExits: { ...state, arrangements: applySuccessionEvent(state.arrangements, p.event) },
    };
    assertResidentExitSnapshot(next);
    assertResidentSuccessionSnapshot(next);
    return next;
  }
  if (
    p.kind !== 'control-offer' ||
    p.event.type !== 'SuccessionControlOfferRecorded' ||
    p.actorId !== p.event.record.executorId ||
    p.event.record.at !== w.clock.now
  )
    throw Error('invalid-succession-control-execution-packet');
  assertSuccessionControlOfferSource(
    state.arrangements,
    p.event.record,
    residentSuccessionPorts(w),
  );
  const { request, authorization } = proofFor(w, p.event);
  if (!equal(p.change.request, request) || !equal(p.change.control.authorization, authorization))
    throw Error('succession-control-actual-effect-scope-mismatch');
  const successionControlExecutions = applySuccessionControlExecutionEvent(
      w.successionControlExecutions,
      p.event,
    ),
    effects = applyPrincipalResourceControlEffects(w, p.change),
    next = { ...effects, successionControlExecutions };
  assertResidentExitSnapshot(next);
  assertResidentSuccessionSnapshot(next);
  return next;
}
