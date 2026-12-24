import { defineConfig } from 'vitest/config';
import { workspaceAliases } from '../../vitest.workspace-aliases.ts';

// Read models and geometry, in Node; what the GPU draws is looked at in the browser.
export default defineConfig({
  resolve: {
    // Resolve workspace packages the same way the TypeScript project does, so a test can import
    // the published observation contracts without a prior package build.
    alias: workspaceAliases,
  },
  test: {
    environment: 'node',
    isolate: false,
    include: ['test/**/*.test.ts'],
  },
});
