import { defineConfig } from 'vitest/config';
import { workspaceAliases } from '../../vitest.workspace-aliases.ts';

// Test read models, synchronization and framework-independent map logic in Node.
// GPU rendering is verified separately in the browser.
export default defineConfig({
  resolve: {
    // Resolve workspace packages the same way the TypeScript project does, so a test can import
    // the published observation contracts without a prior package build.
    alias: workspaceAliases,
  },
  test: {
    environment: 'node',
    isolate: false,
    include: ['test/**/*.test.mjs', 'test/**/*.test.ts'],
  },
});
