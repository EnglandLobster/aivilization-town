/**
 * `resident-temperament-v1`: founding tendencies are deterministic natural-language phrases from
 * the town seed and resident id, kept apart from objective identity, never numbers or rules, and
 * injected into the resident context only when the town enabled the clause.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { WorldCommandPolicies } from '@aivilization/world';
import { createOpenSocietyManifest } from '../manifest';
import { OpenSocietyRuntime } from '../runtime';
import { buildOpenResidentContext } from '../context';
import { foundingTemperament, isResidentTemperament } from './temperament';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

const policies = {} as WorldCommandPolicies;

function town(on: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'resident-temperament-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const base = createOpenSocietyManifest({ count: 2, continuity: true });
  const manifest = on
    ? {
        ...base,
        enabledG2Features: [
          ...(base.enabledG2Features ?? []),
          'resident-memory-v2' as const,
          'resident-temperament-v1' as const,
          'resident-intentions-v1' as const,
        ],
        policy: {
          ...base.policy,
          temperament: { version: 'resident-temperament-v1' as const },
          intentions: { version: 'resident-intentions-v1' as const },
        },
      }
    : base;
  const runtime = new OpenSocietyRuntime(root, manifest);
  clean.push(() => runtime.close());
  const actorId = manifest.residents[0]!.id;
  return { base, manifest, runtime, actorId };
}

describe('founding temperament', () => {
  test('is deterministic from the town seed and resident id, with no numeric score', () => {
    const a = foundingTemperament('town-seed', 'r1');
    expect(foundingTemperament('town-seed', 'r1')).toEqual(a);
    expect(isResidentTemperament(a)).toBe(true);
    expect(a.version).toBe('resident-temperament-v1');
    // Different residents/seeds draw from the gentle phrase pool, never a score.
    const b = foundingTemperament('town-seed', 'r2');
    const otherSeed = foundingTemperament('another-seed', 'r1');
    expect([a, b, otherSeed].every((entry) => isResidentTemperament(entry))).toBe(true);
    for (const entry of [a, b, otherSeed])
      for (const phrase of [entry.risk, entry.curiosity, entry.material, entry.competition]) {
        expect(phrase.trim()).not.toBe('');
        expect(/\d/u.test(phrase)).toBe(false);
      }
    expect(JSON.stringify(a)).not.toMatch(/(?:score|greed|good|evil|数值|分)/iu);
  });

  test('is injected into context beside objective identity only when the clause is on', () => {
    const on = town(true);
    const context = buildOpenResidentContext(
      on.runtime.state,
      on.manifest,
      on.actorId,
      policies,
      undefined,
      40,
    ) as Record<string, unknown>;
    expect(context.temperament).toEqual(foundingTemperament(on.manifest.seed, on.actorId));
    expect(context.intentionsVersion).toBe('resident-intentions-v1');
    expect(context.memoryVersion).toBe('resident-memory-v2');
    // Objective identity stays exactly the world projection; temperament is its own read-only slice.
    expect(context.identity).not.toHaveProperty('temperament');
    expect(context.standing).not.toHaveProperty('temperament');
    expect(JSON.stringify(context.identity)).not.toContain('先天气质');

    const off = town(false);
    const legacy = buildOpenResidentContext(
      off.runtime.state,
      off.manifest,
      off.actorId,
      policies,
      undefined,
      40,
    ) as Record<string, unknown>;
    expect('temperament' in legacy).toBe(false);
    expect('intentionsVersion' in legacy).toBe(false);
    expect(legacy.memoryVersion).toBe('resident-memory-v2');
  });
});
