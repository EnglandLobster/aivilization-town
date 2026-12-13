/**
 * `constitution-grammar-v1` world handlers (RFC W3 §4 D6, invariants 6 and 11).
 *
 * The constitution changes only through its own procedure: propose (the higher law checked at
 * promulgation; a violation is refused and the refusal is a committed fact), ballots during the
 * public notice, then the outcome when the notice ends (an amendment checked again at execution
 * before it takes effect). The same procedure passes debt resolutions. A town's first constitution
 * fact carries the opening constitution, so a town that never uses the procedure keeps no state.
 */
import {
  CONSTITUTION_GRAMMAR_VERSION,
  decideAmendmentProposal,
  decideDebtResolutionProposal,
  decideMeasureBallot,
  decideMeasureOutcome,
  openingConstitution,
  type ConstitutionAmendment,
  type ConstitutionMeasure,
  type ConstitutionState,
  type ConstitutionTerms,
  type DebtResolutionTerms,
  type HigherLawTerms,
} from '@aivilization/governance';
import type { WorldProjection } from '../projection';
import {
  readW3InstitutionState,
  type ConstitutionAmendedFact,
  type ConstitutionRefusedFact,
} from '../w3InstitutionSidecar';
import {
  electorateOf,
  eventBuilder,
  rejected,
  sittingHoldersOf,
  type W3Command,
  type W3HandlerResult,
} from './custody';

/** The committed constitution, or the opening one a town's first fact will carry. */
export function constitutionStateOf(
  projection: WorldProjection,
  terms: ConstitutionTerms,
): { readonly state: ConstitutionState; readonly opening?: ConstitutionState } {
  const committed = readW3InstitutionState(projection)?.constitution;
  if (committed !== undefined) return { state: committed };
  const opening = openingConstitution(terms);
  return { state: opening, opening };
}

/** The amendment shape a measure's facts carry (a resolution names no components). */
function measureAmendment(measure: ConstitutionMeasure): ConstitutionAmendment {
  return (
    measure.amendment ?? {
      version: CONSTITUTION_GRAMMAR_VERSION,
      amendmentId: measure.measureId,
      proposerId: measure.proposerId,
      components: [],
      publicNoticeDays: measure.publicNoticeDays,
      supermajorityBps: measure.supermajorityBps,
      proposedAt: measure.proposedAt,
    }
  );
}

function pushMeasure(
  builder: ReturnType<typeof eventBuilder>,
  measure: ConstitutionMeasure,
  at: number,
  opening: ConstitutionState | undefined,
  ballot?: { readonly voterId: string; readonly approve: boolean },
): void {
  const fact: ConstitutionAmendedFact = {
    amendment: measureAmendment(measure),
    at,
    measure,
    ...(opening === undefined ? {} : { opening }),
    ...(ballot === undefined ? {} : { ballot }),
  };
  builder.push('ConstitutionAmended', fact);
}

export function handleConstitutionProposeCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: ConstitutionTerms;
  readonly higherLaw: HigherLawTerms;
  readonly amendment: ConstitutionAmendment;
  readonly repeals: readonly string[];
  readonly retroactiveFrom?: number;
}): W3HandlerResult {
  const { state, opening } = constitutionStateOf(input.projection, input.terms);
  const decided = decideAmendmentProposal(state, {
    amendment: input.amendment,
    repeals: input.repeals,
    ...(input.retroactiveFrom === undefined ? {} : { retroactiveFrom: input.retroactiveFrom }),
    terms: input.terms,
    higherLaw: input.higherLaw,
    electorate: electorateOf(input.projection),
  });
  const builder = eventBuilder(input.command);
  if (!decided.accepted) {
    if (!('refusal' in decided)) return rejected(`constitution:${decided.reason}`);
    // A higher-law violation is refused and the refusal stays a public fact.
    const fact: ConstitutionRefusedFact = {
      amendmentId: decided.refusal.measureId,
      ruleId: decided.refusal.ruleId,
      reason: decided.refusal.reason,
      at: decided.refusal.at,
      stage: decided.refusal.stage,
      ...(opening === undefined ? {} : { opening }),
    };
    builder.push('ConstitutionAmendmentRefused', fact);
    return {
      status: 'accepted',
      events: builder.events,
      data: {
        measureId: fact.amendmentId,
        refused: true,
        ruleId: fact.ruleId,
        reason: fact.reason,
      },
    };
  }
  pushMeasure(builder, decided.value, input.command.issuedAt, opening);
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      measureId: decided.value.measureId,
      noticeEndsAt: decided.value.proposedAt + decided.value.publicNoticeDays * 86_400_000,
    },
  };
}

export function handleDebtResolutionProposeCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: ConstitutionTerms;
  readonly measureId: string;
  readonly resolution: DebtResolutionTerms;
}): W3HandlerResult {
  const { state, opening } = constitutionStateOf(input.projection, input.terms);
  const decided = decideDebtResolutionProposal(state, {
    measureId: input.measureId,
    proposerId: input.command.actorId,
    resolution: input.resolution,
    at: input.command.issuedAt,
    terms: input.terms,
    authorizedProposer: sittingHoldersOf(
      input.projection,
      'issue-debt',
      input.command.issuedAt,
      input.terms,
    ).includes(input.command.actorId),
  });
  if (!decided.accepted) return rejected(`constitution:${decided.reason}`);
  const builder = eventBuilder(input.command);
  pushMeasure(builder, decided.value, input.command.issuedAt, opening);
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      measureId: input.measureId,
      noticeEndsAt: decided.value.proposedAt + decided.value.publicNoticeDays * 86_400_000,
    },
  };
}

export function handleConstitutionBallotCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: ConstitutionTerms;
  readonly measureId: string;
  readonly approve: boolean;
}): W3HandlerResult {
  const { state } = constitutionStateOf(input.projection, input.terms);
  const decided = decideMeasureBallot(state, {
    measureId: input.measureId,
    voterId: input.command.actorId,
    approve: input.approve,
    at: input.command.issuedAt,
    electorate: electorateOf(input.projection),
  });
  if (!decided.accepted) return rejected(`constitution:${decided.reason}`);
  const builder = eventBuilder(input.command);
  pushMeasure(
    builder,
    state.measures[input.measureId]!,
    input.command.issuedAt,
    undefined,
    decided.value,
  );
  return {
    status: 'accepted',
    events: builder.events,
    data: { measureId: input.measureId, approve: input.approve },
  };
}

export function handleConstitutionDecideCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: ConstitutionTerms;
  readonly higherLaw: HigherLawTerms;
  readonly measureId: string;
}): W3HandlerResult {
  const { state } = constitutionStateOf(input.projection, input.terms);
  const decided = decideMeasureOutcome(state, {
    measureId: input.measureId,
    at: input.command.issuedAt,
    higherLaw: input.higherLaw,
  });
  const builder = eventBuilder(input.command);
  if (!decided.accepted) {
    if (!('refusal' in decided)) return rejected(`constitution:${decided.reason}`);
    const fact: ConstitutionRefusedFact = {
      amendmentId: decided.refusal.measureId,
      ruleId: decided.refusal.ruleId,
      reason: decided.refusal.reason,
      at: decided.refusal.at,
      stage: decided.refusal.stage,
    };
    builder.push('ConstitutionAmendmentRefused', fact);
    return {
      status: 'accepted',
      events: builder.events,
      data: { measureId: input.measureId, refused: true, ruleId: fact.ruleId, stage: fact.stage },
    };
  }
  pushMeasure(builder, decided.value, input.command.issuedAt, undefined);
  const ballots = Object.values(decided.value.ballots);
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      measureId: input.measureId,
      phase: decided.value.phase,
      approvals: ballots.filter(Boolean).length,
      ballots: ballots.length,
    },
  };
}
