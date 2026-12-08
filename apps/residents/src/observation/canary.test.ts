import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createOpenSocietyManifest,
  OpenSocietyRuntime,
  residentIds,
  townV2LifeFeatures,
} from '@aivilization/worker';
import type { MoneyFlowProvider } from '@aivilization/worker/observation';
import { afterAll, describe, expect, test } from 'vitest';
import { capabilityIndexPage, cliOverview } from '../cliGuide';
import { loadResidentCredentials } from '../credentials';
import { RESIDENT_AGENT_TOOLS, residentAgentGuidePages } from '../residentAgentTools';
import { startResidentServer } from '../server';
import { createObserverProviders } from './observerProviders';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/**
 * The canary (AGENTS.md §2.4 item 3, RFC D5): analysis is shown to people, never fed back into a
 * resident's world. A unique marker is injected through the real production provider seam on a
 * live resident server; `/observer/v1/*` must show it, while the same running town's wake context,
 * tool table, guide/signposts and nearby view must not.
 */
describe('observer analysis never flows back to a resident', () => {
  test('a marked provider reaches the observer but never the resident surfaces', async () => {
    const root = mkdtempSync(join(tmpdir(), 'observer-canary-'));
    roots.push(root);
    const base = createOpenSocietyManifest({
      count: 2,
      seed: 'observer-canary',
      simulationId: 'observer-canary',
      continuity: true,
      ...townV2LifeFeatures(1),
      messagePacing: true,
      wakeGrid: true,
      publicRegistries: true,
      marketStreet: true,
    });
    const runtime = new OpenSocietyRuntime(root, base);
    const credentials = loadResidentCredentials(root, residentIds(runtime.state));
    const observerToken = credentials.ensureObserver();
    const actor = base.residents[0]!.id;
    const marker = 'CANARY-OBSERVER-FLOWBACK-7f3c1a9e';
    const real = createObserverProviders(root);
    const moneyFlowProvider: MoneyFlowProvider = (context) => {
      const matrix = real.moneyFlowProvider(context);
      const [first, ...rest] = matrix.residual.accounts;
      return {
        ...matrix,
        residual: {
          ...matrix.residual,
          accounts: [...(first === undefined ? [] : [{ ...first, accountId: marker }]), ...rest],
        },
      };
    };
    const server = await startResidentServer(runtime, credentials, 0, {
      observerProviders: { moneyFlowProvider, brainLayerProvider: real.brainLayerProvider },
    });
    try {
      const response = await fetch(`${server.url}/observer/v1/observation?mode=live`, {
        headers: { Authorization: `Bearer ${observerToken}` },
      });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain(marker);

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
        JSON.stringify(residentAgentGuidePages(true)),
        JSON.stringify(nearby),
      ];
      for (const [index, surface] of surfaces.entries())
        expect(surface, `resident surface ${index}`).not.toContain(marker);
    } finally {
      await server.close();
      runtime.close();
    }
  }, 60_000);
});
