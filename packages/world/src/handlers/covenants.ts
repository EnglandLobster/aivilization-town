/**
 * `restrictive-covenants-v1` world handlers (RFC W3 §4 D8, invariant 8).
 *
 * Registration happens after both parties consented to the exact clause; the beneficiary pays the
 * agreed consideration to the restricted party in the same commit. A breach is a recorded fact,
 * never a blocked act. Relief exists only as a decision by the named adjudicator or a sitting judge
 * who is not a party: the award moves from the restricted party into a court custody account (the
 * money stays in circulation) and out to the beneficiary at enforcement, after the appeal window.
 * The code never decides that a breach happened, never sets the amount and never punishes.
 */
import {
  decideCovenantRelief,
  recordCovenantBreach,
  registerCovenant,
  type RestrictiveCovenant,
  type RestrictiveCovenantTerms,
} from '@aivilization/authority';
import type { WorldProjection } from '../projection';
import {
  readW3InstitutionState,
  type CovenantBreachFact,
  type CovenantRegisteredFact,
} from '../w3InstitutionSidecar';
import {
  custodyOf,
  custodyOpenFacts,
  custodyReleaseFact,
  eventBuilder,
  isSittingJudge,
  knownParty,
  partyBalance,
  rejected,
  transfer,
  type W3Command,
  type W3HandlerResult,
} from './custody';
import { insolvencyStayActiveFor } from './insolvency';

export function handleCovenantRegisterCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly covenant: RestrictiveCovenant;
  readonly terms: RestrictiveCovenantTerms;
  readonly adjudicatorId: string;
  readonly damagesCap: number;
}): W3HandlerResult {
  for (const partyId of [...input.covenant.partyIds, input.adjudicatorId])
    if (!knownParty(input.projection, partyId)) return rejected('covenant:unknown-party');
  const decided = registerCovenant(readW3InstitutionState(input.projection)?.covenants ?? {}, {
    covenant: input.covenant,
    terms: input.terms,
    adjudicatorId: input.adjudicatorId,
    damagesCap: input.damagesCap,
  });
  if (!decided.accepted) return rejected(`covenant:${decided.reason}`);
  const [restrictedId, beneficiaryId] = input.covenant.partyIds;
  const consideration = decided.value.consideration;
  if (consideration > 0 && partyBalance(input.projection, beneficiaryId) + 1e-9 < consideration)
    return rejected('covenant:beneficiary-insufficient-funds');
  const transaction =
    consideration > 0
      ? transfer(
          input.projection,
          `${input.command.id}:covenant-consideration`,
          'covenant-consideration',
          beneficiaryId,
          [{ partyId: restrictedId, amount: consideration }],
        )
      : undefined;
  const builder = eventBuilder(input.command);
  const fact: CovenantRegisteredFact = {
    covenant: input.covenant,
    adjudicatorId: input.adjudicatorId,
    damagesCap: input.damagesCap,
    consideration,
    ...(transaction === undefined ? {} : { transaction }),
  };
  builder.push('CovenantRegistered', fact);
  return {
    status: 'accepted',
    events: builder.events,
    data: { covenantId: input.covenant.covenantId, consideration },
  };
}

export function handleCovenantBreachCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly covenantId: string;
  readonly breachId: string;
  readonly factRefs: readonly string[];
}): W3HandlerResult {
  const decided = recordCovenantBreach(readW3InstitutionState(input.projection)?.covenants ?? {}, {
    covenantId: input.covenantId,
    breachId: input.breachId,
    recordedBy: input.command.actorId,
    factRefs: input.factRefs,
    at: input.command.issuedAt,
  });
  if (!decided.accepted) return rejected(`covenant:${decided.reason}`);
  const builder = eventBuilder(input.command);
  const fact: CovenantBreachFact = {
    covenantId: input.covenantId,
    breachId: input.breachId,
    factRefs: decided.value.factRefs,
    at: input.command.issuedAt,
    breach: decided.value,
  };
  builder.push('CovenantBreachRecorded', fact);
  return {
    status: 'accepted',
    events: builder.events,
    data: { covenantId: input.covenantId, breachId: input.breachId },
  };
}

/** The adjudicator (or a judge) awards an amount inside the agreed cap; it goes into custody. */
export function handleCovenantReliefCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly covenantId: string;
  readonly breachId: string;
  readonly amount: number;
}): W3HandlerResult {
  const covenants = readW3InstitutionState(input.projection)?.covenants ?? {};
  const record = covenants[input.covenantId];
  if (record === undefined) return rejected('covenant:unknown');
  const [restrictedId, beneficiaryId] = record.covenant.partyIds;
  if (insolvencyStayActiveFor(input.projection, restrictedId))
    return rejected('covenant:insolvency-stay');
  const awardId = `${input.covenantId}:${input.breachId}`;
  const decided = decideCovenantRelief(covenants, {
    covenantId: input.covenantId,
    breachId: input.breachId,
    awardId,
    decidedBy: input.command.actorId,
    isSittingJudge: isSittingJudge(input.projection, input.command.actorId, input.command.issuedAt),
    amount: input.amount,
    payerBalance: partyBalance(input.projection, restrictedId),
    at: input.command.issuedAt,
  });
  if (!decided.accepted) return rejected(`covenant:${decided.reason}`);
  const builder = eventBuilder(input.command);
  const opened = custodyOpenFacts(input.projection, builder, {
    command: input.command,
    subjectKind: 'adjudication',
    subjectId: awardId,
    releaserIds: [input.command.actorId],
    deposits: [
      {
        payerId: restrictedId,
        amount: decided.value.amount,
        extra: { covenantAward: { ...decided.value, covenantId: input.covenantId } },
      },
    ],
  });
  if (!opened.accepted) return rejected(`covenant:${opened.reason}`);
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      awardId,
      custodyId: opened.custodyId,
      amount: decided.value.amount,
      payeeId: beneficiaryId,
    },
  };
}

/** After the appeal window, the award leaves custody for the beneficiary and the account closes. */
export function handleCovenantEnforceCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly covenantId: string;
  readonly breachId: string;
  readonly appealWindowMs: number;
}): W3HandlerResult {
  const record = readW3InstitutionState(input.projection)?.covenants?.[input.covenantId];
  if (record === undefined) return rejected('covenant:unknown');
  const award = record.awards.find((entry) => entry.breachId === input.breachId);
  if (award === undefined) return rejected('covenant:no-award');
  if (award.enforcedAt !== undefined) return rejected('covenant:already-enforced');
  const participants = [...record.covenant.partyIds, award.decidedBy];
  if (!participants.includes(input.command.actorId)) return rejected('covenant:not-a-participant');
  if (input.command.issuedAt < award.at + input.appealWindowMs)
    return rejected('covenant:appeal-window-open');
  const beneficiaryId = record.covenant.partyIds[1];
  const builder = eventBuilder(input.command);
  const released = custodyReleaseFact(input.projection, builder, {
    command: input.command,
    custodyId: custodyOf('adjudication', award.awardId),
    by: input.command.actorId,
    allocation: [{ partyId: beneficiaryId, amount: award.amount }],
    procedural: true,
    close: true,
    extra: { covenantAward: { ...award, covenantId: input.covenantId } },
  });
  if (!released.accepted) return rejected(`covenant:${released.reason}`);
  return {
    status: 'accepted',
    events: builder.events,
    data: { awardId: award.awardId, paid: award.amount, payeeId: beneficiaryId },
  };
}
