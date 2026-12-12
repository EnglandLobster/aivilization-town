import type { OperatorCommand } from './command';

/** `scorecard` — pre-registered laws scored on one town, read-only (experiment-scorecard-v2). */
export const scorecardCommand: OperatorCommand = {
  name: 'scorecard',
  help: [
    '  scorecard --root DIR [--out FILE]   (read-only experiment-scorecard-v2: invariants, pre-registered laws with frozen',
    '          thresholds, each pass / partial / fail / no-data (nothing used or too small a sample), and which enabled',
    '          town operations nobody called; and the vital signs (firms, private work, trade, credit, conflict, circles,',
    '          votes, variance, speech, id and endowment artefacts) as values that `lab compare` states against ZI-C)',
  ],
  async run(context) {
    const module = await import('../observation/labCommands');
    module.runScorecard(context);
  },
};
