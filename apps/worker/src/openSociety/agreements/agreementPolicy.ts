import { caseJudgeNow, type AgreementRules, type Case } from '@aivilization/agreements';
import type { TownDefinition, WorldCommandPolicies, WorldProjection } from '@aivilization/world';
import { ToolRefusal } from '../arguments';

const DAY_MS = 86_400_000;

/** The town calendar's day; a town without a calendar keeps 24 simulated hours. */
export const dayLengthOf = (policies: Pick<WorldCommandPolicies, 'calendar'>): number =>
  policies.calendar?.dayLengthMs ?? DAY_MS;

/** The definition's `gen2.agreements` terms in engine units. */
export function agreementRulesOf(
  definition: Pick<TownDefinition, 'gen2'>,
  policies: Pick<WorldCommandPolicies, 'calendar'>,
): AgreementRules {
  const terms = definition.gen2?.agreements;
  if (terms === undefined) throw new ToolRefusal('agreements-not-enabled');
  const hour = dayLengthOf(policies) / 24;
  return {
    maxOpenProposals: terms.maxOpenProposals,
    defaultProposalMs: terms.defaultProposalHours * hour,
    maxProposalMs: terms.maxProposalHours * hour,
    graceMs: Math.round(terms.defaultGraceHours * hour),
    remedies: terms.remedies,
  };
}

/**
 * The town's judge now: the holder of an office that may rule cases (town-courts), not one of
 * `parties`. Undefined when the seat is empty or the town has no court.
 */
export function courtJudgeOf(
  world: WorldProjection,
  parties: readonly string[],
): string | undefined {
  const offices = world.publicGovernance?.authority.offices;
  for (const office of offices?.offices ?? []) {
    if (!office.actions.includes('rule-case')) continue;
    const holder = offices!.seats[office.id]?.holder?.residentId;
    if (holder !== undefined && !parties.includes(holder)) return holder;
  }
  return undefined;
}

/** Whether the town has a court: an office that may rule cases, held or vacant. */
export function townHasCourt(world: WorldProjection): boolean {
  return (world.publicGovernance?.authority.offices?.offices ?? []).some((office) =>
    office.actions.includes('rule-case'),
  );
}

/** Who may rule this case now: its arbitrator, or the court's judge sitting now (not a party). */
export function caseJudgeOf(world: WorldProjection, c: Case): string | undefined {
  return caseJudgeNow(
    c,
    c.judgeKind === 'court' ? courtJudgeOf(world, [c.filerId, c.respondentId]) : undefined,
  );
}

/**
 * Who acts for the town in its own claims (opening-tenure-v1 follow-up): the holder of the office
 * that pays from the treasury (the mayor). Undefined while that seat is vacant: the town's cases
 * are the town's (filed as `public`), so they wait, as a court case waits for a judge.
 */
export function townRepresentativeOf(world: WorldProjection): string | undefined {
  const offices = world.publicGovernance?.authority.offices;
  for (const office of offices?.offices ?? []) {
    if (!office.actions.includes('pay')) continue;
    const holder = offices!.seats[office.id]?.holder?.residentId;
    if (holder !== undefined) return holder;
  }
  return undefined;
}
