/**
 * `craft-mastery-v1` and `knowledge-transfer-v1` world handlers (Track T2).
 *
 * The monthly settlement and the tier advance call `society`'s pure law; teaching calls
 * `knowledge`'s deterministic copy decision, so the deviation is fixed by the event id at commit
 * time. Every fee is a balanced transfer between existing accounts (RFC W2b §4 D12, §9 invariant 2).
 */
import {
  calculateCirculatingMoneyDelta,
  createMoneyTransfer,
  economicAccount,
} from '@aivilization/economy';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  advanceMasteryTier,
  masteryKey,
  ownMasteryReading,
  settleMasteryMonth,
  type CraftMasteryTerms,
  type MasteryReading,
} from '@aivilization/society';
import {
  decideTeachingCopy,
  type ArtifactTechnique,
  type KnowledgeTransferTerms,
} from '@aivilization/knowledge';
import type { W2BEventPayloadByType, W2bEventType } from '../w2bEvents';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import { masteryLedgerOf } from '../w2bMasteryApplier';

export type MasteryCommand<TPayload> = {
  readonly id: string;
  readonly simulationId: string;
  readonly actorId?: string;
  readonly issuedAt: number;
  readonly payload: TPayload;
};

export type MasteryHandlerResult =
  | { readonly status: 'accepted'; readonly events: readonly WorldEvent[] }
  | { readonly status: 'rejected'; readonly reason: string };

const rejected = (reason: string): MasteryHandlerResult => ({ status: 'rejected', reason });

