/** Offices, votes, land and homes. */
import { afterEach, describe, expect, test } from 'vitest';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { residentStakes } from '../stakes/residentStakes';
import { adultsOf, advanceTo, bootTown, callTool, closeTowns } from '../testFixtures/townForTools';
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

  test('a bill for what a decree has done already is over, and its proposer reads so', () => {
    const { runtime } = bootTown({ withLife: true, count: 40, seed: 'one-thing-at-a-time' });
    advanceTo(runtime, runtime.state.world.clock.now + 300_000, 'seat-acting-mayor');
    const authority = () => runtime.state.world.publicGovernance!.authority;
    const mayorId = authority().offices!.seats['mayor']!.holder!.residentId;
    const [proposer, voter] = adultsOf(runtime, [mayorId]) as [string, string];
    const wanted = { policy_key: 'relief.amount_yuan', policy_value: '15' };
    const other = { policy_key: 'relief.below', policy_value: '70' };
    const does = (id: string, args: Record<string, unknown>) =>
      callTool(runtime, id, 'civic_governance', args);
    for (const policy of [wanted, other])
      expect(does(proposer, { action: 'propose_bill', ...policy, text: '救济' }).ok).toBe(true);
    const said = does(mayorId, { action: 'decree', ...wanted });
    expect(said.ok, JSON.stringify(said)).toBe(true);
    const statuses = () => Object.values(authority().proposals).map(({ status }) => status);
    expect(statuses()).toEqual(['voting', 'voting']);
    const [act] = Object.values(authority().offices!.acts);
    advanceTo(runtime, act!.effectiveAt! + 60_000, 'in-force');
    // The other bill asks for something else of the same law, and goes on.
    expect(statuses().sort()).toEqual(['already-so', 'voting']);
    const bill = Object.values(authority().proposals).find(({ status }) => status !== 'voting')!;
    expect(JSON.stringify(runtime.state.resultsToTell?.[proposer])).toContain(bill.id);
    const { stakesFeed } = runtime.manifest.policy;
    const asked = residentStakes(runtime.state, runtime.manifest, voter, stakesFeed!);
    expect(JSON.stringify(asked)).not.toContain(bill.id);
    expect(callTool(runtime, voter, 'vote', { bill_id: bill.id, choice: 'yes' }).ok).toBe(false);
    const again = does(proposer, { action: 'propose_bill', ...wanted, text: '救济' });
    expect((again as AiToolErr).error).toBe('public-already-so');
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
});
