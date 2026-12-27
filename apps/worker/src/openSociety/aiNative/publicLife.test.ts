/** Offices, votes, land and homes. */
import { w3PropertyStateOf, type WorldProjection } from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { adultsOf, advanceTo, bootTown, callTool, closeTowns } from '../testFixtures/townForTools';
import { runTownTool } from './executor';
import type { AiToolErr, AiToolOk } from './index';

afterEach(closeTowns);

describe('public life', () => {
  test('the mayor spends public money within the rules', () => {
    const { runtime } = bootTown({ withLife: true, count: 40 });
    // Advance one short step if needed so town-voice-v1 seats the acting mayor, or use seated holder.
    if (
      runtime.state.world.publicGovernance?.authority.offices?.seats['mayor']?.holder === undefined
    ) {
      advanceTo(runtime, runtime.state.world.clock.now + 300_000, 'seat-acting-mayor');
    }
    const mayorId =
      runtime.state.world.publicGovernance?.authority.offices?.seats['mayor']?.holder?.residentId;
    expect(mayorId).toBeDefined();
    const otherAdults = Object.keys(runtime.state.world.agents)
      .sort()
      .filter((id) => id !== mayorId && legalCapacityOf(runtime.state, id) === 'full');
    const recipientId = otherAdults[0]!;
    const otherCitizenId = otherAdults[1]!;

    // Seed real treasury balance (simulating tax receipts) so daily pay cap covers 500 yuan.
    (runtime.state.world as { treasury: number }).treasury = 10_000_000; // 100,000 yuan -> 10% daily cap = 10,000 yuan
    const treasuryBefore = runtime.state.world.treasury!;
    const recipientBefore = runtime.state.world.agents[recipientId]!.balance;
    const supplyBefore = runtime.state.world.moneySupply;

    runtime.beginTurn(mayorId!);

    // 1. query(gov) exposes treasuryBalanceYuan, publicSpend, and relief.
    const govQuery = runtime.invoke(mayorId!, {
      name: 'query_table',
      arguments: { topic: 'gov' },
      requestId: 'gov-query-1',
    });
    expect(govQuery.ok).toBe(true);
    // Its market days are lunar days: the row says which days of the town those are.
    expect(JSON.stringify(govQuery)).toMatch(
      /集日（农历逢几），不是镇上第几天；.*下几次：第 \d+ 天/u,
    );
    const govData = (govQuery as unknown as AiToolOk<Record<string, unknown>>).data;
    expect(govData.treasury_balance_yuan).toBe(100_000);
    expect((govData.public_spend as Record<string, unknown>).enabled).toBe(true);
    expect((govData.public_spend as Record<string, unknown>).cap_per24h_yuan).toBe(10_000);
    expect(govData.relief).toBeDefined();

    // 2. Leaving out who gets it is refused by name.
    const noTarget = runtime.invoke(mayorId!, {
      name: 'civic_governance',
      arguments: { action: 'public_spend', amount_yuan: 1500, text: '临时救济：给困难户应急' },
      requestId: 'spend-no-target',
    });
    expect(noTarget.ok).toBe(false);
    expect((noTarget as unknown as AiToolErr).error).toBe('missing-argument');
    expect((noTarget as unknown as AiToolErr).message).toContain('to_account');
    expect(runtime.state.world.treasury).toBe(treasuryBefore);

    // 3. Valid relief payment transfers exact cents from treasury to resident; moneySupply invariant!
    const paid = runtime.invoke(mayorId!, {
      name: 'civic_governance',
      arguments: {
        action: 'public_spend',
        to_account: recipientId,
        amount_yuan: 500,
        text: '临时困难救济',
      },
      requestId: 'spend-ok',
    });
    expect(paid.ok, JSON.stringify(paid)).toBe(true);
    expect(runtime.state.world.treasury).toBe(treasuryBefore - 50_000);
    expect(runtime.state.world.agents[recipientId]!.balance).toBe(recipientBefore + 50_000);
    expect(runtime.state.world.moneySupply).toBe(supplyBefore);

    // 4. Self-payment rejected with zero balance change.
    const selfPay = runtime.invoke(mayorId!, {
      name: 'civic_governance',
      arguments: { action: 'public_spend', to_account: mayorId, amount_yuan: 100, text: '自拨' },
      requestId: 'spend-self',
    });
    expect(selfPay.ok).toBe(false);
    expect((selfPay as unknown as AiToolErr).error).toBe('public-office-self-payment');
    expect(runtime.state.world.treasury).toBe(treasuryBefore - 50_000);

    // 5. Exceeding daily pay cap rejected with zero balance change.
    const overCap = runtime.invoke(mayorId!, {
      name: 'civic_governance',
      arguments: {
        action: 'public_spend',
        to_account: recipientId,
        amount_yuan: 15_000,
        text: '超限额',
      },
      requestId: 'spend-over-cap',
    });
    expect(overCap.ok).toBe(false);
    expect((overCap as unknown as AiToolErr).error).toBe('public-office-daily-pay-limit');
    expect(runtime.state.world.treasury).toBe(treasuryBefore - 50_000);

    // 6. Non-mayor rejected with zero balance change.
    runtime.beginTurn(otherCitizenId);
    const nonMayor = runtime.invoke(otherCitizenId, {
      name: 'civic_governance',
      arguments: {
        action: 'public_spend',
        to_account: recipientId,
        amount_yuan: 100,
        text: '越权',
      },
      requestId: 'spend-non-mayor',
    });
    expect(nonMayor.ok).toBe(false);
    expect((nonMayor as unknown as AiToolErr).error).toBe('public-office-holder-required');
    expect(runtime.state.world.treasury).toBe(treasuryBefore - 50_000);
    expect(runtime.state.world.moneySupply).toBe(supplyBefore);
  });

  test('what an office decides changes one thing, and a payment waits for its turn', () => {
    const { runtime } = bootTown({ withLife: true, count: 40, seed: 'one-thing-at-a-time' });
    advanceTo(runtime, runtime.state.world.clock.now + 300_000, 'seat-acting-mayor');
    const seat = runtime.state.world.publicGovernance!.authority.offices!.seats['mayor']!;
    const mayorId = seat.holder!.residentId;
    const [paidId] = adultsOf(runtime).filter((id) => id !== mayorId);
    const act = (args: Record<string, unknown>) =>
      callTool(runtime, mayorId, 'civic_governance', args);
    runtime.beginTurn(mayorId);
    const amount = act({ action: 'decree', policy_key: 'relief.amount_yuan', policy_value: '15' });
    expect(amount.ok, JSON.stringify(amount)).toBe(true);
    const below = act({ action: 'decree', policy_key: 'relief.below', policy_value: '70' });
    expect(below.ok, JSON.stringify(below)).toBe(true);
    expect(JSON.stringify(below)).toContain('每人 15 元');
    const again = act({ action: 'decree', policy_key: 'relief.below', policy_value: '80' });
    expect((again as AiToolErr).error).toBe('office-change-pending');
    const gov = JSON.stringify(callTool(runtime, mayorId, 'query_table', { topic: 'gov' }));
    expect(gov).toContain('起 15元/人/天');

    const dayMoney = Math.floor(runtime.state.world.treasury! * 0.1) / 100;
    const most = Math.floor(dayMoney * 0.97);
    const pay = { action: 'public_spend', to_account: paidId, text: '修房补助' };
    expect((act({ ...pay, amount_yuan: dayMoney * 2 }) as AiToolErr).error).toBe(
      'public-office-daily-pay-limit',
    );
    const before = runtime.state.world.agents[paidId!]!.balance;
    // Together they are more than a day's money: the second is paid a day after the first.
    for (const n of [1, 2]) {
      const said = act({ ...pay, amount_yuan: Math.floor(most * 0.6) });
      expect(said.ok, `${n} ${JSON.stringify(said)}`).toBe(true);
      expect(JSON.stringify(said)).toContain('付到');
    }
    runtime.finishTurn(mayorId, { summary: '办完公事' });
    const acts = () => Object.values(runtime.state.world.publicGovernance!.authority.offices!.acts);
    const payments = () => acts().filter(({ action }) => action.kind === 'pay');
    const [first, second] = payments();
    expect(second!.effectiveAt).toBe(first!.effectiveAt! + 86_400_000);
    advanceTo(runtime, first!.effectiveAt! + 60_000, 'first-paid');
    expect(runtime.state.world.publicRelief!.current.terms).toMatchObject({
      amount: 1500,
      below: 70,
    });
    expect(payments().map(({ status }) => status)).toEqual(['in-force', 'pending-notice']);
    expect(runtime.state.world.agents[paidId!]!.balance).toBeGreaterThan(before);
  }, 60_000);

  test('works begun after a payment was promised push it back until they are a day old', () => {
    const { runtime } = bootTown({ withLife: true, count: 40, seed: 'one-thing-at-a-time' });
    advanceTo(runtime, runtime.state.world.clock.now + 300_000, 'seat-acting-mayor');
    const offices = () => runtime.state.world.publicGovernance!.authority.offices!;
    const mayorId = offices().seats['mayor']!.holder!.residentId;
    const [paidId] = adultsOf(runtime).filter((id) => id !== mayorId);
    const spend = (to: string, yuan: number) => {
      const said = callTool(runtime, mayorId, 'civic_governance', {
        action: 'public_spend',
        to_account: to,
        amount_yuan: yuan,
        text: '修房补助',
      });
      expect(said.ok, JSON.stringify(said)).toBe(true);
    };
    runtime.beginTurn(mayorId);
    const works = JSON.stringify(callTool(runtime, mayorId, 'query_table', { topic: 'gov' }));
    const [, target, cost] = /to_account=\W+(infra:[a-z-]+)\W+amount_yuan=([\d.]+)/u.exec(works)!;
    spend(paidId!, Math.floor((runtime.state.world.treasury! * 0.09) / 100));
    spend(target!, Number(cost));
    const begun = runtime.state.world.clock.now;
    runtime.finishTurn(mayorId, { summary: '办完公事' });
    const payment = () =>
      Object.values(offices().acts).find(({ action }) => action.kind === 'pay')!;
    advanceTo(runtime, payment().effectiveAt! + 60_000, 'put-off');
    expect(payment()).toMatchObject({ status: 'pending-notice', effectiveAt: begun + 86_400_000 });
  }, 60_000);

  test('a vote names a candidate; an unknown one hears who stands', () => {
    const { runtime } = bootTown({ count: 40, seed: 'shift-left-item155' });
    const [cand1, voter1, voter2] = adultsOf(runtime);
    runtime.beginTurn(cand1!);
    const stood = callTool(runtime, cand1!, 'civic_governance', {
      action: 'stand',
      office: 'mayor',
      text: '实事求是修路护农',
    });
    expect(stood.ok, stood.ok ? undefined : JSON.stringify(stood)).toBe(true);
    runtime.finishTurn(cand1!, { summary: 'stand' });

    runtime.beginTurn(voter1!);
    const v1 = callTool(runtime, voter1!, 'vote', {
      candidate_id: cand1!,
    });
    expect(v1.ok, v1.ok ? undefined : JSON.stringify(v1)).toBe(true);
    expect(
      runtime.state.world.publicGovernance!.authority.offices!.seats['mayor']!.ballots[voter1!]
        ?.candidateId,
    ).toBe(cand1);
    runtime.finishTurn(voter1!, { summary: 'vote-1' });

    runtime.beginTurn(voter2!);
    const bad = callTool(runtime, voter2!, 'vote', {
      candidate_id: 'nonexistent-person',
    });
    expect(bad.ok).toBe(false);
    expect((bad as AiToolErr).error).toBe('candidate-not-found');
    expect((bad as AiToolErr).candidates?.some((c) => c.id === cand1)).toBe(true);

    const v2 = callTool(runtime, voter2!, 'vote', {
      candidate_id: cand1!,
    });
    expect(v2.ok, v2.ok ? undefined : JSON.stringify(v2)).toBe(true);
    expect(
      runtime.state.world.publicGovernance!.authority.offices!.seats['mayor']!.ballots[voter2!]
        ?.candidateId,
    ).toBe(cand1);
    runtime.finishTurn(voter2!, { summary: 'vote-2' });
  });

  test('from land to a site, and one step up at home', () => {
    const { runtime } = bootTown({ count: 40 });
    const [resident, authority] = adultsOf(runtime);
    const now = runtime.state.world.clock.now;

    // 1. query(property) exposes availableParcels and myResidentialTier
    runtime.beginTurn(resident!);
    const qProp = runtime.invoke(resident!, {
      name: 'query_table',
      arguments: { topic: 'property' },
      requestId: 'prop-q-1',
    });
    expect(qProp.ok).toBe(true);
    const propData = (
      qProp as unknown as AiToolOk<{
        available_parcels: {
          parcel_id: string;
          method: string;
          current_ask_yuan: number;
          area_sqm: number;
        }[];
        my_residential_tier: {
          current_tier: number;
          max_tier: number | null;
          next_tier: number | null;
          can_upgrade?: boolean;
          requirements?: {
            currency_cost_yuan: number;
            min_education_score: number;
            inventory_costs: Record<string, number>;
          };
        };
      }>
    ).data;
    expect(propData.my_residential_tier.current_tier).toBe(1);

    // Give resident ample cash and educationScore.
    const w = runtime.state.world;
    const tier2Req = propData.my_residential_tier.requirements;
    const extraInv: Record<string, number> = {};
    for (const [k, qty] of Object.entries(tier2Req?.inventory_costs ?? {})) {
      extraInv[k] = (w.agents[resident!]!.inventory[k] ?? 0) + qty;
    }
    const seededCash = 50_000_000;
    const cashDelta = seededCash - w.agents[resident!]!.balance;
    (runtime.state as { world: WorldProjection }).world = {
      ...w,
      moneySupply: w.moneySupply + cashDelta,
      agents: {
        ...w.agents,
        [resident!]: {
          ...w.agents[resident!]!,
          balance: seededCash,
          educationScore: Math.max(
            w.agents[resident!]!.educationScore,
            (tier2Req?.min_education_score ?? 0) + 10,
          ),
          inventory: { ...w.agents[resident!]!.inventory, ...extraInv },
        },
      },
    };

    // 2. land_grant without parcelId is refused by name
    const missingGrant = runtime.invoke(resident!, {
      name: 'build_on_land',
      arguments: { action: 'land_grant' },
      requestId: 'prop-grant-missing',
    });
    expect(missingGrant.ok).toBe(false);
    expect((missingGrant as unknown as AiToolErr).error).toBe('missing-argument');

    // Pick a self-serve listed/auction parcel if present; otherwise verify upgrade_home loop.
    const selfServe = propData.available_parcels.find(
      (p) => p.method === 'listed-floor-price' || p.method === 'judicial-auction',
    );
    if (selfServe !== undefined) {
      // Omit maxBudgetYuan: executor auto-fills published floor / current auction ask!
      const granted = runtime.invoke(resident!, {
        name: 'build_on_land',
        arguments: { action: 'land_grant', parcel_id: selfServe.parcel_id },
        requestId: 'prop-grant-ok',
      });
      expect(granted.ok, JSON.stringify(granted)).toBe(true);

      // For so many people and so much money they read the few that fit, and pick one by its ID.
      const offered = runtime.invoke(resident!, {
        name: 'build_on_land',
        arguments: {
          action: 'house_types',
          parcel_id: selfServe.parcel_id,
          people: 2,
          budget_yuan: 100_000,
          building_use: 'shop-home',
        },
        requestId: 'prop-house-types',
      }) as unknown as AiToolOk<null>;
      const [first] = offered.effects!;
      const [, picked, sleeps, total] = /^(\S+?)「.*住 (\d+) 人.*总价 (\d+) 元/u.exec(first!) ?? [];
      expect(Number(sleeps)).toBeGreaterThanOrEqual(2);
      expect(Number(total)).toBeLessThanOrEqual(100_000);
      // Whoever thinks better of it applies again; the first application is over then.
      const earlier = runtime.invoke(resident!, {
        name: 'build_on_land',
        arguments: {
          action: 'permit_apply',
          parcel_id: selfServe.parcel_id,
          house_type: 'eu-shop-home-2-v1',
        },
        requestId: 'prop-permit-first',
      });
      expect(earlier.ok, JSON.stringify(earlier)).toBe(true);
      const permitRes = runtime.invoke(resident!, {
        name: 'build_on_land',
        arguments: {
          action: 'permit_apply',
          parcel_id: selfServe.parcel_id,
          house_type: picked!,
        },
        requestId: 'prop-permit-apply',
      });
      expect(permitRes.ok, JSON.stringify(permitRes)).toBe(true);
      const permitId = Object.values(w3PropertyStateOf(runtime.state.world).permits ?? {}).find(
        (p) => p.parcelId === selfServe.parcel_id && p.status === 'applied',
      )?.permitId;
      expect(permitId).toBeDefined();

      // Grant permit directly in projection to build at once (no office seat needed)
      const pState = w3PropertyStateOf(runtime.state.world);
      const currPerm = pState.permits![permitId!]!;
      (runtime.state as { world: WorldProjection }).world = {
        ...runtime.state.world,
        w3Property: {
          ...pState,
          permits: {
            ...pState.permits,
            [permitId!]: {
              ...currPerm,
              status: 'granted',
              authorityId: authority!,
              decidedAt: now,
            },
          },
        },
      } as WorldProjection;

      // What is built is what the permit says.
      const buildRes = runtime.invoke(resident!, {
        name: 'build_on_land',
        arguments: {
          action: 'build',
          parcel_id: selfServe.parcel_id,
          budget_yuan: 200_000,
          daily_wage_yuan: 168,
          open_slots: 4,
          buy_from: 'cheapest',
        },
        requestId: 'prop-turnkey-build',
      });
      expect(buildRes.ok, JSON.stringify(buildRes)).toBe(true);
    }

    // 3. upgrade_home with NO targetResidentialTier:
    //    - on a town with maxTier === 1 (like county-g2), honestly returns already-max-residential-tier
    //    - on a town with tier 2+ configured, auto-computes currentTier + 1 and succeeds!
    const upRes = runtime.invoke(resident!, {
      name: 'manage_property',
      arguments: { action: 'home_upgrade' },
      requestId: 'prop-upgrade-auto',
    });
    if (propData.my_residential_tier.next_tier === null) {
      expect(upRes.ok).toBe(false);
      expect((upRes as unknown as AiToolErr).error).toBe('already-max-residential-tier');
    } else {
      expect(upRes.ok, JSON.stringify(upRes)).toBe(true);
      expect(runtime.state.world.agents[resident!]!.residentialTier).toBe(2);
    }

    // Also verify execProperty auto-derives targetResidentialTier = currentTier + 1 for multi-tier towns
    const currentBeforeMock = runtime.state.world.agents[resident!]!.residentialTier;
    const dispatchedCalls: { name: string; args: Readonly<Record<string, unknown>> }[] = [];
    const multiTierRes = runTownTool(
      {
        state: runtime.state,
        manifest: runtime.manifest,
        policies: {
          residentialTierUpgrade: {
            maxResidentialTier: 6,
            costs: [
              { targetResidentialTier: 2, currencyCost: 10_000, minEducationScore: 0 },
              { targetResidentialTier: 3, currencyCost: 20_000, minEducationScore: 0 },
            ],
          },
        } as never,
        actorId: resident!,
        requestId: 'unit-upgrade-auto',
        hooks: {} as never,
      },
      'manage_property',
      { action: 'home_upgrade' },
      (request) => {
        dispatchedCalls.push({ name: request.name, args: request.arguments });
        return {
          ok: true,
          data: { nextResidentialTier: currentBeforeMock + 1 },
          revision: 0,
          simulationTime: 0,
        };
      },
    );
    expect(multiTierRes.ok).toBe(true);
    expect(dispatchedCalls).toEqual([
      {
        name: 'world.upgrade_home',
        args: { targetResidentialTier: currentBeforeMock + 1 },
      },
    ]);

    // And at max residential tier (6), returns already-max-residential-tier without dispatching
    const maxTier = propData.my_residential_tier.max_tier ?? 6;
    const curW = runtime.state.world;
    (runtime.state as { world: WorldProjection }).world = {
      ...curW,
      agents: {
        ...curW.agents,
        [resident!]: { ...curW.agents[resident!]!, residentialTier: maxTier },
      },
    };
    const upMax = runtime.invoke(resident!, {
      name: 'manage_property',
      arguments: { action: 'home_upgrade' },
      requestId: 'prop-upgrade-max',
    });
    expect(upMax.ok).toBe(false);
    expect((upMax as unknown as AiToolErr).error).toBe('already-max-residential-tier');
    runtime.finishTurn(resident!, { summary: 'prop-loop-done' });
  });
});
