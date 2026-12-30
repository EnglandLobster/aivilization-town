import { expect, test } from 'vitest';
import { paceAfter, WakeBudget } from './wakeBudget';

test('time waiting for a model slot does not count against a wake; its first request ranks by why it woke', () => {
  let now = 0;
  const budget = new WakeBudget({ timeoutMs: 1000, wakeClass: 'reply', now: () => now });
  try {
    expect(budget.priority).toBe('reply');
    // Queued for five seconds before the first slot: none of it is the wake's.
    budget.waiting(true);
    now = 5000;
    expect(budget.usedMs()).toBe(0);
    budget.waiting(false);
    expect(budget.priority).toBe('continuation');
    now += 800;
    // Of that, half a second went to a request that was lost: it is the wake's again.
    budget.giveBack(500);
    expect(budget.usedMs()).toBe(300);
    // Off to a gateway for longer than the wake has: that is not its time either.
    const isBack = budget.setsOut();
    now += 5000;
    isBack();
    expect([budget.usedMs(), budget.signal.aborted]).toEqual([300, false]);
  } finally {
    budget.close();
  }
});

test("the town's clock waits so long for a resident, whatever keeps their answer, and not for ever for a slot", async () => {
  let now = 0;
  let stands = true;
  const told: boolean[] = [];
  const pace = { goesOnMs: 200, townWaitsMs: 400 };
  const wake = () =>
    new WakeBudget({
      timeoutMs: 10_000,
      wakeClass: 'scheduled',
      now: () => now,
      pace,
      clock: { standsStill: () => stands, waits: (waits) => told.push(waits) },
    });
  const one = wake();
  now = 199;
  expect(one.isLong()).toBe(false);
  now = 400;
  expect(one.isLong()).toBe(true);
  // A request that sets out now is not waited for; answered while the clock still stands, the town
  // waits again until what it asks for is done.
  one.asks();
  expect(told).toEqual([false]);
  expect([one.isInTime(), told]).toEqual([true, [false, true]]);
  stands = false;
  expect([one.isInTime(), told]).toEqual([false, [false, true]]);
  one.close();
  // Queued all the while: their own time has not begun, and yet the town goes on.
  told.length = 0;
  const queued = wake();
  queued.waiting(true);
  now += 799;
  queued.asks();
  expect(told).toEqual([]);
  now += 1;
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect([told, queued.isLong()]).toEqual([[false], false]);
  queued.close();
  // Three times too late, and the fourth time they are waited for longer.
  expect([0, 1, 2, 3, 4].map((late) => paceAfter(pace, late).townWaitsMs)).toEqual([
    400, 400, 400, 1600, 400,
  ]);
});
