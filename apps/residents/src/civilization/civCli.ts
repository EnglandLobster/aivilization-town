/** `civ`: several towns in one civilization directory (`civilization.json`, the ledger, `towns/<townId>/`). */
import type { OperatorCommand, OperatorCommandContext } from '../operator/command';
import { civInit } from './civInit';
import { civRun } from './civRun';
import { civVerify } from './civVerify';

export type CivSubcommand = (context: OperatorCommandContext) => void | Promise<void>;

export const CIV_SUBCOMMANDS: Readonly<Record<string, CivSubcommand>> = {
  init: civInit,
  run: civRun,
  verify: civVerify,
};

export const civCommand: OperatorCommand = {
  name: 'civ',
  help: [
    '  civ     init|run|verify --root CIV_DIR (several towns that trade and between which people move; each keeps its own',
    '          journal and replays alone. init --preset civilization-2024-g2 founds three named towns, --town-count N a ring',
    '          of N; --count and --seed as in init, for each. run (--hours H | --until-ms T) lives them as `run` does, the',
    '          backends shared and their books kept in CIV_DIR, and goes on from the last hour they all reached. verify',
    '          replays every town, checks its books and the ledger between them)',
  ],
  async run(context) {
    const name = context.positionals[0];
    const subcommand = name === undefined ? undefined : CIV_SUBCOMMANDS[name];
    if (subcommand === undefined) throw new Error('unknown-civ-subcommand');
    await subcommand({ ...context, positionals: context.positionals.slice(1) });
  },
};
