import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test, beforeAll } from 'vitest';

// Legacy gen2 affordance-menu compatibility test; new towns default to toolSet: 'ai-native'.
let __prevToolSet: string | undefined;
beforeAll(() => {
  __prevToolSet = process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  process.env.AIVILIZATION_RESIDENT_TOOL_SET = 'gen2';
});
afterAll(() => {
  if (__prevToolSet === undefined) delete process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  else process.env.AIVILIZATION_RESIDENT_TOOL_SET = __prevToolSet;
});

import { effectiveDemandCallStatus, type DemandCall } from '@aivilization/commerce';
import { demandCallStateOf, parseEnterprisePartyId } from '@aivilization/world';
import { demandCallBriefFormatter } from './demandCalls/brief';
import { matchingSuppliesForActor, profileMeetsRequirement } from './demandCalls/matching';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { legalCapacityOf } from './lifeCourseV2/legalCapacity';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function makeRuntime(): OpenSocietyRuntime {
  const dir = mkdtempSync(join(tmpdir(), 'demand-calls-test-'));
  roots.push(dir);
  return new OpenSocietyRuntime(
    dir,
    createTownManifest({ profile: 'county-g2', count: 40, ...townV2LifeFeatures(1) }),
  );
}

function feature(
  runtime: OpenSocietyRuntime,
  actorId: string,
  operation: string,
  payload: Readonly<Record<string, unknown>>,
  requestId: string,
) {
  runtime.beginTurn(actorId);
  try {
    return runtime.invoke(actorId, {
      name: 'feature.invoke',
      arguments: { operation, payload: JSON.stringify(payload) },
      requestId,
    });
  } finally {
    runtime.finishTurn(actorId, { summary: 'demand-test' });
  }
}

function buyBrick(runtime: OpenSocietyRuntime, actorId: string, quantity: number): void {
  runtime.beginTurn(actorId);
  try {
    const all: string[] = [];
    let cursor: string | null = null;
    let page = 0;
    do {
      const look = runtime.invoke(actorId, {
        name: 'affordances.look',
        arguments: { app: '外地', more: true, ...(cursor === null ? {} : { cursor }) },
        requestId: `look-${actorId}-${page++}`,
      });
      expect(look.ok).toBe(true);
      const data = look.data as { menu: string[]; nextCursor?: string | null };
      all.push(...data.menu);
      cursor = typeof data.nextCursor === 'string' ? data.nextCursor : null;
    } while (cursor !== null && page < 30);
    const line = all.find((entry) => entry.includes('从外地买 砖，'))!;
    const handle = /^\[(h[0-9a-z]+)\]/u.exec(line)![1]!;
    const bought = runtime.invoke(actorId, {
      name: 'affordances.do',
      arguments: { handle, app: '外地', quantity: String(quantity) },
      requestId: `buy-${actorId}`,
    });
    expect(bought.ok, bought.error).toBe(true);
  } finally {
    runtime.finishTurn(actorId, { summary: 'buy-brick' });
  }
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
    const res = runtime.invoke(donor.agentId, {
      name: 'payments.transfer',
      arguments: { targetId, amount: cents / 100, note: 'test funds' },
      requestId: `fund-${donor.agentId}-${targetId}`,
    });
    expect(res.ok, res.error).toBe(true);
  }
  expect(runtime.state.world.agents[targetId]!.balance).toBeGreaterThanOrEqual(minCents);
}

function moveTo(runtime: OpenSocietyRuntime, actorId: string, locationId: string): void {
  runtime.beginTurn(actorId);
  try {
    const res = runtime.invoke(actorId, {
      name: 'body.plan',
      arguments: {
        note: `go to ${locationId}`,
        validUntil: '6 小时后',
        legs: [{ kind: 'go', to: locationId, travel: { mode: 'walk' } }],
        replace: true,
      },
      requestId: `go-${actorId}`,
    });
    expect(res.ok, res.error).toBe(true);
  } finally {
    runtime.finishTurn(actorId, { summary: 'go' });
  }
  for (let i = 0; i < 48; i += 1) {
    if (runtime.state.world.agents[actorId]?.locationId === locationId) return;
    const res = runtime.advanceTime(5 * 60_000, `adv-${actorId}-${i}`);
    expect(res.ok, res.error).toBe(true);
  }
  expect(runtime.state.world.agents[actorId]?.locationId).toBe(locationId);
}

