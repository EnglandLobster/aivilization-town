/**
 * Regression (W2a county soak §6.3): a counter sale commits inside `ResidentCommerceCommitted`,
 * which is also a W1 wrapper type. The v2+ readers used to stop at the W1 wrapper reading, so the
 * completed order never became a trade fact and the intra-town trade share read 0. Every reader
 * now emits the order, and the inside-town flag agrees with the order's own location.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { createTownManifest } from '../../runProfile';
import { OpenSocietyRuntime } from '../../runtime';
import {
  readObservationFacts,
  readObservationFactsV2,
  readObservationFactsV3,
  readObservationFactsV4,
} from './translate';

const HOUR = 3_600_000;
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

test('a completed counter order is a trade fact in every observation-facts version', () => {
  const root = mkdtempSync(join(tmpdir(), 'counter-order-facts-'));
  roots.push(root);
  const manifest = createTownManifest({ profile: 'county-g2', count: 40 });
  const runtime = new OpenSocietyRuntime(root, manifest, {
    segmentBytes: 16 * 1024,
    snapshotBytes: 1,
  });
  try {
    const [seller, buyer] = manifest.residents.map((resident) => resident.id) as [string, string];
    let n = 0;
    const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
      runtime.beginTurn(actor);
      const result = runtime.invoke(actor, { name, arguments: args, requestId: `co-${++n}` });
      runtime.finishTurn(actor, { summary: 'counter order facts test' });
      expect(result.ok, `${name}: ${result.error}`).toBe(true);
      return result;
    };
    for (const id of [seller, buyer])
      if (runtime.state.world.agents[id]!.locationId !== 'county-market')
        ok(id, 'world.move', { targetLocationId: 'county-market' });
    expect(runtime.advanceTime(2 * HOUR, 'gather').ok).toBe(true);
    ok(seller, 'world.trade', { side: 'buy', commodityName: '大米', quantity: 3 });
    expect(runtime.advanceTime(300_000, 'stocked').ok).toBe(true);
    ok(seller, 'offers.publish', {
      id: 'counter-offer',
      kind: 'goods',
      commodity: '大米',
      description: 'Counter rice.',
      unitPrice: 6,
      maxQuantity: 3,
      placeId: 'county-market',
      counter: true,
      shelf: 3,
    });
    ok(buyer, 'orders.buy-now', {
      id: 'counter-sale',
      offerId: 'counter-offer',
      offerRevision: 1,
      quantity: 2,
    });
    expect(runtime.state.world.residentCommerce!.orders['counter-sale']!.status).toBe('completed');
  } finally {
    runtime.close();
  }
  const readers = [
    readObservationFacts,
    readObservationFactsV2,
    readObservationFactsV3,
    readObservationFactsV4,
  ];
  for (const read of readers) {
    const { stream } = read(root);
    const orders = stream.facts.filter(
      (fact) => fact.kind === 'trade' && (fact as { venue?: string }).venue === 'order',
    ) as unknown as { insideTown: boolean; quantity: number; total: number; commodity: string }[];
    expect(orders, stream.contract).toHaveLength(1);
    expect(orders[0]).toMatchObject({
      insideTown: true,
      quantity: 2,
      total: 1_200, // observation facts are cents
      commodity: '大米',
    });
    if (read === readObservationFactsV4) expect(stream.untranslated.total).toBe(0);
  }
});
