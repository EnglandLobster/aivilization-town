/** `civ observe` (RFC W5 §6 S13). Block Ⅱ owns this file; Wave 0 refuses by name. */
import type { CivSubcommand } from './civCli';

export const civObserve: CivSubcommand = () => {
  throw new Error('civ-subcommand-not-wired:observe');
};
