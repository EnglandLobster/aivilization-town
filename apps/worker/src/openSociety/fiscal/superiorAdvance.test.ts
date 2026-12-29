/** An empty treasury: what must be paid every day goes on, what somebody decides on does not. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { freeTreasuryCents, superiorAdvanceOf, type WorldProjection } from '@aivilization/world';
import { townLifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { publicPurse } from './publicPurse';
import { createTownManifest } from '../testFixtures/manifests';

const HOUR_MS = 3_600_000;
let dir: string;
let runtime: OpenSocietyRuntime;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'purse-'));
  runtime = new OpenSocietyRuntime(dir, createTownManifest({ count: 40, ...townLifeFeatures() }));
});
afterEach(() => {
  runtime.close();
  rmSync(dir, { recursive: true, force: true });
});
const world = () => runtime.state.world;
const until = (hours: number) => {
  const end = world().clock.now + hours * HOUR_MS;
  for (let step = 0; world().clock.now < end; step += 1)
    expect(
      runtime.advanceTime(
        Math.min(HOUR_MS, end - world().clock.now),
        `on-${world().clock.now}-${step}`,
      ),
    ).toMatchObject({ ok: true });
};
const setTreasury = (treasury: number) => {
  const before = world();
  (runtime.state as { world: WorldProjection }).world = {
    ...before,
    treasury,
    moneySupply: before.moneySupply + treasury - before.treasury!,
  };
};

test('the level above lends an empty treasury what must be paid every day, and has it back', () => {
  until(24);
  const needed = publicPurse(runtime.state)!.dailyCents;
  expect(needed).toBeGreaterThan(0);
  expect(superiorAdvanceOf(world()).owedCents).toBe(0);

  setTreasury(0);
  until(1);
  const lent = superiorAdvanceOf(world()).owedCents;
  expect(lent).toBeGreaterThan(0);
  expect(world().treasury).toBeGreaterThanOrEqual(Math.floor(needed));
  // Lent for the doctors and the buses: nobody can give it away.
  expect(freeTreasuryCents(world())).toBe(0);
  const mayorId = world().publicGovernance!.authority.offices!.seats['mayor']!.holder!.residentId;
  const other = Object.keys(world().agents).find((id) => id !== mayorId)!;
  runtime.beginTurn(mayorId);
  const gift = runtime.invoke(mayorId, {
    name: 'civic_governance',
    arguments: { action: 'public_spend', to_account: other, amount_yuan: 10, text: '补助' },
    requestId: 'gift',
  });
  const table = runtime.invoke(mayorId, {
    name: 'query_table',
    arguments: { topic: 'gov' },
    requestId: 'gov',
  });
  runtime.finishTurn(mayorId, { summary: 'tried' });
  expect(gift).toMatchObject({ ok: false, error: 'public-office-daily-pay-limit' });
  expect(JSON.stringify(table)).toContain('还欠上级');

  // The grants go on coming, and the debt is paid out of them.
  for (let day = 0; day < 6 && superiorAdvanceOf(world()).owedCents >= lent; day += 1) until(24);
  expect(superiorAdvanceOf(world()).owedCents).toBeLessThan(lent);
}, 60_000);
