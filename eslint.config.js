import { existsSync, readdirSync, readFileSync } from 'node:fs';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * The workspace dependency graph (AGENTS.md §4): for each package and app, the workspace packages
 * its source may import. Dependencies point downward; an import of anything else is an error, so a
 * domain package cannot reach `world`, `content`, the cognitive layer or an app, and no package can
 * reach an app. Adding an edge is a decision: change this table and AGENTS.md §4 together.
 *
 * Town-definition refactor (specs/TOWN_DEFINITION_REFACTOR.md): "what this town is" reaches domain
 * code as arguments, never as a module-global import of the content tables. Only `content`'s
 * consumers above the domain layer list it; tests anywhere may import it (`TESTS_MAY_IMPORT`).
 */
/** @type {Record<string, readonly string[]>} */
const WORKSPACE_LAYERS = {
  // Foundation: no workspace dependencies.
  'packages/sim-core': [],
  'packages/authority': [],
  'packages/llm': ['sim-core'],
  // Domain packages: pure decisions and appliers.
  'packages/economy': ['sim-core'],
  'packages/credit': ['sim-core'],
  'packages/society': ['sim-core', 'economy'],
  'packages/enterprise': ['sim-core', 'authority', 'economy'],
  'packages/commerce': ['authority', 'economy'],
  'packages/collaboration': ['authority'],
  'packages/information': ['authority'],
  'packages/materials': ['authority', 'economy'],
  'packages/premises': ['authority', 'economy', 'materials'],
  'packages/governance': ['authority', 'credit', 'society'],
  'packages/memory': ['sim-core', 'llm'],
  'packages/observability': ['sim-core'],
  // Integration boundary over the domains.
  'packages/world': [
    'sim-core',
    'authority',
    'economy',
    'credit',
    'society',
    'enterprise',
    'commerce',
    'materials',
    'premises',
    'governance',
    'memory',
  ],
  // Data above the domains: the v0 definition and its tables (type imports from the domains).
  'packages/content': ['sim-core', 'economy', 'credit', 'enterprise', 'society', 'world'],
  // Cognitive layer.
  'packages/agent-runtime': ['sim-core', 'llm', 'memory', 'society'],
  // Apps: adapters and the composition root.
  'apps/web': ['observability'],
  'apps/api': ['sim-core', 'observability'],
  'apps/worker': [
    'sim-core',
    'authority',
    'economy',
    'credit',
    'society',
    'enterprise',
    'commerce',
    'collaboration',
    'information',
    'materials',
    'premises',
    'governance',
    'memory',
    'observability',
    'world',
    'content',
    'agent-runtime',
    'api',
  ],
  'apps/residents': ['sim-core', 'llm', 'memory', 'world', 'agent-runtime', 'worker'],
  'apps/server': [
    'sim-core',
    'llm',
    'memory',
    'observability',
    'world',
    'content',
    'agent-runtime',
    'api',
    'web',
    'worker',
    'residents',
  ],
};
/** @type {(text: string) => { dependencies?: object; devDependencies?: object; peerDependencies?: object }} */
const readManifest = JSON.parse;
const TESTS_MAY_IMPORT = ['content'];
const TEST_FILES = ['**/*.test.ts', '**/*.test.tsx'];

/**
 * The read side never flows back (AGENTS.md §2.4 item 3, §3 observation context). The observer
 * ACLs (`observation/`) and the vitality analysis (`vitality/`) only read committed facts; a
 * write-side or resident-side module that imported them could act on an observer's analysis, and a
 * resident-facing module could leak it into a context, a tool result, a signpost or "who is here".
 * The published language (`@aivilization/observability`) stays importable where the layer table
 * allows it: it is types and structure checks only.
 */
const READ_SIDE_IMPORT_PATTERNS = [
  {
    group: [
      '**/observation',
      '**/observation/**',
      '@aivilization/worker/observation',
      '**/vitality',
      '**/vitality/**',
      '@aivilization/observability/vitality',
      '@aivilization/observability/vitality/*',
      '**/observer/**',
    ],
    message:
      'The read side never flows back (AGENTS.md §2.4): write-side and resident-side modules may not import observation/, vitality/ or the observer bridge. Read the published contracts from @aivilization/observability instead.',
  },
];
/** The adapter/composition seams allowed to reach the observer bridge, but not observation/vitality. */
const RESIDENT_ADAPTER_IMPORT_PATTERNS = READ_SIDE_IMPORT_PATTERNS.map((pattern) => ({
  ...pattern,
  group: pattern.group.filter((glob) => !glob.includes('observer')),
}));
const RESIDENT_ADAPTER_FILES = [
  'apps/residents/src/server.ts',
  'apps/residents/src/daemon.ts',
  'apps/residents/src/index.ts',
];
/** Directories whose own files may import the read side. Excluded from the rule above. */
/** @type {Record<string, readonly string[] | undefined>} */
const READ_SIDE_DIRECTORIES = {
  'apps/worker': ['apps/worker/src/openSociety/observation/**'],
  'apps/residents': ['apps/residents/src/observation/**', 'apps/residents/src/observer/**'],
};

