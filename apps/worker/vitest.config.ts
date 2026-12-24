import { defineConfig } from 'vitest/config';
import { workspaceAliases } from '../../vitest.workspace-aliases.ts';

export default defineConfig({
  resolve: {
    alias: workspaceAliases,
  },
  test: {
    environment: 'node',
    isolate: false,
    // Whole towns are founded and lived in here; a loaded machine takes longer without anything wrong.
    testTimeout: 120_000,
  },
});
