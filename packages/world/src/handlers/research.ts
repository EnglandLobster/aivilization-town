/**
 * `research-trials-v1` and `invention-registry-v1` world handlers (Track D2).
 *
 * The handlers own no rule: start and completion ask `materials`'s trial decision, registration asks
 * `knowledge`'s registry decision, and a money movement is a balanced transfer. Registration is
 * gated on a caller-supplied T1/T2 review that runs *before* the decision, so a rejected review
 * emits a refusal fact and no fee (RFC W2b §4 D11).
 */
import { createEventEnvelope, createSeededRandom } from '@aivilization/sim-core';
import {
  addInventory,
  calculateCirculatingMoneyDelta,
  createMoneyTransfer,
  economicAccount,
  removeInventory,
} from '@aivilization/economy';
import {
  artifactContentHash,
  decideInventionRegistration,
  type ArtifactSpec,
  type RegistrationReview,
  type InventionRegistryState,
} from '@aivilization/knowledge';
import {
  attributeBatchId,
  decideResearchTrial,
  type AttributeLawEvaluation,
  type CombinationLaw,
  type ResearchTrialSetting,
} from '@aivilization/materials';
import type { AttributeDimension } from '@aivilization/economy';
import type { W2BEventPayloadByType, W2bEventType } from '../w2bEvents';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import { researchStateOf, registryStateOf } from '../w2bProjection';
import { emptyInventionRegistry } from '@aivilization/knowledge';

export type ResearchCommand<TPayload> = {
  readonly id: string;
  readonly simulationId: string;
  readonly actorId?: string;
  readonly issuedAt: number;
  readonly payload: TPayload;
};

export type ResearchHandlerResult =
  | { readonly status: 'accepted'; readonly events: readonly WorldEvent[] }
  | { readonly status: 'rejected'; readonly reason: string };

const rejected = (reason: string): ResearchHandlerResult => ({ status: 'rejected', reason });

