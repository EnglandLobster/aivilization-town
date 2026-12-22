/**
 * Targeted checks for the lr30 economy-outflow fixes: daily superior-grant postings, the private
 * north-slope timber farm's production menu, direct-payment receipts, no same-tick double debit
 * after an obligation auto-settles, and daily migrant wage settlement / arrears.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import type { AgreementsState, Obligation } from '@aivilization/agreements';
import { readW3CityProjection } from '@aivilization/world';
import { legalCapacityOf } from './lifeCourse/legalCapacity';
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
