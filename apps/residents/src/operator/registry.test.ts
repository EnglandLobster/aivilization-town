import { describe, expect, test } from 'vitest';
import { OPERATOR_HELP } from './help';
import { OPERATOR_COMMANDS, operatorCommand } from './registry';

/**
 * The subcommand registry is a seam, not a list: a command that is missing from it cannot run, and
 * a command with no help block is not documented. Pinning both keeps a later track's addition from
 * silently becoming an undocumented or unreachable command.
 */
describe('operator command registry', () => {
  test('every registered command is reachable by name and documented in --help', () => {
    for (const command of OPERATOR_COMMANDS) {
      expect(operatorCommand(command.name)).toBe(command);
      expect(OPERATOR_HELP).toContain(`  ${command.name}`);
      expect(command.help.length).toBeGreaterThan(0);
      expect(command.help[0]!.startsWith('  ')).toBe(true);
    }
  });

  test('names are unique and the public surface is pinned', () => {
    const names = OPERATOR_COMMANDS.map((command) => command.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.sort()).toEqual(
      [
        'advance',
        'brain-tiers',
        'call',
        'civ',
        'definition',
        'diagnostics',
        'experiment',
        'fork',
        'init',
        'intervene',
        'lab',
        'metrics',
        'partition-daemon',
        'partition-run',
        'recover-journal',
        'register-construction-site',
        'replicate',
        'report',
        'run',
        'scorecard',
        'serve',
        'verify',
        'verify-journal',
        'vitality',
      ].sort(),
    );
    expect(operatorCommand('not-a-command')).toBeUndefined();
  });
});
