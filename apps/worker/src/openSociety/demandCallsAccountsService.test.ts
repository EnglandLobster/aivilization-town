import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { demandCallStateOf, readW3CityProjection, serviceStateOf } from '@aivilization/world';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { legalCapacityOf } from './lifeCourseV2/legalCapacity';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function makeRuntime(): OpenSocietyRuntime {
  const dir = mkdtempSync(join(tmpdir(), 'demand-accounts-test-'));
  roots.push(dir);
  return new OpenSocietyRuntime(
    dir,
    createTownManifest({ profile: 'county-g2', count: 150, ...townV2LifeFeatures(1) }),
  );
}

function turnTool(
  runtime: OpenSocietyRuntime,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  requestId: string,
) {
  runtime.beginTurn(actorId);
  try {
    return runtime.invoke(actorId, { name, arguments: args, requestId });
  } finally {
    runtime.finishTurn(actorId, { summary: 'test' });
  }
}

function feature(
  runtime: OpenSocietyRuntime,
  actorId: string,
  operation: string,
  payload: Readonly<Record<string, unknown>>,
  requestId: string,
) {
  return turnTool(
    runtime,
    actorId,
    'feature.invoke',
    { operation, payload: JSON.stringify(payload) },
    requestId,
  );
}

function settle(runtime: OpenSocietyRuntime, actorId: string, ref: string, requestId: string) {
  return turnTool(runtime, actorId, 'obligations.settle', { ref }, requestId);
}

function ensureFunds(runtime: OpenSocietyRuntime, targetId: string, minCents: number): void {
  if (runtime.state.world.agents[targetId]!.balance >= minCents) return;
  const donors = Object.values(runtime.state.world.agents)
    .filter(
      (agent) =>
        agent.agentId !== targetId && legalCapacityOf(runtime.state, agent.agentId) === 'full',
    )
    .sort((a, b) => b.balance - a.balance);
  for (const donor of donors) {
    const need = minCents - runtime.state.world.agents[targetId]!.balance;
    if (need <= 0) break;
    const cents = Math.min(need, Math.max(0, donor.balance - 5_000));
    if (cents < 100) continue;
    const res = turnTool(
      runtime,
      donor.agentId,
      'payments.transfer',
      { targetId, amount: cents / 100, note: 'test funds' },
      `fund-${donor.agentId}-${targetId}`,
    );
    expect(res.ok, res.error).toBe(true);
  }
  expect(runtime.state.world.agents[targetId]!.balance).toBeGreaterThanOrEqual(minCents);
}

