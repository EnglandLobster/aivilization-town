/**
 * `civ observe --root CIV_DIR [scorecard]` (W5 block Ⅱ, RFC W5 §5, §6 S13): print the read-only
 * `civilization-observatory-v1` comparison of every town in the civilization directory. It opens
 * no town and writes nothing (the observatory test pins the directory's SHA-256 before and after);
 * a civilization may be running while it is read. `scorecard` adds the pre-registered
 * `civ-scorecard-v1` (a positional word until W5.F registers a `--scorecard` flag).
 */
import { observeCivilization } from '@aivilization/worker';
import { print } from '../operator/command';
import type { CivSubcommand } from './civCli';

export const civObserve: CivSubcommand = (context) => {
  const extra = context.positionals.filter((word) => word !== 'scorecard');
  if (extra.length > 0) throw new Error(`unknown-civ-observe-argument:${extra[0]}`);
  print(
    observeCivilization(context.root, { scorecard: context.positionals.includes('scorecard') }),
  );
};
