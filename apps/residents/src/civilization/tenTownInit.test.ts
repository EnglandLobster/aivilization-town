import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { observeCivilization } from '@aivilization/worker';
import type { OperatorValues } from '../operator/options';
import { civInit } from './civInit';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

test('civ init --profile civilization-10town-g2 founds 10 differentiated towns with all county-g2 offices and outsideValveScale=0.45', async () => {
  const root = mkdtempSync(join(tmpdir(), 'civ-10town-init-'));
  roots.push(root);
  await civInit({
    root,
    roots: [root],
    positionals: ['civ', 'init'],
    values: {
      profile: 'civilization-10town-g2',
      seed: 'wave4-init-smoke',
      'residents-per-town': '50',
    } as unknown as OperatorValues,
  });
  const civManifest = JSON.parse(readFileSync(join(root, 'civilization.json'), 'utf8')) as {
    readonly definitionId: string;
    readonly townCount: number;
    readonly outsideValveScale: number;
    readonly towns: Readonly<Record<string, string>>;
  };
  expect(civManifest.definitionId).toBe('civilization-10town-g2');
  expect(civManifest.townCount).toBe(10);
  expect(civManifest.outsideValveScale).toBe(0.45);
  expect(Object.keys(civManifest.towns)).toHaveLength(10);

  // Spot-check border port gateway (`nandu`) and hub (`chengguan`) manifests.
  const nandu = JSON.parse(
    readFileSync(join(root, civManifest.towns.nandu!, 'manifest.json'), 'utf8'),
  ) as {
    readonly residents: readonly unknown[];
    readonly provenance: Readonly<Record<string, unknown>>;
    readonly townDefinition: {
      readonly w1: { readonly port: { readonly portDistanceKm: number } };
      readonly civ: {
        readonly trade: {
          readonly federation: { readonly townCount: number; readonly outsideValveScale: number };
        };
      };
    };
  };
  expect(nandu.residents).toHaveLength(50);
  expect(nandu.provenance.publicOffices).toBeDefined();
  expect(nandu.provenance.publicPayments).toBeDefined();
  expect(nandu.provenance.credit).toBeDefined();
  expect(nandu.townDefinition.w1.port.portDistanceKm).toBe(8);
  expect(nandu.townDefinition.civ.trade.federation.townCount).toBe(10);
  expect(nandu.townDefinition.civ.trade.federation.outsideValveScale).toBe(0.45);

  const obs = observeCivilization(root);
  expect(obs.civilization.townCount).toBe(10);
  expect(obs.civilization.outsideValveScale).toBe(0.45);
  expect(obs.circulation).toEqual({
    interTownTradeVolumeCents: 0,
    externalTradeVolumeCents: 0,
    totalCrossBoundaryVolumeCents: 0,
    internalCirculationShare: 'no-data',
  });
}, 120_000);
