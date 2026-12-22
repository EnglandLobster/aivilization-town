/**
 * Runs one call of one town tool: reads its arguments against the contract, hands them to the
 * tool's executor, and returns the answer in the field names the model reads and writes.
 */
import type { TownToolName } from './toolContract';
import { readTownToolArguments } from './toolArguments';
import { runQueryTable } from './queryViews';
import { dayLengthOfState, type AiToolResult } from './selfHeal';
import { toWire } from './wireFormat';
import { execJobEmployment, execManageEnterprise, execSetShopPolicy } from './executors/business';
import {
  execBankAccount,
  execCivicGovernance,
  execCourtCase,
  execManageProperty,
} from './executors/civic';
import {
  execEatOrUse,
  execGoTo,
  execHealthOrStudy,
  execManageHabit,
  execOutworkTrip,
  execSleepOrRest,
  execWaitUntil,
  execWorkShift,
} from './executors/live';
import { execProposeAgreement, execRespondAgreement, execSpeakOrPost } from './executors/social';
import {
  execFulfillOrder,
  execMarketBuy,
  execMarketSell,
  execPortOrIntertownTrade,
  execTransferPay,
} from './executors/trade';
import {
  makeDispatcher,
  type AiNativeCallFn,
  type AiNativeDispatchFn,
  type AiNativeHooks,
  type ToolContext,
  type ToolInput,
} from './executors/shared';

export type { AiNativeCallFn, AiNativeDispatchFn, AiNativeHooks, ToolContext };

type Executors = {
  readonly [N in TownToolName]: (input: ToolInput<N>, call: AiNativeCallFn) => AiToolResult;
};
const EXECUTORS: Executors = {
  query_table: runQueryTable,
  go_to: execGoTo,
  eat_or_use: execEatOrUse,
  sleep_or_rest: execSleepOrRest,
  health_or_study: execHealthOrStudy,
  work_shift: execWorkShift,
  outwork_trip: execOutworkTrip,
  manage_habit: execManageHabit,
  wait_until: execWaitUntil,
  speak_or_post: execSpeakOrPost,
  transfer_pay: execTransferPay,
  market_buy: execMarketBuy,
  market_sell: execMarketSell,
  port_or_intertown_trade: execPortOrIntertownTrade,
  fulfill_order: execFulfillOrder,
  job_employment: execJobEmployment,
  manage_enterprise: execManageEnterprise,
  set_shop_policy: execSetShopPolicy,
  propose_agreement: execProposeAgreement,
  respond_agreement: execRespondAgreement,
  manage_property: execManageProperty,
  bank_account: execBankAccount,
  civic_governance: execCivicGovernance,
  court_case: execCourtCase,
};

export function runTownTool(
  context: ToolContext,
  name: TownToolName,
  rawArgs: Readonly<Record<string, unknown>>,
  dispatch: AiNativeDispatchFn,
): AiToolResult {
  const read = readTownToolArguments(name, rawArgs);
  if (!read.ok) return read.err;
  // The arguments were read against this very tool's schema, which its input type is derived from.
  const execute = EXECUTORS[name] as (input: ToolContext, call: AiNativeCallFn) => AiToolResult;
  const input = { ...context, args: read.args };
  // Read before the call runs: the town's state moves on in place.
  const before = {
    now: context.state.world.clock.now,
    busyUntil: context.state.world.activityTimeByAgent[context.actorId]?.availableAt,
  };
  const dayMs = context.policies.calendar?.dayLengthMs ?? dayLengthOfState(context.state);
  return toWire(execute(input, makeDispatcher(context.requestId, dispatch, dayMs)), before, dayMs);
}
