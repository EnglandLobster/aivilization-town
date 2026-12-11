/** `civ init` (RFC W5 §6 S13). Block Ⅰ owns this file; Wave 0 refuses by name. */
import type { CivSubcommand } from './civCli';

export const civInit: CivSubcommand = () => {
  throw new Error('civ-subcommand-not-wired:init');
};
