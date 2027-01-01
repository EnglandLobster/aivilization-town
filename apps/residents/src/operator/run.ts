import { USAGE_FILE } from '../modelEntry';
import { integer, print, type OperatorCommand } from './command';
import { beginResidentRun, continuousUntil, openRunTown } from './residentRun';

/** `run`: the residents of one town live. */
export const runCommand: OperatorCommand = {
  name: 'run',
  help: [
    '  run     --root DIR (--until-ms T | --hours H | --turns 4) [--timeout MS, default 180000]',
    '          The residents live: every wake that falls due before the simulated instant T (or for H hours from now, or',
    '          so many wakes each). SIGINT/SIGTERM: no new wake starts, the running ones finish; a second signal breaks them off.',
    '          [--population-limit N] how many people this run thinks for (default half as many again as founded): from there',
    '          on nobody outside is asked whether they move here.',
    '          The model: --model or AIVILIZATION_LLM_MODEL, --endpoint or AIVILIZATION_LLM_ENDPOINT (OpenAI-compatible), and',
    '          AIVILIZATION_LLM_API_KEY or AIVILIZATION_LLM_API_KEY_FILE; [--brain heuristic-v2|zi-c|zi-u] lives without one.',
    '          AIVILIZATION_LLM_MAX_CONCURRENCY=N residents are awake at once, all towns together (default 16);',
    `          AIVILIZATION_LLM_MAX_TOTAL_TOKENS=N bounds the town over all its runs (counted in DIR/${USAGE_FILE}).`,
    '          Everything else a run reads from its environment: deploy/runtime.env.example',
  ],
  async run({ root, values }) {
    const run = beginResidentRun(root, values);
    const turns = integer(values.turns, 1, 1000);
    try {
      const town = openRunTown(run, root);
      const { runtime } = town;
      print(run.description);
      try {
        const untilMs = continuousUntil(values, runtime.state.world.clock.now);
        const { status } = await town.live({
          ...(untilMs === undefined ? {} : { untilMs }),
          ...(untilMs === undefined ? { limit: { turns } } : {}),
        });
        if (status === 'stopped') print({ status, reason: run.stopReason() });
        if (status === 'until-reached')
          print({ status, simulationTime: runtime.state.world.clock.now });
        if (['provider-error', 'provider-outage', 'provider-rejected'].includes(status))
          process.exitCode = 1;
      } finally {
        run.end();
        await town.close();
      }
    } finally {
      run.end();
    }
  },
};