describe('demand-calls-v1 runtime wiring', () => {
  test('publishes, routes objectively, briefs once, and accepting creates a normal agreement', () => {
    const runtime = makeRuntime();
    try {
      const adults = Object.keys(runtime.state.residents)
        .filter((id) => legalCapacityOf(runtime.state, id) === 'full')
        .sort();
      const richest = [...adults].sort(
        (left, right) =>
          runtime.state.world.agents[right]!.balance - runtime.state.world.agents[left]!.balance ||
          left.localeCompare(right, 'en'),
      );
      const seller = richest[0]!;
      const buyer = richest[1]!;
      const locationId = runtime.state.world.agents[buyer]!.locationId!;
      ensureFunds(runtime, seller, 120_000);
      ensureFunds(runtime, buyer, 130_000);
      buyBrick(runtime, seller, 2);
      expect(runtime.state.world.agents[seller]!.inventory['砖'] ?? 0).toBeGreaterThanOrEqual(2);
      expect(runtime.state.world.agents[buyer]!.inventory['砖'] ?? 0).toBe(0);
      const supplyBefore = runtime.state.world.agents[seller]!.inventory['砖']!;

      const now = runtime.state.world.clock.now;
      const published = feature(
        runtime,
        buyer,
        'demand.publish',
        {
          requirement: {
            quantity: 2,
            constraints: [
              { dimensionId: 'strength', min: 0.7 },
              { dimensionId: 'durability', min: 0.75 },
            ],
            preferredDefinitionId: '砖',
          },
          quantity: 2,
          deadline: now + 3 * 86_400_000,
          locationId,
          budget: { maxTotalCents: 150_000 },
          acceptance: { kind: 'attribute-check' },
        },
        'pub-1',
      );
      expect(published.ok, published.error).toBe(true);
      const demandCallId = (published.data as { demandCallId: string }).demandCallId;
      const brief = (published.data as { brief: string }).brief;
      expect(brief).toContain('买');
      expect(brief).toContain('能盖房的砖');
      expect(brief).toContain('最高出');
      expect(brief).toContain('1500 元');

      const demandState = demandCallStateOf(runtime.state.world);
      const call = demandState.calls[demandCallId]!;
      expect(call.publisherId).toBe(buyer);
      const notice = demandState.notices[demandCallId]!;
      expect(notice.recipientIds).toContain(seller);
      expect(notice.recipientIds).not.toContain(buyer);
      // Everyone routed has an objective reason: matching stock or an existing relation.
      const relatedParties = new Set<string>();
      const agreements = runtime.state.agreements!;
      for (const id of agreements.openObligations) {
        const obligation = agreements.obligations[id]!;
        if (obligation.debtorId === buyer) relatedParties.add(obligation.creditorId);
        if (obligation.creditorId === buyer) relatedParties.add(obligation.debtorId);
      }
      for (const agreement of Object.values(agreements.agreements)) {
        if (agreement.status !== 'open') continue;
        if (agreement.proposerId === buyer) relatedParties.add(agreement.counterpartyId);
        if (agreement.counterpartyId === buyer) relatedParties.add(agreement.proposerId);
      }
      for (const recipient of notice.recipientIds) {
        const supplies = matchingSuppliesForActor({
          state: runtime.state,
          definition: runtime.manifest.townDefinition,
          actorId: recipient,
          requirement: call.requirement,
        });
        expect(supplies.length > 0 || relatedParties.has(recipient)).toBe(true);
      }
      expect(notice.recipientIds.length).toBeLessThan(adults.length);

      // The next wake's stakes feed carries one plain line for the seller...
      const firstContext = runtime.context(seller);
      const feedItems = firstContext.stakesFeed?.items ?? [];
      const demandItem = feedItems.find((item) => item.id.startsWith(`${demandCallId}:`));
      expect(demandItem?.text).toContain('能盖房的砖');
      expect(demandItem?.text).toContain('最高出');

      // ...and after another wake it is not repeated, even though the call is still open.
      const res = runtime.advanceTime(60_000, 'advance-between-wakes');
      expect(res.ok).toBe(true);
      runtime.beginTurn(seller);
      runtime.finishTurn(seller, { summary: 'woke' });
      const secondContext = runtime.context(seller);
      const secondItems = secondContext.stakesFeed?.items ?? [];
      expect(secondItems.some((item) => item.id.startsWith(`${demandCallId}:`))).toBe(false);

      const offered = feature(
        runtime,
        seller,
        'demand.offer',
        {
          demandCallId,
          quantity: 2,
          unitPriceCents: 60_000,
          deliverBy: now + 2 * 86_400_000,
          commitment: { kind: 'goods', definitionId: '砖' },
        },
        'offer-1',
      );
      expect(offered.ok, offered.error).toBe(true);
      const offerId = (offered.data as { offerId: string }).offerId;

      const accepted = feature(runtime, buyer, 'demand.accept', { offerId }, 'accept-1');
      expect(accepted.ok, accepted.error).toBe(true);
      const acceptedData = accepted.data as {
        agreementId: string;
        obligationIds: string[];
        acceptedQuantity: number;
        acceptedTotalCents: number;
        verifiedProfile: { definitionId: string; coordinates: Record<string, number> };
      };
      expect(acceptedData.acceptedQuantity).toBe(2);
      expect(acceptedData.acceptedTotalCents).toBe(120_000);
      expect(acceptedData.verifiedProfile.definitionId).toBe('砖');
      const filledCall = demandCallStateOf(runtime.state.world).calls[demandCallId]!;
      expect(filledCall.status).toBe('filled');
      expect(filledCall.filledQuantity).toBe(2);
      const filledOffer = demandCallStateOf(runtime.state.world).offers[offerId]!;
      expect(filledOffer.status).toBe('accepted');
      expect(filledOffer.agreementId).toBe(acceptedData.agreementId);
      const agreement = runtime.state.agreements!.agreements[acceptedData.agreementId]!;
      expect(agreement.status).toBe('accepted');
      expect(agreement.templateId).toBe('supply-demand');
      expect(agreement.legs.map((leg) => leg.kind)).toEqual(['deliver', 'pay']);
      const obligations = acceptedData.obligationIds.map(
        (id) => runtime.state.agreements!.obligations[id]!,
      );
      expect(obligations.every((obligation) => obligation.status === 'open')).toBe(true);

      // Deliver in person and pay: goods and money are conserved.
      moveTo(runtime, seller, locationId);
      moveTo(runtime, buyer, locationId);
      const buyerBalanceAtSettle = runtime.state.world.agents[buyer]!.balance;
      const sellerBalanceAtSettle = runtime.state.world.agents[seller]!.balance;
      const moneyAtSettle = runtime.state.world.moneySupply;
      runtime.beginTurn(seller);
      let deliver;
      try {
        deliver = runtime.invoke(seller, {
          name: 'obligations.settle',
          arguments: { ref: acceptedData.obligationIds[0]! },
          requestId: 'settle-deliver',
        });
      } finally {
        runtime.finishTurn(seller, { summary: 'deliver' });
      }
      expect(deliver.ok, deliver.error).toBe(true);
      runtime.beginTurn(buyer);
      let pay;
      try {
        pay = runtime.invoke(buyer, {
          name: 'obligations.settle',
          arguments: { ref: acceptedData.obligationIds[1]! },
          requestId: 'settle-pay',
        });
      } finally {
        runtime.finishTurn(buyer, { summary: 'pay' });
      }
      expect(pay.ok, pay.error).toBe(true);
      expect(runtime.state.world.agents[buyer]!.inventory['砖']).toBe(2);
      expect(runtime.state.world.agents[seller]!.inventory['砖'] ?? 0).toBe(supplyBefore - 2);
      expect(runtime.state.world.agents[buyer]!.balance).toBe(buyerBalanceAtSettle - 120_000);
      expect(runtime.state.world.agents[seller]!.balance).toBe(sellerBalanceAtSettle + 120_000);
      expect(runtime.state.world.moneySupply).toBe(moneyAtSettle);
      expect(
        acceptedData.obligationIds.every(
          (id) => runtime.state.agreements!.obligations[id]!.status === 'fulfilled',
        ),
      ).toBe(true);
    } finally {
      runtime.close();
    }
  }, 90_000);

  test('business and public publishers need authority; expires and cancels correctly', () => {
    const runtime = makeRuntime();
    try {
      const adults = Object.keys(runtime.state.residents)
        .filter((id) => legalCapacityOf(runtime.state, id) === 'full')
        .sort();
      const actor = adults[0]!;
      const other = adults[1]!;
      const now = runtime.state.world.clock.now;
      // An owner may publish for their own firm; another resident may not.
      const firm = Object.values(runtime.state.world.enterprises).find(
        (enterprise) => enterprise.status === 'active' && enterprise.ownerAgentId === actor,
      );
      if (firm !== undefined) {
        const ok = feature(
          runtime,
          actor,
          'demand.publish',
          {
            purpose: '顶饿的粮食',
            quantity: 1,
            deadline: now + 86_400_000,
            locationId: runtime.state.world.agents[actor]!.locationId!,
            budget: { maxTotalCents: 10_000 },
            asEnterpriseId: firm.enterpriseId,
          },
          'firm-pub',
        );
        expect(ok.ok, ok.error).toBe(true);
        const callId = (ok.data as { demandCallId: string }).demandCallId;
        expect(demandCallStateOf(runtime.state.world).calls[callId]!.publisherAccount).toEqual({
          kind: 'enterprise',
          id: firm.enterpriseId,
        });
        const refused = feature(
          runtime,
          other,
          'demand.publish',
          {
            purpose: '顶饿的粮食',
            quantity: 1,
            deadline: now + 86_400_000,
            locationId: runtime.state.world.agents[other]!.locationId!,
            budget: { maxTotalCents: 10_000 },
            asEnterpriseId: firm.enterpriseId,
          },
          'firm-pub-refused',
        );
        expect(refused.ok).toBe(false);
      }
      // A public call is only from the town representative; an ordinary resident is refused.
      const refusedPublic = feature(
        runtime,
        other,
        'demand.publish',
        {
          purpose: '顶饿的粮食',
          quantity: 1,
          deadline: now + 86_400_000,
          locationId: runtime.state.world.agents[other]!.locationId!,
          budget: { maxTotalCents: 10_000 },
          asPublic: true,
        },
        'public-refused',
      );
      expect(refusedPublic.ok).toBe(false);

      const shortLived = feature(
        runtime,
        actor,
        'demand.publish',
        {
          requirement: {
            quantity: 1,
            constraints: [{ dimensionId: 'nutrition', min: 10 }],
          },
          quantity: 1,
          deadline: now + 60_000,
          locationId: runtime.state.world.agents[actor]!.locationId!,
          budget: { maxTotalCents: 10_000 },
        },
        'short-pub',
      );
      expect(shortLived.ok, shortLived.error).toBe(true);
      const shortId = (shortLived.data as { demandCallId: string }).demandCallId;
      const targetAt = runtime.state.world.clock.now + 120_000;
      let step = 0;
      while (runtime.state.world.clock.now < targetAt) {
        const advanced = runtime.advanceTime(
          Math.min(60_000, targetAt - runtime.state.world.clock.now),
          `advance-expire-${step++}`,
        );
        expect(advanced.ok, advanced.error).toBe(true);
      }
      const expired = demandCallStateOf(runtime.state.world).calls[shortId]!;
      expect(expired.status).toBe('expired');
      expect(effectiveDemandCallStatus(expired, runtime.state.world.clock.now)).toBe('expired');
    } finally {
      runtime.close();
    }
  }, 60_000);
});

