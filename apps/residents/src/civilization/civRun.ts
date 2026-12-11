/** `civ run` (RFC W5 §6 S13). Block Ⅰ owns this file; Wave 0 refuses by name. */
import type { CivSubcommand } from './civCli';

export const civRun: CivSubcommand = () => {
  throw new Error('civ-subcommand-not-wired:run');
};
