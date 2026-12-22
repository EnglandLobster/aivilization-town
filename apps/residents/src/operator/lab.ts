import type { OperatorCommand } from './command';

/**
 * `lab` — the experiment substrate (experiment-registration-v1): `lab check --file REG.json` validates
 * a registration and prints its digest; `lab run --file REG.json --out DIR [--jobs N]` founds,
 * runs, replays and scores every arm × seed (resumable) and writes `DIR/comparison.json`;
 * `lab compare --file REG.json --out DIR` rewrites the comparison from the scored runs.
 */
export const labCommand: OperatorCommand = {
  name: 'lab',
  help: [
    '  lab     check|run|compare --file REGISTRATION.json [--out DIR] [--jobs N]   (experiment-registration-v1:',
    '          a pre-registered experiment; run founds every arm × seed under DIR/<arm>/<seed>/town, runs it for the',
    '          registered simulated hours with its brain (zi-u, zi-c, heuristic-v2) or model (endpoint and model from the',
    '          environment variables the arm names), replays it from genesis (a differing replay voids the run), scores it',
    '          (experiment-scorecard-v2) and writes DIR/comparison.json: each vital as the arm minus the baseline arm',
    '          over paired seeds with a 95% interval; no registration, no run)',
  ],
  async run(context) {
    const module = await import('../observation/labRun');
    await module.runLab(context);
  },
};
