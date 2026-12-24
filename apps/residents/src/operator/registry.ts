import type { OperatorCommand } from './command';
import { advanceCommand } from './advance';
import { callCommand } from './call';
import { definitionCommand } from './definition';
import { feedbackReportCommand } from './feedbackReport';
import { forkAtCommand } from './forkAt';
import { initCommand } from './init';
import { recoverJournalCommand } from './recoverJournal';
import { replicateCommand } from './replicate';
import { reportCommand } from './report';
import { runCommand } from './run';
import { serveCommand } from './serve';
import { storyCommand } from './story';
import { auditCommand } from './audit';
import { verifyJournalCommand } from './verifyJournal';
import { civCommand } from '../civilization/civCli';

/**
 * The operator CLI's subcommand registry: one line per command, one file per command.
 *
 * `cli.ts` parses the shared options once and dispatches here. A later track adds a command by
 * adding its file, one import and one entry below; it does not edit the dispatcher, the option
 * table (unless the command needs a new flag) or another command's file. `registry.test.ts` pins
 * the public surface and checks that every registered command is in `--help`.
 */
export const OPERATOR_COMMANDS: readonly OperatorCommand[] = [
  initCommand,
  serveCommand,
  runCommand,
  callCommand,
  replicateCommand,
  advanceCommand,
  reportCommand,
  storyCommand,
  recoverJournalCommand,
  auditCommand,
  verifyJournalCommand,
  definitionCommand,
  forkAtCommand,
  feedbackReportCommand,
  civCommand,
];

export function operatorCommand(name: string): OperatorCommand | undefined {
  return OPERATOR_COMMANDS.find((command) => command.name === name);
}