function researchEvent<T extends W2bEventType>(
  command: ResearchCommand<unknown>,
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

function hasStock(
  inventory: Readonly<Record<string, number>>,
  commodity: string,
  quantity: number,
): boolean {
  return (inventory[commodity] ?? 0) + 1e-9 >= quantity;
}

/** Start one trial: the setting is valid, the inputs exist and the parent is the researcher's. */
export function handleStartResearchTrial(input: {
  readonly command: ResearchCommand<{
    readonly setting: ResearchTrialSetting;
    readonly maxTrialsPerResident: number;
  }>;
  readonly projection: WorldProjection;
  readonly parentIsRoot: boolean;
  readonly holdsParent: boolean;
  readonly nextSequence: number;
}): ResearchHandlerResult {
  const setting = input.command.payload.setting;
  if (setting.researcherId !== input.command.actorId)
    return rejected('research-trial:actor-mismatch');
  if (!input.parentIsRoot && !input.holdsParent)
    return rejected(`research-trial:parent-not-held:${setting.parentArtifactId}`);
  const trials = researchStateOf(input.projection)?.trials ?? {};
  const ownTrials = Object.values(trials).filter(
    (trial) => trial.setting.researcherId === setting.researcherId,
  ).length;
  if (ownTrials >= input.command.payload.maxTrialsPerResident)
    return rejected('research-trial:cap-reached');
  const agent = input.projection.agents[setting.researcherId];
  if (agent === undefined) return rejected('research-trial:unknown-researcher');
  for (const entry of setting.substitutions)
    if (!hasStock(agent.inventory, entry.commodity, entry.quantity))
      return rejected(`research-trial:missing-input:${entry.commodity}`);
  return {
    status: 'accepted',
    events: [
      researchEvent(input.command, 0, input.nextSequence, 'ResearchTrialStarted', {
        setting: structuredClone(setting),
        at: input.command.issuedAt,
      }),
    ],
  };
}

export type CompleteResearchTrialInput = {
  readonly command: ResearchCommand<{
    readonly trialId: string;
    readonly law: CombinationLaw;
    readonly dimensions: readonly AttributeDimension[];
    readonly inputs: readonly {
      readonly commodity: string;
      readonly quantity: number;
      readonly coordinates: Readonly<Record<string, number>>;
    }[];
    readonly quantity: number;
    readonly mastery: number;
    readonly seed: string;
  }>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
};

/** The law's hidden parameter for one trial: a deterministic value in [-1, 1] from the seed. */
export function trialHiddenParameter(seed: string, trialId: string): number {
  const random = createSeededRandom(`${seed}:${trialId}:hidden-parameter`);
  return random.nextFloat() * 2 - 1;
}

/** Complete one started trial: evaluate the law, commit the output and the quantified batch. */
export function handleCompleteResearchTrial(
  input: CompleteResearchTrialInput,
): ResearchHandlerResult {
  const payload = input.command.payload;
  const trials = researchStateOf(input.projection)?.trials ?? {};
  const started = trials[payload.trialId];
  if (started === undefined) return rejected(`research-trial:unknown:${payload.trialId}`);
  if (started.completed !== undefined) return rejected('research-trial:already-completed');
  const decision = decideResearchTrial({
    setting: started.setting,
    law: payload.law,
    dimensions: payload.dimensions,
    inputs: payload.inputs,
    quantity: payload.quantity,
    mastery: payload.mastery,
    hiddenParameter: trialHiddenParameter(payload.seed, payload.trialId),
  });
  if (decision.status === 'refused') return rejected(decision.reason);
  const evaluation: AttributeLawEvaluation = decision.evaluation;
  const completed = researchEvent(input.command, 0, input.nextSequence, 'ResearchTrialCompleted', {
    trialId: payload.trialId,
    researcherId: started.setting.researcherId,
    parentArtifactId: started.setting.parentArtifactId,
    lawId: started.setting.lawId,
    technique: structuredClone(started.setting.technique),
    substitutions: started.setting.substitutions.map((entry) => ({ ...entry })),
    outputCommodity: payload.law.outputCommodity,
    quantity: payload.quantity,
    at: input.command.issuedAt,
  });
  const batchKey = {
    commodity: payload.law.outputCommodity,
    attributes: evaluation.coordinates,
  };
  const batch = createEventEnvelope({
    id: `${input.command.id}:event:1`,
    simulationId: input.command.simulationId,
    commandId: input.command.id,
    type: 'AttributeBatchProduced',
    payload: {
      batchId: attributeBatchId(started.setting.researcherId, batchKey),
      ownerId: started.setting.researcherId,
      commodity: payload.law.outputCommodity,
      quantity: payload.quantity,
      key: batchKey,
      at: input.command.issuedAt,
      processId: payload.trialId,
    },
    occurredAt: input.command.issuedAt,
    sequence: input.nextSequence + 1,
  }) as Extract<WorldEvent, { readonly type: 'AttributeBatchProduced' }>;
  return { status: 'accepted', events: [completed, batch] };
}

export type RegisterInventionInput = {
  readonly command: ResearchCommand<{
    readonly spec: ArtifactSpec;
    readonly kind: 'recipe-variant';
    readonly secrecy: 'secret' | 'public';
    readonly trialFactId: string;
    readonly rootArtifactIds: readonly string[];
    readonly fee: number;
    readonly treasuryAccountId: string;
  }>;
  readonly projection: WorldProjection;
  /** The mandatory T1/T2 no-arbitrage review; it runs before any fee can move. */
  readonly review: (spec: ArtifactSpec) => RegistrationReview;
  readonly nextSequence: number;
};

/** Register one artifact, or refuse with a stable reason and no fee. */
export function handleRegisterInvention(input: RegisterInventionInput): ResearchHandlerResult {
  const payload = input.command.payload;
  const registrantId = input.command.actorId;
  if (registrantId === undefined) return rejected('registration:no-actor');
  const registry: InventionRegistryState =
    registryStateOf(input.projection)?.registry ?? emptyInventionRegistry();
  const trial = researchStateOf(input.projection)?.trials[payload.trialFactId];
  if (trial?.completed === undefined)
    return rejected(`registration:trial-not-completed:${payload.trialFactId}`);
  const review = input.review(payload.spec);
  const decision = decideInventionRegistration(registry, {
    registrantId,
    kind: payload.kind,
    spec: payload.spec,
    secrecy: payload.secrecy,
    registeredAt: input.command.issuedAt,
    trial: {
      trialId: payload.trialFactId,
      researcherId: trial.completed.researcherId,
      parentArtifactId: trial.completed.parentArtifactId,
      lawId: trial.completed.lawId,
      technique: trial.completed.technique,
      substitutions: trial.completed.substitutions,
    },
    review,
    rootArtifactIds: new Set(payload.rootArtifactIds),
  });
  if (decision.status === 'refused')
    return {
      status: 'accepted',
      events: [
        researchEvent(input.command, 0, input.nextSequence, 'InventionRegistrationRefused', {
          contentHash: artifactContentHash(payload.spec),
          registrantId,
          reason: decision.reason,
          at: input.command.issuedAt,
        }),
      ],
    };
  if (!(payload.fee >= 0)) return rejected('registration:invalid-fee');
  const agent = input.projection.agents[registrantId];
  if (agent === undefined) return rejected('registration:unknown-registrant');
  if (payload.fee > 0 && agent.balance + 1e-9 < payload.fee)
    return rejected('registration:insufficient-fee');
  const transaction =
    payload.fee > 0
      ? createMoneyTransfer({
          transactionId: `${input.command.id}:registration-fee`,
          reason: 'invention-registration-fee',
          from: economicAccount('agent', registrantId),
          to: economicAccount('treasury', payload.treasuryAccountId),
          amount: payload.fee,
        })
      : undefined;
  if (transaction !== undefined && Math.abs(calculateCirculatingMoneyDelta(transaction)) > 1e-9)
    return rejected('registration:unbalanced-fee');
  return {
    status: 'accepted',
    events: [
      researchEvent(input.command, 0, input.nextSequence, 'InventionRegistered', {
        record: decision.record,
        ...(transaction === undefined ? {} : { transaction }),
      }),
    ],
  };
}

/** Apply the inventory movement a completed trial states, without replaying the whole projection. */
export function trialInventoryAfter(input: {
  readonly inventory: Readonly<Record<string, number>>;
  readonly consumed: readonly { readonly commodity: string; readonly quantity: number }[];
  readonly produced: { readonly commodity: string; readonly quantity: number };
}): Readonly<Record<string, number>> {
  let inventory = input.inventory;
  for (const entry of input.consumed)
    inventory = removeInventory(inventory, entry.commodity, entry.quantity);
  return addInventory(inventory, input.produced.commodity, input.produced.quantity);
}
