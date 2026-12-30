/**
 * `counter.order`: buying at a counter of another town, and what waits at one here for its lorry
 * (`handlers/interTownTrade.ts` decides both).
 */
import {
  handleOrderNextDoorCommand,
  orderLeavingEvents,
  type WorldEvent,
} from '@aivilization/world';
import {
  TRADE_OPERATION_KEYS,
  type RegisteredFeatureOperation,
} from '../featureOperations/catalog';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { isName, isPositive, outcomeOf, refuse, w3Command } from '../institutions/context';

function order(context: FeatureOperationContext): FeatureOperationOutcome {
  const { counterId, quantity, asEnterpriseId } = context.payload;
  if (
    !isName(counterId) ||
    !isPositive(quantity) ||
    (asEnterpriseId !== undefined && !isName(asEnterpriseId))
  )
    return refuse('trade:payload');
  return outcomeOf(
    context,
    'counter.order',
    handleOrderNextDoorCommand({
      command: w3Command(context),
      projection: context.state.world,
      definition: context.definition,
      counterId,
      quantity,
      ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
    }),
  );
}

export const TRADE_FEATURE_OPERATIONS: Readonly<Record<string, RegisteredFeatureOperation>> = {
  'counter.order': { key: TRADE_OPERATION_KEYS['counter.order'], run: order },
};

/** The orders from other towns whose lorry leaves here now, each with what its counter has for it. */
export function ordersLeavingNow(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
}): { readonly events: readonly WorldEvent[]; readonly state: OpenSocietyState } {
  const { manifest, requestId } = input;
  const definition = manifest.townDefinition;
  const events: WorldEvent[] = [];
  let { state } = input;
  while (definition !== undefined) {
    const left = orderLeavingEvents({
      projection: state.world,
      definition,
      command: {
        id: `${requestId}-leaving-${events.length}`,
        simulationId: manifest.simulationId,
        issuedAt: state.world.clock.now,
        actorId: 'system',
        nextSequence: state.worldSequence + 1,
      },
    });
    if (left.length === 0) break;
    events.push(...left);
    state = applyOpenSocietyEffects(state, { worldEvents: left });
  }
  return { events, state };
}
