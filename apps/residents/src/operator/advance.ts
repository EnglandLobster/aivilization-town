import { randomUUID } from 'node:crypto';
import { integer, print, type OperatorCommand } from './command';
import { openOperatorRuntime } from './runtime';

/** `advance` — moves the simulation clock by an exact delta, as an operator action. */
export const advanceCommand: OperatorCommand = {
  name: 'advance',
  help: ['  advance --root DIR --delta MILLISECONDS'],
  run({ root, values }) {
    const { runtime } = openOperatorRuntime(root);
    try {
      const result = runtime.advanceTime(integer(values.delta, 1, 86_400_000), randomUUID());
      print(result);
      if (!result.ok) process.exitCode = 1;
    } finally {
      runtime.close();
    }
  },
};
