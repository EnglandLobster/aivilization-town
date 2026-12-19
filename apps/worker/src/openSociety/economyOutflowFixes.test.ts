/**
 * Targeted checks for the lr30 economy-outflow fixes: daily superior-grant postings, the private
 * north-slope timber farm's production menu, direct-payment receipts, no same-tick double debit
 * after an obligation auto-settles, and daily migrant wage settlement / arrears.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, beforeAll, afterAll } from 'vitest';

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

import type { AgreementsState, Obligation } from '@aivilization/agreements';
import { readW3CityProjection } from '@aivilization/world';
import { legalCapacityOf } from './lifeCourseV2/legalCapacity';
import { settledMoneyLines } from './gen2/stakes';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

const DAY_MS = 86_400_000;
const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fresh(profile: 'county-g2' = 'county-g2', count = 150) {
  const root = mkdtempSync(join(tmpdir(), 'economy-outflow-'));
  roots.push(root);
  const manifest = createTownManifest({ profile, count });
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  return { runtime, manifest };
}

function advanceTo(runtime: OpenSocietyRuntime, target: number): void {
  let step = 0;
  while (runtime.state.world.clock.now < target) {
    const before = runtime.state.world.clock.now;
    const delta = Math.min(DAY_MS, target - before);
    const advanced = runtime.advanceTime(delta, `advance-${target}-${step++}`);
    expect(advanced.ok, advanced.error).toBe(true);
    expect(runtime.state.world.clock.now).toBeGreaterThan(before);
  }
}

function adults(runtime: OpenSocietyRuntime): string[] {
  return Object.keys(runtime.state.world.agents)
    .sort()
    .filter(
      (id) =>
        legalCapacityOf(runtime.state, id) === 'full' &&
        (runtime.state.world.agents[id]?.balance ?? 0) > 20_000,
    );
}

describe('economy outflow fixes', () => {
  test('daily superior-grant transfers post at the day boundary in the 150-resident town', () => {
    const { runtime } = fresh();
    const treasuryBefore = runtime.state.world.treasury ?? 0;
    const residentsBefore = Object.keys(runtime.state.world.agents).length;
    const grantRule = runtime.townDefinition.w1?.transfers?.rules.find(
      (rule) => rule.ruleId === 'superior-grant-daily-v2',
    );
    expect(grantRule?.perCapita).toBeGreaterThan(0);
    advanceTo(runtime, DAY_MS);
    const postings = runtime.journal.commits
      .flatMap((commit) => commit.worldEvents ?? [])
      .filter(
        (event) =>
          event.type === 'DefinitionTransferPosted' &&
          event.payload.ruleId === 'superior-grant-daily-v2',
      );
    expect(postings).toHaveLength(1);
    const posting = postings[0]!;
    expect(posting.payload).toMatchObject({
      kind: 'superior-grant',
      period: 'daily:1',
      // Births due at the same instant are settled after the boundary transfer is computed, so the
      // daily posting pays the per-capita rate for the residents present at the boundary itself.
      amount: grantRule!.perCapita! * residentsBefore,
      accountId: 'treasury:public-treasury',
    });
    expect(posting.occurredAt).toBe(DAY_MS);
    expect(runtime.state.world.treasury ?? 0).toBeGreaterThan(treasuryBefore);
  });

  test('the north-slope timber farm opens with its private owner and a production menu showing both material-cost columns', () => {
    const { runtime } = fresh();
    const farm = Object.values(runtime.state.world.enterprises).find(
      (enterprise) => enterprise.name === '北坡小林场',
    );
    expect(farm).toBeDefined();
    expect(farm).toMatchObject({ industryTag: 'timber', placeId: 'county-woodlot' });
    expect(runtime.state.world.agents[farm!.ownerAgentId]?.locationId).toBe('county-woodlot');
    runtime.beginTurn(farm!.ownerAgentId);
    const look = runtime.invoke(farm!.ownerAgentId, {
      name: 'affordances.look',
      arguments: { more: true },
      requestId: 'look-timber',
    });
    expect(look.ok, look.error).toBe(true);
    const menu = (look.data as { menu?: readonly string[] }).menu ?? [];
    const line = menu.find((entry) => entry.includes('做 原木'));
    expect(line).toBeDefined();
    expect(line).toContain('本地最低价');
    expect(line).toContain('外地落地价');
    expect(line).toMatch(/料够做 \d+ 份/u);
    runtime.finishTurn(farm!.ownerAgentId, { summary: 'checked' });

    const handle = /^\[([^\]]+)\]/u.exec(line!)![1]!;
    const logsBefore = farm!.inventory['原木'] ?? 0;
    runtime.beginTurn(farm!.ownerAgentId);
    const started = runtime.invoke(farm!.ownerAgentId, {
      name: 'affordances.do',
      arguments: { handle, quantity: '1' },
      requestId: 'work-timber',
    });
    expect(started.ok, started.error).toBe(true);
    runtime.finishTurn(farm!.ownerAgentId, { summary: 'worked' });
    advanceTo(runtime, 4 * 3_600_000);
    const after = runtime.state.world.enterprises[farm!.enterpriseId]!;
    expect(after.inventory['原木'] ?? 0).toBe(logsBefore + 1);
  });

  test('direct payments leave a receipt both sides can read and do not debit again an obligation auto-settled this instant', () => {
    const { runtime, manifest } = fresh();
    const [payer, payee] = adults(runtime);
    expect(payer).toBeDefined();
    expect(payee).toBeDefined();
    runtime.beginTurn(payer!);
    const paid = runtime.invoke(payer!, {
      name: 'payments.transfer',
      arguments: { targetId: payee!, amount: 5, note: '还款' },
      requestId: 'pay-once',
    });
    expect(paid.ok, paid.error).toBe(true);
    runtime.finishTurn(payer!, { summary: 'paid' });
    const receipts = Object.values(runtime.state.world.residentCommerce?.receipts ?? {});
    const receipt = receipts.find(
      (entry) => entry.fromId === payer && entry.toId === payee && entry.amount === 500,
    );
    expect(receipt).toBeDefined();
    const payerLines = settledMoneyLines(runtime.state, manifest, payer!);
    expect(
      payerLines.some(
        (line) => line.includes(payee!) && line.includes('还款') && /5(?:[.,]0+)?\s*元/u.test(line),
      ),
    ).toBe(true);
    const payeeLines = settledMoneyLines(runtime.state, manifest, payee!);
    expect(
      payeeLines.some(
        (line) => line.includes(payer!) && line.includes('还款') && /5(?:[.,]0+)?\s*元/u.test(line),
      ),
    ).toBe(true);

    // Simulate the clock's auto-settlement of a money obligation at the current instant.
    const now = runtime.state.world.clock.now;
    const agreements = runtime.state.agreements;
    expect(agreements).toBeDefined();
    const obligation: Obligation = {
      id: 'A-auto-settled',
      source: { kind: 'opening', id: 'test' },
      debtorId: payer!,
      creditorId: payee!,
      content: { kind: 'money', amountCents: 2_000 },
      dueAt: now,
      graceUntil: now + DAY_MS,
      status: 'fulfilled',
      createdAt: 0,
      closedAt: now,
    };
    const mutable = runtime.state as unknown as {
      agreements: AgreementsState;
    };
    mutable.agreements = {
      ...agreements!,
      obligations: { ...agreements!.obligations, [obligation.id]: obligation },
      openObligations: agreements!.openObligations.filter((id) => id !== obligation.id),
    };
    const balanceBefore = runtime.state.world.agents[payer!]!.balance;
    runtime.beginTurn(payer!);
    const duplicate = runtime.invoke(payer!, {
      name: 'payments.transfer',
      arguments: { targetId: payee!, amount: 20, note: '还 A-auto' },
      requestId: 'pay-duplicate',
    });
    expect(duplicate.ok, duplicate.error).toBe(true);
    expect(duplicate.data).toMatchObject({
      transferred: false,
      alreadySettled: true,
      obligation: obligation.id,
    });
    expect(runtime.state.world.agents[payer!]!.balance).toBe(balanceBefore);
    expect(
      Object.values(runtime.state.world.residentCommerce?.receipts ?? {}).some(
        (entry) => entry.fromId === payer && entry.amount === 2_000,
      ),
    ).toBe(false);
    runtime.finishTurn(payer!, { summary: 'checked' });
  });

  test(
    'migrant wages settle by contract day as recurring obligations; unpaid days default',
    { timeout: 60_000 },
    () => {
      const { runtime } = fresh();
      const cohort = runtime.townDefinition.w3?.migrantLabor;
      expect(cohort).toBeDefined();
      const visitor = `${cohort!.cohortId}-0001`;
      const came = runtime.migrantInvoke(visitor, {
        requestId: 'migrant-come',
        operation: 'migrant.consider',
        payload: JSON.stringify({ decision: 'come' }),
      });
      expect(came.ok, came.error).toBe(true);
      const employer = adults(runtime)[0]!;
      runtime.beginTurn(employer);
      const proposed = runtime.invoke(employer, {
        name: 'feature.invoke',
        arguments: {
          operation: 'migrant.hire',
          payload: JSON.stringify({ visitorId: visitor, employerId: employer, wagePerDay: 80 }),
        },
        requestId: 'migrant-hire-offer',
      });
      expect(proposed.ok, proposed.error).toBe(true);
      runtime.finishTurn(employer, { summary: 'offered' });
      const hired = runtime.migrantInvoke(visitor, {
        requestId: 'migrant-hire-accept',
        operation: 'migrant.hire',
        payload: JSON.stringify({ visitorId: visitor, employerId: employer, wagePerDay: 80 }),
      });
      expect(hired.ok, hired.error).toBe(true);
      const city = () => readW3CityProjection(runtime.state.world)?.migrants?.[visitor];
      const walletBefore = city()?.walletBalance ?? 0;
      const cashBefore = runtime.state.world.agents[employer]!.balance;
      const wageAgreement = Object.values(runtime.state.agreements!.agreements).find(
        (a) => a.status === 'accepted' && a.counterpartyId === visitor,
      )!;
      const wageLegIndex = wageAgreement.legs.findIndex((leg) => leg.kind === 'pay-every');
      expect(wageLegIndex).toBeGreaterThanOrEqual(0);
      advanceTo(runtime, DAY_MS);
      expect(city()?.walletBalance).toBe(walletBefore + 8_000);
      expect(runtime.state.world.agents[employer]!.balance).toBe(cashBefore - 8_000);
      expect(city()?.employments[0]?.settledDays).toBe(1);
      expect(city()?.employments[0]?.unpaidDays).toBeUndefined();
      expect(
        runtime.state.agreements!.obligations[`${wageAgreement.id}.${wageLegIndex + 1}.1`]?.status,
      ).toBe('fulfilled');

      (runtime.state.world.agents as unknown as Record<string, { balance: number }>)[
        employer
      ]!.balance = 0;
      advanceTo(runtime, 2 * DAY_MS);
      const second =
        runtime.state.agreements!.obligations[`${wageAgreement.id}.${wageLegIndex + 1}.2`];
      expect(second?.status).toBe('open');
      advanceTo(runtime, 3 * DAY_MS);
      expect(
        runtime.state.agreements!.obligations[`${wageAgreement.id}.${wageLegIndex + 1}.2`]?.status,
      ).toBe('defaulted');
      expect(city()?.employments[0]?.unpaidDays).toBeUndefined();
      expect(city()?.employments[0]?.arrearsCents).toBeUndefined();
      expect(runtime.state.world.agents[employer]!.balance).toBe(0);
    },
  );
});
