import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Most projects set `isolate: false`: their test files share no process-global state, so one
    // module graph per worker serves every file (measured: import time 378 s -> 36 s for the whole
    // suite on one worker). `apps/residents` and `apps/server` keep per-file isolation because their
    // tests rely on process state of their own (sessions, working directories, generated files).
    projects: ['packages/*/vitest.config.ts', 'apps/*/vitest.config.ts'],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts', 'apps/*/src/**/*.ts'],
      reporter: ['text', 'json-summary'],
      // Report only: the suite is a deliberately small set of invariant tests (conservation,
      // genesis replay, boundaries, audits, regressions), not a coverage target, so no threshold
      // fails the run.
    },
  },
});
