/**
 * v1/v2 compatibility on a historical (v0) town: the v2 contract adds facts, it never changes one.
 *
 * The fixture is the pinned v0 journal under `openSociety/testFixtures/v0Town`. Reading it must not
 * write a single byte, the v2 stream's facts must equal the v1 stream's facts, and a town that
 * records no process output must keep the seventh vitality sign at `insufficient-data`.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { computeVitalityReport } from '@aivilization/observability/vitality';
import { readObservationFacts, readObservationFactsV2 } from './translate';

const FIXTURE = join(import.meta.dirname, '..', '..', 'testFixtures', 'v0Town');
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function copyTown(): string {
  const root = mkdtempSync(join(tmpdir(), 'observation-facts-v2-'));
  roots.push(root);
  for (const file of readdirSync(FIXTURE))
    if (statSync(join(FIXTURE, file)).isFile()) copyFileSync(join(FIXTURE, file), join(root, file));
  return root;
}

/** A deterministic digest of every file's relative path and bytes under one directory. */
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

describe('observation-facts-v2 on a historical town', () => {
  test('opens read-only: the directory bytes are identical before and after', () => {
    const root = copyTown();
    const before = directoryDigest(root);
    readObservationFacts(root);
    readObservationFactsV2(root);
    expect(directoryDigest(root)).toBe(before);
  });

  test('the v2 stream keeps every v1 fact unchanged', () => {
    const root = copyTown();
    const v1 = readObservationFacts(root);
    const v2 = readObservationFactsV2(root);
    expect(v2.stream.contract).toBe('observation-facts-v2');
    expect(v2.stream.facts).toEqual(v1.stream.facts);
    expect(v2.stream.untranslated).toEqual(v1.stream.untranslated);
    expect(v2.stream.window).toEqual(v1.stream.window);
    expect(v2.stream.source).toEqual(v1.stream.source);
    expect(v2.context.localProduction).toBeUndefined();
    // The v1 output keeps its own contract and context shape.
    expect(v1.stream.contract).toBe('observation-facts-v1');
    expect('localProduction' in v1.context).toBe(false);
  });

  test('the read is deterministic', () => {
    const root = copyTown();
    expect(JSON.stringify(readObservationFactsV2(root))).toBe(
      JSON.stringify(readObservationFactsV2(root)),
    );
  });

  test('sign 7 stays insufficient-data on the historical town', () => {
    const root = copyTown();
    const result = readObservationFactsV2(root);
    const dayLengthMs = 24 * 60 * 60 * 1_000;
    const report = computeVitalityReport({
      source: {
        townId: result.stream.source.simulationId,
        seed: result.stream.source.seed,
        manifestDigest: result.stream.source.manifestDigest,
        simulationTime: result.stream.window.to,
        residentDays: result.context.population,
      },
      window: result.stream.window,
      facts: result.stream,
      currency: result.context.currency,
      population: result.context.population,
      dayLengthMs,
      simulatedDays: (result.stream.window.to - result.stream.window.from) / dayLengthMs,
      evidence: 'script',
      ...(result.context.localProduction === undefined
        ? {}
        : { localProduction: result.context.localProduction }),
      wealth: result.context.wealth,
      employment: result.context.employment,
    });
    const sign = report.indicators.find((entry) => entry.id === 'import-substitution')!;
    expect(sign.measurement).toEqual({
      status: 'insufficient-data',
      reason: 'local-production-quantities-not-supplied',
    });
  });
});
