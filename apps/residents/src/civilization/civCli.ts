/**
 * `civ` — the multi-town civilization commands (W5 Wave 0, RFC W5 §6 S13).
 *
 * One operator command with five subcommands, each in its block's own file: `init`, `run`,
 * `status` and `verify` (block Ⅰ: the coordinator) and `observe` (block Ⅱ: the read-only
 * observatory). `--root` is the civilization directory (`civilization.json`, the ledger and
 * `towns/<townId>/`); one writer at a time, as for a town. This dispatcher does not change in W5.
 */
import type { OperatorCommand, OperatorCommandContext } from '../operator/command';
import { civInit } from './civInit';
import { civRun } from './civRun';
import { civStatus, civVerify } from './civVerify';
import { civObserve } from './civObserve';

export type CivSubcommand = (context: OperatorCommandContext) => void | Promise<void>;

export const CIV_SUBCOMMANDS: Readonly<Record<string, CivSubcommand>> = {
  init: civInit,
  run: civRun,
  status: civStatus,
  verify: civVerify,
  observe: civObserve,
};

export const civCommand: OperatorCommand = {
  name: 'civ',
  help: [
    '  civ     init|run|status|verify|observe --root CIV_DIR (several towns in one civilization, linked only by',
    '          timestamped envelopes: goods, settlements, travellers and gazettes; each town keeps its own journal and',
    '          replays alone. init --preset civilization-2024-g2 founds three named towns, --preset',
    '          civilization-10town-g2 ten; [--residents-per-town 40..300], 100 when absent;',
    '          init --town-count N (2..100) founds an N-town ring-and-hub civilization;',
    "          [--wake-lookahead-minutes N] replaces only the members' wake window lookahead in whole minutes;",
    '          run --mode free: [--wake-locality mru|off] (or AIVILIZATION_WAKE_LOCALITY; default mru) orders each',
    "          town's ready queue with the bounded hot cohort while keeping frontier/fairness bounds;",
    '          [--wake-locality-hot-cohort-size N] (or AIVILIZATION_WAKE_LOCALITY_HOT_COHORT_SIZE) sets the hot',
    '          cohort bound (default ceil(concurrency*1.5));',
    '          [--soft-compact-tokens N] (or AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS) sets the level-1',
    '          tool-result watermark (0 disables level 1 until level 2; >= compactTokens also keeps level 1',
    '          off until level 2, with the hard limit as the only emergency);',
    '          [--soft-compact-low-tokens N] sets the level-1 batch low watermark;',
    '          [--brain zi-u|zi-c|heuristic-v2 [--brain-seed S] [--brain-steps MEAN|JSON_HISTOGRAM]] (brain-providers-v2,',
    '          agent driver, no model or network) runs every member town on an offline brain;',
    '          run advances every town',
    '          epoch by epoch; status and verify read the ledger and check CV1-CV5; observe is read-only)',
  ],
  async run(context) {
    const name = context.positionals[0];
    const subcommand = name === undefined ? undefined : CIV_SUBCOMMANDS[name];
    if (subcommand === undefined) throw new Error('unknown-civ-subcommand');
    await subcommand({ ...context, positionals: context.positionals.slice(1) });
  },
};
