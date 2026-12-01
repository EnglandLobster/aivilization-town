import { paidAsEarned } from '@aivilization/society';
import type { WorldProjection } from '@aivilization/world';
export function publicLaborDetails(w: WorldProjection, id: string) {
  const s = w.publicLabor?.process.sessions[id];
  if (!s) return undefined;
  // resident-public-labor-v3 (public-services-v1): paid as earned; what lapsed is not owed.
  if (paidAsEarned(w.publicLabor.process.policy))
    return {
      session: s,
      source: { kind: s.terms.sourceKind, id: s.terms.sourceId },
      earned: s.earnedMicros / 1e6,
      paidGross: s.paidMicros / 1e6,
      paidNet: (s.paidMicros - s.withheldMicros) / 1e6,
      tax: s.withheldMicros / 1e6,
      lapsed: (s.lapsedMicros ?? 0) / 1e6,
      ...(s.status === 'active'
        ? { stopWith: `town life stop-work --id ${s.id} --expected-revision ${s.revision}` }
        : {}),
      note: 'Public work is paid from the treasury as it happens, at each settlement; nothing is reserved. If the treasury cannot pay, the work ends there and the unpaid part lapses: it is not owed.',
    };
  return {
    session: s,
    source: { kind: s.terms.sourceKind, id: s.terms.sourceId },
    protectedGrossRemaining: (s.terms.grossMicros - s.paidMicros - s.refundedMicros) / 1e6,
    earned: s.earnedMicros / 1e6,
    paidGross: s.paidMicros / 1e6,
    paidNet: (s.paidMicros - s.withheldMicros) / 1e6,
    tax: s.withheldMicros / 1e6,
    returnedToTreasury: s.refundedMicros / 1e6,
    stopWith: `town life stop-work --id ${s.id} --expected-revision ${s.revision}`,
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
    earned: s.earnedMicros / 1e6,
    paidGross: s.paidMicros / 1e6,
    ...(paidAsEarned(state!.process.policy)
      ? { paidFrom: 'treasury-as-earned', lapsed: (s.lapsedMicros ?? 0) / 1e6 }
      : { protectedGrossRemaining: (s.terms.grossMicros - s.paidMicros) / 1e6 }),
    readWith: `town city observe --view labor --section ${s.id}`,
    stopWith: `town life stop-work --id ${s.id} --expected-revision ${s.revision}`,
  };
}
