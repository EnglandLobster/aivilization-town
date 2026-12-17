import { writeFileSync } from 'node:fs';
import {
  DEFAULT_DIVERSITY_DAYS,
  DIVERSITY_REPORT_VERSION,
  exportDiversityReport,
} from '../diversityReport';
import { integer, type OperatorCommand } from './command';

/**
 * `diversity-report` — pure read-only operator observation of explicit preference variance and
 * multi-round Echoing/assimilation from committed journal facts and archived wake transcripts.
 */
export const diversityReportCommand: OperatorCommand = {
  name: 'diversity-report',
  help: [
    '  diversity-report --root TOWN [--days N] [--out REPORT.md] [--file RESULT.json]',
    '          (diversity-report-v1: pure read-only observation over committed journal.jsonl and',
    '          agent/*/turn-*.json. Reports daily explicit preference/behaviour variance — consumption/',
    '          savings, pricing dispersion, counterparty concentration, activity/occupation choice',
    '          entropy — and multi-round dialogue assimilation/Echoing across adjacent wakes of',
    '          different residents (bag-of-words and n-gram Jaccard overlap, reply length distribution,',
    '          polite-template ratios). --days defaults to 35 and may be 7, 14, 35 or another positive',
    '          integer window ending at the latest observed day. Never opens a writer, never writes back',
    '          to the town or resident context, and never scores residents. The source archive is',
    '          read only and verified by digest before and after.)',
  ],
  run({ root, values }) {
    const days = values.days === undefined ? DEFAULT_DIVERSITY_DAYS : integer(values.days, 1, 3650);
    const result = exportDiversityReport({ root, days });
    if (values.out !== undefined) writeFileSync(values.out, result.reportMarkdown, { mode: 0o600 });
    if (values.file !== undefined)
      writeFileSync(values.file, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
    process.stdout.write(result.reportMarkdown);
  },
};

export const DIVERSITY_REPORT_COMMAND_VERSION = DIVERSITY_REPORT_VERSION;
