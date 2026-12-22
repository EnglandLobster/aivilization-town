/**
 * `tool-diagnostics-v2`: per tool action, how often residents called it and how each call ended,
 * with the commonest refusals (an average success rate hides a tool that never works).
 *
 * Read side, operations metadata only: it reads the driver's per-wake traces
 * (`agent/<id>/<turn>.json`) as bytes, never the journal's state and never a resident's context, and
 * it writes nothing. Each call ends one of four ways:
 *
 * - `ok`: it was done, or the table was read;
 * - `refused`: the town understood it and a rule held;
 * - `failed`: it was not a call the contract accepts, or no answer came back;
 * - `notRun`: the driver answered without running it (an output cut at the limit, a closing step).
 *
 * `corrected` counts failures or refusals followed, in the same wake, by an ok call of the same key:
 * the resident read the error and got it right.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isTownTool, TOOL_ACTIONS } from '@aivilization/worker';
import { refusalCode } from '../residentAgentReceipt';
import { traceFiles } from './brainLedger';

export const TOOL_DIAGNOSTICS_VERSION = 'tool-diagnostics-v2';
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

/** The row a traced call belongs to: the tool, and the action its arguments select. */
export function toolDiagnosticsKey(trace: Message): string {
  const tool = typeof trace.tool === 'string' ? trace.tool : 'unknown';
  const table = isTownTool(tool) ? TOOL_ACTIONS[tool] : undefined;
  const args = parse(trace.arguments);
  const action = table && isObject(args) ? (args[table.by] ?? table.default) : undefined;
  return typeof action === 'string' ? `${tool}:${action}` : tool;
}

/** Refusals of a call that is not one the contract accepts. */
const NOT_A_CALL =
  /^(?:unknown-tool|malformed-arguments|(?:unknown|missing|invalid)-argument|argument-not-used-here|invalid-response|transport-error)$/u;

/** How a traced call ended, and its refusal code. */
export function toolDiagnosticsOutcome(trace: Message): {
  readonly outcome: Outcome;
  readonly error?: string;
} {
  if (trace.ok === true) return { outcome: 'ok' };
  const code =
    typeof trace.cause === 'string'
      ? trace.cause
      : (refusalCode(typeof trace.output === 'string' ? trace.output : '') ?? 'not-ok');
  return {
    outcome: NOT_A_CALL.test(code) ? 'failed' : 'refused',
    // IDs, instants and amounts in a code are grouped.
    error: code.replace(/\d+(?:\.\d+)?/gu, 'N').slice(0, 100),
  };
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
          const entry = row(toolDiagnosticsKey({ tool: call.name, arguments: call.arguments }));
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
  };
}

export const toolDiagnosticsDigest = (report: ToolDiagnosticsReport) =>
  createHash('sha256').update(JSON.stringify(report)).digest('hex');
