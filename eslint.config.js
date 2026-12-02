import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    // Runtime journals, provider workspaces and experiment artifacts are not repository source.
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      '**/node_modules/**',
      '.local/**',
      '.qoder/**',
      '.zcode/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.eslint.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ['**/*.ts'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
    },
  },
  {
    // Town-definition refactor (specs/TOWN_DEFINITION_REFACTOR.md): "what this town is" reaches
    // domain code as arguments, never as a module-global import of the content tables. Domain
    // packages and world must not import `@aivilization/content`; their tests may.
    files: [
      'packages/{economy,enterprise,credit,society,commerce,collaboration,information,governance,materials,premises,memory,authority,sim-core,world}/src/**/*.ts',
    ],
    ignores: [
      '**/*.test.ts',
      // Today's offenders. This list only shrinks: a step that removes a file's content import
      // deletes its line here, and nothing is ever added (step 9 deletes the list).
      'packages/economy/src/priceIndex.ts',
      'packages/economy/src/production.ts',
      'packages/economy/src/productionChain.ts',
      'packages/society/src/housingInstitution.ts',
      'packages/society/src/occupation-catalog.ts',
      'packages/society/src/occupation.ts',
      'packages/society/src/openLabor.ts',
      'packages/society/src/publicEmployment.ts',
      'packages/society/src/serviceQuality.ts',
      'packages/society/src/wage.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@aivilization/content',
              message:
                'Domain and world code take the town definition as arguments (specs/TOWN_DEFINITION_REFACTOR.md); only tests may import content.',
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      'scripts/**/*.mjs',
      'apps/web/tools/**/*.mjs',
      'apps/residents/scripts/**/*.mjs',
      'apps/server/scripts/**/*.mjs',
      'apps/worker/scripts/**/*.mjs',
    ],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      parserOptions: {
        project: false,
      },
      globals: {
        structuredClone: 'readonly',
        Buffer: 'readonly',
        console: 'readonly',
        process: 'readonly',
      },
    },
  },
  {
    files: ['apps/web/test/**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      parserOptions: {
        project: false,
      },
    },
  },
  {
    files: ['apps/web/public/**/*.js', 'apps/web/client/map/logic/**/*.js'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      parserOptions: {
        project: false,
      },
      globals: {
        Array: 'readonly',
        Date: 'readonly',
        Error: 'readonly',
        EventSource: 'readonly',
        FormData: 'readonly',
        Image: 'readonly',
        Intl: 'readonly',
        JSON: 'readonly',
        Math: 'readonly',
        Number: 'readonly',
        Object: 'readonly',
        Promise: 'readonly',
        ResizeObserver: 'readonly',
        String: 'readonly',
        cancelAnimationFrame: 'readonly',
        clearInterval: 'readonly',
        clearTimeout: 'readonly',
        document: 'readonly',
        fetch: 'readonly',
        requestAnimationFrame: 'readonly',
        setInterval: 'readonly',
        setTimeout: 'readonly',
        window: 'readonly',
      },
    },
  },
);
