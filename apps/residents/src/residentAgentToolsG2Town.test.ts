/**
 * Regression (live-run-1): the generation-2 tools' calls are accepted by a real county-g2 town's
 * schemas. The first gen2 run refused every `note` (cognition.update without evidenceIds) and every
 * `wait` that left out the time (schedule.wait without until), though both tools offer that form.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { createTownManifest, OpenSocietyRuntime, townV2LifeFeatures } from '@aivilization/worker';
import { g2Call } from './residentAgentToolsG2';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

test(
  'note and a wait without a time are accepted by a county-g2 town',
  { timeout: 120_000 },
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'g2-tools-town-'));
    roots.push(dir);
    const runtime = new OpenSocietyRuntime(
      dir,
      createTownManifest({ profile: 'county-g2', count: 40, ...townV2LifeFeatures(1) }),
    );
    try {
      const actor = Object.keys(runtime.state.residents).sort()[0]!;
      let n = 0;
      const run = (name: string, args: Record<string, unknown>) => {
        const call = g2Call(name, args);
        if ('error' in call) throw new Error(call.error);
        return runtime.invoke(actor, { ...call, requestId: `g2-town-${++n}` });
      };
      runtime.beginTurn(actor);
      const note = run('note', { key: 'plan', text: '明天去面馆问工作' });
      expect(note.ok, `${note.error}`).toBe(true);
      // The model often names a note in Chinese; it is written, and the same name updates it.
      const named = run('note', { key: '找工作计划', text: '先去面馆' });
      expect(named.ok, `${named.error}`).toBe(true);
      const wait = run('wait', { summary: '等回信' });
      expect(wait.ok, `${wait.error}`).toBe(true);
      runtime.finishTurn(actor, { summary: '等回信' });
    } finally {
      runtime.close();
    }
  },
);