/**
 * One `no-restricted-imports` entry per workspace directory (source, then tests), and a check at
 * load time that every workspace dependency a package.json declares is an edge of the table, so a
 * new upward dependency fails lint before any import uses it.
 */
function workspaceLayerRules() {
  for (const root of ['packages', 'apps'])
    for (const entry of readdirSync(new URL(`./${root}/`, import.meta.url), {
      withFileTypes: true,
    }))
      if (
        entry.isDirectory() &&
        existsSync(new URL(`./${root}/${entry.name}/package.json`, import.meta.url)) &&
        !(`${root}/${entry.name}` in WORKSPACE_LAYERS)
      )
        throw new Error(
          `${root}/${entry.name} has no entry in WORKSPACE_LAYERS (eslint.config.js): say what it may import.`,
        );
  for (const [dir, allowed] of Object.entries(WORKSPACE_LAYERS)) {
    const manifest = readManifest(
      readFileSync(new URL(`./${dir}/package.json`, import.meta.url), 'utf8'),
    );
    const declared = Object.keys({
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
    })
      .filter((name) => name.startsWith('@aivilization/'))
      .map((name) => name.slice('@aivilization/'.length));
    const outside = declared.filter((name) => !allowed.includes(name));
    if (outside.length > 0)
      throw new Error(
        `${dir}/package.json declares @aivilization/{${outside.join(',')}}, which WORKSPACE_LAYERS in eslint.config.js does not allow (AGENTS.md §4).`,
      );
  }
  /**
   * @param {string} dir
   * @param {readonly string[]} allowed
   * @param {Array<{group: string[], message: string}>} extra
   */
  const restriction = (dir, allowed, extra = []) => [
    'error',
    {
      patterns: [
        ...extra,
        {
          group: [
            '@aivilization/*',
            ...allowed.map((name) => `!@aivilization/${name}`),
            '!@aivilization/worker/observation',
            '!@aivilization/observability/vitality',
          ],
          message: `${dir} may import only ${
            allowed.length === 0
              ? 'no workspace package'
              : allowed.map((n) => `@aivilization/${n}`).join(', ')
          } (WORKSPACE_LAYERS in eslint.config.js, AGENTS.md §4; content reaches domain code as arguments, specs/TOWN_DEFINITION_REFACTOR.md).`,
        },
        {
          group: [
            '@aivilization/*/*',
            '!@aivilization/worker/observation',
            '!@aivilization/observability/vitality',
          ],
          message:
            'Import a workspace package through its public `src/index.ts` barrel, or a declared restricted read-side entry (`@aivilization/worker/observation`, `@aivilization/observability/vitality`).',
        },
        {
          group: ['**/apps/**', '**/packages/**'],
          message:
            'Import another workspace package by its @aivilization/* name, not a relative path.',
        },
      ],
    },
  ];
  return Object.entries(WORKSPACE_LAYERS).flatMap(([dir, allowed]) => {
    const readSideDirs = READ_SIDE_DIRECTORIES[dir] ?? [];
    return [
      {
        // Every source file keeps the workspace layer table. Only non-read-side files also get the
        // read-side ban, so the ACLs cannot reach upward while still being able to read themselves.
        files: [`${dir}/{src,client}/**/*.{ts,tsx}`],
        ignores: [...TEST_FILES, ...readSideDirs],
        rules: {
          'no-restricted-imports': restriction(
            dir,
            allowed,
            readSideDirs.length === 0 ? [] : READ_SIDE_IMPORT_PATTERNS,
          ),
        },
      },
      ...readSideDirs.map((glob) => ({
        files: [glob],
        ignores: [...TEST_FILES],
        rules: {
          'no-restricted-imports': restriction(dir, allowed),
        },
      })),
      ...(dir === 'apps/residents'
        ? [
            {
              files: RESIDENT_ADAPTER_FILES,
              rules: {
                'no-restricted-imports': restriction(
                  dir,
                  allowed,
                  RESIDENT_ADAPTER_IMPORT_PATTERNS,
                ),
              },
            },
          ]
        : []),
      {
        files: TEST_FILES.map((glob) => `${dir}/{src,client}/${glob}`),
        rules: {
          'no-restricted-imports': restriction(dir, [
            ...allowed,
            ...TESTS_MAY_IMPORT.filter((name) => !allowed.includes(name)),
          ]),
        },
      },
    ];
  });
}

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
      '.claude/**',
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
  ...workspaceLayerRules(),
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
