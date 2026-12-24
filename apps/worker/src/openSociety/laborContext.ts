import { activePublicLaborContext } from './publicLaborContext';
import type { WorldProjection } from '@aivilization/world';
/** Own work/creditor facts only; the employer's other employees and their finances stay out of this preview. */
export function ownLaborContext(world: WorldProjection, actorId: string) {
  const state = world.residentLabor;
  if (!state && !world.publicLabor) return undefined;
  const id = state?.process.activeByActor[actorId],
    s = id ? state?.process.sessions[id] : undefined;
  const claim = s ? world.enterprises[s.enterpriseId]?.earnedPayroll?.claims[s.id] : undefined;
  const unpaidCents = Object.values(world.enterprises)
    .flatMap((e) => Object.values(e.earnedPayroll?.claims ?? {}))
    .filter((c) => c.actorId === actorId)
    .reduce((sum, c) => sum + c.earnedCents - c.paidCents, 0);
  return {
    policyVersion:
      world.publicLabor?.configuration.policy.version ?? state!.configuration.policy.version,
    scope: world.publicLabor
      ? 'actual-private-and-prefunded-initial-public-work'
      : 'enterprise-employment-only-public-scenario-work-retains-its-recorded-policy',
    active: s
      ? {
          id: s.id,
          revision: s.revision,
          enterpriseId: s.enterpriseId,
          startedAt: s.startedAt,
          until: s.until,
          settledAt: s.settledAt,
          elapsedMs: s.elapsedMs,
          earned: claim?.earnedCents ?? 0,
          paidGross: claim?.paidCents ?? 0,
        }
      : (activePublicLaborContext(world, actorId) ?? null),
    ownUnpaid: unpaidCents,
  };
}
