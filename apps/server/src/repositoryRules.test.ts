import { ESLint } from 'eslint';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

/**
 * Repository rules that used to live as prose in AGENTS.md/CLAUDE.md. Each one is checked here,
 * at the composition root that can see the whole workspace, so the prose could be deleted.
 */
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const at = (...parts: string[]) => join(repoRoot, ...parts);
const SKIPPED_DIRECTORIES = new Set([
  'node_modules',
  'dist',
  'coverage',
  '.git',
  '.local',
  '.aivilization',
  '.claude',
  '.qoder',
  '.zcode',
]);
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? SKIPPED_DIRECTORIES.has(entry.name)
        ? []
        : walk(join(dir, entry.name))
      : [join(dir, entry.name)],
  );
const workspaceDirs = ['packages', 'apps'].flatMap((root) =>
  readdirSync(at(root))
    .map((name) => `${root}/${name}`)
    .filter((dir) => existsSync(at(dir, 'package.json'))),
);
const files = walk(repoRoot).map((file) => relative(repoRoot, file).split('\\').join('/'));
const markdown = files.filter((file) => file.endsWith('.md'));
const sources = files.filter(
  (file) =>
    /^(apps|packages)\/[^/]+\/(src|client|scripts)\//.test(file) && /\.(ts|tsx|mjs|js)$/.test(file),
);

describe('the pure layer replays deterministically and does no I/O', () => {
  // With CI=true, typescript-eslint infers a single-run lint and reuses the on-disk program, so
  // the first lintText of an existing path would see the file's real text, not the probe.
  const eslint = new ESLint({
    cwd: repoRoot,
    overrideConfig: {
      languageOptions: { parserOptions: { disallowAutomaticSingleRunInference: true } },
    },
  });
  const findings = async (filePath: string, source: string) =>
    ((await eslint.lintText(source, { filePath: at(filePath) }))[0]?.messages ?? []).filter(
      (message) =>
        message.ruleId !== null &&
        [
          'no-restricted-globals',
          'no-restricted-properties',
          'no-restricted-syntax',
          'no-restricted-imports',
        ].includes(message.ruleId),
    );
  const PROBES = {
    'wall clock': 'export const t = Date.now();\n',
    'current date': 'export const d = new Date();\n',
    randomness: 'export const r = Math.random();\n',
    environment: "export const e = process.env['X'];\n",
    'process module': "import { env } from 'node:process';\nexport const mode = env['NODE_ENV'];\n",
    'dynamic import':
      "export const read = async (path: string) =>\n  (await import('node:fs/promises')).readFile(path, 'utf8');\n",
    timers: 'export const h = setTimeout(() => undefined, 1);\n',
    logging: "console.log('x');\nexport {};\n",
    'file system': "import { readFileSync } from 'node:fs';\nexport const f = readFileSync;\n",
    'random ids': "import { randomUUID } from 'node:crypto';\nexport const u = randomUUID;\n",
    'double assertion': 'const a = 1;\nexport const b = a as unknown as string;\n',
  };

  test('a domain package, world and content reject every probe', async () => {
    // One lint pass per file: every probe sits on its own lines, so a finding's line names its probe.
    const owners = Object.entries(PROBES).flatMap(([probe, source]) =>
      source
        .trimEnd()
        .split('\n')
        .map((line) => ({ probe, line })),
    );
    const source = `${owners.map(({ line }) => line).join('\n')}\n`;
    for (const filePath of [
      'packages/economy/src/boundary.ts',
      'packages/world/src/projection.ts',
      'packages/content/src/index.ts',
    ]) {
      const rejected = new Set(
        (await findings(filePath, source))
          .filter(
            ({ message }) => message.includes('pure layer') || message.includes('`as unknown as`'),
          )
          .map(({ line }) => owners[line - 1]?.probe),
      );
      for (const probe of Object.keys(PROBES))
        expect(rejected.has(probe), `${filePath} accepted ${probe}`).toBe(true);
    }
  }, 120_000);

  test('apps, deterministic hashing and the named I/O adapter stay allowed', async () => {
    expect(
      await findings('apps/worker/src/experimentalFeatures.ts', PROBES['wall clock']),
    ).toHaveLength(0);
    expect(
      await findings(
        'packages/world/src/earnedWageEstate.ts',
        "import { createHash } from 'node:crypto';\nexport const h = createHash;\n",
      ),
    ).toHaveLength(0);
    expect(
      await findings('packages/memory/src/fileRepositories.ts', PROBES['file system']),
    ).toHaveLength(0);
  }, 120_000);
});

