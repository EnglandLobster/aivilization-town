/**
 * The act leg of `agreements-v1`: an institution's own act (a lease, a land grant, a partnership
 * …) performed once everybody has signed by the institution's handler, as the proposer, on the running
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
import { endLease, rentPlace } from '../housing/renting';
import { END_A_LEASE, RENT_A_PLACE } from '../housing/rentingCatalog';
import { runW3FeatureOperation } from '../w3FeatureOperations';
import type { TownDefinition, WorldCommandPolicies } from '@aivilization/world';

type AgreedAct = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition: TownDefinition;
  readonly policies: WorldCommandPolicies;
  readonly proposerId: string;
  readonly counterpartyIds: readonly string[];
  readonly agreementId: string;
  /** What of the act's own price was paid before. */
  readonly paidCents?: number;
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
    policies: input.policies,
    actorId: input.proposerId,
    requestId: input.requestId,
    payload: input.payload,
    agreementId: input.agreementId,
    paidCents: input.paidCents ?? 0,
  };
  return withAgreedAct(
    {
      agreementId: input.agreementId,
      operation: input.operation,
      proposerId: input.proposerId,
      counterpartyIds: input.counterpartyIds,
    },
    () =>
      input.operation === RENT_A_PLACE
        ? rentPlace(context)
        : input.operation === END_A_LEASE
          ? endLease(context)
          : isBatch4FeatureOperation(input.operation)
            ? runBatch4FeatureOperation(input.operation, context)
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

registerAgreedActRunner(({ context, operation, counterpartyIds }) =>
  agreedActOutcome({
    state: context.state,
    manifest: context.manifest,
    definition: context.definition,
    policies: context.policies,
    proposerId: context.actorId,
    counterpartyIds,
    agreementId: 'trial',
    paidCents: context.paidCents ?? 0,
    operation,
    payload: context.payload,
    requestId: `${context.requestId}:trial`,
  }),
);
