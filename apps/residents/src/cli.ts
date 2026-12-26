import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { civCommand } from './civilization/civCli';
import { auditCommand } from './operator/audit';
import type { OperatorCommand } from './operator/command';
import { initCommand } from './operator/init';
import { OPERATOR_OPTIONS } from './operator/options';
import { recoverJournalCommand } from './operator/recoverJournal';
import { roadCommand } from './operator/road';
import { runCommand } from './operator/run';
import { storyCommand } from './operator/story';
import { tapCommand } from './operator/tap';

/** One file a command, with its help and its own checks of the flags. */
const COMMANDS: readonly OperatorCommand[] = [
  initCommand,
  runCommand,
  auditCommand,
  storyCommand,
  tapCommand,
  roadCommand,
  recoverJournalCommand,
  civCommand,
];

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: OPERATOR_OPTIONS });
  const [name, ...rest] = positionals;
  if (values.help || name === undefined) {
    process.stdout.write(
      `${[
        'Open Agent Society: towns of residents who live by a model',
        ...COMMANDS.flatMap(({ help }) => help),
        'One writer per town directory. Credentials live in DIR/credentials.json; never put them into prompts or URLs.',
      ].join('\n')}\n`,
    );
    return;
  }
  const command = COMMANDS.find((one) => one.name === name);
  if (command === undefined) throw new Error('unknown-command');
  await command.run({ values, positionals: rest, root: resolve(values.root) });
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'resident-command-failed'}\n`);
  process.exitCode = 1;
});
