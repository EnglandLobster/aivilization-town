/** `civ status` and `civ verify` (RFC W5 §6 S13). Block Ⅰ owns this file; Wave 0 refuses by name. */
import type { CivSubcommand } from './civCli';

export const civStatus: CivSubcommand = () => {
  throw new Error('civ-subcommand-not-wired:status');
};
export const civVerify: CivSubcommand = () => {
  throw new Error('civ-subcommand-not-wired:verify');
};
