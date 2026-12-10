/**
 * `observation-facts-v3` on a historical (v0) town: the new contract adds W2a facts, it never
 * changes a v1/v2 fact and never writes a byte.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { readObservationFacts, readObservationFactsV2, readObservationFactsV3 } from './translate';
import { buildW2aLayer } from './w2aView';

const FIXTURE = join(import.meta.dirname, '..', '..', 'testFixtures', 'v0Town');
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function copyTown(): string {
  const root = mkdtempSync(join(tmpdir(), 'observation-facts-v3-'));
  roots.push(root);
  for (const file of readdirSync(FIXTURE))
    if (statSync(join(FIXTURE, file)).isFile()) copyFileSync(join(FIXTURE, file), join(root, file));
  return root;
}

function directoryDigest(root: string): string {
  const hash = createHash('sha256');
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const path = join(directory, entry.name);
      hash.update(`${relative(root, path)}\0`);
      if (entry.isDirectory()) walk(path);
      else hash.update(readFileSync(path));
    }
  };
  walk(root);
  return hash.digest('hex');
}

describe('observation-facts-v3 on a historical town', () => {
  test('opens read-only: the directory bytes are identical before and after', () => {
    const root = copyTown();
    const before = directoryDigest(root);
    readObservationFacts(root);
    readObservationFactsV2(root);
    readObservationFactsV3(root);
    expect(directoryDigest(root)).toBe(before);
  });

  test('the v3 stream keeps every v1/v2 fact and untranslated count unchanged', () => {
    const root = copyTown();
    const v1 = readObservationFacts(root);
    const v2 = readObservationFactsV2(root);
    const v3 = readObservationFactsV3(root);
    expect(v3.stream.contract).toBe('observation-facts-v3');
    expect(v3.stream.facts).toEqual(v2.stream.facts);
    expect(v3.stream.facts).toEqual(v1.stream.facts);
    expect(v3.stream.untranslated).toEqual(v2.stream.untranslated);
    expect(v3.stream.untranslated.total).toBe(0);
    expect(v3.context.localProduction).toEqual(v2.context.localProduction);
  });

  test('a town with no W2a fact yields no W2a layer, so the viewer hides the tabs', () => {
    const root = copyTown();
    const v3 = readObservationFactsV3(root);
    expect(
      buildW2aLayer({
        facts: v3.stream.facts,
        window: v3.stream.window,
        dayLengthMs: 86_400_000,
      }),
    ).toBeUndefined();
  });
});
