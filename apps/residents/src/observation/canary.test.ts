import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  computeVitalityReport,
  createOpenSocietyManifest,
  OpenSocietyRuntime,
  townV2LifeFeatures,
} from '@aivilization/worker';
import { afterAll, describe, expect, test } from 'vitest';
import { capabilityIndexPage, cliOverview } from '../cliGuide';
import { RESIDENT_AGENT_TOOLS, residentAgentGuidePages } from '../residentAgentTools';
import { buildVitalityInput } from './vitality';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/**
 * The canary (AGENTS.md §2.4 item 3, RFC D5): analysis is shown to people, never fed back into a
 * resident's world. A unique marker is injected into the analysis output; every resident-facing
 * surface — the wake context, the tool table, the guide/signposts, the nearby view — is scanned
 * for it. The marker must be present in the analysis and absent everywhere else.
 */
describe('vitality analysis never flows back to a resident', () => {
  test('a unique marker in the analysis is absent from context, tools, signposts and nearby', () => {
    const root = mkdtempSync(join(tmpdir(), 'vitality-canary-'));
    roots.push(root);
    const base = createOpenSocietyManifest({
      count: 2,
      seed: 'vitality-canary',
      simulationId: 'vitality-canary',
      continuity: true,
      ...townV2LifeFeatures(1),
      messagePacing: true,
      wakeGrid: true,
      publicRegistries: true,
      marketStreet: true,
    });
    const runtime = new OpenSocietyRuntime(root, base);
    const actor = base.residents[0]!.id;
    const marker = 'CANARY-VITALITY-FLOWBACK-7f3c1a9e';
    const report = computeVitalityReport(buildVitalityInput(root));
    const analysis = JSON.stringify({
      ...report,
      indicators: report.indicators.map((entry) => ({
        ...entry,
        measurement: {
          ...entry.measurement,
          components: [
            ...(entry.measurement.status === 'measured'
              ? (entry.measurement.components ?? [])
              : []),
            { id: 'canary', value: 1, label: marker },
          ],
        },
      })),
    });
    expect(analysis).toContain(marker);

    const nearby = runtime.invoke(actor, {
      name: 'nearby.look',
      arguments: {},
      requestId: 'canary-nearby',
    });
    const surfaces = [
      JSON.stringify(runtime.context(actor)),
      JSON.stringify(RESIDENT_AGENT_TOOLS),
      cliOverview(),
      capabilityIndexPage(),
      JSON.stringify(residentAgentGuidePages()),
      JSON.stringify(nearby),
    ];
    for (const [index, surface] of surfaces.entries())
      expect(surface, `resident surface ${index}`).not.toContain(marker);
    runtime.close();
  });
});
