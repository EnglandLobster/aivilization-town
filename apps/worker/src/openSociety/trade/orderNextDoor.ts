/** `counter.order`: buying at a counter of another town (`handlers/interTownTrade.ts` decides). */
import { handleOrderNextDoorCommand } from '@aivilization/world';
import {
  TRADE_OPERATION_KEYS,
  type RegisteredFeatureOperation,
} from '../featureOperations/catalog';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';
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
