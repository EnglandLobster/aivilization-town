import type { OperatorCommand } from './command';

/** `diagnostics` — read-only per-tool outcomes and error histograms (tool-diagnostics-v1). */
export const diagnosticsCommand: OperatorCommand = {
  name: 'diagnostics',
  help: [
    '  diagnostics --root DIR [--out FILE]   (read-only tool-diagnostics-v1: per tool and town operation, calls,',
    '          ok / refused / failed / not run, top errors, misses fixed in the same wake, older spellings routed)',
  ],
  async run(context) {
    const module = await import('../observation/labCommands');
    module.runDiagnostics(context);
  },
};
