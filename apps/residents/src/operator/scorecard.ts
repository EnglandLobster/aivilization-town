import type { OperatorCommand } from './command';

/** `scorecard` — pre-registered laws scored on one town, read-only (experiment-scorecard-v1). */
export const scorecardCommand: OperatorCommand = {
  name: 'scorecard',
  help: [
    '  scorecard --root DIR [--out FILE]   (read-only experiment-scorecard-v1: pre-registered laws with frozen',
    '          thresholds, each pass / partial / fail / no-data (nothing used or too small a sample), and which enabled',
    '          town operations nobody called)',
  ],
  async run(context) {
    const module = await import('../observation/labCommands');
    module.runScorecard(context);
  },
};
