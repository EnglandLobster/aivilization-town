/**
 * The act leg of `agreements-v1`: an institution's own two-party act (a lease, a land grant, a
 * licence …) performed on acceptance by the institution's handler, as the proposer, on the running
 * state of the accepting commit. `withAgreedAct` opens that handler's consent gate for exactly this
 * act; nothing else can.
 */
import {
  isBatch4FeatureOperation,
  registerAgreedActRunner,
  runBatch4FeatureOperation,
  withAgreedAct,
  type FeatureOperationOutcome,
} from '../featureOperations';
import { ToolRefusal } from '../arguments';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { isW2bFeatureOperation, runW2bFeatureOperation } from '../w2bFeatureOperations';
import { isServiceFeatureOperation, runServiceFeatureOperation } from '../serviceOperations';
import {
  isPartnershipFeatureOperation,
  runPartnershipDissolve,
  runPartnershipFeatureOperation,
} from '../partnershipOperations';
import { runW3FeatureOperation } from '../w3FeatureOperations';
import type { TownDefinition } from '@aivilization/world';

type AgreedAct = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition: TownDefinition;
  readonly proposerId: string;
  readonly counterpartyId: string;
  readonly agreementId: string;
  readonly operation: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly requestId: string;
};

/** The institution's own outcome of the accepted act (a refusal, or the commit it makes). */
export function agreedActOutcome(input: AgreedAct): FeatureOperationOutcome {
  const context = {
    state: input.state,
    manifest: input.manifest,
    definition: input.definition,
    actorId: input.proposerId,
    requestId: input.requestId,
    payload: input.payload,
    agreementId: input.agreementId,
  };
  return withAgreedAct(
    {
      agreementId: input.agreementId,
      operation: input.operation,
      proposerId: input.proposerId,
      counterpartyId: input.counterpartyId,
    },
    () =>
      input.operation === 'partnership.dissolve'
        ? runPartnershipDissolve(context)
        : isServiceFeatureOperation(input.operation)
          ? (runServiceFeatureOperation(input.operation, context) ?? {
              kind: 'refused',
              reason: `act-not-wired:${input.operation}`,
            })
          : isBatch4FeatureOperation(input.operation)
            ? runBatch4FeatureOperation(input.operation, context)
            : isPartnershipFeatureOperation(input.operation)
              ? (runPartnershipFeatureOperation(input.operation, context) ?? {
                  kind: 'refused',
                  reason: `act-not-wired:${input.operation}`,
                })
              : isW2bFeatureOperation(input.operation)
                ? (runW2bFeatureOperation(input.operation, context) ?? {
                    kind: 'refused',
                    reason: `act-not-wired:${input.operation}`,
                  })
                : (runW3FeatureOperation(input.operation, context) ?? {
                    kind: 'refused',
                    reason: `act-not-wired:${input.operation}`,
                  }),
  );
}

/** The accepted act's effects and result, or a refusal that refuses the acceptance. */
export function performAgreedAct(input: AgreedAct): {
  readonly effects: OpenSocietyEffects;
  readonly data: unknown;
} {
  const outcome = agreedActOutcome(input);
  if (outcome.kind === 'refused') throw new ToolRefusal(outcome.reason);
  if (outcome.kind === 'read') throw new ToolRefusal('act-changed-nothing');
  return { effects: outcome.effects, data: outcome.data };
}

registerAgreedActRunner(({ context, operation, counterpartyId }) =>
  agreedActOutcome({
    state: context.state,
    manifest: context.manifest,
    definition: context.definition,
    proposerId: context.actorId,
    counterpartyId,
    agreementId: 'trial',
    operation,
    payload: context.payload,
    requestId: `${context.requestId}:trial`,
  }),
);
