/**
 * Test support for harnesses that drive institution handlers directly (no runtime): a two-party
 * act's first call proposes an agreement; the counterparty's matching call is its acceptance, as
 * the runtime treats it (`OpenSocietyRuntime.acceptByMatchingCall`), performed through the same
 * act port. Kept beside the port it drives.
 */
import type { AgreementEvent } from '@aivilization/agreements';
import type { TownDefinition } from '@aivilization/world';
import type { FeatureOperationOutcome } from '../featureOperations';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { agreedActOutcome } from './actPort';
import { mergeStepEffects } from './settlement';

/**
 * The acceptance a matching call stands for: undefined when no open offer of `operation` waits
 * for `actorId`; else the accepted-agreement event and the act's own effects, as one commit.
 */
export function matchingAcceptance(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition: TownDefinition;
  readonly actorId: string;
  readonly operation: string;
  readonly requestId: string;
}): FeatureOperationOutcome | undefined {
  const agreements = input.state.agreements;
  if (agreements === undefined) return undefined;
  const waiting = [...agreements.openAgreements]
    .reverse()
    .map((id) => agreements.agreements[id]!)
    .find(
      (a) =>
        a.counterpartyId === input.actorId &&
        a.legs.some((leg) => leg.kind === 'act' && leg.operation === input.operation),
    );
  if (waiting === undefined) return undefined;
  const leg = waiting.legs.find((l) => l.kind === 'act' && l.operation === input.operation)!;
  if (leg.kind !== 'act') throw new Error('unreachable');
  const accepted: AgreementEvent = {
    type: 'AgreementChanged',
    change: 'accepted',
    agreement: { ...waiting, status: 'accepted', decidedAt: input.state.world.clock.now },
  };
  const outcome = agreedActOutcome({
    state: input.state,
    manifest: input.manifest,
    definition: input.definition,
    proposerId: waiting.proposerId,
    counterpartyId: waiting.counterpartyId,
    agreementId: waiting.id,
    operation: leg.operation,
    payload: leg.payload,
    requestId: input.requestId,
  });
  if (outcome.kind !== 'commit') return outcome;
  return {
    ...outcome,
    effects: mergeStepEffects({ agreementEvents: [accepted] }, outcome.effects),
  };
}
