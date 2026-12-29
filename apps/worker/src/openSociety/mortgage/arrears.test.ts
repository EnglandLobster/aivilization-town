/** What becomes of a pledged house when its loan is paid off by the clock, or its borrower dies. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { mortgagedTitleOf, propertyRegistryOf, type WorldProjection } from '@aivilization/world';
import { townLifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { createTownManifest } from '../testFixtures/manifests';

const HOUR_MS = 3_600_000;
let dir: string;
let runtime: OpenSocietyRuntime;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arrears-'));
  runtime = new OpenSocietyRuntime(
    dir,
    createTownManifest({ count: 40, ...townLifeFeatures(), vitality: true }),
  );
});
afterEach(() => {
  runtime.close();
  rmSync(dir, { recursive: true, force: true });
});

const world = () => runtime.state.world;
const change = (next: Partial<WorldProjection>) => {
  (runtime.state as { world: WorldProjection }).world = { ...world(), ...next };
};

/** A married homeowner with a loan on the house. */
function borrower() {
  const couples = Object.values(runtime.state.households!.partnerships).filter(
    ({ status }) => status === 'active',
  );
  const houses = Object.values(propertyRegistryOf(world()).records);
  for (const { memberIds } of couples)
    for (const id of memberIds) {
      const house = houses.find((one) => one.holderId === id);
      if (house === undefined) continue;
      runtime.beginTurn(id);
      const lent = runtime.invoke(id, {
        name: 'bank_account',
        arguments: { action: 'borrow', amount_yuan: 20_000, collateral_id: house.propertyId },
        requestId: 'borrow',
      });
      runtime.finishTurn(id, { summary: 'borrowed' });
      expect(lent).toMatchObject({ ok: true });
      const loan = Object.values(world().bank!.loans).find((one) => one.borrowerAgentId === id)!;
      return { id, house, loan, partnerId: memberIds.find((one) => one !== id)! };
    }
  throw new Error('no married homeowner');
}

test('a loan the instalments pay off frees the house', () => {
  const { house, loan } = borrower();
  const bank = world().bank!;
  change({ bank: { ...bank, loans: { [loan.loanId]: { ...loan, principal: 100, termDays: 1 } } } });
  // An advance stops where something happens on the way.
  const until = world().clock.now + 48 * HOUR_MS;
  for (
    let step = 0;
    world().clock.now < until && world().bank!.loans[loan.loanId]!.status !== 'repaid';
    step += 1
  )
    expect(runtime.advanceTime(HOUR_MS, `step-${step}`)).toMatchObject({ ok: true });
  expect(world().bank!.loans[loan.loanId]!.status).toBe('repaid');
  expect(propertyRegistryOf(world()).records[house.propertyId]!.liens).toEqual([]);
});

test('who inherits the house owes what is left of its loan', () => {
  const { id, house, loan, partnerId } = borrower();
  const agent = world().agents[id]!;
  change({
    moneySupply: world().moneySupply - agent.balance,
    agents: {
      ...world().agents,
      [id]: { ...agent, balance: 0, physiology: { ...agent.physiology, health: 0 } },
    },
  });
  runtime.advanceTime(60_000, 'dies');
  expect(world().agents[id]).toBeUndefined();
  expect(world().bank!.loans[loan.loanId]).toMatchObject({
    borrowerAgentId: partnerId,
    status: 'active',
  });
  expect(mortgagedTitleOf(world(), loan.loanId)).toMatchObject({
    propertyId: house.propertyId,
    holderId: partnerId,
  });
});
