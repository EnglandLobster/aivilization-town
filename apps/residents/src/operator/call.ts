import { randomUUID } from 'node:crypto';
import { record } from '../server';
import { print, type OperatorCommand } from './command';
import { openOperatorRuntime } from './runtime';

/** `call CAPABILITY` — one scripted capability call as one resident, in its own opportunity. */
export const callCommand: OperatorCommand = {
  name: 'call',
  help: ["  call CAPABILITY --root DIR --actor ID --args '{...}'"],
  run({ root, values, positionals }) {
    // The registry passes the positionals after the command name: [capability].
    if (values.actor === undefined || positionals[0] === undefined)
      throw new Error('actor-and-capability-required');
    const { runtime } = openOperatorRuntime(root);
    try {
      runtime.beginTurn(values.actor, 'manual-cli');
      const result = runtime.invoke(values.actor, {
        name: positionals[0],
        arguments: record(JSON.parse(values.args) as unknown),
        requestId: randomUUID(),
      });
      runtime.finishTurn(values.actor, { summary: 'Manual CLI opportunity.' });
      print(result);
      if (!result.ok) process.exitCode = 1;
    } finally {
      runtime.close();
    }
  },
};
