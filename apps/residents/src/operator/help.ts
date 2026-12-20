import { advanceCommand } from './advance';
import { brainTiersCommand } from './brainTiers';
import { callCommand } from './call';
import { definitionCommand } from './definition';
import { diagnosticsCommand } from './diagnostics';
import { forkCommand } from './fork';
import { forkAtCommand } from './forkAt';
import { interveneCommand } from './intervene';
import { replayBenchCommand } from './replayBench';
import { decisionTraceCommand } from './decisionTrace';
import { ablationBenchCommand } from './ablationBench';
import { memoryExamV2Command } from './memoryExamV2';
import { diversityReportCommand } from './diversityReport';
import { feedbackReportCommand } from './feedbackReport';
import { associativeRecomputeCommand } from './associativeRecompute';
import { associativeCompareCommand } from './associativeCompare';
import { memoryArchCompareCommand } from './memoryArchCompare';
import { milestoneBriefCommand } from './milestoneBrief';
import { labCommand } from './lab';
import { scorecardCommand } from './scorecard';
import { experimentCommand } from './experiment';
import { initCommand } from './init';
import { metricsCommand } from './metrics';
import { recoverJournalCommand } from './recoverJournal';
import { registerConstructionSiteCommand } from './registerConstructionSite';
import { replicateCommand } from './replicate';
import { reportCommand } from './report';
import { runCommand } from './run';
import { serveCommand } from './serve';
import { verifyCommand } from './verify';
import { verifyJournalCommand } from './verifyJournal';
import { vitalityCommand } from './vitalityCommand';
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
    ...advanceCommand.help,
    ...replicateCommand.help,
    ...recoverJournalCommand.help,
    ...verifyJournalCommand.help,
    ...reportCommand.help,
    ...definitionCommand.help,
    ...metricsCommand.help,
    ...vitalityCommand.help,
    ...diagnosticsCommand.help,
    ...scorecardCommand.help,
    ...forkCommand.help,
    ...forkAtCommand.help,
    ...replayBenchCommand.help,
    ...decisionTraceCommand.help,
    ...ablationBenchCommand.help,
    ...memoryExamV2Command.help,
    ...diversityReportCommand.help,
    ...feedbackReportCommand.help,
    ...associativeRecomputeCommand.help,
    ...associativeCompareCommand.help,
    ...memoryArchCompareCommand.help,
    ...milestoneBriefCommand.help,
    ...interveneCommand.help,
    ...labCommand.help,
    ...experimentCommand.help,
    ...verifyCommand.help,
    ...registerConstructionSiteCommand.help,
    ...brainTiersCommand.help,
    ...civCommand.help,
    'init creates a town; replicate creates or resumes a read replica. Other commands open an existing town. Stop serve before using another writer command.',
    'Credentials live in DIR/credentials.json; never put them into prompts or URLs.',
    'run saves report.json, report.md, and per-resident driver evidence (agent/<id>/<turn>.json or opencode/...).',
  ].join('\n') + '\n';
