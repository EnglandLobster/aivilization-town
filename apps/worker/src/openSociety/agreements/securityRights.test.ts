/**
 * One credit path (gen2): a loan is an agreement, its repayment an obligation, and a pledge a
 * security right. On a founded county-g2 town: pledged goods stay with the borrower, the right is
 * released when the debt is paid, and after a default the lender takes the goods by title, which
 * settles the secured debt; a mortgage liens the borrower's property in the registry and its
 * foreclosure moves the title to the lender. Enforcement moves no money and conserves the goods;
 * the journal replays from genesis to the same state.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { propertyRegistryOf } from '@aivilization/world';
import { digest } from '../journal';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { guardianOfWard, wardsWithoutMind } from '../household/wardCare';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});
const HOUR = 3_600_000;

describe('security rights (agreements-v1)', { timeout: 240_000 }, () => {
  test('pledged goods: released on payment, taken after a default; a mortgage forecloses', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gen2-security-'));
    roots.push(dir);
    const runtime = new OpenSocietyRuntime(dir, createTownManifest({ profile: 'county-g2' }));
    let n = 0;
    const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
      runtime.beginTurn(actor);
      const result = runtime.invoke(actor, { name, arguments: args, requestId: `sec-${++n}` });
      runtime.finishTurn(actor, { summary: 'test' });
      return result;
    };
    const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
      const result = call(actor, name, args);
      expect(result.ok, `${name}: ${result.error} ${JSON.stringify(result.data)}`).toBe(true);
      return result.data as Record<string, unknown>;
    };
    const agent = (id: string) => runtime.state.world.agents[id]!;
    const money = () =>
      Object.values(runtime.state.world.agents).reduce((sum, a) => sum + a.balance, 0) +
      Object.values(runtime.state.world.enterprises).reduce((sum, e) => sum + e.balance, 0) +
      (runtime.state.world.treasury ?? 0);
    // childhood-v1: a household feeding its small child buys and hands over food as time passes;
    // the goods a pledge moves are counted among everyone else.
    const feeding = new Set(
      wardsWithoutMind(runtime.state).flatMap((ward) => [
        ward,
        guardianOfWard(runtime.state, runtime.townDefinition, ward)?.guardianId ?? ward,
      ]),
    );
    const held = (commodity: string) =>
      Object.values(runtime.state.world.agents)
        .filter((a) => !feeding.has(a.agentId))
        .reduce((sum, a) => sum + (a.inventory[commodity] ?? 0), 0);
    const step = (ms: number) =>
      expect(runtime.advanceTime(ms, `t-${runtime.state.revision}`).ok).toBe(true);
    const until = (at: number) => {
      while (runtime.state.world.clock.now < at)
        step(Math.min(10 * HOUR, at - runtime.state.world.clock.now));
    };
    const ids = Object.keys(runtime.state.residents).sort();
    const rich = [...ids].sort((a, b) => agent(b).balance - agent(a).balance);
    const [lender, borrower] = rich as [string, string];
    // The borrower's own goods: whatever they hold most of.
    const [commodity, quantity] = Object.entries(agent(borrower).inventory).sort(
      (a, b) => b[1] - a[1],
    )[0]!;
    const pledged = Math.min(2, quantity);
    const goods = held(commodity);
    // perishable-loss-v1: what of the good spoiled at the midnights since a sequence, per holder
    // (food spoils whoever holds it; a pledge does not stop that).
    const startSequence = runtime.state.worldSequence;
    const spoiled = (afterSequence: number, holder?: string) => {
      let total = 0;
      const journal = runtime.journal;
      for (let seq = 1; seq <= journal.commitCount; seq += 512)
        for (const commit of journal.readCommits(seq, 512))
          for (const event of commit.worldEvents ?? [])
            if (event.sequence > afterSequence && event.type === 'GoodsSpoiled')
              for (const item of event.payload.items)
                if (
                  item.holder === 'agent' &&
                  item.commodity === commodity &&
                  (holder === undefined ? !feeding.has(item.id) : item.id === holder)
                )
                  total += item.quantity;
      return total;
    };

    // 1. Pledged goods the borrower does not hold refuse the acceptance.
    ok(lender, 'agreements.propose', {
      to: borrower,
      text: '押货借钱',
      template: 'secured-loan',
      values: {
        amount: '100 元',
        repay: '110 元',
        due: '2 小时后',
        collateral: commodity,
        collateralQuantity: String(quantity + 1),
      },
    });
    expect(call(borrower, 'agreements.respond', { ref: 'A1', answer: 'accept' }).error).toBe(
      'pledged-goods-not-held',
    );

    // 2. Repaid at its due instant: the right is released and nothing moved with it.
    ok(lender, 'agreements.propose', {
      to: borrower,
      text: '押货借钱',
      template: 'secured-loan',
      values: {
        amount: '100 元',
        repay: '110 元',
        due: '2 小时后',
        collateral: commodity,
        collateralQuantity: String(pledged),
      },
    });
    ok(borrower, 'agreements.respond', { ref: 'A2', answer: 'accept' });
    expect(runtime.state.agreements!.securities!['A2.3']).toMatchObject({
      grantorId: borrower,
      holderId: lender,
      secures: ['A2.2'],
      status: 'active',
    });
    until(runtime.state.agreements!.obligations['A2.2']!.dueAt + 1);
    expect(runtime.state.agreements!.obligations['A2.2']!.status).toBe('fulfilled');
    expect(runtime.state.agreements!.securities!['A2.3']!.status).toBe('released');
    expect(
      (agent(borrower).inventory[commodity] ?? 0) + spoiled(startSequence, borrower),
    ).toBeCloseTo(quantity, 6);

    // 3. A default: the lender takes the pledged goods, which settles the secured debt.
    const owed = Math.ceil(agent(borrower).balance + 5_000);
    ok(lender, 'agreements.propose', {
      to: borrower,
      text: '押货借钱（还不起）',
      template: 'secured-loan',
      values: {
        amount: '1 元',
        repay: `${owed} 元`,
        due: '1 小时后',
        collateral: commodity,
        collateralQuantity: String(pledged),
      },
    });
    ok(borrower, 'agreements.respond', { ref: 'A3', answer: 'accept' });
    expect(call(lender, 'obligations.release', { ref: 'A3.2', act: 'enforce' }).error).toBe(
      'security:no-default-fact',
    );
    until(runtime.state.agreements!.obligations['A3.2']!.graceUntil);
    expect(runtime.state.agreements!.obligations['A3.2']!.status).toBe('defaulted');
    const lenderGoods = agent(lender).inventory[commodity] ?? 0;
    const moneyBefore = money();
    const taken = ok(lender, 'obligations.release', { ref: 'A3.2', act: 'enforce' });
    // Enforcement moves the goods only; no money moves and none is made.
    expect(money()).toBeCloseTo(moneyBefore, 6);
    expect(taken).toMatchObject({ security: 'A3.3', taken: { commodity, quantity: pledged } });
    expect((agent(lender).inventory[commodity] ?? 0) - lenderGoods).toBeCloseTo(pledged, 6);
    expect(runtime.state.agreements!.obligations['A3.2']).toMatchObject({ status: 'discharged' });
    expect(runtime.state.agreements!.securities!['A3.3']!.status).toBe('enforced');
    expect(held(commodity) + spoiled(startSequence)).toBeCloseTo(goods, 6);

    // 4. A mortgage: the borrower takes a public parcel, mortgages it, defaults; the title moves.
    const parcel = 'parcel-grant-centre-1';
    const short = Math.ceil(46_000 - agent(borrower).balance / 100);
    expect(agent(lender).balance).toBeGreaterThan(short * 100);
    if (short > 0) {
      ok(lender, 'agreements.propose', {
        to: borrower,
        text: '买地的钱',
        template: 'loan',
        values: { amount: `${short} 元`, repay: `${short} 元`, due: '300 天后' },
      });
      ok(borrower, 'agreements.respond', { ref: 'A4', answer: 'accept' });
    }
    ok(borrower, 'feature.invoke', {
      operation: 'land.grant',
      payload: JSON.stringify({ parcelId: parcel, offer: 45_000 }),
    });
    const propertyId = Object.values(propertyRegistryOf(runtime.state.world).records).find(
      (record) => record.parcelId === parcel,
    )!.propertyId;
    ok(lender, 'agreements.propose', {
      to: borrower,
      text: '以这块地作抵押',
      template: 'mortgage',
      values: {
        amount: '1 元',
        repay: `${Math.ceil(agent(borrower).balance + 100_000)} 元`,
        due: '1 小时后',
        property: propertyId,
      },
    });
    const m = short > 0 ? 'A5' : 'A4';
    ok(borrower, 'agreements.respond', { ref: m, answer: 'accept' });
    const liened = propertyRegistryOf(runtime.state.world).records[propertyId]!;
    expect(liened.liens).toEqual([
      expect.objectContaining({ lienId: `lien:security:${m}.3`, holderId: lender, kind: 'pledge' }),
    ]);
    until(runtime.state.agreements!.obligations[`${m}.2`]!.graceUntil);
    ok(lender, 'obligations.release', { ref: `${m}.2`, act: 'enforce' });
    const foreclosed = propertyRegistryOf(runtime.state.world).records[propertyId]!;
    expect(foreclosed).toMatchObject({ holderId: lender, liens: [] });
    expect(runtime.state.agreements!.obligations[`${m}.2`]!.status).toBe('discharged');

    const live = digest(runtime.state);
    runtime.close();
    const replayed = new OpenSocietyRuntime(dir);
    expect(digest(replayed.state)).toBe(live);
    replayed.close();
  });
});
