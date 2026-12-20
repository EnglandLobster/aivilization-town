/**
 * Thin entrypoint dispatching the 13 remote AI-Native capabilities (`ai.<toolName>`) to focused
 * domain executor modules under `./executors/`.
 *
 * Rules:
 * - Zero handles, zero `expectedRevision`, zero `offerRevision` required from the model.
 * - All money arguments arrive in Yuan and are converted consistently at this boundary.
 * - All errors return `AiToolErr` with actionable `next` examples and ZERO legacy CLI/handle terms.
 */
import { runAiQuery } from './queryViews';
import { aiErr, type AiToolResult } from './selfHeal';
import { execBusiness } from './executors/business';
import { execBank, execGov, execProperty } from './executors/civic';
import { execGo, execHabit, execLive } from './executors/live';
import { execPropose, execRespond, execSay } from './executors/social';
import { execPay, execTrade } from './executors/trade';
import {
  childRequestId,
  makeDispatcher,
  type AiNativeDispatchFn,
  type AiNativeHooks,
  type ExecuteAiNativeInput,
} from './executors/shared';

export { childRequestId, type AiNativeDispatchFn, type AiNativeHooks, type ExecuteAiNativeInput };

/** Main entrypoint for all 13 `ai.<toolName>` remote capabilities. */
export function executeAiNativeTool(input: ExecuteAiNativeInput): AiToolResult {
  const { capability, args, requestId, dispatch } = input;
  const call = makeDispatcher(requestId, dispatch);

  switch (capability) {
    case 'ai.query': {
      const result = runAiQuery({
        state: input.state,
        manifest: input.manifest,
        policies: input.policies,
        actorId: input.actorId,
        args,
      });
      if (result.ok && args.topic === 'messages' && input.hooks?.onMarkMessagesRead !== undefined) {
        const unreadSet = new Set(input.state.residents[input.actorId]?.unreadMessageIds ?? []);
        const direct = (
          result.data as { direct?: readonly { id?: unknown; to?: unknown }[] } | undefined
        )?.direct;
        if (unreadSet.size > 0 && Array.isArray(direct)) {
          const readIds = direct
            .filter((entry): entry is { id: string; to: string } => {
              if (entry === null || typeof entry !== 'object') return false;
              const rec = entry as { id?: unknown; to?: unknown };
              return (
                typeof rec.id === 'string' && rec.to === input.actorId && unreadSet.has(rec.id)
              );
            })
            .map((entry) => entry.id);
          if (readIds.length > 0) {
            input.hooks.onMarkMessagesRead({
              state: input.state,
              actorId: input.actorId,
              messageIds: readIds,
              requestId,
            });
          }
        }
      }
      return result;
    }
    case 'ai.go':
      return execGo(input, call);
    case 'ai.live':
      return execLive(input, call);
    case 'ai.habit':
      return execHabit(input, call);
    case 'ai.say':
      return execSay(input, call);
    case 'ai.pay':
      return execPay(input, call);
    case 'ai.trade':
      return execTrade(input, call);
    case 'ai.propose':
      return execPropose(input, call);
    case 'ai.respond':
      return execRespond(input, call);
    case 'ai.business':
      return execBusiness(input, call);
    case 'ai.property':
      return execProperty(input, call);
    case 'ai.bank':
      return execBank(input, call);
    case 'ai.gov':
      return execGov(input, call);
    default:
      return aiErr(
        'unknown-ai-tool',
        `未知的 AI-Native 工具「${capability}」。`,
        '请使用 13 个远端工具之一：ai.query/go/live/habit/say/pay/trade/propose/respond/business/property/bank/gov。',
      );
  }
}
