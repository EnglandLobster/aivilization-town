import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lastFinishedTurn, residentIds, type OpenSocietyRuntime } from '@aivilization/worker';
import { BACKENDS_FILE } from '../backends';
import { MAX_RUN_CONCURRENCY } from '../experiment';
import { verifyResidentChain } from '../report';
import { integer, print, type OperatorCommand } from './command';
import { beginResidentRun, continuousUntil, openRunTown } from './residentRun';

function verificationTask(runtime: OpenSocietyRuntime, actorId: string): string {
  if (lastFinishedTurn(runtime.state, actorId) !== undefined)
    return '链路验收模式（不是自然涌现研究）：这是再次唤醒。请查询实际地点/活动，检索自己的经历和认知，读取收到的消息或已知公共文档，依据真实证据更新一条自己的认知，并向另一位居民发送简短真实反馈。可继续自己想做的事，最后使用等待工具交接。不得声称没有工具证据的结果。';
  const others = residentIds(runtime.state).filter((id) => id !== actorId);
  return `链路验收模式（不是自然涌现研究）：请用真实工具验证完整链路。先自主发现所需能力并观察世界；检索个人经历；创建一条自己的目标或认识；查询已有公共信息空间，若没有合适空间可创建允许大家投稿的公共空间，并写一篇你自己的文档（内容由你决定）；通过消息告知一位居民 ${others.join(' / ')} 这份文档的位置；发起前往一个可达地点的真实移动并确认工具返回的行程状态；最后使用等待工具等待到达并留下摘要。已有消息可阅读、回应。具体想法、地点和文字由你决定。动作失败时根据实际错误修正，不伪造成功。`;
}

