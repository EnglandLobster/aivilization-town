/**
 * Commercial freedom in `world`: the decisions refuse what the money, stock, seats or cards do not
 * allow, and the applier refuses a fact that would duplicate, mint or move goods nobody holds.
 */
import { describe, expect, test } from 'vitest';
import { asAgentId } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  assertCommerceFreedomTerms,
  commerceFreedomStateOf,
  createWorldProjection,
  handleBookCustomVenue,
  handleBuyBundle,
  handleBuyPrepaidCard,
  handleOpenCustomVenue,
  handlePublishBundle,
  handleRedeemPrepaidCard,
  handleRefundPrepaidCard,
  actingParty,
  type WorldEvent,
  type WorldProjection,
} from './index';

const terms = {
  version: 'custom-venue-v1' as const,
  areaPerSeat: 10,
  maximumSeats: 2,
  maximumStayMs: 3_600_000,
  recoveryRatePerHour: 0.5,
  maximumRecovery: 10,
  comfortWeight: 1,
  conditionWeight: 1,
};
const bundleTerms = {
  version: 'bundles-v1' as const,
  maxItems: 2,
  maxCardUses: 5,
  maxCardValidityMs: 10 * 86_400_000,
};

const agent = (id: string, balance: number, inventory: Record<string, number> = {}) => ({
  agentId: asAgentId(id),
  physiology: { energy: 100, satiety: 100, health: 100 },
  educationScore: 0,
  balance,
  residentialTier: 1,
  job: null,
  inventory,
});

function base(): WorldProjection {
  return createWorldProjection({
    agents: [agent('seller', 0, { rice: 3 }), agent('buyer', 100), agent('poor', 1)],
    treasury: 0,
  });
}

let n = 0;
const command = <T>(actorId: string, payload: T) => ({
  id: `cmd-${++n}`,
  simulationId: 's',
  issuedAt: 0,
  actorId,
  payload,
});

function accept(world: WorldProjection, result: ReturnType<typeof handleBuyBundle>) {
  if (result.status !== 'accepted') throw new Error(result.reason);
  let next = world;
  for (const event of result.events) next = applyWorldEvent(next, event);
  return next;
}

