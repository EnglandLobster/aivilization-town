import { describe, expect, test } from 'vitest';
import { portReferencePriceAt, portUnitPrice } from '@aivilization/economy';
import { civilizationFoundingFailures, computeOutsideValveScale } from '@aivilization/world';
import {
  civilization10TownG2,
  CIVILIZATION_10TOWN_G2_ID,
  generateMultiTownTopology,
  TEN_TOWN_ARCHETYPES,
} from './index';

function avgShortestPathDistance(
  nodeIds: readonly string[],
  routes: readonly { readonly towns: readonly [string, string]; readonly distanceKm: number }[],
): Readonly<Record<string, number>> {
  const dist: Record<string, Record<string, number>> = {};
  for (const a of nodeIds) {
    const row: Record<string, number> = {};
    for (const b of nodeIds) row[b] = a === b ? 0 : Infinity;
    dist[a] = row;
  }
  for (const r of routes) {
    const [a, b] = r.towns;
    dist[a]![b] = Math.min(dist[a]![b]!, r.distanceKm);
    dist[b]![a] = Math.min(dist[b]![a]!, r.distanceKm);
  }
  for (const k of nodeIds) {
    for (const i of nodeIds) {
      for (const j of nodeIds) {
        const cand = dist[i]![k]! + dist[k]![j]!;
        if (cand < dist[i]![j]!) dist[i]![j] = cand;
      }
    }
  }
  const out: Record<string, number> = {};
  for (const a of nodeIds) {
    out[a] = nodeIds.reduce((s, b) => s + dist[a]![b]!, 0) / (nodeIds.length - 1);
  }
  return out;
}

describe('civilization-10town-g2 and scalable N-town generator', () => {
  test('10-town cluster passes CF1-CF6 with distinct endowments, hub centrality, and port gateway', () => {
    const { topology, definition, towns } = civilization10TownG2({
      seed: 'wave4-10town-test',
      residentsPerTown: 50,
    });
    expect(definition.id).toBe(CIVILIZATION_10TOWN_G2_ID);
    expect(definition.townCount).toBe(10);
    expect(definition.outsideValveScale).toBe(0.45);
    expect(Object.keys(towns)).toHaveLength(10);
    expect(Object.keys(towns).sort()).toEqual(TEN_TOWN_ARCHETYPES.map((a) => a.archetypeId).sort());
    expect(civilizationFoundingFailures(definition, Object.values(towns))).toEqual([]);

    // Realistic sparse hub-and-corridor graph (not 45-edge complete mesh).
    expect(topology.routes.length).toBeGreaterThanOrEqual(15);
    expect(topology.routes.length).toBeLessThan(25);
    for (const route of topology.routes) {
      expect(route.distanceKm).toBeGreaterThanOrEqual(42);
    }

    // `chengguan` is the central hub with lowest average shortest-path distance.
    const avg = avgShortestPathDistance(
      topology.nodes.map((n) => n.townId),
      topology.routes,
    );
    const cgAvg = avg.chengguan!;
    for (const [townId, d] of Object.entries(avg)) {
      if (townId !== 'chengguan') expect(cgAvg).toBeLessThanOrEqual(d + 1e-6);
    }

    // `nandu` sits closest to Outside World Node 0 border port (8 km).
    expect(towns.nandu!.w1!.port.portDistanceKm).toBe(8);
    for (const [townId, town] of Object.entries(towns)) {
      if (townId !== 'nandu') {
        expect(town.w1!.port.portDistanceKm).toBeGreaterThan(towns.nandu!.w1!.port.portDistanceKm);
      }
      expect(town.civ?.trade?.federation?.townCount).toBe(10);
      expect(town.civ?.trade?.federation?.outsideValveScale).toBe(0.45);
      expect(town.gen2?.opening?.size).toBe(50);

      // Anti-arbitrage invariant holds for every commodity in every town.
      const port = town.w1!.port;
      for (const good of port.goods) {
        const ref = portReferencePriceAt(good, town.id, 0);
        expect(portUnitPrice(port, good, 'export', ref)).toBeLessThanOrEqual(
          portUnitPrice(port, good, 'import', ref),
        );
      }
    }

    // Genuine factor-endowment comparative advantages across distinct town roles.
    const exportPrice = (townId: string, commodity: string) => {
      const port = towns[townId]!.w1!.port;
      const good = port.goods.find((g) => g.commodity === commodity)!;
      return portUnitPrice(port, good, 'export', portReferencePriceAt(good, towns[townId]!.id, 0));
    };
    const importPrice = (townId: string, commodity: string) => {
      const port = towns[townId]!.w1!.port;
      const good = port.goods.find((g) => g.commodity === commodity)!;
      return portUnitPrice(port, good, 'import', portReferencePriceAt(good, towns[townId]!.id, 0));
    };
    expect(exportPrice('qingxi', '电')).toBeLessThan(importPrice('pingchuan', '电'));
    expect(exportPrice('pingchuan', '稻谷')).toBeLessThan(importPrice('qingxi', '稻谷'));
    expect(exportPrice('hewan', '原木')).toBeLessThan(importPrice('jinxi', '原木'));
    expect(exportPrice('lingkou', '砖')).toBeLessThan(importPrice('chengguan', '砖'));
    expect(exportPrice('jinxi', '成衣')).toBeLessThan(importPrice('lingkou', '成衣'));
    expect(exportPrice('tieshan', '五金件')).toBeLessThan(importPrice('liuhe', '五金件'));
    expect(exportPrice('xinqiao', '家电')).toBeLessThan(importPrice('pingchuan', '家电'));

    // Disjoint resident ids across all 10 towns (500 total residents).
    const allIds = new Set<string>();
    for (const town of Object.values(towns)) {
      const pop = town.founding.population as {
        readonly residents: readonly { readonly id: string }[];
      };
      expect(pop.residents).toHaveLength(50);
      for (const r of pop.residents) {
        expect(allIds.has(r.id)).toBe(false);
        allIds.add(r.id);
      }
    }
    expect(allIds.size).toBe(500);
  });

  test('scalable ring-and-hub topology handles N=20, N=50, N=100 fast and deterministically', () => {
    const t0 = Date.now();
    for (const n of [3, 10, 20, 50, 100]) {
      const a = generateMultiTownTopology(n, { seed: 'scale-check', named10: false });
      const b = generateMultiTownTopology(n, { seed: 'scale-check', named10: false });
      expect(a).toEqual(b);
      expect(a.nodes).toHaveLength(n);
      expect(a.outsideValveScale).toBe(computeOutsideValveScale(n));

      // Disjoint namespace prefixes (CF3).
      const prefixes = a.nodes.map((node) => node.namespacePrefix);
      expect(new Set(prefixes).size).toBe(n);
      for (let i = 0; i < prefixes.length; i += 1) {
        for (let j = 0; j < prefixes.length; j += 1) {
          if (i !== j) expect(prefixes[j]!.startsWith(prefixes[i]!)).toBe(false);
        }
      }

      // Connected sparse highway network with CF1-valid distances (>= 42 km).
      for (const r of a.routes) expect(r.distanceKm).toBeGreaterThanOrEqual(42);
      const reached = new Set<string>([a.nodes[0]!.townId]);
      for (let grown = true; grown; ) {
        grown = false;
        for (const r of a.routes) {
          const [l, right] = r.towns;
          if (reached.has(l) !== reached.has(right)) {
            reached.add(l);
            reached.add(right);
            grown = true;
          }
        }
      }
      expect(reached.size).toBe(n);
      expect(a.routes.length).toBeLessThan(n * 4);
    }
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