/** `run` — drives residents' wakes (free or verification). */
export const runCommand: OperatorCommand = {
  name: 'run',
  help: [
    '  run     --root DIR --turns 4 --mode free|verification [--driver agent] [--model MODEL] [--concurrency N]',
    '          --driver agent (default): the native resident agent calls an OpenAI-compatible endpoint in this process;',
    '          needs --model or AIVILIZATION_LLM_MODEL, --endpoint URL or AIVILIZATION_LLM_ENDPOINT, and AIVILIZATION_LLM_API_KEY',
    '          (or AIVILIZATION_LLM_API_KEY_FILE, a file holding it)',
    `          AIVILIZATION_LLM_MAX_TOTAL_TOKENS=N bounds the town over all its runs (counted in DIR/${BACKENDS_FILE}): near it no new wake`,
    '          starts and the running ones finish; AIVILIZATION_LLM_SERVED_MODEL=NAME refuses the words of any other model.',
    '          With either set, an answer about access or a spent quota ends the use of the server; one about the rate rests it.',
    '          AIVILIZATION_LLM_BACKENDS=FILE names several backends instead of one, a JSON array of {name, endpoint, keyFile, model,',
    '          concurrency, share, contextWindowTokens, compactTokens, hardLimitTokens, maxTotalTokens, tokensPerMinute?, extraBody?}: each resident lives on one,',
    '          each has both bounds above, and the residents of one that stops go on on the others; --concurrency is then their sum',
    '          (optional AIVILIZATION_LLM_MAX_ATTEMPTS, AIVILIZATION_LLM_TIMEOUT_MS, AIVILIZATION_LLM_MAX_TOKENS, AIVILIZATION_LLM_PARALLEL_TOOL_CALLS=on|off, AIVILIZATION_LLM_SESSION_SCOPE=conversation|resident, AIVILIZATION_RESIDENT_BATCH_CUE=on|off, AIVILIZATION_CONSOLIDATION_MAX_CONCURRENCY=N, and the model gateway: AIVILIZATION_LLM_MAX_CONCURRENCY, _MIN_CONCURRENCY, _TARGET_LATENCY_MS, _MAX_RPM, _HEDGE_QUANTILE, _HEDGE_MIN_SAMPLES, one slot pool for every resident, town and seed in the process, and AIVILIZATION_LLM_SESSION_HEADER for a gateway that wants a session header such as x-opencode-session); each resident keeps one continuing',
    '          conversation (agent/<id>/conversation.json); a wake adds only the time, why, and what changed.',
    '          Unified three-level soft compaction (one path for every model tier, tuned only by parameters):',
    '          1) below AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS (default 75% of compactTokens; or',
    '          --soft-compact-tokens N) requests only append; reaching it batch-shortens older bulky tool results',
    '          in place down to AIVILIZATION_RESIDENT_SOFT_COMPACT_LOW_TOKENS (default 50% of the soft watermark,',
    '          or --soft-compact-low-tokens N; results over ..._TOOL_SOFT_COMPACT_CHARS, default 260), so the',
    '          byte prefix stays cacheable between batches; --soft-compact-tokens 0 (or env 0) disables level 1',
    '          completely until level 2, and softCompactTokens >= compactTokens keeps level 1 off until level 2',
    '          (only the hard-limit emergency may shorten history);',
    '          2) at AIVILIZATION_RESIDENT_COMPACT_TOKENS (default 160000) the resident writes a notebook note,',
    '          flushes memory/handoff, earlier turns are folded, the newest turns within ..._TAIL_TOKENS (default 12000)',
    '          stay nearly verbatim and the SAME conversation continues from refreshed memory and town context;',
    '          3) AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS (default 220000) closes the wake safely and compacts in place,',
    '          with provider overflow/reopening as the fallback; ..._CONTEXT_WINDOW_TOKENS (default 1000000) bounds all',
    '          thresholds (e.g. a 128k deployment sets context 128000, compact 80000, hard 110000);',
    '          AIVILIZATION_RESIDENT_REASONING_ACROSS_WAKES=keep|drop (default keep): drop leaves the reasoning text of finished',
    '          wakes out of the saved conversation',
    '          AIVILIZATION_RESIDENT_WAKE_STEPS=N (default 40, or the town policy maxCallsPerTurn): one wake step',
    '          guardrail for adult, child and reply wakes; also records at founding with init --wake-steps N',
    '          [--wake-steps N] (default manifest policy maxCallsPerTurn = 40; or AIVILIZATION_RESIDENT_WAKE_STEPS=N):',
    '          one wake step guardrail shared by adult, child and reply wakes; init --wake-steps records it',
    '          [--population-limit N] (default half as many again as founded) how many people this run thinks for: from',
    '          there on nobody outside is asked whether they move here; the town is not told of it',
    '          [--timeout MS] (default 180000) aborts a wake; a step that ends past 80% of it closes the wake with a handoff',
    `          free mode: --concurrency N (default 1, at most ${MAX_RUN_CONCURRENCY}): up to N residents due at the same simulated`,
    '          time act at once; when one finishes the next due resident starts (on the wake grid; a town without it runs in',
    '          rounds of N); the clock moves only when nobody is running and nobody is due, except in a gen2 town',
    '          (wake-window-v1): there it moves while wakes run, at most the lookahead past the oldest running wake',
    '          free mode: [--target-opportunities N (run until the town has N opportunities in which a resident acted; resumable)]',
    '          free mode, continuous: [--until-ms T | --hours H] every wake that falls due before simulated instant T (or H hours',
    '          from now) runs, scheduled, message and reply wakes alike; the clock moves only between them and stops at T;',
    '          --turns is not applied (--target-opportunities still is)',
    '          free mode: [--wake-locality mru|off] (or AIVILIZATION_WAKE_LOCALITY; default mru in free mode, off',
    '          elsewhere): ready-queue working-set locality reorders residents due at one instant to prefer the',
    '          bounded hot cohort (default ceil(concurrency*1.5); --wake-locality-hot-cohort-size N or',
    '          AIVILIZATION_WAKE_LOCALITY_HOT_COHORT_SIZE overrides it; _HOT_WINDOW_MS, _MAX_DEFERRALS,',
    '          _FAIRNESS_LAG_MS, _MAX_CONSECUTIVE_HOT tune lookahead pinning and fairness) with frontier,',
    '          deferral and overdue fairness bounds; off keeps the town same-instant order exactly as before',
    '          free mode: [--calm-autopilot on|off] (or AIVILIZATION_CALM_HABIT_AUTOPILOT; default on in free',
    '          mode, off elsewhere): runs a resident own active habit (eat/buy/sleep/commute-work) with 0 LLM',
    '          calls when zero life-inflection signals hold and wakes the full LLM brain immediately on any',
    '          inflection, refusal or daily review window [--calm-autopilot-review-hours 24]',
    '          free mode: a provider failure before any call hands the opportunity back and is retried after a wait',
    '          (--outage-backoff-ms 60000, doubling up to 15 minutes); gives up after --max-outage-minutes 180',
    '          verification modes: one resident at a time; the first provider failure ends the run',
    '          SIGINT/SIGTERM: no new wake starts, the running ones finish and the report is written; a second signal',
    '          aborts the running ones (their turns are finished, or handed back)',
    '          [--brain zi-u|zi-c|heuristic-v2 [--brain-seed S] [--brain-steps MEAN|JSON_HISTOGRAM]] (brain-providers-v2, agent',
    '          driver, no model or network): zero-intelligence acts drawn from the capability catalog (zi-c: within the cash,',
    '          refused acts redrawn) or four myopic rules; acts per wake default to a geometric draw with mean 4.66',
  ],
  async run({ root, values }) {
    const run = beginResidentRun(root, values);
    if (run.concurrency > 1 && values.mode !== 'free')
      throw new Error('concurrency-is-only-for-free-mode');
    if (values['target-opportunities'] !== undefined && values.mode !== 'free')
      throw new Error('target-opportunities-is-only-for-free-mode');
    const turns = integer(values.turns, 1, 1000);
    try {
      const town = await openRunTown(run, root);
      const { runtime } = town;
      print(run.description);
      try {
        run.pool.settle(Object.keys(runtime.state.residents).sort());
        const untilMs = continuousUntil(values, runtime.state.world.clock.now);
        const { status } = await town.live({
          ...(untilMs === undefined ? {} : { untilMs }),
          // Continuous mode runs to its instant; a town-wide target or --turns still bounds a run.
          ...(values['target-opportunities'] !== undefined
            ? {
                limit: {
                  // A town-wide target: resuming with the same target does nothing more.
                  acted: Math.max(
                    0,
                    integer(values['target-opportunities'], 1, 1_000_000) -
                      runtime.state.actedOpportunities,
                  ),
                },
              }
            : untilMs === undefined
              ? { limit: { turns } }
              : {}),
          ...(values.mode === 'verification'
            ? {
                task: (actorId: string) => verificationTask(runtime, actorId),
                advanceToPendingArrival: true,
              }
            : {}),
        });
        if (status === 'stopped') print({ status, reason: run.stopReason() });
        if (status === 'until-reached')
          print({ status, simulationTime: runtime.state.world.clock.now });
        if (['provider-error', 'provider-outage', 'provider-rejected'].includes(status))
          process.exitCode = 1;
      } finally {
        run.end();
        if (values.mode === 'verification') {
          const verification = verifyResidentChain(runtime);
          writeFileSync(join(root, 'verification.json'), JSON.stringify(verification, null, 2), {
            mode: 0o600,
          });
          print(verification);
          if (!verification.passed) process.exitCode = 1;
        }
        await town.close();
      }
    } finally {
      run.end();
    }
  },
};
