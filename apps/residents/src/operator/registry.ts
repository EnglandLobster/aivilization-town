import type { OperatorCommand } from './command';
import { advanceCommand } from './advance';
import { brainTiersCommand } from './brainTiers';
import { callCommand } from './call';
import { definitionCommand } from './definition';
import { diagnosticsCommand } from './diagnostics';
import { experimentCommand } from './experiment';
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
import { memoryBriefCompareCommand } from './memoryBriefCompare';
import { associativeCompareCommand } from './associativeCompare';
import { memoryArchCompareCommand } from './memoryArchCompare';
import { milestoneBriefCommand } from './milestoneBrief';
import { labCommand } from './lab';
import { initCommand } from './init';
import { metricsCommand } from './metrics';
import { recoverJournalCommand } from './recoverJournal';
import { registerConstructionSiteCommand } from './registerConstructionSite';
import { replicateCommand } from './replicate';
import { reportCommand } from './report';
import { runCommand } from './run';
import { scorecardCommand } from './scorecard';
import { serveCommand } from './serve';
import { verifyCommand } from './verify';
import { verifyJournalCommand } from './verifyJournal';
import { vitalityCommand } from './vitalityCommand';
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
  experimentCommand,
  callCommand,
  advanceCommand,
  reportCommand,
  metricsCommand,
  recoverJournalCommand,
  verifyJournalCommand,
  replicateCommand,
  verifyCommand,
  registerConstructionSiteCommand,
  definitionCommand,
  vitalityCommand,
  brainTiersCommand,
  diagnosticsCommand,
  scorecardCommand,
  forkCommand,
  forkAtCommand,
  replayBenchCommand,
  decisionTraceCommand,
  ablationBenchCommand,
  memoryExamV2Command,
  diversityReportCommand,
  feedbackReportCommand,
  associativeRecomputeCommand,
  memoryBriefCompareCommand,
  associativeCompareCommand,
  memoryArchCompareCommand,
  milestoneBriefCommand,
  interveneCommand,
  labCommand,
  civCommand,
];

export function operatorCommand(name: string): OperatorCommand | undefined {
  return OPERATOR_COMMANDS.find((command) => command.name === name);
}