describe('workspace packages', () => {
  /** Restricted read-side entries a package may export beside its barrel (eslint.config.js). */
  const EXTRA_ENTRIES: Record<string, readonly string[]> = {
    'packages/observability': ['./vitality'],
    'apps/worker': ['./observation'],
    // The county-v2 opening/founding adapter; keeping it off the content barrel keeps the v0
    // table surface (and its pins) unchanged.
    'packages/content': [
      './countyTown2024V2',
      './countyTown2024V2b',
      './countyTown2024V3',
      './countyTown2024G2',
      './metro2024V4',
      './civilization2024V5',
    ],
  };

  test('each package exposes one src/index.ts barrel plus its declared read-side entries', () => {
    for (const dir of workspaceDirs) {
      const manifest = JSON.parse(readFileSync(at(dir, 'package.json'), 'utf8')) as {
        exports?: Record<string, unknown>;
      };
      expect(Object.keys(manifest.exports ?? {}), dir).toEqual([
        '.',
        ...(EXTRA_ENTRIES[dir] ?? []),
      ]);
      expect(existsSync(at(dir, 'src/index.ts')), `${dir}/src/index.ts`).toBe(true);
    }
  });

  test('no catch-all modules: a name says what single thing a module owns', () => {
    const catchAll = sources.filter((file) =>
      /^(utils?|helpers?|common|misc)$|(Manager|Helpers?|Utils?)$/.test(
        basename(file).replace(/\.(test\.)?(ts|tsx|mjs|js)$/, ''),
      ),
    );
    expect(catchAll).toEqual([]);
  });
});

describe('documentation stays true to the repository', () => {
  const exists = (path: string) => existsSync(at(path));
  const isGlob = (path: string) => /[*?{]/.test(path);
  /** Repository documents a bare upper-case, underscored document name may refer to (not in-town pages). */
  const docBasenames = new Set(
    markdown.filter((file) => !file.startsWith('apps/')).map((file) => basename(file)),
  );

  test('relative links, backticked repository paths and named documents in Markdown resolve', () => {
    const broken: string[] = [];
    for (const file of markdown) {
      const text = readFileSync(at(file), 'utf8');
      for (const [name] of text.matchAll(/\b[A-Z][A-Z0-9]*_[A-Z0-9_-]*\.md\b/g))
        if (!docBasenames.has(name)) broken.push(`${file} -> ${name}`);
      for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        const path = target!.split('#')[0]!;
        if (path === '' || /^[a-z][a-z0-9+.-]*:/i.test(path)) continue;
        if (!existsSync(join(at(dirname(file)), decodeURIComponent(path))))
          broken.push(`${file} -> ${target}`);
      }
      for (const [, path] of text.matchAll(
        /`((?:docs|specs|apps|packages|deploy)\/[\w./*{},-]+\.(?:md|ts|tsx|mjs|json|example))`/g,
      ))
        if (!isGlob(path!) && !exists(path!)) broken.push(`${file} -> \`${path}\``);
    }
    expect(broken).toEqual([]);
  });

  test('documents named in source comments exist', () => {
    const broken: string[] = [];
    for (const file of [...sources, 'eslint.config.js']) {
      const text = readFileSync(at(file), 'utf8');
      for (const [path] of text.matchAll(/\b(?:docs|specs)\/[\w./-]+\.md\b/g))
        if (!exists(path)) broken.push(`${file} -> ${path}`);
      for (const [name] of text.matchAll(/\b[A-Z][A-Z0-9]*_[A-Z0-9_-]*\.md\b/g))
        if (!docBasenames.has(name)) broken.push(`${file} -> ${name}`);
    }
    expect(broken).toEqual([]);
  });

  test('every `AGENTS.md §N` reference names a section that exists', () => {
    const sections = new Set(
      [...readFileSync(at('AGENTS.md'), 'utf8').matchAll(/^## (\d+)\. /gm)].map(([, n]) => n),
    );
    const broken: string[] = [];
    for (const file of [...sources, 'eslint.config.js', ...markdown]) {
      const text = readFileSync(at(file), 'utf8');
      for (const [reference, section] of text.matchAll(/AGENTS\.md`? §(\d+)/g))
        if (!sections.has(section)) broken.push(`${file}: ${reference}`);
    }
    expect(broken).toEqual([]);
  });

  test('root agent instructions stay within their budget', () => {
    // Root instructions hold only judgment that checks cannot catch. When a rule can be checked,
    // write the check and delete the prose instead of raising this number.
    const bytes = ['AGENTS.md', 'CLAUDE.md'].reduce(
      (sum, file) => sum + statSync(at(file)).size,
      0,
    );
    expect(bytes).toBeLessThanOrEqual(18_000);
  });
});
