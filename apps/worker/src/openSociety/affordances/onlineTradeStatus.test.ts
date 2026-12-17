/** Visibility of arrived online orders in 网购 status lines and the wake brief's place status. */
import { describe, expect, test } from 'vitest';
import { emptyOnlineTradeState, type OnlineOrder } from '@aivilization/world';
import { initialOpenSocietyState } from '../state';
import { createTownManifest } from '../runProfile';
import type { OpenSocietyManifest } from '../types';
import type { AffordanceContext } from './affordances';
import { onlineTradeStatusLines } from './onlineTradeProviders';

function fixture() {
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed: 'online-trade-status-test',
  });
  const state = initialOpenSocietyState(manifest);
  const actorId = Object.keys(state.residents).sort()[0]!;
  const terms = manifest.townDefinition?.gen2?.onlineTrade;
  if (terms === undefined) throw new Error('online-trade terms missing');
  const order = (
    input: Pick<OnlineOrder, 'id' | 'commodity' | 'quantity' | 'orderedAt' | 'arrivesAt'> &
      Partial<OnlineOrder>,
  ): OnlineOrder => ({
    buyerId: actorId,
    unitPrice: 100,
    itemTotal: 100 * input.quantity,
    shippingFee: terms.deliveryBaseFeeCents,
    totalPaid: 100 * input.quantity + terms.deliveryBaseFeeCents,
    returnWindowMs: terms.returnWindowMs,
    returnShippingFeeCents: terms.returnShippingFeeCents,
    pickupLocationId: terms.countyPickupLocationId,
    pickupFeeCents: 0,
    deliveryFeeCents: 0,
    status: 'in-transit',
    ...input,
  });
  const context = (
    orders: readonly OnlineOrder[],
    now: number,
    forManifest: OpenSocietyManifest = manifest,
  ): AffordanceContext => ({
    state: {
      ...state,
      world: {
        ...state.world,
        clock: { ...state.world.clock, now },
        onlineTrade: {
          ...(state.world.onlineTrade ?? emptyOnlineTradeState()),
          orders: Object.fromEntries(orders.map((entry) => [entry.id, entry])),
        },
      },
    },
    manifest: forManifest,
    policies: {} as AffordanceContext['policies'],
    actorId,
  });
  return { manifest, state, terms, order, context };
}

function withoutOnlineTrade(manifest: OpenSocietyManifest): OpenSocietyManifest {
  const definition = manifest.townDefinition;
  if (definition?.gen2 === undefined) return manifest;
  const gen2 = { ...definition.gen2 };
  delete gen2.onlineTrade;
  return { ...manifest, townDefinition: { ...definition, gen2 } };
}

describe('online-trade status visibility', () => {
  test('arrived pickup orders are not crowded out by newer in-transit orders and overflow is truthful', () => {
    const f = fixture();
    const now = 662_400_000;
    const ready = f.order({
      id: 'online-order-3',
      commodity: '板材',
      quantity: 1,
      orderedAt: 49_800_000,
      arrivesAt: 309_000_000,
    });
    const newer = Array.from({ length: 5 }, (_, index) =>
      f.order({
        id: `online-order-${10 + index}`,
        commodity: '电',
        quantity: 500,
        orderedAt: 600_000_000 + index * 1_000_000,
        arrivesAt: 921_000_000,
      }),
    );
    const lines = onlineTradeStatusLines(f.context([ready, ...newer], now), '网购');
    expect(lines[0]).toContain('网购已到县城取件点');
    expect(lines[0]).toContain('板材 ×1');
    expect(lines.join('\n')).not.toContain('看菜单');
    expect(lines.join('\n')).toContain('另有 2 笔网购订单未展开');
  });

  test('the brief preview lists arrived orders waiting at pickup points but not in-transit ones', () => {
    const f = fixture();
    const now = 662_400_000;
    const ready = f.order({
      id: 'online-order-8',
      commodity: '包装耗材',
      quantity: 200,
      orderedAt: 49_800_000,
      arrivesAt: 309_000_000,
    });
    const inTransit = f.order({
      id: 'online-order-20',
      commodity: '电',
      quantity: 500,
      orderedAt: 662_100_000,
      arrivesAt: 921_300_000,
    });
    const place =
      f.state.world.locations[f.terms.countyPickupLocationId]?.name ??
      f.terms.countyPickupLocationId;
    const preview = onlineTradeStatusLines(f.context([ready, inTransit], now), undefined);
    expect(preview).toHaveLength(1);
    expect(preview[0]).toContain('网购到货待取 1 件');
    expect(preview[0]).toContain(place);
    expect(preview[0]).toContain('包装耗材 ×200');
    expect(preview[0]).not.toContain('电 ×500');
    expect(
      onlineTradeStatusLines(f.context([ready, inTransit], ready.arrivesAt - 1), undefined),
    ).toEqual([]);
  });

  test('a town without online-trade terms keeps empty status lines even if orders exist', () => {
    const f = fixture();
    const ready = f.order({
      id: 'online-order-1',
      commodity: '大米',
      quantity: 1,
      orderedAt: 1_000,
      arrivesAt: 2_000,
    });
    const context = f.context([ready], 3_000, withoutOnlineTrade(f.manifest));
    expect(onlineTradeStatusLines(context, undefined)).toEqual([]);
    expect(onlineTradeStatusLines(context, '网购')).toEqual([]);
  });
});
