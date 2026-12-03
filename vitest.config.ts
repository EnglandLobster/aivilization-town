import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['packages/*/vitest.config.ts', 'apps/*/vitest.config.ts'],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts', 'apps/*/src/**/*.ts'],
      reporter: ['text', 'json-summary'],
      // Ratchet policy: thresholds may only move up for the same way of counting.
      // Vitest 4's v8 provider remaps coverage over the AST: it counts executable code only
      // (about 50k lines where Vitest 3 counted 155k physical lines), so its percentages are not
      // comparable with the Vitest 3 baselines (2026-12-03 under Vitest 3: lines 91.10,
      // statements 91.10, functions 95.91, branches 84.32). Baseline under Vitest 4.1, measured
      // 2026-12-03 with `pnpm test:coverage`: lines 87.91, statements 86.29, functions 93.06,
      // branches 81.12. Thresholds sit one point under each, rounded down.
      thresholds: {
        lines: 86,
        statements: 85,
        functions: 92,
        branches: 80,
      },
    },
  },
});
