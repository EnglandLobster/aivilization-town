import { caseJudgeNow, type AgreementRules, type Case } from '@aivilization/agreements';
import { enterpriseMayOperate } from '@aivilization/enterprise';
import {
  isAgentOnOutwork,
  isResidentPresent,
  parseEnterprisePartyId,
  type TownDefinition,
  type WorldCommandPolicies,
  type WorldProjection,
} from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { PUBLIC_CREDITOR } from '../housing/publicRent';
import type { OpenSocietyState } from '../types';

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

/** The same, as an agreement's proposal takes it. */
export function townActor(state: Pick<OpenSocietyState, 'world'>): {
  readonly townActorId?: string;
} {
  const townActorId = townRepresentativeOf(state.world);
  return townActorId === undefined ? {} : { townActorId };
}

/** Whoever answers for a party: a resident for themselves, an owner for their firm, the mayor for the town. */
export const personOfParty = (world: WorldProjection, partyId: string): string =>
  (partyId === PUBLIC_CREDITOR ? townRepresentativeOf(world) : undefined) ??
  String(world.enterprises[parseEnterprisePartyId(partyId) ?? '']?.ownerAgentId ?? partyId);

/** Whether somebody is in town to sit in court: not away at work, nor in another town. */
export const sitsHere = (world: WorldProjection, id: string): boolean =>
  world.agents[id] !== undefined && isResidentPresent(world, id) && !isAgentOnOutwork(world, id);

/**
 * The town's judge now: the holder of an office that may rule cases (town-courts), not one of
 * `parties`. Undefined when the seat is empty, its holder is away, or the town has no court.
 */
export function courtJudgeOf(
  world: WorldProjection,
  parties: readonly string[],
): string | undefined {
  const offices = world.publicGovernance?.authority.offices;
  for (const office of offices?.offices ?? []) {
    if (!office.actions.includes('rule-case')) continue;
    const holder = offices!.seats[office.id]?.holder?.residentId;
    // Whoever runs a firm is a party to its case.
    if (
      holder !== undefined &&
      sitsHere(world, holder) &&
      !parties.some((id) => personOfParty(world, id) === holder)
    )
      return holder;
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

/**
 * The account parties `actorId` may bind in a contract: themselves, the active enterprises they
 * manage, and the town public account when they are its representative (the mayor). Menu/read
 * models use the same set as the write boundary so a manager or mayor sees what they signed.
 */
export function partyIdsFor(state: OpenSocietyState, actorId: string): string[] {
  const ids = [actorId];
  if (townRepresentativeOf(state.world) === actorId) ids.push(PUBLIC_CREDITOR);
  const enterprises = Object.values(state.world.enterprises)
    .filter(
      (enterprise) =>
        enterprise.status === 'active' && enterpriseMayOperate(enterprise, actorId, 'trade'),
    )
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
  for (const enterprise of enterprises) ids.push(`enterprise:${enterprise.enterpriseId}`);
  return ids;
}
