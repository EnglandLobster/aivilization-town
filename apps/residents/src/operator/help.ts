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
import { verifyJournalCommand } from './verifyJournal';
import { civCommand } from '../civilization/civCli';

/**
 * `--help`: every command's own help block, in reading order, between one header and one footer.
 *
 * Each block belongs to the command's file, so adding a command adds its help next to it and this
 * file only gains one line in the order below.
 */
export const OPERATOR_HELP =
  [
    'Open Agent Society — one authoritative experimental town',
    ...initCommand.help,
    ...serveCommand.help,
    ...runCommand.help,
    ...callCommand.help,
    ...replicateCommand.help,
    ...advanceCommand.help,
    ...recoverJournalCommand.help,
    ...verifyJournalCommand.help,
    ...reportCommand.help,
    ...storyCommand.help,
    ...definitionCommand.help,
    ...forkAtCommand.help,
    ...feedbackReportCommand.help,
    ...civCommand.help,
    'init creates a town; replicate creates or resumes a read replica. Other commands open an existing town. Stop serve before using another writer command.',
    'Credentials live in DIR/credentials.json; never put them into prompts or URLs.',
    'run saves report.json, report.md, and per-resident driver evidence (agent/<id>/<turn>.json).',
  ].join('\n') + '\n';
