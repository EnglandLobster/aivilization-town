import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['packages/*/vitest.config.ts', 'apps/*/vitest.config.ts'],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts', 'apps/*/src/**/*.ts'],
      reporter: ['text', 'json-summary'],
      // Ratchet policy: thresholds may only move up. Baseline measured 2026-08-11:
      // lines 85.11, statements 85.11, functions 96.04, branches 80.75.
      // Measured 2026-12-03 (`pnpm test:coverage`): lines 91.10, statements 91.10, functions 95.91,
      // branches 84.32. Thresholds sit about two points below, so a run that differs slightly
      // (the environment-gated test, line counts after formatting) does not fail.
      thresholds: {
        lines: 89,
        statements: 89,
        functions: 94,
        branches: 82,
      },
    },
  },
});
