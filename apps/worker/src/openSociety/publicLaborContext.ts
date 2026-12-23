import { publicServiceBalance, type WorldProjection } from '@aivilization/world';
export function publicLaborDetails(w: WorldProjection, id: string) {
  const s = w.publicLabor?.process.sessions[id];
  if (!s) return undefined;
  return {
    session: s,
    source: { kind: s.terms.sourceKind, id: s.terms.sourceId },
    protectedGrossRemaining: s.terms.grossCents - s.paidCents - s.refundedCents,
    earned: s.earnedCents,
    paidGross: s.paidCents,
    paidNet: s.paidCents - s.withheldCents,
    tax: s.withheldCents,
    returnedToTreasury: s.refundedCents,
    note: 'Initial public employment, not resident-created procurement. Gross wage is protected in treasury-funded escrow before work. Actual wages pay automatically; no separate claim or product is created.',
  };
}
export function activePublicLaborContext(w: WorldProjection, actorId: string) {
  const state = w.publicLabor,
    id = state?.process.activeByActor[actorId],
    s = id ? state?.process.sessions[id] : undefined;
  if (!s) return undefined;
  return {
    id: s.id,
    revision: s.revision,
    sourceKind: s.terms.sourceKind,
    startedAt: s.startedAt,
    until: s.until,
    settledAt: s.settledAt,
    elapsedMs: s.elapsedMs,
    earned: s.earnedCents,
    paidGross: s.paidCents,
    protectedGrossRemaining: s.terms.grossCents - s.paidCents,
  };
}
