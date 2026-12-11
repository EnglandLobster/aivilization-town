import { defineConfig } from 'vitest/config';
import { workspaceAliases } from '../../vitest.workspace-aliases.ts';

export default defineConfig({
  resolve: {
    alias: workspaceAliases,
  },
  test: {
    environment: 'node',
    isolate: false,
    // The read-side boundary test runs the repository's real ESLint six times; on a loaded or
    // throttled machine it exceeds Vitest's 5 s default without anything being wrong.
    testTimeout: 15_000,
  },
});
