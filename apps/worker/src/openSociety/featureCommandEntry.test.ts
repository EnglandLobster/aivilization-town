/**
 * The shared resident feature entry (integration wiring, W2a batch 3).
 *
 * With any W1/W2a mechanism enabled a town gains `feature.invoke`; a v0 town does not, so its tool
 * table is the baseline. The entry dispatches only enabled, wired operations and refuses the rest
 * by name instead of silently doing nothing.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});
function root(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

describe('feature.invoke entry', () => {
  test('is discoverable exactly when a mechanism is enabled', () => {
    const v0 = new OpenSocietyRuntime(root('feature-off-'), createTownManifest({ count: 3 }));
    try {
      expect(v0.discover('feature.invoke').total).toBe(0);
    } finally {
      v0.close();
    }
    const county = new OpenSocietyRuntime(
      root('feature-on-'),
      createTownManifest({ profile: 'county-v2', count: 150, seed: 'feature-entry' }),
    );
    try {
      const found = county.discover('feature.invoke');
      expect(found.total).toBe(1);
      expect(found.tools[0]?.name).toBe('feature.invoke');
      expect(found.tools[0]?.inputSchema.properties['operation']).toBeDefined();
    } finally {
      county.close();
    }
  });

  test('the resident context lists enabled operations only', () => {
    const off = new OpenSocietyRuntime(root('context-off-'), createTownManifest({ count: 3 }));
    try {
      const actor = off.manifest.residents[0]!.id;
      expect((off.context(actor) as { features?: unknown }).features).toBeUndefined();
    } finally {
      off.close();
    }
    const on = new OpenSocietyRuntime(
      root('context-on-'),
      createTownManifest({ profile: 'county-v2', count: 150, seed: 'context-feature' }),
    );
    try {
      const actor = on.manifest.residents[0]!.id;
      const features = (on.context(actor) as { features?: { operations?: { name: string }[] } })
        .features;
      expect(features?.operations?.map((operation) => operation.name)).toContain(
        'attributes.reveal',
      );
      expect(features?.operations?.map((operation) => operation.name)).toContain(
        'partnership.form',
      );
    } finally {
      on.close();
    }
  });

  test('dispatches an enabled operation and refuses an unwired one by name', () => {
    const runtime = new OpenSocietyRuntime(
      root('feature-call-'),
      createTownManifest({ profile: 'county-v2', count: 150, seed: 'feature-call' }),
    );
    try {
      const actor = Object.keys(runtime.state.residents).sort()[0]!;
      runtime.beginTurn(actor);
      const unknown = runtime.invoke(actor, {
        name: 'feature.invoke',
        arguments: { operation: 'no-such-operation', payload: '{}' },
        requestId: 'feature-unknown',
      });
      expect(unknown.ok).toBe(false);
      expect(unknown.error).toBe('feature-operation-not-wired:no-such-operation');
      const reveal = runtime.invoke(actor, {
        name: 'feature.invoke',
        arguments: { operation: 'attributes.reveal', payload: '{"batchId":"missing"}' },
        requestId: 'feature-reveal',
      });
      expect(reveal.ok).toBe(false);
      expect(reveal.error).toContain('attribute-reveal-unknown-batch');
      runtime.finishTurn(actor, { summary: 'scripted' });
    } finally {
      runtime.close();
    }
  });
});
