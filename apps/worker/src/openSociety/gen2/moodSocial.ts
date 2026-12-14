import { RESIDENT_MOOD_V3_POLICY_VERSION } from '@aivilization/agent-runtime';
import { isUnresolvedDefault, outstandingLoanDebt } from '@aivilization/credit';
import { asAgentId } from '@aivilization/sim-core';
import { RESIDENT_MOOD_V3_TERMS, type ResidentMoodSocialInputs } from '@aivilization/society';
import type { UseSpaceConfig } from '@aivilization/industry';
import {
  industryUseSpaceConfigOf,
  useSpaceRequirementMatches,
  type OpeningObligationKind,
  type TownDefinition,
} from '@aivilization/world';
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
  const agreements = state.agreements;
  const obligations = (agreements?.openObligations ?? []).map((id) => agreements!.obligations[id]!);
  // A setback: an obligation of theirs that defaulted within the window (a fact that stays).
  const defaults = Object.values(agreements?.obligations ?? {}).filter(
    (o) => o.defaultedAt !== undefined,
  );
  const circumstances = definition.gen2?.circumstances;
  const kindOf = new Map(
    (circumstances?.obligations ?? []).map((entry) => [entry.contractId, entry.kind]),
  );
  const references = new Map(
    (circumstances?.referenceIncomes ?? []).map((entry) => [entry.residentId, entry.monthlyIncome]),
  );
  const socialNeed = manifest.policy.socialNeed;
  const needs = definition.gen2?.needs;
  const elapsed = Math.min(rules.incomeWindowMs, now);
  const result: Record<string, ResidentMoodSocialInputs> = {};
  for (const actorId of Object.keys(state.residents).sort()) {
    const agent = state.world.agents[actorId];
    if (agent === undefined) continue;
    const cash = Math.max(0, agent.balance);
    let owedSoon = 0;
    let overdue = false;
    let householdOwed = 0;
    for (const o of obligations) {
      if (o.debtorId !== actorId || o.content.kind !== 'money') continue;
      const outstanding = o.content.amountCents;
      const pressing = o.dueAt - now <= rules.dueHorizonMs;
      const late = o.status === 'defaulted';
      if (!pressing && !late) continue;
      owedSoon += outstanding;
      if (late) overdue = true;
      if (
        o.source.kind === 'utility' ||
        o.source.kind === 'lease' ||
        HOUSEHOLD_KINDS.has(kindOf.get(o.id) ?? 'private-loan')
      )
        householdOwed += outstanding;
    }
    // Town bank loans & defaults also weigh on debt pressure.
    const bank = state.world.bank;
    if (bank !== undefined) {
      const me = asAgentId(actorId);
      for (const loan of Object.values(bank.loans)) {
        if (loan.borrowerAgentId !== me) continue;
        const debt = outstandingLoanDebt(loan);
        if (debt > 0) owedSoon += debt;
        if (isUnresolvedDefault(loan)) overdue = true;
      }
    }
    const reference = references.get(actorId);
    const earned = earningsWithin(state.gen2, actorId, now, rules.incomeWindowMs);
    const reliefAt = state.gen2?.lastReliefAt?.[actorId];
    const injuryAt = state.gen2?.lastInjuryAt?.[actorId];
    const recentRelief = reliefAt !== undefined && reliefAt > now - rules.setback.windowMs;
    const recentInjury = injuryAt !== undefined && injuryAt > now - rules.setback.windowMs;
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
      recentSetback:
        recentInjury ||
        defaults.some(
          (o) => o.debtorId === actorId && o.defaultedAt! > now - rules.setback.windowMs,
        ),
      ...(needs === undefined
        ? {}
        : {
            unmetNeeds: unmetNeedsOf(
              state,
              needs,
              actorId,
              industryUseSpaceConfigOf(definition.industry),
            ).length,
          }),
      ...(recentRelief ? { recentRelief: true } : {}),
    };
  }
  return result;
}

/**
 * living-needs-v2: the categories a grown resident has nothing in use for now (a person category:
 * their own goods in use; a household category: anyone's who lives in the same home). Only an adult
 * or an elder is asked; a child is provided for by the household.
 */
export function unmetNeedsOf(
  state: OpenSocietyState,
  needs: NonNullable<NonNullable<TownDefinition['gen2']>['needs']>,
  actorId: string,
  useSpace?: UseSpaceConfig,
): readonly { readonly id: string; readonly label: string }[] {
  const stage = state.lifeCourse?.residents[actorId]?.stage;
  if (stage !== undefined && stage !== 'adult' && stage !== 'elder') return [];
  const agent = state.world.agents[actorId];
  if (agent === undefined) return [];
  const now = state.world.clock.now;
  const inUse = (id: string) =>
    (state.world.agents[id]?.durableGoods ?? [])
      .filter((lot) => lot.expiresAt > now)
      .map((lot) => lot.commodityName);
  const own = inUse(actorId);
  const home = agent.residenceLocationId;
  const household = [...own];
  if (home !== null && home !== undefined)
    for (const other of Object.values(state.world.agents))
      if (other.agentId !== actorId && other.residenceLocationId === home)
        household.push(...inUse(other.agentId));
  const matches = (
    definitionIds: readonly string[],
    requirement: (typeof needs.categories)[number]['requirement'],
  ) =>
    useSpace !== undefined &&
    definitionIds.some((definitionId) =>
      useSpaceRequirementMatches(useSpace, requirement, definitionId),
    );
  return needs.categories
    .filter(
      (category) => !matches(category.scope === 'person' ? own : household, category.requirement),
    )
    .map((category) => ({ id: category.id, label: category.label }));
}
