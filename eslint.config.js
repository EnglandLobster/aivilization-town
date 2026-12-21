import { existsSync, readdirSync, readFileSync } from 'node:fs';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * The workspace dependency graph: for each package and app, the workspace packages its source may
 * import. Dependencies point downward; an import of anything else is an error, so a domain package
 * cannot reach `world`, `content`, the cognitive layer or an app, and no package can reach an app.
 * Adding an edge is a decision: say why in the commit.
 *
 * "What this town is" reaches domain code as arguments, never as a module-global import of the
 * content tables (specs/TOWN_DEFINITION_REFACTOR.md). Only `content`'s consumers above the domain
 * layer list it; tests anywhere may import it (`TESTS_MAY_IMPORT`).
 */
/** @type {Record<string, readonly string[]>} */
const WORKSPACE_LAYERS = {
  // Foundation: no workspace dependencies.
  'packages/sim-core': [],
  'packages/authority': [],
  'packages/llm': ['sim-core'],
  // Domain packages: pure decisions and appliers.
  'packages/economy': ['sim-core'],
  // W2a: credit and society reuse the authority agreement/charter kernel instead of mirroring its
  // shape. Both edges point at the dependency-free foundation, so they cannot form a cycle.
  'packages/credit': ['sim-core', 'authority'],
  'packages/society': ['sim-core', 'economy', 'authority'],
  'packages/enterprise': ['sim-core', 'authority', 'economy'],
  // Industry S0 leaves: use/transformation/product contracts and the unified service-order
  // envelope. Both point downward only; commerce reads the use-requirement value object, and
  // services reads the same requirement for state-changing work.
  'packages/industry': ['sim-core'],
  'packages/services': ['industry'],
  'packages/commerce': ['authority', 'economy', 'industry', 'services'],
  'packages/collaboration': ['authority'],
  // gen2 (owner decision 2026-12-12): agreements, obligations and cases; a dependency-free leaf.
  'packages/agreements': [],
  'packages/information': ['authority', 'sim-core'],
  'packages/materials': ['authority', 'economy', 'industry'],
  'packages/premises': ['authority', 'economy', 'materials', 'industry'],
  'packages/governance': ['authority', 'credit', 'society', 'sim-core'],
  'packages/memory': ['sim-core', 'llm'],
  // W2b: a new language (non-rival, copyable, secretable knowledge) that depends only on the two
  // dependency-free foundation packages. The edges world -> knowledge and apps/worker -> knowledge
  // point down into a leaf, so they cannot form a cycle (RFC W2b §3).
  'packages/knowledge': ['sim-core', 'authority'],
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
    'knowledge',
    'industry',
    'services',
  ],
  // Data above the domains: the v0 definition and its tables (type imports from the domains).
  'packages/content': [
    'sim-core',
    'economy',
    'credit',
    'enterprise',
    'society',
    'world',
    'industry',
  ],
  // Cognitive layer.
  'packages/agent-runtime': ['sim-core', 'llm', 'memory', 'society'],
  // Apps: adapters and the composition root.
  'apps/web': ['observability'],
  'apps/api': ['sim-core', 'observability'],
  'apps/worker': [
    'agreements',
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
    'knowledge',
    'industry',
    'services',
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
 * The read side never flows back (AGENTS.md §3). The observer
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
      'The read side never flows back (AGENTS.md §3): write-side and resident-side modules may not import observation/, vitality/ or the observer bridge. Read the published contracts from @aivilization/observability instead.',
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
  'apps/worker': [
    'apps/worker/src/openSociety/observation/**',
    // W5: the civilization observatory reads the v7 facts of every town (read only).
    'apps/worker/src/civilization/observatory/**',
  ],
  'apps/residents': ['apps/residents/src/observation/**', 'apps/residents/src/observer/**'],
};

/**
 * The pure layer: domain packages, the authority primitives, `world` and the `content` data. Their
 * decisions and appliers must give the same result on replay, so their source may not read the
 * wall clock, draw randomness, read the environment, schedule timers, log, or reach the network or
 * the file system. Time comes from the simulation clock and randomness from seeded RNG, both as
 * arguments; I/O belongs to the apps. `as unknown as` hides a domain type error: the few validated
 * envelope boundaries carry an `eslint-disable-next-line ... -- reason`.
 */
const PURE_LAYER = [
  'packages/authority',
  'packages/economy',
  'packages/credit',
  'packages/society',
  'packages/enterprise',
  'packages/commerce',
  'packages/collaboration',
  'packages/information',
  'packages/materials',
  'packages/premises',
  'packages/governance',
  'packages/memory',
  'packages/world',
  'packages/content',
  'packages/knowledge',
  'packages/industry',
  'packages/services',
];
/** Adapter files inside a pure package that own its file I/O (named here, nowhere else). */
const PURE_LAYER_IO_ADAPTERS = ['packages/memory/src/fileRepositories.ts'];
const PURE_LAYER_MESSAGE =
  'The pure layer (domain packages, authority, world, content) must replay deterministically and do no I/O (AGENTS.md §4): take time, randomness and configuration as arguments; I/O belongs to the apps.';
