/**
 * `tool-diagnostics-v1`: per tool and per `town` operation, how often residents called it and how
 * each call ended, with the commonest errors in their own words (Pokhara's lesson: an average
 * success rate hides a tool that never works).
 *
 * Read side, operations metadata only: it reads the native driver's per-wake traces
 * (`agent/<id>/<turn>.json`) as bytes, never the journal's state and never a resident's context, and
 * it writes nothing. Each call ends one of four ways:
 *
 * - `ok`: the town (or the tree's help) answered ok;
 * - `refused`: the town answered and refused (its answer carries a revision): a rule held; a body
 *   preview that reports the plan invalid counts here too;
 * - `failed`: the call never reached a rule: an unknown name, unreadable arguments, a transport
 *   error, a tree miss;
 * - `notRun`: the driver answered without running it (an output cut at the limit, a closing step).
 *
 * `corrected` counts failures or refusals followed, in the same wake, by an ok call of the same key:
 * the resident read the error and got it right. `legacy` counts older spellings the harness routed
 * (`feature_invoke`, `feature.invoke` as a command, a group prefix in front of an operation name).
 * The OpenCode driver's traces are not read.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { traceFiles } from './brainLedger';

export const TOOL_DIAGNOSTICS_VERSION = 'tool-diagnostics-v1';
const TOP_ERRORS = 5;

type Outcome = 'ok' | 'refused' | 'failed' | 'notRun';

export type ToolDiagnosticsRow = {
  readonly key: string;
  readonly calls: number;
  readonly ok: number;
  readonly refused: number;
  readonly failed: number;
  readonly notRun: number;
  readonly okRate: number;
  readonly topErrors: readonly { readonly error: string; readonly count: number }[];
  readonly corrected: { readonly misses: number; readonly fixedInWake: number };
};

export type ToolDiagnosticsReport = {
  readonly version: typeof TOOL_DIAGNOSTICS_VERSION;
  readonly wakes: number;
  readonly totals: Readonly<Record<Outcome | 'calls', number>>;
  /** Most calls first; ties by key. */
  readonly tools: readonly ToolDiagnosticsRow[];
  readonly legacy: { readonly total: number; readonly byForm: Readonly<Record<string, number>> };
};

