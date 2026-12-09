/**
 * `skill-tiers-v2` world command handlers (W2a Track H).
 *
 * The handler reads the definition's five-tier terms and the committed ledger, calls the pure
 * register, and emits the frozen W2a facts. It owns no rule of its own: practice thresholds,
 * apprenticeship conversion, classroom admission and exam gates are the register's decisions.
 *
 * Money: a vocational fee is a balanced transfer from the trainee's account to the classroom's
 * account; the applier moves it with the session.
 */
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  decideApprenticePracticeV2,
  decideApprenticeshipAgreement,
  decideEducationV2,
  decideExamV2,
  decidePracticeV2,
  decideVocationalTraining,
  isSkillTierV2,
  type ApprenticeshipTerms,
  type SkillTierV2Event,
  type SkillTierV2Ledger,
  type SkillTiersV2Terms,
} from '@aivilization/society';
import type { W2AEventPayloadByType, W2aEventType } from '../w2aEvents';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import { skillTierV2ProjectionOf } from '../hApplier';

export type HCommand<TPayload> = {
  readonly id: string;
  readonly simulationId: string;
  readonly actorId?: string;
  readonly issuedAt: number;
  readonly payload: TPayload;
};

export type HHandlerResult =
  | { readonly status: 'accepted'; readonly events: readonly WorldEvent[] }
  | { readonly status: 'rejected'; readonly reason: string };