const PURE_LAYER_IO_MODULES = [
  'fs',
  'fs/promises',
  'child_process',
  'http',
  'https',
  'http2',
  'net',
  'tls',
  'dgram',
  'dns',
  'os',
  'readline',
  'worker_threads',
  'cluster',
  'process',
  'vm',
  'v8',
  'inspector',
  'perf_hooks',
  'timers',
  'timers/promises',
].flatMap((name) => [name, `node:${name}`]);
const PURE_LAYER_IMPORT_PATHS = [
  ...PURE_LAYER_IO_MODULES.map((name) => ({ name, message: PURE_LAYER_MESSAGE })),
  ...['crypto', 'node:crypto'].map((name) => ({
    name,
    importNames: ['randomUUID', 'randomBytes', 'randomInt', 'getRandomValues'],
    message: PURE_LAYER_MESSAGE,
  })),
];
const pureLayerRules = () => ({
  files: PURE_LAYER.map((dir) => `${dir}/src/**/*.ts`),
  ignores: TEST_FILES,
  rules: {
    'no-restricted-globals': [
      'error',
      ...[
        'process',
        'require',
        'setTimeout',
        'setInterval',
        'setImmediate',
        'queueMicrotask',
        'fetch',
        'performance',
        'console',
      ].map((name) => ({ name, message: PURE_LAYER_MESSAGE })),
    ],
    'no-restricted-properties': [
      'error',
      { object: 'Date', property: 'now', message: PURE_LAYER_MESSAGE },
      { object: 'Math', property: 'random', message: PURE_LAYER_MESSAGE },
      { object: 'crypto', property: 'randomUUID', message: PURE_LAYER_MESSAGE },
      { object: 'crypto', property: 'getRandomValues', message: PURE_LAYER_MESSAGE },
    ],
    'no-restricted-syntax': [
      'error',
      {
        selector: "NewExpression[callee.name='Date'][arguments.length=0]",
        message: PURE_LAYER_MESSAGE,
      },
      {
        // A dynamic import loads code at run time and slips past the static import ban.
        selector: 'ImportExpression',
        message: PURE_LAYER_MESSAGE,
      },
      {
        selector:
          "TSAsExpression[expression.type='TSAsExpression'][expression.typeAnnotation.type='TSUnknownKeyword']",
        message:
          '`as unknown as` hides a domain type error. Fix the type, or mark a validated envelope boundary with `// eslint-disable-next-line no-restricted-syntax -- reason`.',
      },
    ],
  },
});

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
        `${dir}/package.json declares @aivilization/{${outside.join(',')}}, which WORKSPACE_LAYERS in eslint.config.js does not allow.`,
      );
  }
  /**
   * @param {string} dir
   * @param {readonly string[]} allowed
   * @param {Array<{group: string[], message: string}>} extra
   * @param {Array<{name: string, message: string, importNames?: string[]}>} paths
   */
  const restriction = (dir, allowed, extra = [], paths = []) => [
    'error',
    {
      paths,
      patterns: [
        ...extra,
        {
          group: [
            '@aivilization/*',
            ...allowed.map((name) => `!@aivilization/${name}`),
            '!@aivilization/worker/observation',
            '!@aivilization/worker/test-fixtures',
            '!@aivilization/observability/vitality',
            '!@aivilization/content/countyTown2024V2',
            '!@aivilization/content/countyTown2024V2b',
            '!@aivilization/content/countyTown2024V3',
            '!@aivilization/content/countyTown2024G2',
            '!@aivilization/content/metro2024V4',
            '!@aivilization/content/civilization2024V5',
            '!@aivilization/content/civilization2024G2',
          ],
          message: `${dir} may import only ${
            allowed.length === 0
              ? 'no workspace package'
              : allowed.map((n) => `@aivilization/${n}`).join(', ')
          } (WORKSPACE_LAYERS in eslint.config.js; content reaches domain code as arguments, specs/TOWN_DEFINITION_REFACTOR.md).`,
        },
        {
          group: [
            '@aivilization/*/*',
            '!@aivilization/worker/observation',
            '!@aivilization/worker/test-fixtures',
            '!@aivilization/observability/vitality',
            '!@aivilization/content/countyTown2024V2',
            '!@aivilization/content/countyTown2024V2b',
            '!@aivilization/content/countyTown2024V3',
            '!@aivilization/content/countyTown2024G2',
            '!@aivilization/content/metro2024V4',
            '!@aivilization/content/civilization2024V5',
            '!@aivilization/content/civilization2024G2',
          ],
          message:
            'Import a workspace package through its public `src/index.ts` barrel, or a declared restricted read-side/test entry (`@aivilization/worker/observation`, `@aivilization/worker/test-fixtures`, `@aivilization/observability/vitality`).',
        },
        {
          group: ['**/apps/**', '**/packages/**'],
          message:
            'Import another workspace package by its @aivilization/* name, not a relative path.',
        },
      ],
    },
  ];
  const layers = Object.entries(WORKSPACE_LAYERS).flatMap(([dir, allowed]) => {
    const readSideDirs = READ_SIDE_DIRECTORIES[dir] ?? [];
    const pure = PURE_LAYER.includes(dir);
    const ioAdapters = PURE_LAYER_IO_ADAPTERS.filter((file) => file.startsWith(`${dir}/`));
    return [
      {
        // Every source file keeps the workspace layer table. Only non-read-side files also get the
        // read-side ban, so the ACLs cannot reach upward while still being able to read themselves.
        files: [`${dir}/{src,client}/**/*.{ts,tsx}`],
        ignores: [...TEST_FILES, ...readSideDirs, ...ioAdapters],
        rules: {
          'no-restricted-imports': restriction(
            dir,
            allowed,
            readSideDirs.length === 0 ? [] : READ_SIDE_IMPORT_PATTERNS,
            pure ? PURE_LAYER_IMPORT_PATHS : [],
          ),
        },
      },
      ...ioAdapters.map((file) => ({
        files: [file],
        rules: { 'no-restricted-imports': restriction(dir, allowed) },
      })),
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
  // W5 CV5c (RFC W5 D11): town code never holds another town's handle. Nothing under
  // `openSociety/**` may import the civilization coordinator (`apps/worker/src/civilization/**`);
  // the two entries restate the worker's layer rules for those files plus this one ban.
  const civBan = [
    {
      group: ['**/civilization', '**/civilization/**'],
      message:
        'A town never reaches the civilization coordinator (RFC W5 D11, CV5c): it reads only its own committed facts and the envelopes delivered to it.',
    },
  ];
  const workerReadSide = READ_SIDE_DIRECTORIES['apps/worker'] ?? [];
  const civBoundary = [
    {
      files: ['apps/worker/src/openSociety/**/*.ts'],
      ignores: [...TEST_FILES, ...workerReadSide],
      rules: {
        'no-restricted-imports': restriction('apps/worker', WORKSPACE_LAYERS['apps/worker'], [
          ...READ_SIDE_IMPORT_PATTERNS,
          ...civBan,
        ]),
      },
    },
    ...workerReadSide.map((glob) => ({
      files: [glob],
      ignores: [...TEST_FILES],
      rules: {
        'no-restricted-imports': restriction(
          'apps/worker',
          WORKSPACE_LAYERS['apps/worker'],
          civBan,
        ),
      },
    })),
  ];
  return [
    ...layers,
    ...civBoundary,
    {
      // W2b §4 D3: the statistics accumulator may never read the observer side. This explicit
      // block carries the read-side ban to the file family even though `economy` already cannot
      // import the worker: the rule must be visible where a future statistics module is written.
      files: ['packages/economy/src/statistics/**/*.ts'],
      ignores: TEST_FILES,
      rules: {
        'no-restricted-imports': restriction(
          'packages/economy/src/statistics',
          WORKSPACE_LAYERS['packages/economy'],
          READ_SIDE_IMPORT_PATTERNS,
          PURE_LAYER_IMPORT_PATHS,
        ),
      },
    },
  ];
}

/**
 * Downgrade every rule severity from error -> warn so `eslint --fix` auto-fixes what it can and
 * reports unfixable style/lint issues as non-blocking warnings (never failing commits or pushes).
 * @param {import('typescript-eslint').ConfigArray} configs
 */
function warnOnly(configs) {
  return configs.map((entry) => {
    if (!entry.rules) return entry;
    /** @type {Record<string, import('eslint').Linter.RuleEntry>} */
    const rules = {};
    for (const [name, setting] of Object.entries(entry.rules)) {
      if (setting === 'error' || setting === 2) {
        rules[name] = 'warn';
      } else if (Array.isArray(setting) && (setting[0] === 'error' || setting[0] === 2)) {
        /** @type {unknown[]} */
        const rest = setting.slice(1);
        rules[name] = /** @type {import('eslint').Linter.RuleEntry} */ (['warn', ...rest]);
      } else {
        rules[name] = setting;
      }
    }
    return { ...entry, rules };
  });
}

export default warnOnly(
  tseslint.config(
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
    // A disable comment that no longer suppresses anything is dead text: warn so it can be cleaned up.
    { linterOptions: { reportUnusedDisableDirectives: 'warn' } },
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
    pureLayerRules(),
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
  ),
);
