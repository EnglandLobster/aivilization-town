import { type WorldProjection } from '@aivilization/world';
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
