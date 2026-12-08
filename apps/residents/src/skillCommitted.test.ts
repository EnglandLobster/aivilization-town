import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { residentSkillPages } from './residentSkill';

/**
 * The committed Skill is generated from `residentSkill.ts` / `societySkill.ts` and the capability
 * catalog. Edit the sources, then rebuild residents (or run `skill:generate`); a hand edit to the
 * Markdown, or a source change without regeneration, fails here.
 */
const root = fileURLToPath(new URL('../skills/town-resident/', import.meta.url));
const committed = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? committed(join(dir, entry.name)) : [join(dir, entry.name)],
  );

test('the committed Skill is exactly what the sources generate', () => {
  const generated = residentSkillPages();
  const files = committed(root).map((file) => relative(root, file).split('\\').join('/'));
  expect(files.sort()).toEqual(Object.keys(generated).sort());
  for (const [path, content] of Object.entries(generated))
    expect(readFileSync(join(root, path), 'utf8'), path).toBe(content);
});