const rejected = (reason: string): HHandlerResult => ({ status: 'rejected', reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

function hEvent<T extends W2aEventType>(
  command: HCommand<unknown>,
  offset: number,
  nextSequence: number,
  type: T,
  payload: W2AEventPayloadByType[T],
): Extract<WorldEvent, { readonly type: T }> {
  return createEventEnvelope({
    id: `${command.id}:event:${offset}`,
    simulationId: command.simulationId,
    commandId: command.id,
    type,
    payload,
    occurredAt: command.issuedAt,
    sequence: nextSequence + offset,
  }) as Extract<WorldEvent, { readonly type: T }>;
}

/** Fold the committed slice back into the pure register's ledger. */
export function skillTierV2LedgerOf(
  projection: WorldProjection,
  terms: SkillTiersV2Terms,
): SkillTierV2Ledger {
  const state = skillTierV2ProjectionOf(projection);
  return {
    terms: structuredClone(terms),
    qualifications: state === undefined ? [] : Object.values(state.qualifications),
    practiceHours: state?.practiceHours ?? {},
    trainingHours: state?.trainingHours ?? {},
    apprenticeships: state?.apprenticeships ?? {},
    vocationalSessions: state?.vocationalSessions ?? {},
  };
}

function mapDomainEvents(
  command: HCommand<unknown>,
  nextSequence: number,
  events: readonly SkillTierV2Event[],
  extras: {
    readonly vocationalTransaction?: W2AEventPayloadByType['VocationalTrainingCompleted']['transaction'];
  } = {},
): readonly WorldEvent[] {
  return events.map((event, offset) => {
    if (event.type === 'ApprenticeshipAgreed')
      return hEvent(command, offset, nextSequence, 'ApprenticeshipAgreed', {
        apprenticeshipId: event.apprenticeshipId,
        terms: event.terms,
        at: event.at,
      });
    if (event.type === 'SkillTierPracticeV2Recorded')
      return hEvent(command, offset, nextSequence, 'SkillTierPracticeV2Recorded', {
        residentId: event.residentId,
        industryTag: event.industryTag,
        hours: event.hours,
        accumulatedHours: event.accumulatedHours,
        at: event.at,
        ...(event.apprenticeshipId === undefined
          ? {}
          : { apprenticeshipId: event.apprenticeshipId }),
        ...(event.masterPresent === undefined ? {} : { masterPresent: event.masterPresent }),
        ...(event.countedTrainingHours === undefined
          ? {}
          : { countedTrainingHours: event.countedTrainingHours }),
        ...(event.accumulatedTrainingHours === undefined
          ? {}
          : { accumulatedTrainingHours: event.accumulatedTrainingHours }),
      });
    if (event.type === 'SkillTierCertificateV2Granted')
      return hEvent(command, offset, nextSequence, 'SkillTierCertificateV2Granted', {
        qualification: event.qualification,
        evidence: event.evidence,
      });
    return hEvent(command, offset, nextSequence, 'VocationalTrainingCompleted', {
      sessionId: event.session.sessionId,
      classroomId: event.session.classroomId,
      traineeId: event.session.traineeId,
      industryTag: event.session.industryTag,
      tier: event.session.tier,
      hours: event.session.hours,
      fee: event.session.fee,
      at: event.session.at,
      ...(extras.vocationalTransaction === undefined
        ? {}
        : { transaction: extras.vocationalTransaction }),
      ...(event.qualification === undefined ? {} : { qualification: event.qualification }),
    });
  });
}

/** Record practice under the definition's five-tier policy. */
export function handleSkillTierV2PracticeCommand(input: {
  readonly command: HCommand<unknown>;
  readonly projection: WorldProjection;
  readonly terms: SkillTiersV2Terms;
  readonly nextSequence: number;
}): HHandlerResult {
  const payload = input.command.payload as {
    residentId?: unknown;
    industryTag?: unknown;
    hours?: unknown;
  };
  if (!isName(payload.residentId) || !isName(payload.industryTag))
    return rejected('skill-tier-v2:invalid-identity');
  if (typeof payload.hours !== 'number') return rejected('skill-tier-v2:invalid-hours');
  const decision = decidePracticeV2({
    ledger: skillTierV2LedgerOf(input.projection, input.terms),
    residentId: payload.residentId,
    industryTag: payload.industryTag,
    hours: payload.hours,
    at: input.command.issuedAt,
  });
  if (!decision.accepted) return rejected(decision.reason);
  return {
    status: 'accepted',
    events: mapDomainEvents(input.command, input.nextSequence, decision.events),
  };
}

/** Record supervised practice under an apprenticeship agreement. */
export function handleApprenticePracticeV2Command(input: {
  readonly command: HCommand<unknown>;
  readonly projection: WorldProjection;
  readonly terms: SkillTiersV2Terms;
  readonly nextSequence: number;
}): HHandlerResult {
  const payload = input.command.payload as {
    masterId?: unknown;
    apprenticeId?: unknown;
    industryTag?: unknown;
    hours?: unknown;
    masterPresent?: unknown;
  };
  if (!isName(payload.masterId) || !isName(payload.apprenticeId) || !isName(payload.industryTag))
    return rejected('skill-tier-v2:invalid-identity');
  if (typeof payload.hours !== 'number') return rejected('skill-tier-v2:invalid-hours');
  if (typeof payload.masterPresent !== 'boolean')
    return rejected('skill-tier-v2:invalid-master-present');
  const decision = decideApprenticePracticeV2({
    ledger: skillTierV2LedgerOf(input.projection, input.terms),
    masterId: payload.masterId,
    apprenticeId: payload.apprenticeId,
    industryTag: payload.industryTag,
    hours: payload.hours,
    masterPresent: payload.masterPresent,
    at: input.command.issuedAt,
  });
  if (!decision.accepted) return rejected(decision.reason);
  return {
    status: 'accepted',
    events: mapDomainEvents(input.command, input.nextSequence, decision.events),
  };
}

/** Record an apprenticeship agreement (a job agreement with a training obligation). */
export function handleApprenticeshipAgreementCommand(input: {
  readonly command: HCommand<{ readonly terms?: unknown }>;
  readonly projection: WorldProjection;
  readonly terms: SkillTiersV2Terms;
  readonly nextSequence: number;
}): HHandlerResult {
  const terms = input.command.payload.terms as ApprenticeshipTerms | undefined;
  if (terms === undefined) return rejected('skill-tier-v2:missing-agreement');
  const decision = decideApprenticeshipAgreement({
    ledger: skillTierV2LedgerOf(input.projection, input.terms),
    terms,
    at: input.command.issuedAt,
  });
  if (!decision.accepted) return rejected(decision.reason);
  return {
    status: 'accepted',
    events: mapDomainEvents(input.command, input.nextSequence, decision.events),
  };
}

/** A vocational-training process on classroom capacity that targets one tier. */
export function handleVocationalTrainingCommand(input: {
  readonly command: HCommand<unknown>;
  readonly projection: WorldProjection;
  readonly terms: SkillTiersV2Terms;
  readonly nextSequence: number;
}): HHandlerResult {
  const payload = input.command.payload as {
    sessionId?: unknown;
    classroomId?: unknown;
    traineeId?: unknown;
    industryTag?: unknown;
    tier?: unknown;
    hours?: unknown;
    fee?: unknown;
    capacity?: unknown;
    seats?: unknown;
    payeeId?: unknown;
  };
  if (
    !isName(payload.sessionId) ||
    !isName(payload.classroomId) ||
    !isName(payload.traineeId) ||
    !isName(payload.industryTag)
  )
    return rejected('skill-tier-v2:invalid-identity');
  if (!isSkillTierV2(payload.tier)) return rejected('skill-tier-v2:invalid-tier');
  if (
    typeof payload.hours !== 'number' ||
    typeof payload.fee !== 'number' ||
    typeof payload.capacity !== 'number' ||
    typeof payload.seats !== 'number'
  )
    return rejected('skill-tier-v2:invalid-amount');
  if (payload.seats <= 0 || payload.seats > payload.capacity)
    return rejected('skill-tier-v2:classroom-full');
  if (payload.fee > 0) {
    const payer = input.projection.agents[payload.traineeId];
    if (payer === undefined) return rejected(`skill-tier-v2:unknown-trainee:${payload.traineeId}`);
    if (payer.balance < payload.fee) return rejected('skill-tier-v2:insufficient-fee');
    if (!isName(payload.payeeId)) return rejected('skill-tier-v2:missing-payee');
    if (
      input.projection.agents[payload.payeeId] === undefined &&
      input.projection.enterprises[payload.payeeId] === undefined
    )
      return rejected(`skill-tier-v2:unknown-payee:${payload.payeeId}`);
  }
  const decision = decideVocationalTraining({
    ledger: skillTierV2LedgerOf(input.projection, input.terms),
    sessionId: payload.sessionId,
    classroomId: payload.classroomId,
    traineeId: payload.traineeId,
    industryTag: payload.industryTag,
    tier: payload.tier,
    hours: payload.hours,
    fee: payload.fee,
    at: input.command.issuedAt,
  });
  if (!decision.accepted) return rejected(decision.reason);
  const vocationalTransaction =
    payload.fee > 0 && isName(payload.payeeId)
      ? createMoneyTransfer({
          transactionId: `${input.command.id}:fee`,
          reason: 'vocational-training-fee',
          from: economicAccount('agent', payload.traineeId),
          to:
            input.projection.enterprises[payload.payeeId] === undefined
              ? economicAccount('agent', payload.payeeId)
              : economicAccount('enterprise', payload.payeeId),
          amount: payload.fee,
        })
      : undefined;
  return {
    status: 'accepted',
    events: mapDomainEvents(input.command, input.nextSequence, decision.events, {
      ...(vocationalTransaction === undefined ? {} : { vocationalTransaction }),
    }),
  };
}

/** A passed exam at an exam-gated tier. */
export function handleSkillTierV2ExamCommand(input: {
  readonly command: HCommand<unknown>;
  readonly projection: WorldProjection;
  readonly terms: SkillTiersV2Terms;
  readonly nextSequence: number;
}): HHandlerResult {
  const payload = input.command.payload as {
    residentId?: unknown;
    industryTag?: unknown;
    tier?: unknown;
    examId?: unknown;
    passed?: unknown;
    score?: unknown;
  };
  if (!isName(payload.residentId) || !isName(payload.industryTag) || !isName(payload.examId))
    return rejected('skill-tier-v2:invalid-identity');
  if (!isSkillTierV2(payload.tier)) return rejected('skill-tier-v2:invalid-tier');
  if (typeof payload.passed !== 'boolean') return rejected('skill-tier-v2:invalid-passed');
  const decision = decideExamV2({
    ledger: skillTierV2LedgerOf(input.projection, input.terms),
    residentId: payload.residentId,
    industryTag: payload.industryTag,
    tier: payload.tier,
    examId: payload.examId,
    passed: payload.passed,
    at: input.command.issuedAt,
    ...(typeof payload.score === 'number' ? { score: payload.score } : {}),
  });
  if (!decision.accepted) return rejected(decision.reason);
  return {
    status: 'accepted',
    events: mapDomainEvents(input.command, input.nextSequence, decision.events),
  };
}

/** An education credential at the tier the definition names. */
export function handleSkillTierV2EducationCommand(input: {
  readonly command: HCommand<unknown>;
  readonly projection: WorldProjection;
  readonly terms: SkillTiersV2Terms;
  readonly nextSequence: number;
}): HHandlerResult {
  const payload = input.command.payload as {
    residentId?: unknown;
    industryTag?: unknown;
    tier?: unknown;
    credentialId?: unknown;
    institutionId?: unknown;
  };
  if (!isName(payload.residentId) || !isName(payload.industryTag) || !isName(payload.credentialId))
    return rejected('skill-tier-v2:invalid-identity');
  if (!isSkillTierV2(payload.tier)) return rejected('skill-tier-v2:invalid-tier');
  const decision = decideEducationV2({
    ledger: skillTierV2LedgerOf(input.projection, input.terms),
    residentId: payload.residentId,
    industryTag: payload.industryTag,
    tier: payload.tier,
    credentialId: payload.credentialId,
    at: input.command.issuedAt,
    ...(isName(payload.institutionId) ? { institutionId: payload.institutionId } : {}),
  });
  if (!decision.accepted) return rejected(decision.reason);
  return {
    status: 'accepted',
    events: mapDomainEvents(input.command, input.nextSequence, decision.events),
  };
}
