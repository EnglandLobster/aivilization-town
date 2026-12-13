/**
 * Regressions for the W2a county soak (/tmp report §6.1, §6.8, §6.10) on a founded county-v2 town:
 * public posts are hired only for public occupations and can be worked at the clinic, school and
 * office; the employment sector is read from the contract, not the occupation name; the outside
 * market's pools are deep enough that a household purchase pays about the reference price, and a
 * resident's price limit is honoured (amm-execution-v1).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import {
  COUNTY_V2_MARKET_POOL_DEPTH,
  COUNTY_V2_PUBLIC_OCCUPATIONS,
} from '@aivilization/content/countyTown2024V2';
import { readObservationFactsV3 } from './observation/facts/translate';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { legalCapacityOf } from './lifeCourseV2/legalCapacity';

const HOUR = 3_600_000;
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const manifest = createTownManifest({ profile: 'county-v2', count: 150, seed: 'soak-fixes' });

describe('county-v2 soak fixes', () => {
  test('§6.1/§6.8: only public occupations have public seats; public places are workplaces', () => {
    const terms = manifest.initialWorld.publicEmployment!.revisions[0]!.terms;
    const seats = terms.occupationCapacityOverrides;
    for (const rule of terms.occupations)
      if (COUNTY_V2_PUBLIC_OCCUPATIONS.includes(rule.occupationName))
        expect(seats[rule.occupationName], rule.occupationName).toBeUndefined();
      else expect(seats[rule.occupationName], rule.occupationName).toBe(0);
    for (const name of ['教师', '医生', '护士', '公务员'])
      expect(COUNTY_V2_PUBLIC_OCCUPATIONS).toContain(name);
    for (const name of ['面馆厨师', '店主', '农民', '木工'])
      expect(COUNTY_V2_PUBLIC_OCCUPATIONS).not.toContain(name);
    const places = manifest.initialWorld.publicLabor!.configuration.locationIds;
    for (const place of ['county-clinic', 'county-school', 'county-middle', 'county-office'])
      expect(places).toContain(place);
  });

  test('§6.10: pools are county-deep and amm-execution-v1 honours a price limit', () => {
    const pools = Object.values(manifest.initialWorld.marketPools);
    expect(pools.length).toBeGreaterThan(0);
    for (const pool of pools) expect(pool.commodityReserve).toBe(COUNTY_V2_MARKET_POOL_DEPTH);
    expect(manifest.initialWorld.townSafeguards?.policy.ammExecution).toBe('amm-execution-v1');

    const root = mkdtempSync(join(tmpdir(), 'county-v2-soak-fixes-'));
    roots.push(root);
    const runtime = new OpenSocietyRuntime(root, manifest);
    try {
      // An adult: the opening's first residents are infants and children.
      const actor = manifest.residents.find(
        (resident) =>
          (manifest.initialWorld.agents[resident.id]?.balance ?? 0) > 1_000 &&
          legalCapacityOf(runtime.state, resident.id) === 'full',
      )!.id;
      let n = 0;
      const call = (name: string, args: Record<string, unknown>) => {
        runtime.beginTurn(actor);
        const result = runtime.invoke(actor, { name, arguments: args, requestId: `fix-${++n}` });
        runtime.finishTurn(actor, { summary: 'county soak fixes test' });
        return result;
      };
      if (runtime.state.world.agents[actor]!.locationId !== 'county-grocery') {
        expect(call('world.move', { targetLocationId: 'county-grocery' }).ok).toBe(true);
        expect(runtime.advanceTime(2 * HOUR, 'walk').ok).toBe(true);
      }
      const pool = Object.values(runtime.state.world.marketPools).find(
        (candidate) => candidate.commodity === '挂面',
      )!;
      const reference = pool.currencyReserve / pool.commodityReserve;
      const before = runtime.state.world.agents[actor]!.balance;
      const limited = call('world.trade', {
        side: 'buy',
        commodityName: '挂面',
        quantity: 2,
        maxCurrencyIn: reference / 100,
      });
      expect(limited.ok).toBe(false);
      expect(limited.error).toMatch(/quote/);
      expect(runtime.state.world.agents[actor]!.balance).toBe(before);
      const bought = call('world.trade', {
        side: 'buy',
        commodityName: '挂面',
        quantity: 2,
        maxCurrencyIn: (2.2 * reference) / 100,
      });
      expect(bought.ok, bought.error).toBe(true);
      const paid = before - runtime.state.world.agents[actor]!.balance;
      // Two units at about the reference price (the soak paid 268.72 for the same purchase).
      expect(paid).toBeGreaterThan(2 * reference * 0.99);
      expect(paid).toBeLessThan(2 * reference * 1.1);
    } finally {
      runtime.close();
    }
    // §6.1 read side: the opening's private contracts read as private, its public posts as public.
    const { context } = readObservationFactsV3(root);
    const initial = context.employment.initial;
    const sector = (id: string) => initial.find((point) => point.residentId === id)?.sector;
    const enterprises = Object.values(manifest.initialWorld.enterprises);
    expect(enterprises.length).toBeGreaterThan(0);
    for (const enterprise of enterprises) {
      if (manifest.initialWorld.agents[enterprise.ownerAgentId]?.job != null)
        expect(sector(enterprise.ownerAgentId)).toBe('private');
      for (const id of enterprise.employeeAgentIds) expect(sector(id)).toBe('private');
    }
    const publicShare =
      initial.filter((point) => point.sector === 'public').length / initial.length;
    expect(publicShare).toBeGreaterThan(0);
    expect(publicShare).toBeLessThan(0.5);
  });
});
