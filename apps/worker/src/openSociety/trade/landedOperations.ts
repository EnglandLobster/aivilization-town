/**
 * `inter-town-trade-v2` operations: the landed-price neighbour market of the generation-2
 * multi-town preset. Menus call these through `feature.invoke`; old v1 operations stay for v1 towns.
 */
import {
  handleInterTownV2BuyCommand,
  handleInterTownV2OfferCommand,
  handleInterTownV2WithdrawCommand,
  readInterTownTradeState,
} from '@aivilization/world';
import {
  TRADE_V2_OPERATION_KEYS,
  TRADE_V2_OPERATION_NAMES,
  type RegisteredFeatureOperation,
  type TradeV2OperationName,
} from '../featureOperations/catalog';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';
import { isName, isPositive, outcomeOf, refuse, w3Command } from '../institutions/context';

function handlerInput(context: FeatureOperationContext) {
  return {
    command: w3Command(context),
    projection: context.state.world,
    definition: context.definition,
  };
}

function stateOf(context: FeatureOperationContext) {
  return readInterTownTradeState(context.state.world);
}

function offer(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  const unitPriceCents = typeof p['unitPrice'] === 'number' ? p['unitPrice'] : p['unitPriceCents'];
  const asEnterpriseId = p['asEnterpriseId'];
  const expiresInHours = p['expiresInHours'];
  const toTowns = p['toTowns'];
  if (
    !isName(p['commodity']) ||
    !isPositive(p['quantity']) ||
    !(
      typeof unitPriceCents === 'number' &&
      Number.isSafeInteger(unitPriceCents) &&
      unitPriceCents > 0
    ) ||
    (asEnterpriseId !== undefined && !isName(asEnterpriseId)) ||
    (expiresInHours !== undefined && !isPositive(expiresInHours)) ||
    (toTowns !== undefined && (!Array.isArray(toTowns) || !toTowns.every(isName)))
  )
    return refuse('trade:payload');
  const expiresInMs = typeof expiresInHours === 'number' ? expiresInHours * 3_600_000 : undefined;
  return outcomeOf(
    context,
    'trade.v2.offer',
    handleInterTownV2OfferCommand({
      ...handlerInput(context),
      commodity: p['commodity'],
      quantity: p['quantity'],
      unitPriceCents,
      ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
      ...(expiresInMs === undefined ? {} : { expiresInMs }),
      ...(toTowns === undefined ? {} : { toTowns }),
    }),
  );
}

function buy(context: FeatureOperationContext): FeatureOperationOutcome {
  const offerId = context.payload['offerId'];
  const asEnterpriseId = context.payload['asEnterpriseId'];
  const quantity = context.payload['quantity'];
  if (
    !isName(offerId) ||
    (asEnterpriseId !== undefined && !isName(asEnterpriseId)) ||
    (quantity !== undefined && !isPositive(quantity))
  )
    return refuse('trade:payload');
  return outcomeOf(
    context,
    'trade.v2.buy',
    handleInterTownV2BuyCommand({
      ...handlerInput(context),
      offerId,
      ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
      ...(quantity === undefined ? {} : { quantity }),
    }),
  );
}

function withdraw(context: FeatureOperationContext): FeatureOperationOutcome {
  const offerId = context.payload['offerId'];
  if (!isName(offerId)) return refuse('trade:payload');
  return outcomeOf(
    context,
    'trade.v2.withdraw',
    handleInterTownV2WithdrawCommand({ ...handlerInput(context), offerId }),
  );
}

const RUNNERS: Readonly<
  Record<TradeV2OperationName, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'trade.v2.offer': offer,
  'trade.v2.buy': buy,
  'trade.v2.withdraw': withdraw,
};

function wired(name: TradeV2OperationName): RegisteredFeatureOperation['run'] {
  return (context) =>
    stateOf(context) === undefined
      ? refuse(`feature-operation-not-wired:${name}`)
      : RUNNERS[name](context);
}

export const TRADE_V2_FEATURE_OPERATIONS: Readonly<Record<string, RegisteredFeatureOperation>> =
  Object.fromEntries(
    TRADE_V2_OPERATION_NAMES.map((name) => [
      name,
      { key: TRADE_V2_OPERATION_KEYS[name], run: wired(name) },
    ]),
  );