function masteryEvent<T extends W2bEventType>(
  command: MasteryCommand<unknown>,
  offset: number,
  nextSequence: number,
  type: T,
  payload: W2BEventPayloadByType[T],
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

/** Settle one month for every committed reading. */
export function handleSettleMasteryMonth(input: {
  readonly command: MasteryCommand<{
    readonly terms: CraftMasteryTerms;
    readonly period: string;
    readonly daysPerMonth: number;
  }>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): MasteryHandlerResult {
  const ledger = masteryLedgerOf(input.projection);
  if (Object.keys(ledger.readings).length === 0) return rejected('mastery:no-readings');
  const nextMonth =
    input.command.issuedAt + input.command.payload.daysPerMonth * 24 * 60 * 60 * 1_000;
  const settled = settleMasteryMonth({
    ledger,
    terms: input.command.payload.terms,
    at: input.command.issuedAt,
    nextPeriodAt: nextMonth,
  });
  return {
    status: 'accepted',
    events: [
      masteryEvent(input.command, 0, input.nextSequence, 'MasterySettled', {
        period: input.command.payload.period,
        readings: Object.values(settled.readings),
        at: input.command.issuedAt,
      }),
    ],
  };
}

/** Advance one certificate tier; the reading follows and clamps to the new floor. */
export function handleAdvanceMasteryTier(input: {
  readonly command: MasteryCommand<{
    readonly residentId: string;
    readonly occupation: string;
    readonly toTier: string;
    readonly terms: CraftMasteryTerms;
  }>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): MasteryHandlerResult {
  const payload = input.command.payload;
  const ledger = masteryLedgerOf(input.projection);
  const reading = ledger.readings[masteryKey(payload.residentId, payload.occupation)];
  if (reading === undefined) return rejected('mastery:unknown-reading');
  if (reading.tier === payload.toTier) return rejected('mastery:tier-unchanged');
  const advanced = advanceMasteryTier(
    reading,
    payload.terms,
    payload.toTier,
    input.command.issuedAt,
  );
  return {
    status: 'accepted',
    events: [
      masteryEvent(input.command, 0, input.nextSequence, 'MasteryTierAdvanced', {
        residentId: payload.residentId,
        occupation: payload.occupation,
        fromTier: reading.tier,
        toTier: payload.toTier,
        mastery: advanced.mastery,
        floor: advanced.floor,
        at: input.command.issuedAt,
      }),
    ],
  };
}

/** One resident's own reading; the projection keeps no second ledger. */
export function readOwnMastery(
  projection: WorldProjection,
  residentId: string,
  occupation: string,
  now: number,
): MasteryReading | undefined {
  return ownMasteryReading(masteryLedgerOf(projection), residentId, occupation, now);
}

export type TeachKnowledgeInput = {
  readonly command: MasteryCommand<{
    readonly copyId: string;
    readonly artifactId: string;
    readonly parentArtifactId: string;
    readonly teacherId: string;
    readonly learnerId: string;
    readonly parentTechnique: ArtifactTechnique;
    readonly terms: KnowledgeTransferTerms;
    readonly seed: string;
    readonly fee: number;
  }>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
};

/** Teach one copy: a bounded, event-keyed deviation, a holding and an optional paid fee. */
export function handleTeachKnowledge(input: TeachKnowledgeInput): MasteryHandlerResult {
  const payload = input.command.payload;
  if (payload.teacherId !== input.command.actorId) return rejected('transfer:actor-mismatch');
  const decision = decideTeachingCopy({
    copyId: payload.copyId,
    artifactId: payload.artifactId,
    parentArtifactId: payload.parentArtifactId,
    holderId: payload.learnerId,
    parentTechnique: payload.parentTechnique,
    terms: payload.terms,
    seed: payload.seed,
    transferEventId: `${input.command.id}:transfer`,
    copiedAt: input.command.issuedAt,
  });
  if (!decision.accepted) return rejected(decision.reason);
  if (!(payload.fee >= 0)) return rejected('transfer:invalid-fee');
  const teacher = input.projection.agents[payload.teacherId];
  if (teacher === undefined) return rejected('transfer:unknown-teacher');
  const transaction =
    payload.fee > 0
      ? createMoneyTransfer({
          transactionId: `${input.command.id}:teaching-fee`,
          reason: 'teaching-fee',
          from: economicAccount('agent', payload.learnerId),
          to: economicAccount('agent', payload.teacherId),
          amount: payload.fee,
        })
      : undefined;
  if (transaction !== undefined && Math.abs(calculateCirculatingMoneyDelta(transaction)) > 1e-9)
    return rejected('transfer:unbalanced-fee');
  const learner = input.projection.agents[payload.learnerId];
  if (learner === undefined) return rejected('transfer:unknown-learner');
  if (payload.fee > learner.balance + 1e-9) return rejected('transfer:insufficient-fee');
  return {
    status: 'accepted',
    events: [
      masteryEvent(input.command, 0, input.nextSequence, 'KnowledgeTransferred', {
        copy: decision.copy,
        ...(transaction === undefined ? {} : { transaction }),
      }),
    ],
  };
}

/** Licence an artifact to a new holder for a bounded fee (an exact copy). */
export function handleLicenseKnowledge(input: {
  readonly command: MasteryCommand<{
    readonly licenseId: string;
    readonly artifactId: string;
    readonly holderId: string;
    readonly fee: number;
  }>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): MasteryHandlerResult {
  const payload = input.command.payload;
  if (!(payload.fee >= 0)) return rejected('license:invalid-fee');
  const agent = input.projection.agents[payload.holderId];
  if (agent === undefined) return rejected('license:unknown-holder');
  if (payload.fee > agent.balance + 1e-9) return rejected('license:insufficient-fee');
  const transaction =
    payload.fee > 0
      ? createMoneyTransfer({
          transactionId: `${input.command.id}:license-fee`,
          reason: 'knowledge-license-fee',
          from: economicAccount('agent', payload.holderId),
          to: economicAccount('agent', input.command.actorId ?? payload.holderId),
          amount: payload.fee,
        })
      : undefined;
  return {
    status: 'accepted',
    events: [
      masteryEvent(input.command, 0, input.nextSequence, 'KnowledgeLicenseGranted', {
        licenseId: payload.licenseId,
        artifactId: payload.artifactId,
        holderId: payload.holderId,
        fee: payload.fee,
        at: input.command.issuedAt,
        ...(transaction === undefined ? {} : { transaction }),
      }),
    ],
  };
}