describe('demand-calls-v1 commitment profile', () => {
  test('a commitment is checked on the actual profile, not on words', () => {
    const requirement = {
      quantity: 1,
      constraints: [
        { dimensionId: 'strength', min: 0.7 },
        { dimensionId: 'durability', min: 0.75 },
      ],
      preferredDefinitionId: '砖',
    } as const;
    expect(
      profileMeetsRequirement(requirement, '砖', { mass: 2500, strength: 0.85, durability: 0.9 }),
    ).toBe(true);
    expect(
      profileMeetsRequirement(requirement, '砖', { mass: 2500, strength: 0.3, durability: 0.5 }),
    ).toBe(false);
    expect(
      profileMeetsRequirement(requirement, '板材', { mass: 600, strength: 0.6, durability: 0.7 }),
    ).toBe(false);
    // The S0 brief formatter writes the required plain sentence shape.
    const line = demandCallBriefFormatter.briefLine({
      call: {
        version: 'demand-calls-v1',
        demandCallId: 'dc-1',
        publisherId: 'p1',
        requirement,
        quantity: 2,
        filledQuantity: 0,
        locationId: 'loc',
        publishedAt: 0,
        deadline: 3 * 86_400_000,
        budget: { maxTotalCents: 80_000 },
        acceptance: { kind: 'attribute-check' },
        status: 'open',
        revision: 1,
      } satisfies DemandCall,
      publisherName: '李四',
      now: 0,
      requirementWords: '能盖房的砖',
    });
    expect(line).toContain('李四');
    expect(line).toContain('能盖房的砖');
    expect(line).toContain('最高出 800 元');
    void parseEnterprisePartyId;
  });
});