describe('demand calls with enterprise and public accounts', () => {
  test('enterprise buyer/supplier and public buyer/supplier settle goods and money on their accounts', () => {
    const runtime = makeRuntime();
    try {
      const world = runtime.state.world;
      const brickworks = world.enterprises['brickworks']!;
      const mill = world.enterprises['mill']!;
      const brickOwner = brickworks.ownerAgentId;
      const millOwner = mill.ownerAgentId;
      const adults = Object.keys(runtime.state.residents)
        .filter((id) => legalCapacityOf(runtime.state, id) === 'full')
        .sort();
      const mayor = adults.find((id) => id !== brickOwner && id !== millOwner)!;
      const buyer = adults.find((id) => id !== brickOwner && id !== millOwner && id !== mayor)!;
      expect(runtime.appointByCounty('mayor', mayor).ok).toBe(true);
      ensureFunds(runtime, buyer, 100_000);
      const now = runtime.state.world.clock.now;
      const location = world.agents[millOwner]!.locationId!;
      const millRice = mill.inventory['大米'] ?? 0;
      const brickQty = brickworks.inventory['砖'] ?? 0;
      expect(millRice).toBeGreaterThanOrEqual(2);
      expect(brickQty).toBeGreaterThanOrEqual(2);

      // 1. Enterprise buyer (brickworks) buys rice from enterprise supplier (mill).
      const money0 = runtime.state.world.moneySupply;
      const brickCash0 = runtime.state.world.enterprises['brickworks']!.balance;
      const millCash0 = runtime.state.world.enterprises['mill']!.balance;
      const bought = feature(
        runtime,
        brickOwner,
        'demand.publish',
        {
          purpose: '顶饿的粮食',
          quantity: 2,
          locationId: location,
          deadline: now + 3 * 86_400_000,
          budget: { maxTotalCents: 30_000 },
          asEnterpriseId: 'brickworks',
        },
        'pub-ent-buy',
      );
      expect(bought.ok, bought.error).toBe(true);
      const call1 = demandCallStateOf(runtime.state.world).calls[
        (bought.data as { demandCallId: string }).demandCallId
      ]!;
      expect(call1.publisherAccount).toEqual({ kind: 'enterprise', id: 'brickworks' });
      expect(
        demandCallStateOf(runtime.state.world).notices[call1.demandCallId]!.recipientIds,
      ).toContain(millOwner);
      const offer1 = feature(
        runtime,
        millOwner,
        'demand.offer',
        {
          demandCallId: call1.demandCallId,
          quantity: 2,
          unitPriceCents: 10_000,
          deliverBy: now + 2 * 86_400_000,
          commitment: { kind: 'goods', definitionId: '大米' },
          asEnterpriseId: 'mill',
        },
        'offer-ent-mill',
      );
      expect(offer1.ok, offer1.error).toBe(true);
      const offer1Id = (offer1.data as { offerId: string }).offerId;
      const accept1 = feature(
        runtime,
        brickOwner,
        'demand.accept',
        { offerId: offer1Id },
        'accept-ent-buy',
      );
      expect(accept1.ok, accept1.error).toBe(true);
      const accept1Data = accept1.data as { obligationIds: string[]; agreementId: string };
      const other = adults.find(
        (id) => id !== brickOwner && id !== millOwner && id !== mayor && id !== buyer,
      )!;
      expect(settle(runtime, other, accept1Data.obligationIds[0]!, 'bad-settle').ok).toBe(false);
      expect(settle(runtime, millOwner, accept1Data.obligationIds[0]!, 'ent-buy-deliver').ok).toBe(
        true,
      );
      expect(settle(runtime, brickOwner, accept1Data.obligationIds[1]!, 'ent-buy-pay').ok).toBe(
        true,
      );
      expect(runtime.state.world.enterprises['brickworks']!.inventory['大米']).toBe(2);
      expect(runtime.state.world.enterprises['mill']!.inventory['大米']).toBe(millRice - 2);
      expect(runtime.state.world.enterprises['brickworks']!.balance).toBe(brickCash0 - 20_000);
      expect(runtime.state.world.enterprises['mill']!.balance).toBe(millCash0 + 20_000);
      expect(runtime.state.world.moneySupply).toBe(money0);

      // 2. Public buyer (mayor for public) buys bricks from enterprise brickworks.
      const money1 = runtime.state.world.moneySupply;
      const treasury0 = runtime.state.world.treasury!;
      const brickCash1 = runtime.state.world.enterprises['brickworks']!.balance;
      const pub = feature(
        runtime,
        mayor,
        'demand.publish',
        {
          purpose: '能盖房的砖',
          quantity: 2,
          locationId: runtime.state.world.agents[mayor]!.locationId!,
          deadline: now + 3 * 86_400_000,
          budget: { maxTotalCents: 100_000 },
          asPublic: true,
        },
        'pub-public-buy',
      );
      expect(pub.ok, pub.error).toBe(true);
      const call2 = demandCallStateOf(runtime.state.world).calls[
        (pub.data as { demandCallId: string }).demandCallId
      ]!;
      expect(call2.publisherAccount).toEqual({ kind: 'public', id: 'public' });
      const offer2 = feature(
        runtime,
        brickOwner,
        'demand.offer',
        {
          demandCallId: call2.demandCallId,
          quantity: 2,
          unitPriceCents: 40_000,
          deliverBy: now + 2 * 86_400_000,
          commitment: { kind: 'goods', definitionId: '砖' },
          asEnterpriseId: 'brickworks',
        },
        'offer-public-buy',
      );
      expect(offer2.ok, offer2.error).toBe(true);
      const offer2Id = (offer2.data as { offerId: string }).offerId;
      const accept2 = feature(
        runtime,
        mayor,
        'demand.accept',
        { offerId: offer2Id },
        'accept-public-buy',
      );
      expect(accept2.ok, accept2.error).toBe(true);
      const accept2Data = accept2.data as { obligationIds: string[] };
      expect(settle(runtime, brickOwner, accept2Data.obligationIds[0]!, 'pub-buy-deliver').ok).toBe(
        true,
      );
      expect(settle(runtime, mayor, accept2Data.obligationIds[1]!, 'pub-buy-pay').ok).toBe(true);
      expect(runtime.state.world.enterprises['brickworks']!.inventory['砖']).toBe(brickQty - 2);
      expect(runtime.state.world.publicInventory?.['砖']).toBe(2);
      expect(runtime.state.world.treasury).toBe(treasury0 - 80_000);
      expect(runtime.state.world.enterprises['brickworks']!.balance).toBe(brickCash1 + 80_000);
      expect(runtime.state.world.moneySupply).toBe(money1);

      // 3. Public supplier (mayor for public) sells one brick to a resident from public goods.
      const money2 = runtime.state.world.moneySupply;
      const treasury2 = runtime.state.world.treasury!;
      const buyerCash2 = runtime.state.world.agents[buyer]!.balance;
      const buyerBricks2 = runtime.state.world.agents[buyer]!.inventory['砖'] ?? 0;
      const third = feature(
        runtime,
        buyer,
        'demand.publish',
        {
          purpose: '能盖房的砖',
          quantity: 1,
          locationId: runtime.state.world.agents[buyer]!.locationId!,
          deadline: now + 3 * 86_400_000,
          budget: { maxTotalCents: 50_000 },
          // owner of no enterprise; ordinary resident buyer
        },
        'pub-resident-buy',
      );
      expect(third.ok, third.error).toBe(true);
      const call3 = demandCallStateOf(runtime.state.world).calls[
        (third.data as { demandCallId: string }).demandCallId
      ]!;
      const offer3 = feature(
        runtime,
        mayor,
        'demand.offer',
        {
          demandCallId: call3.demandCallId,
          quantity: 1,
          unitPriceCents: 30_000,
          deliverBy: now + 2 * 86_400_000,
          commitment: { kind: 'goods', definitionId: '砖' },
          asPublic: true,
        },
        'offer-public-sell',
      );
      expect(offer3.ok, offer3.error).toBe(true);
      const offer3Id = (offer3.data as { offerId: string }).offerId;
      const accept3 = feature(
        runtime,
        buyer,
        'demand.accept',
        { offerId: offer3Id },
        'accept-public-sell',
      );
      expect(accept3.ok, accept3.error).toBe(true);
      const accept3Data = accept3.data as { obligationIds: string[] };
      expect(settle(runtime, mayor, accept3Data.obligationIds[0]!, 'pub-sell-deliver').ok).toBe(
        true,
      );
      expect(settle(runtime, buyer, accept3Data.obligationIds[1]!, 'pub-sell-pay').ok).toBe(true);
      expect(runtime.state.world.publicInventory?.['砖']).toBe(1);
      expect(runtime.state.world.agents[buyer]!.inventory['砖']).toBe(buyerBricks2 + 1);
      expect(runtime.state.world.agents[buyer]!.balance).toBe(buyerCash2 - 30_000);
      expect(runtime.state.world.treasury).toBe(treasury2 + 30_000);
      expect(runtime.state.world.moneySupply).toBe(money2);
    } finally {
      runtime.close();
    }
  }, 90_000);

  test('a service demand acceptance creates a unified service order in its ordinary agreement', () => {
    const runtime = makeRuntime();
    try {
      const vehicles = Object.values(
        readW3CityProjection(runtime.state.world)?.carriage?.vehicles ?? {},
      ).sort((left, right) => left.ownerId.localeCompare(right.ownerId, 'en'));
      const vehicleOwner = vehicles[0]?.ownerId;
      if (vehicleOwner === undefined)
        throw new Error('expected a transport vehicle in the county-g2 opening');
      const adults = Object.keys(runtime.state.residents)
        .filter((id) => legalCapacityOf(runtime.state, id) === 'full')
        .sort();
      const sender = adults.find((id) => id !== vehicleOwner)!;
      const recipient = adults.find((id) => id !== vehicleOwner && id !== sender)!;
      ensureFunds(runtime, sender, 50_000);
      const now = runtime.state.world.clock.now;
      const senderLoc = runtime.state.world.agents[sender]!.locationId!;
      const destination = runtime.state.world.agents[recipient]!.locationId ?? 'county-market';
      const published = feature(
        runtime,
        sender,
        'demand.publish',
        {
          serviceEffect: {
            kind: 'relocate',
            item: { definitionId: '大米', quantity: 1 },
            fromLocationId: senderLoc,
            toLocationId: destination,
            recipientId: recipient,
          },
          quantity: 1,
          locationId: senderLoc,
          deadline: now + 86_400_000,
          budget: { maxTotalCents: 5_000 },
          acceptance: { kind: 'service-effect-check' },
        },
        'svc-pub',
      );
      expect(published.ok, published.error).toBe(true);
      const callId = (published.data as { demandCallId: string }).demandCallId;
      const call = demandCallStateOf(runtime.state.world).calls[callId]!;
      expect(call.serviceEffect?.kind).toBe('relocate');
      // Add the goods the sender will ship directly (a real inventory holding).
      const inventoryBefore = runtime.state.world.agents[sender]!.inventory['大米'] ?? 0;
      const offered = feature(
        runtime,
        vehicleOwner,
        'demand.offer',
        {
          demandCallId: callId,
          quantity: 1,
          unitPriceCents: 2_000,
          deliverBy: now + 86_400_000,
          commitment: {
            kind: 'service',
            effectKind: 'relocate',
            effect: call.serviceEffect,
          },
        },
        'svc-offer',
      );
      expect(offered.ok, offered.error).toBe(true);
      const offerId = (offered.data as { offerId: string }).offerId;
      const senderCash = runtime.state.world.agents[sender]!.balance;
      const carrierCash = runtime.state.world.agents[vehicleOwner]!.balance;
      const moneyBefore = runtime.state.world.moneySupply;
      const accepted = feature(runtime, sender, 'demand.accept', { offerId }, 'svc-accept');
      expect(accepted.ok, accepted.error).toBe(true);
      const acceptedData = accepted.data as { agreementId: string; serviceOrderId?: string };
      const orders = Object.values(serviceStateOf(runtime.state.world).orders);
      const order = orders.find((entry) => entry.agreementId === acceptedData.agreementId);
      expect(order, JSON.stringify(orders)).toBeDefined();
      expect(order?.effect.kind).toBe('relocate');
      expect(order?.customerId).toBe(sender);
      expect(order?.providerId).toBe(vehicleOwner);
      expect(order?.status).toBe('accepted');
      const agreement = runtime.state.agreements!.agreements[acceptedData.agreementId]!;
      expect(agreement.status).toBe('accepted');
      expect(agreement.legs.map((leg) => leg.kind)).toEqual(['act', 'pay']);
      expect(
        agreement.legs[0]?.kind === 'act' && agreement.legs[0].operation === 'service.order',
      ).toBe(true);
      expect(runtime.state.world.agents[sender]!.balance).toBe(senderCash - 2_000);
      expect(runtime.state.world.agents[vehicleOwner]!.balance).toBe(carrierCash + 2_000);
      expect(runtime.state.world.moneySupply).toBe(moneyBefore);
      expect(runtime.state.world.agents[sender]!.inventory['大米'] ?? 0).toBe(inventoryBefore);
      if (acceptedData.serviceOrderId !== undefined)
        expect(
          serviceStateOf(runtime.state.world).orders[acceptedData.serviceOrderId],
        ).toBeDefined();
    } finally {
      runtime.close();
    }
  }, 90_000);

  test('an enterprise provider and the public account can trade a service demand use-right order', () => {
    const runtime = makeRuntime();
    try {
      const world = runtime.state.world;
      const transport = world.enterprises['transport'];
      expect(transport).toBeDefined();
      const providerOwner = transport!.ownerAgentId;
      const adults = Object.keys(runtime.state.residents)
        .filter((id) => legalCapacityOf(runtime.state, id) === 'full')
        .sort();
      const mayor = adults.find((id) => id !== providerOwner)!;
      const renter = adults.find((id) => id !== providerOwner && id !== mayor)!;
      expect(runtime.appointByCounty('mayor', mayor).ok).toBe(true);
      ensureFunds(runtime, renter, 50_000);
      const now = runtime.state.world.clock.now;
      const effect = {
        kind: 'use-right' as const,
        asset: { kind: 'equipment' as const, id: 'transport' },
        from: now,
        to: now + 86_400_000,
        capacityUnits: 1,
      };
      // Enterprise supplier, resident buyer.
      const pubRenter = feature(
        runtime,
        renter,
        'demand.publish',
        {
          serviceEffect: effect,
          quantity: 1,
          locationId: runtime.state.world.agents[renter]!.locationId!,
          deadline: now + 86_400_000,
          budget: { maxTotalCents: 10_000 },
          acceptance: { kind: 'service-effect-check' },
        },
        'ur-renter-pub',
      );
      expect(pubRenter.ok, pubRenter.error).toBe(true);
      const renterCallId = (pubRenter.data as { demandCallId: string }).demandCallId;
      const offerRenter = feature(
        runtime,
        providerOwner,
        'demand.offer',
        {
          demandCallId: renterCallId,
          quantity: 1,
          unitPriceCents: 5_000,
          deliverBy: now + 86_400_000,
          commitment: { kind: 'service', effectKind: 'use-right', effect },
          asEnterpriseId: 'transport',
        },
        'ur-renter-offer',
      );
      expect(offerRenter.ok, offerRenter.error).toBe(true);
      const renterCash = runtime.state.world.agents[renter]!.balance;
      const firmCash = runtime.state.world.enterprises['transport']!.balance;
      const acceptedRenter = feature(
        runtime,
        renter,
        'demand.accept',
        { offerId: (offerRenter.data as { offerId: string }).offerId },
        'ur-renter-accept',
      );
      expect(acceptedRenter.ok, acceptedRenter.error).toBe(true);
      const renterOrder = Object.values(serviceStateOf(runtime.state.world).orders).find(
        (entry) =>
          entry.agreementId === (acceptedRenter.data as { agreementId: string }).agreementId,
      );
      expect(renterOrder?.status).toBe('fulfilled');
      expect(renterOrder?.providerId).toBe('transport');
      expect(renterOrder?.providerAccount).toEqual({ kind: 'enterprise', id: 'transport' });
      expect(renterOrder?.customerId).toBe(renter);
      expect(runtime.state.world.agents[renter]!.balance).toBe(renterCash - 5_000);
      expect(runtime.state.world.enterprises['transport']!.balance).toBe(firmCash + 5_000);
      expect(
        Object.values(serviceStateOf(runtime.state.world).useRights).some(
          (grant) => grant.orderId === renterOrder?.orderId && grant.customerId === renter,
        ),
      ).toBe(true);

      // Public account buyer of an equipment use-right from the enterprise (distinct asset id).
      const publicEffect = {
        ...effect,
        asset: { kind: 'equipment' as const, id: 'transport:equipment' },
      };
      const pubPublic = feature(
        runtime,
        mayor,
        'demand.publish',
        {
          serviceEffect: publicEffect,
          quantity: 1,
          locationId: runtime.state.world.agents[mayor]!.locationId!,
          deadline: now + 86_400_000,
          budget: { maxTotalCents: 10_000 },
          acceptance: { kind: 'service-effect-check' },
          asPublic: true,
        },
        'ur-public-pub',
      );
      expect(pubPublic.ok, pubPublic.error).toBe(true);
      const publicCallId = (pubPublic.data as { demandCallId: string }).demandCallId;
      const offerPublic = feature(
        runtime,
        providerOwner,
        'demand.offer',
        {
          demandCallId: publicCallId,
          quantity: 1,
          unitPriceCents: 6_000,
          deliverBy: now + 86_400_000,
          commitment: { kind: 'service', effectKind: 'use-right', effect: publicEffect },
          asEnterpriseId: 'transport',
        },
        'ur-public-offer',
      );
      expect(offerPublic.ok, offerPublic.error).toBe(true);
      const treasury = runtime.state.world.treasury!;
      const firmCash2 = runtime.state.world.enterprises['transport']!.balance;
      const acceptedPublic = feature(
        runtime,
        mayor,
        'demand.accept',
        { offerId: (offerPublic.data as { offerId: string }).offerId },
        'ur-public-accept',
      );
      expect(acceptedPublic.ok, acceptedPublic.error).toBe(true);
      const publicOrder = Object.values(serviceStateOf(runtime.state.world).orders).find(
        (entry) =>
          entry.agreementId === (acceptedPublic.data as { agreementId: string }).agreementId,
      );
      expect(publicOrder?.customerId).toBe('public');
      expect(publicOrder?.providerId).toBe('transport');
      expect(publicOrder?.status).toBe('fulfilled');
      expect(runtime.state.world.treasury).toBe(treasury - 6_000);
      expect(runtime.state.world.enterprises['transport']!.balance).toBe(firmCash2 + 6_000);
      expect(
        Object.values(serviceStateOf(runtime.state.world).useRights).some(
          (grant) => grant.orderId === publicOrder?.orderId && grant.customerId === 'public',
        ),
      ).toBe(true);
    } finally {
      runtime.close();
    }
  }, 90_000);
});
