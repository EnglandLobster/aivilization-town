/**
 * W5 block Ⅰ's seven operations in the domain registry (RFC W5 §6 S9, D7). Each reads committed
 * state, asks the world handler and returns a refusal, a read or one commit; the runtime owns
 * idempotence and the journal. A town without the trade sidecar has nothing wired for them.
 *
 * Payloads (as the catalog lists them): `trade.offer {commodity, quantity, unitPriceCents,
 * shipWithinHours, toTowns?}`, `trade.withdraw {offerId}`, `trade.accept {offerId}`, `trade.ship
 * {contractId}`, `trade.board {limit?}`, `trade.contracts {status?}`, `trade.routes {}`.
 */
import { INTER_TOWN_CONTRACT_STATUSES, type InterTownContractStatus } from '@aivilization/commerce';
import {
  handleInterTownAcceptCommand,
  handleInterTownOfferCommand,
  handleInterTownShipCommand,
  handleInterTownWithdrawCommand,
  interTownBoardView,
  interTownContractsView,
  readInterTownTradeState,
} from '@aivilization/world';
import {
  TRADE_OPERATION_KEYS,
  TRADE_OPERATION_NAMES,
  type RegisteredFeatureOperation,
  type TradeOperationName,
} from '../featureOperations/catalog';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';
import { isName, outcomeOf, read, refuse, w3Command } from '../institutions/context';

const HOUR_MS = 3_600_000;
const BOARD_LIMIT = 30;

const isWholeNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function handlerInput(context: FeatureOperationContext) {
  return {
    command: w3Command(context),
    projection: context.state.world,
    definition: context.definition,
  };
}

function routes(context: FeatureOperationContext): FeatureOperationOutcome {
  const federation = readInterTownTradeState(context.state.world)!.federation;
  return read({
    townId: federation.townId,
    freightStationId: federation.freightStationId,
    routes: federation.routes.map((route) => ({
      routeId: route.routeId,
      toTown: route.towns.find((town) => town !== federation.townId),
      distanceKm: route.distanceKm,
      freightDepartures: route.freight.departures,
      freightSpeedKmPerHour: route.freight.speedKmPerHour,
      dailyCapacityKg: route.freight.dailyCapacityKg,
      freightYuanPerKgKm: route.freight.feePerKgKm,
      messageLatencyMs: route.messageLatencyMs,
    })),
  });
}

function board(context: FeatureOperationContext): FeatureOperationOutcome {
  const limit = context.payload['limit'];
  if (limit !== undefined && !isWholeNumber(limit)) return refuse('trade:payload');
  return read({
    offers: interTownBoardView(context.state.world, Math.min(limit ?? BOARD_LIMIT, BOARD_LIMIT)),
  });
}

function offer(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  const toTowns = p['toTowns'];
  if (
    !isName(p['commodity']) ||
    !isWholeNumber(p['quantity']) ||
    !isWholeNumber(p['unitPriceCents']) ||
    !isWholeNumber(p['shipWithinHours']) ||
    (toTowns !== undefined && (!Array.isArray(toTowns) || !toTowns.every(isName)))
  )
    return refuse('trade:payload');
  return outcomeOf(
    context,
    'trade-offer',
    handleInterTownOfferCommand({
      ...handlerInput(context),
      commodity: p['commodity'],
      quantity: p['quantity'],
      unitPriceCents: p['unitPriceCents'],
      shipWithinMs: p['shipWithinHours'] * HOUR_MS,
      ...(toTowns === undefined ? {} : { toTowns: toTowns }),
    }),
  );
}

function withdraw(context: FeatureOperationContext): FeatureOperationOutcome {
  const offerId = context.payload['offerId'];
  if (!isName(offerId)) return refuse('trade:payload');
  return outcomeOf(
    context,
    'trade-withdraw',
    handleInterTownWithdrawCommand({ ...handlerInput(context), offerId }),
  );
}

function accept(context: FeatureOperationContext): FeatureOperationOutcome {
  const offerId = context.payload['offerId'];
  if (!isName(offerId)) return refuse('trade:payload');
  return outcomeOf(
    context,
    'trade-accept',
    handleInterTownAcceptCommand({ ...handlerInput(context), offerId }),
  );
}

function ship(context: FeatureOperationContext): FeatureOperationOutcome {
  const contractId = context.payload['contractId'];
  if (!isName(contractId)) return refuse('trade:payload');
  return outcomeOf(
    context,
    'trade-ship',
    handleInterTownShipCommand({ ...handlerInput(context), contractId }),
  );
}

function contracts(context: FeatureOperationContext): FeatureOperationOutcome {
  const status = context.payload['status'];
  if (
    status !== undefined &&
    !(INTER_TOWN_CONTRACT_STATUSES as readonly unknown[]).includes(status)
  )
    return refuse('trade:payload');
  return read({
    contracts: interTownContractsView(
      context.state.world,
      context.actorId,
      status as InterTownContractStatus | undefined,
    ),
  });
}

const RUNNERS: Readonly<
  Record<TradeOperationName, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'trade.routes': routes,
  'trade.board': board,
  'trade.offer': offer,
  'trade.withdraw': withdraw,
  'trade.accept': accept,
  'trade.ship': ship,
  'trade.contracts': contracts,
};

/** A town founded without the trade sidecar has none of these wired (fail closed, nothing read). */
function wired(name: TradeOperationName): RegisteredFeatureOperation['run'] {
  return (context) =>
    context.state === undefined || readInterTownTradeState(context.state.world) === undefined
      ? refuse(`feature-operation-not-wired:${name}`)
      : RUNNERS[name](context);
}

export const TRADE_FEATURE_OPERATIONS: Readonly<Record<string, RegisteredFeatureOperation>> =
  Object.fromEntries(
    TRADE_OPERATION_NAMES.map((name) => [
      name,
      { key: TRADE_OPERATION_KEYS[name], run: wired(name) },
    ]),
  );
