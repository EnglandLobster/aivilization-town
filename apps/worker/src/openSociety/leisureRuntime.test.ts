import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { serviceStateOf, readLeisureState, leisureRulesOf } from '@aivilization/world';
import {
  COUNTY_G2_ACTIVITIES_TERMS,
  countyTownG2DefinitionFor,
} from '@aivilization/content/countyTown2024G2';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { legalCapacityOf } from './lifeCourseV2/legalCapacity';
import { readObservationFactsV4 } from './observation/facts/translate';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function makeRuntime(): OpenSocietyRuntime {
  const dir = mkdtempSync(join(tmpdir(), 'leisure-runtime-test-'));
  roots.push(dir);
  const baseDef = countyTownG2DefinitionFor(150);
  const existingRules = baseDef.gen2?.townRules?.rules ?? [];
  const def = {
    ...baseDef,
    gen2: {
      ...baseDef.gen2!,
      activities: COUNTY_G2_ACTIVITIES_TERMS,
      townRules: {
        ...baseDef.gen2!.townRules!,
        rules: [
          ...existingRules,
          {
            key: 'leisure.stakes',
            label: '牌局输赢规则',
            description: '带输赢牌局的规矩',
            kind: 'record' as const,
            defaultValue: {
              mode: COUNTY_G2_ACTIVITIES_TERMS.game.initialRules.mode,
              maxStakeCents: COUNTY_G2_ACTIVITIES_TERMS.game.initialRules.maxStakeCents,
            },
            bounds: { keys: ['mode', 'maxStakeCents'] },
            changeBy: 'mayor' as const,
          },
        ],
      },
    },
  };
  return new OpenSocietyRuntime(
    dir,
    createTownManifest({
      profile: 'county-g2',
      count: 150,
      definition: def,
      ...townV2LifeFeatures(1),
    }),
  );
}

function turn(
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
    runtime.finishTurn(actorId, { summary: 'leisure-test' });
  }
}

function feature(
  runtime: OpenSocietyRuntime,
  actorId: string,
  operation: string,
  payload: Readonly<Record<string, unknown>>,
  requestId: string,
) {
  return turn(
    runtime,
    actorId,
    'feature.invoke',
    { operation, payload: JSON.stringify(payload) },
    requestId,
  );
}

