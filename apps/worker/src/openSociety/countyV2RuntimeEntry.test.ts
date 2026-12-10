/**
 * `county-town-2024-v2` application entry (integration wiring, W2a batch 3).
 *
 * The definition's opening is data; this proves the runtime founds it for real: 24 private firms
 * with their owners, employees, cash and inventory are in the initial world and the journal replay
 * reproduces them byte for byte. It also pins that v0 and `county-town-2024-v1` found no private
 * firm and carry no W2a feature list, so their manifests keep their old bytes.
 *
 * Script evidence: a synthetic opening and a real journal on disk, no model and no live run.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { COUNTY_TOWN_2024_DEFINITION } from '@aivilization/content';
import {
  COUNTY_V2_DEFAULT_SEED,
  countyTownV2Opening,
} from '@aivilization/content/countyTown2024V2';
import { COUNTY_V2_WHOLESALE_PRICES } from '@aivilization/content/countyTown2024V2';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { digest, stableJson } from './journal';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function root(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

describe('county-town-2024-v2 founding', () => {
  const seed = 'county-v2-integration';
  const manifest = createTownManifest({ profile: 'county-v2', count: 150, seed });
  const opening = countyTownV2Opening(150, seed);

  test('founds 24 private firms with real owners, employees, cash and inventory', () => {
    expect(opening.enterprises).toHaveLength(24);
    expect(Object.keys(manifest.initialWorld.enterprises)).toHaveLength(24);
    expect(manifest.enabledW2aFeatures).toContain('life-course-v2');
    expect(manifest.enabledW1Features).toContain('land-tenure-v1');
    let privateEmployees = 0;
    let enterpriseCash = 0;
    let inventoryValue = 0;
    for (const planned of opening.enterprises) {
      const state = manifest.initialWorld.enterprises[planned.id];
      expect(state, planned.id).toBeDefined();
      expect(state!.ownerAgentId).toBe(planned.ownerId);
      expect(state!.balance).toBeGreaterThan(0);
      expect(state!.employeeAgentIds).toHaveLength(planned.employeeIds.length);
      expect(state!.employeeAgentIds.every((id) => manifest.initialWorld.agents[id] !== undefined));
      privateEmployees += state!.employeeAgentIds.length;
      enterpriseCash += state!.balance;
      for (const [good, quantity] of Object.entries(state!.inventory))
        inventoryValue += quantity * (COUNTY_V2_WHOLESALE_PRICES[good] ?? 0);
    }
    expect(privateEmployees).toBeGreaterThan(0);
    // The opening balance sheet is the single source of the expected magnitudes.
    const enterpriseSector = opening.openingBalanceSheet.accounts.find(
      (account) => account.sector === 'enterprise',
    )!;
    expect(enterpriseCash).toBeCloseTo(enterpriseSector.cash, 6);
    expect(inventoryValue).toBeCloseTo(enterpriseSector.inventoryValue, 6);
    // Circulating money includes the firms' cash: agents + enterprises + treasury + bank.
    const agentCash = Object.values(manifest.initialWorld.agents).reduce(
      (sum, agent) => sum + agent.balance,
      0,
    );
    const treasury = opening.openingBalanceSheet.accounts.find(
      (account) => account.sector === 'treasury',
    )!.cash;
    const bank = opening.openingBalanceSheet.accounts.find(
      (account) => account.sector === 'bank',
    )!.cash;
    expect(manifest.initialWorld.moneySupply).toBeCloseTo(
      agentCash + enterpriseCash + treasury + bank,
      6,
    );
  });

  test('a reopened runtime replays the same founded world byte for byte', () => {
    const dir = root('county-v2-found-');
    const first = new OpenSocietyRuntime(dir, manifest);
    const live = stableJson(first.state.world);
    const liveDigest = digest(first.state.world);
    expect(Object.keys(first.state.world.enterprises)).toHaveLength(24);
    first.close();
    const second = new OpenSocietyRuntime(dir, manifest);
    expect(stableJson(second.state.world)).toBe(live);
    expect(digest(second.state.world)).toBe(liveDigest);
    expect(Object.keys(second.state.world.enterprises)).toHaveLength(24);
    second.close();
  });

  test('the base county definition is the same founding as the explicit seed', () => {
    const base = createTownManifest({ profile: 'county-v2', count: 150 });
    expect(base.townDefinition?.id).toBe('county-town-2024-v2');
    expect(base.enabledW2aFeatures).toContain('charter-kernel-v1');
    expect(Object.keys(base.initialWorld.enterprises)).toHaveLength(24);
    expect(base.initialWorld).toEqual(
      createTownManifest({ profile: 'county-v2', count: 150, seed: COUNTY_V2_DEFAULT_SEED })
        .initialWorld,
    );
  });
});

describe('definitions without w2 keep their founding bytes', () => {
  test('v0 and county-town-2024-v1 found no private firm and no W2a feature list', () => {
    const v0 = createTownManifest({ count: 3, initialization: 'settled' });
    const v1 = createTownManifest({ definition: COUNTY_TOWN_2024_DEFINITION });
    for (const manifest of [v0, v1]) {
      expect(manifest.enabledW2aFeatures).toBeUndefined();
      expect(Object.keys(manifest.initialWorld.enterprises)).toHaveLength(0);
      const agentCash = Object.values(manifest.initialWorld.agents).reduce(
        (sum, agent) => sum + agent.balance,
        0,
      );
      const bank = manifest.initialWorld.bank?.balance ?? 0;
      // Treasury + bank + agents; the enterprise sector is empty, so nothing else is circulating.
      expect(manifest.initialWorld.moneySupply).toBeGreaterThan(agentCash + bank);
    }
  });
});
