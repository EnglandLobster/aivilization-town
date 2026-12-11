import { commodities, jobTiers, occupations, townLocations } from '@aivilization/content';
import {
  W2A_DEFINITION_NAME_TABLES,
  W2B_DEFINITION_NAME_TABLES,
  W3_DEFINITION_NAME_TABLES,
  W4_DEFINITION_NAME_TABLES,
} from '@aivilization/worker';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

/**
 * The domain code and `world` never name a concrete good, occupation, industry or facility
 * (RFC §5.5, AGENTS.md §2). Those names are definition data; a rule that needs one receives it as
 * an argument. This scan reads the v0 catalog's own names and refuses a quoted occurrence in any
 * domain package or `world`.
 *
 * Historical occurrences that predate the rule are listed explicitly, by file and name. The list
 * is closed: new W1 code gets no allowance, and removing an old occurrence must also remove its
 * entry or this test fails.
 */
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const DOMAIN_DIRECTORIES = [
  'packages/authority/src',
  'packages/economy/src',
  'packages/materials/src',
  'packages/premises/src',
  'packages/commerce/src',
  'packages/credit/src',
  'packages/society/src',
  'packages/enterprise/src',
  'packages/world/src',
  // W2b: the new knowledge package owns artifacts and lineage and names no content either.
  'packages/knowledge/src',
];

/** Pre-W1 occurrences only: a source fixture that names goods directly. */
const HISTORICAL = new Set([
  'packages/world/src/testFixtures/premisesPolicy.ts:Iron Ingot',
  'packages/world/src/testFixtures/premisesPolicy.ts:Copper Ingot',
]);

const names = [
  ...commodities.map((good) => good.name),
  ...occupations.map((occupation) => occupation.name),
  ...townLocations.map((location) => location.name),
  ...jobTiers.map((tier) => tier.tierName),
  // W2a.2: the county-v2 name tables the golden-town fixture plans. New W2 code gets no allowance
  // either; a name is definition data here exactly as it is in v0.
  ...W2A_DEFINITION_NAME_TABLES.goods,
  ...W2A_DEFINITION_NAME_TABLES.occupations,
  ...W2A_DEFINITION_NAME_TABLES.places,
  // W2b.3: the golden-town v3 name tables. The v3 fixture reuses the v2 names by construction.
  ...W2B_DEFINITION_NAME_TABLES.goods,
  ...W2B_DEFINITION_NAME_TABLES.occupations,
  ...W2B_DEFINITION_NAME_TABLES.places,
  // W3.3: the golden-town v4 name tables. The v4 fixture reuses the v2 names by construction.
  ...W3_DEFINITION_NAME_TABLES.goods,
  ...W3_DEFINITION_NAME_TABLES.occupations,
  ...W3_DEFINITION_NAME_TABLES.places,
  // W4 Wave 0: the golden-town v5 name tables (v4's plus the metro's new roles and places).
  ...W4_DEFINITION_NAME_TABLES.goods,
  ...W4_DEFINITION_NAME_TABLES.occupations,
  ...W4_DEFINITION_NAME_TABLES.places,
]
  .filter((name) => name.trim().length > 0)
  .filter((name, index, all) => all.indexOf(name) === index)
  .sort((a, b) => b.length - a.length);

const sourceFiles = (dir: string): string[] =>
  readdirSync(join(repoRoot, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });

const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('domain code contains no concrete content names', () => {
  test('only the registered pre-W1 fixture names a good directly', () => {
    const found: string[] = [];
    for (const file of DOMAIN_DIRECTORIES.flatMap(sourceFiles))
      for (const name of names) {
        const pattern = new RegExp(`(['"\`])${escape(name)}\\1`);
        if (pattern.test(readFileSync(join(repoRoot, file), 'utf8'))) found.push(`${file}:${name}`);
      }
    const unexpected = found.filter((entry) => !HISTORICAL.has(entry)).sort();
    const stale = [...HISTORICAL].filter((entry) => !found.includes(entry)).sort();
    expect({ unexpected, stale }).toEqual({ unexpected: [], stale: [] });
  });
});
