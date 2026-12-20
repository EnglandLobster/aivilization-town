import { writeFileSync } from 'node:fs';
import { buildFeedbackReport, renderFeedbackReportMarkdown } from '../residentFeedback';
import type { OperatorCommand } from './command';

/**
 * `feedback-report` — read-only consensus aggregation over side-channel `feedback.jsonl` files
 * (single town `<DIR>/feedback.jsonl` or multi-town civ `<DIR>/towns/*\/feedback.jsonl`).
 */
export const feedbackReportCommand: OperatorCommand = {
  name: 'feedback-report',
  help: [
    '  feedback-report --root DIR [--out REPORT.md]',
    '          (read-only aggregation of debug-phase resident feedback.jsonl across one town or',
    '          a multi-town civ directory DIR/towns/*/feedback.jsonl; ranks normalized (kind, target)',
    '          clusters by independent resident consensus)',
  ],
  run({ root, values }) {
    const report = buildFeedbackReport(root);
    const markdown = renderFeedbackReportMarkdown(report);
    if (values.out !== undefined) writeFileSync(values.out, markdown, { mode: 0o600 });
    process.stdout.write(markdown);
  },
};
