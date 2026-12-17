import { writeFileSync } from 'node:fs';
import {
  buildMilestoneBrief,
  renderMilestoneBriefJson,
  renderMilestoneBriefMarkdown,
} from '../milestoneBrief';
import type { OperatorCommand } from './command';

function residentList(value: string | undefined): readonly string[] | undefined {
  if (value === undefined) return undefined;
  const ids = value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  if (ids.length === 0) throw new Error('invalid-residents');
  return ids;
}

/**
 * `milestone-brief` — pure read-only, zero-LLM, zero-scoring milestone report over one town or a
 * baseline/current comparison.
 */
export const milestoneBriefCommand: OperatorCommand = {
  name: 'milestone-brief',
  help: [
    '  milestone-brief --root TOWN [--compare-root BASELINE_TOWN] [--residents ID1,ID2]',
    '          [--out-md REPORT.md] [--out-json RESULT.json]',
    '          (milestone-brief-v1: pure read-only, zero-LLM, zero-scoring one-page milestone report.',
    '          Reads committed journal, snapshots, memory.jsonl and turn traces only; verifies source',
    '          archive digest before and after and never writes back. Reports town core changes and',
    '          optional baseline comparison, opportunity funnels, two deterministic resident dossiers',
    '          and diversity/Echoing ranges reused from diversityReport. --residents explicitly',
    '          selects resident ids (comma-separated); otherwise one positive-progress and one',
    '          setback/exit dossier are chosen by fixed objective fact rules. --out-md and --out-json',
    '          write the plain-Chinese Markdown and structured JSON; JSON is printed to stdout unless',
    '          --out-json is given.)',
  ],
  run({ root, values }) {
    const compareRoot = values['compare-root'];
    const explicit = residentList(values.residents);
    const result = buildMilestoneBrief({
      root,
      ...(compareRoot === undefined ? {} : { compareRoot }),
      ...(explicit === undefined ? {} : { residents: explicit }),
    });
    const markdown = renderMilestoneBriefMarkdown(result);
    const json = renderMilestoneBriefJson(result);
    if (values['out-md'] !== undefined) writeFileSync(values['out-md'], markdown, { mode: 0o600 });
    if (values['out-json'] !== undefined) writeFileSync(values['out-json'], json, { mode: 0o600 });
    if (values['out-md'] === undefined) process.stdout.write(markdown);
    else if (values['out-json'] === undefined) process.stdout.write(json);
  },
};
