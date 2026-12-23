/**
 * Runs one call of one town tool: reads its arguments against the contract, hands them to the
 * tool's executor, and returns the answer in the field names the model reads and writes.
 */
import type { OpenSocietyState } from '../types';
import type { TownToolName } from './toolContract';
import { readTownToolArguments } from './toolArguments';
import { runQueryTable } from './queryViews';
import { dayLengthOfState, explained, type AiToolResult } from './selfHeal';
import { accountsOf, withSettlement } from './settlementLine';
import { toolCapacityRefusal } from '../lifeCourse/legalCapacity';
import { inPeoplesWords } from '../industry/goodNames';
import { withGoodsMeant } from './goodsMeant';
import { toWire } from './wireFormat';
import { execProposeAgreement, execRespondAgreement } from './executors/agreements';
import { execBankAccount } from './executors/bank';
import { execEatOrUse, execHealthOrStudy, execSleepOrRest } from './executors/body';
import { execCivicGovernance, execVote } from './executors/civic';
import { execCourtCase } from './executors/court';
import { execCookOrCraft } from './executors/craft';
import { execJobEmployment } from './executors/employment';
import { execManageEnterprise, execSetShopPolicy } from './executors/enterprise';
import { execManageHabit, execWaitUntil } from './executors/habits';
import { execBuildOnLand, execManageProperty } from './executors/property';
import { execPostPublic, execTalk } from './executors/talk';
import {
  execFulfillOrder,
  execMarketBuy,
  execMarketSell,
  execPortOrIntertownTrade,
  execTransferPay,
} from './executors/trade';
import { execGoTo, execLeaveTown } from './executors/travel';
import { execWorkShift } from './executors/work';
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
  cook_or_craft: execCookOrCraft,
  leave_town: execLeaveTown,
  manage_habit: execManageHabit,
  wait_until: execWaitUntil,
  talk: execTalk,
  post_public: execPostPublic,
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
  build_on_land: execBuildOnLand,
  manage_property: execManageProperty,
  bank_account: execBankAccount,
  vote: execVote,
  civic_governance: execCivicGovernance,
  court_case: execCourtCase,
};

export function runTownTool(
  context: ToolContext,
  name: TownToolName,
  rawArgs: Readonly<Record<string, unknown>>,
  dispatch: AiNativeDispatchFn,
  /** The town after the calls dispatched so far (`context.state` is the town before them). */
  current: () => OpenSocietyState = () => context.state,
): AiToolResult {
  const read = readTownToolArguments(name, rawArgs);
  if (!read.ok) return read.err;
  // The arguments were read against this very tool's schema, which its input type is derived from.
  const execute = EXECUTORS[name] as (input: ToolContext, call: AiNativeCallFn) => AiToolResult;
  const dayMs = context.policies.calendar?.dayLengthMs ?? dayLengthOfState(context.state);
  // What a minor may not do at all is said first: no advice about an act that is not theirs.
  const incapable = toolCapacityRefusal(context.state, context.actorId, name, read.args);
  if (incapable !== undefined) return explained(incapable, dayMs);
  const meant = withGoodsMeant(context, name, read.args);
  if (!meant.ok) return meant.err;
  const input = { ...context, args: meant.args };
  // Read before the call runs: the town's state moves on in place.
  const before = {
    now: context.state.world.clock.now,
    busyUntil: context.state.world.activityTimeByAgent[context.actorId]?.availableAt,
    accounts: accountsOf(context.state, context.actorId),
  };
  const result = execute(input, makeDispatcher(context.requestId, dispatch, dayMs));
  const wired = toWire(
    result.ok && name !== 'query_table'
      ? withSettlement(result, before.accounts, accountsOf(current(), context.actorId))
      : result,
    {
      ...before,
      endsAt: current().world.activityTimeByAgent[context.actorId]?.availableAt,
    },
    dayMs,
  );
  return inPeoplesWords(current().world, context.actorId, wired);
}
