import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseExperiment, runExperiment } from '../experiment';
import { print, type OperatorCommand } from './command';

/** `experiment` — runs an open-society experiment file's arms to their target. */
export const experimentCommand: OperatorCommand = {
  name: 'experiment',
  help: [
    '  experiment --file FILE              (open-society-experiment-v1: init/check arms, pin settings, run all arms at once',
    '                                      in this process to the target, sharing one model slot pool; SIGINT/SIGTERM stop them)',
  ],
  async run({ values }) {
    if (values.file === undefined) throw new Error('experiment-file-required');
    const definition = parseExperiment(
      JSON.parse(readFileSync(resolve(values.file), 'utf8')) as unknown,
    );
    const controller = new AbortController();
    const stop = () => controller.abort('experiment-stopped');
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
      const results = await runExperiment(
        definition,
        resolve(process.argv[1]!),
        print,
        controller.signal,
      );
      print({ experiment: definition.name, results });
      if (results.some((result) => result.exitCode !== 0)) process.exitCode = 1;
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  },
};