function adults(runtime: OpenSocietyRuntime): string[] {
  return Object.keys(runtime.state.residents)
    .filter((id) => legalCapacityOf(runtime.state, id) === 'full')
    .sort();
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
    const res = turn(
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

function moveTo(runtime: OpenSocietyRuntime, actorId: string, locationId: string): void {
  if (runtime.state.world.agents[actorId]?.locationId === locationId) return;
  const plan = turn(
    runtime,
    actorId,
    'body.plan',
    {
      note: `go to ${locationId}`,
      validUntil: '6 小时后',
      legs: [{ kind: 'go', to: locationId, travel: { mode: 'walk' } }],
      replace: true,
    },
    `go-${actorId}-${locationId}`,
  );
  expect(plan.ok, plan.error).toBe(true);
  for (let i = 0; i < 64; i += 1) {
    if (runtime.state.world.agents[actorId]?.locationId === locationId) return;
    const res = runtime.advanceTime(5 * 60_000, `adv-${actorId}-${i}`);
    expect(res.ok, res.error).toBe(true);
  }
  expect(runtime.state.world.agents[actorId]?.locationId).toBe(locationId);
}

describe('leisure runtime: standing hourly venue and card settlement', () => {
  test('an enterprise standing hourly venue offer sells hours without confirmation, enforces capacity and place, and settles to the firm account', () => {
    const runtime = makeRuntime();
    try {
      const world = runtime.state.world;
      const teahouse = world.enterprises['teahouse']!;
      const owner = teahouse.ownerAgentId;
      const pool = adults(runtime).filter(
        (id) => id !== owner && !teahouse.employeeAgentIds.map(String).includes(id),
      );
      const customer = pool[0]!;
      const renter2 = pool[1]!;
      ensureFunds(runtime, customer, 10_000);
      moveTo(runtime, customer, 'county-teahouse');

      const now = world.clock.now;
      const offered = feature(
        runtime,
        owner,
        'service.offer',
        {
          providerId: 'enterprise:teahouse',
          effect: {
            kind: 'use-right',
            asset: { kind: 'space', id: 'county-teahouse' },
            from: now,
            to: now + 30 * DAY,
            capacityUnits: 1,
          },
          price: 12,
          maxOrders: 2,
          notes: '河沿牌桌',
          standingConsent: {
            version: 'standing-consent-v1',
            pricing: 'per-hour',
            unitPriceCents: 1200,
            capacity: 1,
            maxHours: 4,
          },
        },
        'offer-standing-1',
      );
      expect(offered.ok, offered.error).toBe(true);
      const offer = Object.values(serviceStateOf(runtime.state.world).offers)[0]!;
      expect(offer.providerAccount).toEqual({ kind: 'enterprise', id: 'teahouse' });
      expect(offer.standingConsent).toMatchObject({ pricing: 'per-hour', unitPriceCents: 1200 });
      expect(offer.effect.kind).toBe('use-right');

      // Not at the place yet: the standing order is refused before moving money.
      const wrongPlace = feature(
        runtime,
        renter2,
        'service.order',
        { offerId: offer.offerId, hours: 2 },
        'order-wrong-place',
      );
      expect(wrongPlace.ok).toBe(false);
      expect(String(wrongPlace.error)).toContain('service:customer-not-at-place');

      // Hours above maxHours refused.
      const tooLong = feature(
        runtime,
        customer,
        'service.order',
        { offerId: offer.offerId, hours: 5 },
        'order-too-long',
      );
      expect(tooLong.ok).toBe(false);
      expect(String(tooLong.error)).toContain('service:hours');

      const supplyBefore = runtime.state.world.moneySupply;
      const customerBefore = runtime.state.world.agents[customer]!.balance;
      const firmBefore = runtime.state.world.enterprises['teahouse']!.balance;
      const booked = feature(
        runtime,
        customer,
        'service.order',
        { offerId: offer.offerId, hours: 2 },
        'order-ok',
      );
      expect(booked.ok, booked.error).toBe(true);
      const services = serviceStateOf(runtime.state.world);
      const order = Object.values(services.orders).find(
        (entry) => entry.offerId === offer.offerId,
      )!;
      expect(order.providerId).toBe('teahouse');
      expect(order.providerAccount).toEqual({ kind: 'enterprise', id: 'teahouse' });
      expect(order.status).toBe('fulfilled');
      expect(order.priceTerms).toMatchObject({ priceCents: 2400, settlement: 'on-acceptance' });
      expect(order.effect.kind).toBe('use-right');
      if (order.effect.kind === 'use-right') {
        expect(order.effect.to - order.effect.from).toBe(2 * HOUR);
      }
      const grant = Object.values(services.useRights).find(
        (entry) => entry.orderId === order.orderId,
      )!;
      expect(grant.capacitySlot).toBe(1);
      expect(grant.capacityTotal).toBe(1);
      expect(grant.customerId).toBe(customer);
      expect(runtime.state.world.agents[customer]!.balance).toBe(customerBefore - 2400);
      expect(runtime.state.world.enterprises['teahouse']!.balance).toBe(firmBefore + 2400);
      expect(runtime.state.world.moneySupply).toBe(supplyBefore);

      // Same overlapping slot is full; maxOrders is also enforced.
      ensureFunds(runtime, renter2, 10_000);
      moveTo(runtime, renter2, 'county-teahouse');
      const full = feature(
        runtime,
        renter2,
        'service.order',
        { offerId: offer.offerId, hours: 1 },
        'order-full',
      );
      expect(full.ok).toBe(false);
      expect(String(full.error)).toContain('service:capacity-full');

      const maxed = feature(
        runtime,
        customer,
        'service.order',
        { offerId: offer.offerId, hours: 1, startAt: now + 3 * HOUR },
        'order-max',
      );
      expect(maxed.ok, maxed.error).toBe(true);
      const afterSecond = serviceStateOf(runtime.state.world);
      expect(
        Object.values(afterSecond.orders).filter((entry) => entry.offerId === offer.offerId).length,
      ).toBe(2);
      const overMax = feature(
        runtime,
        renter2,
        'service.order',
        { offerId: offer.offerId, hours: 1, startAt: now + 5 * HOUR },
        'order-over-max',
      );
      expect(overMax.ok).toBe(false);
      expect(String(overMax.error)).toContain('service:offer-full');
    } finally {
      runtime.close();
    }
  }, 90_000);

  test('card table settles zero-sum through agreements, records a thin loser obligation, defaults it, reaches court, and exports read-only leisure context', () => {
    const runtime = makeRuntime();
    try {
      const pool = adults(runtime);
      expect(pool.length).toBeGreaterThanOrEqual(8);
      const players = pool.slice(0, 4);
      const judge = pool[4]!;
      const placeId = 'county-market';
      const host = players[0]!;
      const rich = players.slice(0, 2);
      const thin = players.slice(2, 4);

      for (const id of rich) ensureFunds(runtime, id, 2_000);

      for (const id of players) moveTo(runtime, id, placeId);

      // Make exactly two players thin by transferring their excess to the first rich player
      // after walking, since time spent walking can pay wages into their account.
      for (const id of thin) {
        const balance = runtime.state.world.agents[id]!.balance;
        if (balance > 100) {
          const amount = (balance - 100) / 100;
          const gave = turn(
            runtime,
            id,
            'payments.transfer',
            { targetId: host, amount, note: '打牌前把余钱放好' },
            `thin-${id}`,
          );
          expect(gave.ok, gave.error).toBe(true);
        }
        expect(runtime.state.world.agents[id]!.balance).toBeLessThanOrEqual(100);
      }

      const opened = feature(
        runtime,
        host,
        'activity.open',
        {
          title: '安庆麻将',
          placeId,
          durationMs: 2 * HOUR,
          game: { stakeCents: 500 },
        },
        'card-open',
      );
      expect(opened.ok, opened.error).toBe(true);
      const gathering = Object.values(readLeisureState(runtime.state.world)?.gatherings ?? {})[0]!;
      expect(gathering.game?.stakeCents).toBe(500);
      // An immediate activity starts with its host already attending.
      expect(gathering.attendees.map((attendee) => attendee.residentId)).toContain(host);

      // Stake above the initial capped rule is refused.
      const tooHigh = feature(
        runtime,
        host,
        'activity.open',
        {
          title: '大赌局',
          placeId,
          durationMs: 2 * HOUR,
          game: { stakeCents: 900 },
        },
        'card-too-high',
      );
      expect(tooHigh.ok).toBe(false);
      expect(String(tooHigh.error)).toContain('leisure:stake-above-cap');

      for (const [index, id] of players.slice(1).entries()) {
        const joined = feature(
          runtime,
          id,
          'activity.join',
          { gatheringId: gathering.gatheringId },
          `card-join-${index}`,
        );
        expect(joined.ok, joined.error).toBe(true);
      }
      const before = {
        supply: runtime.state.world.moneySupply,
        balances: Object.fromEntries(
          players.map((id) => [id, runtime.state.world.agents[id]!.balance]),
        ),
        obligations: new Set(Object.keys(runtime.state.agreements?.obligations ?? {})),
      };
      const played = feature(
        runtime,
        host,
        'activity.play',
        { gatheringId: gathering.gatheringId },
        'card-play',
      );
      expect(played.ok, played.error).toBe(true);
      const settled = readLeisureState(runtime.state.world)?.gatherings[gathering.gatheringId];
      const result = settled?.result;
      expect(result).toBeDefined();
      const stake = result!.stakeCents;
      const winner = result!.winnerId;
      const loserIds = result!.players.filter((p) => p.deltaCents < 0).map((p) => p.residentId);
      expect(loserIds.length).toBe(3);
      expect(result!.players.find((p) => p.residentId === winner)!.deltaCents).toBe(stake * 3);
      expect(
        loserIds.every(
          (id) => result!.players.find((p) => p.residentId === id)!.deltaCents === -stake,
        ),
      ).toBe(true);
      expect(runtime.state.world.moneySupply).toBe(before.supply);

      const newObligations = Object.values(runtime.state.agreements?.obligations ?? {}).filter(
        (obligation) => !before.obligations.has(obligation.id),
      );
      expect(newObligations.length).toBeGreaterThanOrEqual(1);
      let immediateLosers = 0;
      let debtors = 0;
      for (const id of loserIds) {
        const balanceBefore = before.balances[id] as number;
        if (balanceBefore >= stake) {
          immediateLosers += 1;
          expect(runtime.state.world.agents[id]!.balance).toBe(balanceBefore - stake);
        } else {
          debtors += 1;
          expect(runtime.state.world.agents[id]!.balance).toBe(balanceBefore);
          const obligation = newObligations.find(
            (o) => o.debtorId === id && o.creditorId === winner,
          );
          expect(obligation).toBeDefined();
          expect(obligation!.status).toBe('open');
          expect(obligation!.content).toMatchObject({ kind: 'money', amountCents: stake });
        }
      }
      expect(immediateLosers).toBeGreaterThanOrEqual(1);
      expect(debtors).toBeGreaterThanOrEqual(1);

      // Observation exports activities and game hours on W2b+ reads only.
      const obs = readObservationFactsV4(runtime.journal.rootDir);
      expect(
        obs.context.leisure?.activities.some(
          (a) => a.title === '安庆麻将' && a.status === 'settled',
        ),
      ).toBe(true);
      expect(obs.context.leisure?.rule).toEqual({ mode: 'capped', maxStakeCents: 500 });
      expect(Object.values(obs.context.leisure?.gameHours ?? {})).toContain(1);

      // Wait past the grace period: the thin loser's obligation defaults.
      const debtorObligation = newObligations.find(
        (o) => thin.includes(o.debtorId) && o.creditorId === winner,
      )!;
      expect(debtorObligation).toBeDefined();
      const graceTarget = runtime.state.world.clock.now + DAY + 2 * HOUR;
      for (let i = 0; runtime.state.world.clock.now < graceTarget; i += 1) {
        const remaining = graceTarget - runtime.state.world.clock.now;
        const res = runtime.advanceTime(Math.min(DAY, remaining), `advance-grace-${i}`);
        expect(res.ok, res.error).toBe(true);
      }
      const defaulted = runtime.state.agreements?.obligations[debtorObligation.id];
      expect(defaulted?.status).toBe('defaulted');

      // Court: file on the defaulted obligation and rule a transfer.
      expect(runtime.appointByCounty('judge', judge).ok).toBe(true);
      const filed = turn(
        runtime,
        winner,
        'cases.file',
        { ref: debtorObligation.id, claim: '牌局欠账到期不还，请判还' },
        'case-file',
      );
      expect(filed.ok, filed.error).toBe(true);
      const openCase = Object.values(runtime.state.agreements?.cases ?? {}).find(
        (entry) =>
          entry.subject.kind === 'obligation' &&
          entry.subject.id === debtorObligation.id &&
          entry.status === 'open',
      );
      expect(openCase).toBeDefined();
      const ruled = turn(
        runtime,
        judge,
        'cases.rule',
        {
          ref: openCase!.id,
          text: '判令被告归还牌局欠款 5 元，现钱不够的记判决欠账',
          remedies: [
            {
              kind: 'transfer',
              from: debtorObligation.debtorId,
              to: winner,
              amount: '5 元',
            },
          ],
        },
        'case-rule',
      );
      expect(ruled.ok, ruled.error).toBe(true);
      expect(runtime.state.agreements?.cases[openCase!.id]?.status).toBe('ruled');
      expect(leisureRulesOf(runtime.state.world)).toEqual({
        version: 'leisure-rules-v1',
        mode: 'capped',
        maxStakeCents: 500,
      });
    } finally {
      runtime.close();
    }
  }, 180_000);

  test('a card table settles automatically at endsAt and credits practice hours', () => {
    const runtime = makeRuntime();
    try {
      const [host, guest] = adults(runtime);
      expect(host).toBeDefined();
      expect(guest).toBeDefined();
      const placeId = 'county-market';
      moveTo(runtime, host!, placeId);
      moveTo(runtime, guest!, placeId);
      ensureFunds(runtime, host!, 2_000);
      ensureFunds(runtime, guest!, 2_000);
      const startedAt = runtime.state.world.clock.now;
      const opened = feature(
        runtime,
        host!,
        'activity.open',
        {
          title: '傍晚牌局',
          placeId,
          durationMs: 2 * HOUR,
          game: { stakeCents: 500 },
        },
        'auto-open',
      );
      expect(opened.ok, opened.error).toBe(true);
      const gathering = Object.values(readLeisureState(runtime.state.world)?.gatherings ?? {})[0]!;
      expect(gathering.attendees.map((attendee) => attendee.residentId)).toEqual([host]);
      const joined = feature(
        runtime,
        guest!,
        'activity.join',
        { gatheringId: gathering.gatheringId },
        'auto-join',
      );
      expect(joined.ok, joined.error).toBe(true);
      const balancesBefore = {
        [host!]: runtime.state.world.agents[host!]!.balance,
        [guest!]: runtime.state.world.agents[guest!]!.balance,
      };
      const supplyBefore = runtime.state.world.moneySupply;
      expect(runtime.state.world.activityTimeByAgent[host!]?.availableAt).toBe(gathering.endsAt);
      expect(runtime.state.world.activityTimeByAgent[guest!]?.availableAt).toBe(gathering.endsAt);

      const advanced = runtime.advanceTime(gathering.endsAt - startedAt, 'auto-advance-to-end');
      expect(advanced.ok, advanced.error).toBe(true);
      expect(runtime.state.world.clock.now).toBe(gathering.endsAt);
      const settled = readLeisureState(runtime.state.world)?.gatherings[gathering.gatheringId];
      expect(settled?.status).toBe('settled');
      expect(settled?.result?.playedAt).toBe(gathering.endsAt);
      expect(settled?.result?.players).toHaveLength(2);
      const result = settled!.result!;
      expect(result.players.reduce((sum, player) => sum + player.deltaCents, 0)).toBe(0);
      for (const player of result.players) {
        const before = balancesBefore[player.residentId as keyof typeof balancesBefore]!;
        expect(runtime.state.world.agents[player.residentId]!.balance - before).toBe(
          player.deltaCents,
        );
      }
      expect(runtime.state.world.moneySupply).toBe(supplyBefore);
      const gameHours = readLeisureState(runtime.state.world)?.gameHours ?? {};
      expect(gameHours[host!]).toBe(1);
      expect(gameHours[guest!]).toBe(1);
    } finally {
      runtime.close();
    }
  }, 90_000);
});