type Message = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const parse = (text: unknown): unknown => {
  if (typeof text !== 'string') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** The row a traced call belongs to: a direct capability, a `town` operation, or the tree's help. */
export function toolDiagnosticsKey(trace: Message): string {
  const tool = typeof trace.tool === 'string' ? trace.tool : 'unknown';
  const capability = typeof trace.capability === 'string' ? trace.capability : undefined;
  if (capability === 'feature.invoke') {
    const operation =
      typeof trace.operation === 'string' ? trace.operation : operationOfArguments(trace.arguments);
    return `town:${operation ?? 'feature.invoke'}`;
  }
  if (tool === 'town') return capability === undefined ? 'town:(help)' : `town:${capability}`;
  return capability ?? tool;
}

/** Traces before tool-diagnostics-v1 carry the operation only in the town command. */
function operationOfArguments(raw: unknown): string | undefined {
  const args = parse(raw);
  if (!isObject(args)) return undefined;
  if (typeof args.operation === 'string') return args.operation;
  if (typeof args.command !== 'string') return undefined;
  const words = args.command
    .trim()
    .split(/\s+/u)
    .filter((word) => !['town', 'feature', 'feature.invoke'].includes(word));
  return words.at(-1);
}

/** How a traced call ended, and its error in the town's (or the harness's) own words. */
export function toolDiagnosticsOutcome(trace: Message): {
  readonly outcome: Outcome;
  readonly error?: string;
} {
  const output = parse(trace.output);
  // A body preview answers ok with `valid: false` when the plan it checked would be refused: the
  // resident's plan was refused, so it counts as one (RFC W5 §7.3; Item 27 found 6 hidden here).
  if (trace.ok === true) {
    const data = isObject(output) && isObject(output.data) ? output.data : undefined;
    return trace.capability === 'body.preview' &&
      data?.valid === false &&
      typeof data.reason === 'string'
      ? { outcome: 'refused', error: data.reason }
      : { outcome: 'ok' };
  }
  if (isObject(output)) {
    // Instants and amounts in an error ("busy until 29100000") are grouped as N.
    const error =
      typeof output.error === 'string' ? output.error.replace(/\d{3,}/gu, 'N') : 'not-ok';
    return { outcome: typeof output.revision === 'number' ? 'refused' : 'failed', error };
  }
  const text = typeof trace.output === 'string' ? trace.output : '';
  // Tree misses name the word they missed; the histogram groups them by kind, not by word.
  const first = (text.split('\n')[0] ?? '').replace(/'[^']*'/gu, "'…'").replace(/\d+/gu, 'N');
  return { outcome: 'failed', error: first.slice(0, 100) || 'not-ok' };
}

type Bag = {
  calls: number;
  ok: number;
  refused: number;
  failed: number;
  notRun: number;
  errors: Map<string, number>;
  misses: number;
  fixed: number;
};
const bag = (): Bag => ({
  calls: 0,
  ok: 0,
  refused: 0,
  failed: 0,
  notRun: 0,
  errors: new Map(),
  misses: 0,
  fixed: 0,
});

/** The report over the traces of one town directory. */
export function readToolDiagnostics(root: string): ToolDiagnosticsReport {
  return toolDiagnosticsOfWakes(
    traceFiles(root).map(({ path }) => {
      const trace = JSON.parse(readFileSync(path, 'utf8')) as { messages?: unknown };
      return Array.isArray(trace.messages) ? (trace.messages as Message[]) : [];
    }),
  );
}

/** The report over wakes, each the message list of one trace (pure; tests feed it directly). */
export function toolDiagnosticsOfWakes(
  wakes: readonly (readonly Message[])[],
): ToolDiagnosticsReport {
  const rows = new Map<string, Bag>();
  const legacy = new Map<string, number>();
  const row = (key: string) => {
    const found = rows.get(key);
    if (found !== undefined) return found;
    const fresh = bag();
    rows.set(key, fresh);
    return fresh;
  };
  for (const messages of wakes) {
    // Calls the driver answered without running them have no trace fields, only their call id.
    const traced = new Set(
      messages
        .filter((m) => m.role === 'tool' && typeof m.callId === 'string')
        .map((m) => m.callId),
    );
    const open = new Map<string, number>();
    for (const message of messages) {
      if (message.role === 'assistant' && Array.isArray(message.toolCalls)) {
        for (const call of message.toolCalls as Message[]) {
          if (traced.has(call.id)) continue;
          const entry = row(
            toolDiagnosticsKey({ tool: call.name, arguments: call.arguments, capability: null }),
          );
          entry.calls++;
          entry.notRun++;
        }
        continue;
      }
      if (message.role !== 'tool' || typeof message.callId !== 'string') continue;
      const key = toolDiagnosticsKey(message);
      const entry = row(key);
      const { outcome, error } = toolDiagnosticsOutcome(message);
      entry.calls++;
      entry[outcome]++;
      if (typeof message.legacy === 'string')
        legacy.set(message.legacy, (legacy.get(message.legacy) ?? 0) + 1);
      if (outcome === 'ok') {
        const missed = open.get(key) ?? 0;
        if (missed > 0) {
          entry.fixed += missed;
          open.delete(key);
        }
        continue;
      }
      entry.misses++;
      open.set(key, (open.get(key) ?? 0) + 1);
      if (error !== undefined) entry.errors.set(error, (entry.errors.get(error) ?? 0) + 1);
    }
  }
  const tools = [...rows.entries()]
    .map(
      ([key, entry]): ToolDiagnosticsRow => ({
        key,
        calls: entry.calls,
        ok: entry.ok,
        refused: entry.refused,
        failed: entry.failed,
        notRun: entry.notRun,
        okRate: entry.calls === 0 ? 0 : Math.round((entry.ok / entry.calls) * 10_000) / 10_000,
        topErrors: [...entry.errors.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'))
          .slice(0, TOP_ERRORS)
          .map(([error, count]) => ({ error, count })),
        corrected: { misses: entry.misses, fixedInWake: entry.fixed },
      }),
    )
    .sort((a, b) => b.calls - a.calls || a.key.localeCompare(b.key, 'en'));
  const sum = (field: Outcome | 'calls') => tools.reduce((total, entry) => total + entry[field], 0);
  return {
    version: TOOL_DIAGNOSTICS_VERSION,
    wakes: wakes.length,
    totals: {
      calls: sum('calls'),
      ok: sum('ok'),
      refused: sum('refused'),
      failed: sum('failed'),
      notRun: sum('notRun'),
    },
    tools,
    legacy: {
      total: [...legacy.values()].reduce((total, count) => total + count, 0),
      byForm: Object.fromEntries([...legacy.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
    },
  };
}

export const toolDiagnosticsDigest = (report: ToolDiagnosticsReport) =>
  createHash('sha256').update(JSON.stringify(report)).digest('hex');
