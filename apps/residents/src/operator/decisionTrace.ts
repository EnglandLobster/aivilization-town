import { writeFileSync } from 'node:fs';
import { DECISION_TRACE_VERSION, exportDecisionTrace } from '../decisionTrace';
import { integer, type OperatorCommand } from './command';

/**
 * `decision-trace` — read-only decision-chain trace for one resident over a simulated time range.
 */
export const decisionTraceCommand: OperatorCommand = {
  name: 'decision-trace',
  help: [
    '  decision-trace --root TOWN --actor ID [--from-ms MS] [--to-ms MS] [--out REPORT.md]',
    '          [--file RESULT.json]',
    "          (decision-trace-v1: read-only export of one resident's committed facts, tool calls, wake",
    '          traces, memory retrievals and memory log; labels every item [事件事实], [居民自述] or',
    '          [旁观推断]. Only actor-involved or readable public facts are included; private traces/messages',
    '          of other residents are excluded. 调取了某条记忆不能证明因果；no scoring or judgement.)',
  ],
  run({ root, values }) {
    const actorId = values.actor;
    if (actorId === undefined || actorId === '') throw new Error('decision-trace-needs-actor');
    const fromMs =
      values['from-ms'] === undefined
        ? undefined
        : integer(values['from-ms'], 0, Number.MAX_SAFE_INTEGER);
    const toMs =
      values['to-ms'] === undefined
        ? undefined
        : integer(values['to-ms'], 0, Number.MAX_SAFE_INTEGER);
    const result = exportDecisionTrace({
      root,
      actorId,
      ...(fromMs === undefined ? {} : { fromMs }),
      ...(toMs === undefined ? {} : { toMs }),
    });
    if (values.out !== undefined) writeFileSync(values.out, result.reportMarkdown, { mode: 0o600 });
    if (values.file !== undefined)
      writeFileSync(values.file, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
    process.stdout.write(result.reportMarkdown);
  },
};

export const DECISION_TRACE_COMMAND_VERSION = DECISION_TRACE_VERSION;