describe('commercial freedom in world', () => {
  test('terms are checked', () => {
    expect(() =>
      assertCommerceFreedomTerms({ customVenue: terms, bundles: bundleTerms }),
    ).not.toThrow();
    expect(() => assertCommerceFreedomTerms({ other: 1 } as never)).toThrow('unknown');
    expect(() =>
      assertCommerceFreedomTerms({ bundles: { ...bundleTerms, version: 'x' } as never }),
    ).toThrow('bundles-version');
    expect(() => assertCommerceFreedomTerms({ bundles: { ...bundleTerms, maxItems: 0 } })).toThrow(
      'bundles-bounds',
    );
    expect(() => assertCommerceFreedomTerms(null as never)).toThrow('shape');
  });

  test('venues sell seats up to the floor area and refuse own, poor and full bookings', () => {
    let world = base();
    const holding = {
      premisesId: 'p',
      ownerId: 'public',
      tenantId: 'seller',
      floorArea: 20,
      condition: 1,
      comfort: 0.5,
    };
    world = accept(
      world,
      handleOpenCustomVenue({
        command: command('seller', {
          venueId: 'v',
          premisesId: 'p',
          serviceLabel: '读书会',
          unitPrice: 5,
        }),
        projection: world,
        terms,
        holding,
        payee: { kind: 'agent', id: 'seller' },
        nextSequence: 1,
      }),
    );
    const book = (actor: string, seat: number) =>
      handleBookCustomVenue({
        command: command(actor, { bookingId: `b-${n}`, venueId: 'v', seat, stayMs: 60_000 }),
        projection: world,
        terms,
        buildingCondition: 1,
        comfort: 0.5,
        nextSequence: 2,
      });
    expect(book('seller', 1)).toMatchObject({ reason: 'custom-venue:own-venue' });
    expect(book('poor', 1)).toMatchObject({ reason: 'custom-venue:insufficient-funds' });
    expect(book('buyer', 9)).toMatchObject({ reason: 'custom-venue:seat-out-of-range' });
    world = accept(world, book('buyer', 1));
    expect(world.agents['seller']!.balance).toBe(5);
    expect(book('buyer', 1)).toMatchObject({ reason: 'custom-venue:seat-already-sold' });
    const duplicate = handleOpenCustomVenue({
      command: command('seller', {
        venueId: 'v',
        premisesId: 'p',
        serviceLabel: 'x',
        unitPrice: 1,
      }),
      projection: world,
      terms,
      holding,
      payee: { kind: 'agent', id: 'seller' },
      nextSequence: 3,
    });
    expect(duplicate).toMatchObject({ reason: 'custom-venue:duplicate-venue' });
    expect(
      handleBookCustomVenue({
        command: command('buyer', { bookingId: 'x', venueId: 'none', seat: 1, stayMs: 1 }),
        projection: world,
        terms,
        buildingCondition: 1,
        comfort: 1,
        nextSequence: 3,
      }),
    ).toMatchObject({ reason: 'custom-venue:unknown-venue' });
  });

  test('bundles and cards move goods and money and nothing else', () => {
    let world = base();
    world = accept(
      world,
      handlePublishBundle({
        command: command('seller', {
          bundleId: 'set',
          items: [{ commodity: 'rice', quantity: 1 }],
          serviceText: '',
          price: 10,
          card: { totalUses: 2, price: 18, validityMs: 86_400_000 },
        }),
        projection: world,
        terms: bundleTerms,
        seller: { kind: 'agent', id: 'seller' },
        nextSequence: 1,
      }),
    );
    expect(
      handlePublishBundle({
        command: command('seller', {
          bundleId: 'big',
          items: [
            { commodity: 'a', quantity: 1 },
            { commodity: 'b', quantity: 1 },
            { commodity: 'c', quantity: 1 },
          ],
          serviceText: '',
          price: 1,
        }),
        projection: world,
        terms: bundleTerms,
        seller: { kind: 'agent', id: 'seller' },
        nextSequence: 2,
      }),
    ).toMatchObject({ reason: 'bundle:too-many-items' });
    const buy = (actor: string, quantity: number) =>
      handleBuyBundle({
        command: command(actor, { bundleId: 'set', quantity }),
        projection: world,
        nextSequence: 2,
      });
    expect(buy('poor', 1)).toMatchObject({ reason: 'bundle:insufficient-funds' });
    expect(buy('buyer', 9)).toMatchObject({ reason: 'bundle:insufficient-stock:rice' });
    expect(buy('seller', 1)).toMatchObject({ reason: 'bundle:seller-cannot-buy-own-bundle' });
    world = accept(world, buy('buyer', 1));
    expect(world.agents['buyer']!.inventory['rice']).toBe(1);
    expect(world.agents['seller']!.inventory['rice']).toBe(2);
    expect(
      handleBuyPrepaidCard({
        command: command('poor', { cardId: 'c0', bundleId: 'set' }),
        projection: world,
        nextSequence: 3,
      }),
    ).toMatchObject({ reason: 'prepaid-card:insufficient-funds' });
    world = accept(
      world,
      handleBuyPrepaidCard({
        command: command('buyer', { cardId: 'c1', bundleId: 'set' }),
        projection: world,
        nextSequence: 3,
      }),
    );
    expect(
      handleRedeemPrepaidCard({
        command: command('poor', { cardId: 'c1', uses: 1, redemptionId: 'r0' }),
        projection: world,
        nextSequence: 4,
      }),
    ).toMatchObject({ reason: 'prepaid-card:not-card-holder' });
    world = accept(
      world,
      handleRedeemPrepaidCard({
        command: command('buyer', { cardId: 'c1', uses: 1, redemptionId: 'r1' }),
        projection: world,
        nextSequence: 4,
      }),
    );
    expect(
      handleRefundPrepaidCard({
        command: command('buyer', { cardId: 'c1' }),
        projection: world,
        nextSequence: 5,
      }),
    ).toMatchObject({ reason: 'prepaid-card:not-card-seller' });
    const before = world.agents['buyer']!.balance;
    world = accept(
      world,
      handleRefundPrepaidCard({
        command: command('seller', { cardId: 'c1' }),
        projection: world,
        nextSequence: 5,
      }),
    );
    expect(world.agents['buyer']!.balance - before).toBeCloseTo(9, 9);
    const total = Object.values(world.agents).reduce((sum, a) => sum + a.balance, 0);
    expect(total).toBeCloseTo(101, 9);
    expect(commerceFreedomStateOf(world)?.bundles.cards['c1']?.status).toBe('refunded');
    expect(actingParty(world, 'seller', 7)).toBe('invalid-enterprise');
    expect(actingParty(world, 'seller', 'nope')).toBe('unknown-enterprise');
  });

  test('the applier refuses duplicates and unknown references', () => {
    const world = base();
    const event = (type: string, payload: unknown): WorldEvent =>
      ({ id: `e-${++n}`, simulationId: 's', type, occurredAt: 0, sequence: 1, payload }) as never;
    expect(() =>
      applyWorldEvent(world, event('CustomVenueSessionBooked', { booking: { venueId: 'v' } })),
    ).toThrow('custom-venue-unknown');
    expect(() =>
      applyWorldEvent(world, event('BundleSold', { bundleId: 'x', saleId: 's' })),
    ).toThrow('bundle-unknown');
    expect(() =>
      applyWorldEvent(world, event('PrepaidCardIssued', { card: { cardId: 'c' }, bundleId: 'x' })),
    ).toThrow('prepaid-card-unknown-bundle');
    expect(() =>
      applyWorldEvent(world, event('PrepaidCardRedeemed', { redemption: { cardId: 'c' } })),
    ).toThrow('prepaid-card-unknown');
    expect(() =>
      applyWorldEvent(world, event('PrepaidCardRefunded', { cardId: 'c', at: 0 })),
    ).toThrow('prepaid-card-unknown');
  });
});
