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
    '          run (--hours H | --until-ms T) --mode free: residents live as in `run`, with its backends, bounds, options',
    '          and signals, the backends shared by the towns and their books kept in CIV_DIR; --mode clock: nobody wakes;',
    '          run goes epoch by epoch and resumes from the last one; verify replays every town, checks its books and the',
    '          ledger between them; status and observe are read-only)',
  ],
  async run(context) {
    const name = context.positionals[0];
    const subcommand = name === undefined ? undefined : CIV_SUBCOMMANDS[name];
    if (subcommand === undefined) throw new Error('unknown-civ-subcommand');
    await subcommand({ ...context, positionals: context.positionals.slice(1) });
  },
};
