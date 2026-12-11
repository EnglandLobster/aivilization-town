/**
 * W5 block Ⅱ moat: the civilization observatory writes nothing (RFC W5 §5, §11; evidence grade:
 * scripted fixture). A golden federation runs a settle, a sojourn and the daily gazettes, stops,
 * and the observatory reads its directory: the SHA-256 of every file is the same before and after,
 * every block Ⅱ fact is translated into `observation-facts-v7`, the CV4 and CV5 lamps read `ok`
 * from the towns' own records, and the scorecard answers `no-data` where its sample is missing.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  GOLDEN_FEDERATION_HOUR as HOUR,
  openGoldenFederation,
} from '../openSociety/goldenTown/migrationBeats';
import { CIVILIZATION_LEDGER_FILE } from './civManifest';
import { civObservationDigest, observeCivilization, type CivObservation } from './observatory';

let civRoot: string;

/** Path → SHA-256 of every file under the directory (sorted). */
function sha256Manifest(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else
        out[relative(root, path)] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  };
  walk(root);
  return out;
}

let before: Record<string, string>;
let observation: CivObservation;
let again: CivObservation;

beforeAll(() => {
  civRoot = mkdtempSync(join(tmpdir(), 'w5-civ-observatory-'));
  const fed = openGoldenFederation(civRoot);
  try {
    expect(
      fed.feature('qingshui', 'qs:r-li-qi', 'migrate.depart', {
        toTown: 'dongdu',
        mode: 'settle',
        cashCents: 40_000,
      }).ok,
    ).toBe(true);
    expect(
      fed.feature('beiling', 'bl:r-wang-yao', 'migrate.depart', {
        toTown: 'dongdu',
        mode: 'sojourn',
        cashCents: 10_000,
      }).ok,
    ).toBe(true);
    fed.runUntil(26 * HOUR);
    writeFileSync(
      join(civRoot, CIVILIZATION_LEDGER_FILE),
      fed.ledger.map((record) => JSON.stringify(record)).join('\n') + '\n',
    );
  } finally {
    fed.close();
  }
  before = sha256Manifest(civRoot);
  observation = observeCivilization(civRoot, { scorecard: true });
  again = observeCivilization(civRoot, { scorecard: true });
}, 120_000);

afterAll(() => {
  if (civRoot !== undefined) rmSync(civRoot, { recursive: true, force: true });
});

describe('W5 block Ⅱ: civilization-observatory-v1', () => {
  test('zero side effects: every file hashes the same before and after two reads', () => {
    expect(Object.keys(before).length).toBeGreaterThan(3);
    expect(sha256Manifest(civRoot)).toEqual(before);
    expect(civObservationDigest(again)).toBe(civObservationDigest(observation));
  });

  test('v7 translates every block Ⅱ fact; CV4 and CV5 read ok from the towns’ own records', () => {
    expect(observation.towns.map((town) => town.townId)).toEqual(['beiling', 'dongdu', 'qingshui']);
    for (const town of observation.towns) {
      expect(town.untranslated, town.townId).toBe(0);
      expect(town.unattributed, town.townId).toBe(0);
    }
    expect(observation.lamps).toEqual({
      CV1: 'no-data',
      CV2: 'no-data',
      CV3: 'no-data',
      CV4: 'ok',
      CV5: 'ok',
    });
    const dongdu = observation.towns.find((town) => town.townId === 'dongdu')!;
    const day0 = dongdu.days.find((day) => day.day === 0)!;
    expect(day0.arrivals).toEqual({ settle: 1, sojourn: 1, returning: 0 });
    expect(day0.gazette).not.toBe('no-data');
    expect(observation.ledger).toMatchObject({ custody: { travelCents: 0, inJourney: [] } });
  });

  test('the scorecard is pre-registered and says no-data without a sample', () => {
    expect(observation.scorecard?.tableDigest).toMatch(/^[0-9a-f]{64}$/u);
    for (const score of Object.values(observation.scorecard!.scores))
      expect(score.status).toBe('no-data');
  });
});
