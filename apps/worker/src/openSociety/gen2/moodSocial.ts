import { RESIDENT_MOOD_V3_POLICY_VERSION } from '@aivilization/agent-runtime';
import { RESIDENT_MOOD_V3_TERMS, type ResidentMoodSocialInputs } from '@aivilization/society';
import type { OpeningObligationKind, TownDefinition } from '@aivilization/world';
import { socialNeedView } from '../socialNeed/socialNeed';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { earningsWithin } from './earnings';

const DAY_MS = 86_400_000;
const HOUSEHOLD_KINDS: ReadonlySet<OpeningObligationKind> = new Set([
  'school-fee',
  'medicine',
  'rent-arrears',
]);

/**
 * resident-mood-v3's application adapter: each present resident's social situation, read from
 * committed state at the start of a time advance (the world settles mood from it, constant over
 * the advance). Every value is a fold of facts with one rule for everyone; nothing is a score.
 */
export function moodSocialByAgent(
  state: OpenSocietyState,
  manifest: Pick<OpenSocietyManifest, 'policy'>,
  definition: TownDefinition,
): Readonly<Record<string, ResidentMoodSocialInputs>> | undefined {
  if (manifest.policy.mood?.version !== RESIDENT_MOOD_V3_POLICY_VERSION) return undefined;
  const rules = RESIDENT_MOOD_V3_TERMS.social;
  const now = state.world.clock.now;
  const loans = Object.values(state.w1?.loans.loans ?? {});
  const breaches = state.w1?.loans.breaches ?? [];
  const circumstances = definition.gen2?.circumstances;
  const kindOf = new Map(
    (circumstances?.obligations ?? []).map((entry) => [entry.contractId, entry.kind]),
  );
  const references = new Map(
    (circumstances?.referenceIncomes ?? []).map((entry) => [entry.residentId, entry.monthlyIncome]),
  );
  const socialNeed = manifest.policy.socialNeed;
  const elapsed = Math.min(rules.incomeWindowMs, now);
  const result: Record<string, ResidentMoodSocialInputs> = {};
  for (const actorId of Object.keys(state.residents).sort()) {
    const agent = state.world.agents[actorId];
    if (agent === undefined) continue;
    const cash = Math.max(0, agent.balance);
    let owedSoon = 0;
    let overdue = false;
    let householdOwed = 0;
    for (const loan of loans) {
      if (loan.status !== 'active' || loan.terms.contract.borrowerId !== actorId) continue;
      const outstanding = loan.principalOutstanding + loan.accruedInterest;
      const pressing = loan.terms.contract.dueAt - now <= rules.dueHorizonMs;
      const late = loan.missedMovements > 0;
      if (!pressing && !late) continue;
      owedSoon += outstanding;
      if (late) overdue = true;
      if (HOUSEHOLD_KINDS.has(kindOf.get(loan.terms.contract.contractId) ?? 'private-loan'))
        householdOwed += outstanding;
    }
    const reference = references.get(actorId);
    const earned = earningsWithin(state.gen2, actorId, now, rules.incomeWindowMs);
    result[actorId] = {
      debtDueRatio: owedSoon === 0 ? 0 : owedSoon / (cash + owedSoon),
      overdue,
      householdShortfall: householdOwed > cash,
      ...(socialNeed === undefined
        ? {}
        : { company: socialNeedView(state, actorId, socialNeed, undefined).company }),
      ...(reference === undefined || !(reference > 0) || elapsed < DAY_MS
        ? {}
        : { incomeVsReference: (earned * (30 * DAY_MS)) / elapsed / reference - 1 }),
      recentSetback: breaches.some(
        (breach) => breach.partyId === actorId && breach.at > now - rules.setback.windowMs,
      ),
    };
  }
  return result;
}
