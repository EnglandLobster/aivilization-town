import type { OperatorCommand } from './command';

/**
 * `vitality` — the read-side operator command, loaded lazily.
 *
 * The implementation lives under `observation/` because it reads facts and operations metadata.
 * Keeping the import dynamic means the resident runtime never pulls the analysis into its module
 * graph; the analysis can only run when an operator explicitly invokes this command.
 */
export const vitalityCommand: OperatorCommand = {
  name: 'vitality',
  help: [
    '  vitality --root DIR [--root DIR2 ...] [--out FILE]',
    '                                      (read-only 14 vitality signs; several roots compare seeds)',
  ],
  async run(context) {
    const module = await import('../observation/vitality');
    module.runVitality(context);
  },
};
