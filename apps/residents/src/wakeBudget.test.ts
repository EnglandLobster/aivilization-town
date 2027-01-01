import { expect, test } from 'vitest';
import { paceAfter, WakeBudget } from './wakeBudget';

/** What is due happens when the test says it is time. */
function clock() {
  let now = 0;
  const due: { readonly at: number; readonly act: () => void }[] = [];
  return {
    now: () => now,
    after: (ms: number, act: () => void) => {
      const one = { at: now + ms, act };
      due.push(one);
      return () => void (due.includes(one) && due.splice(due.indexOf(one), 1));
    },
    to: (at: number) => {
      now = at;
      for (const one of due.filter((each) => each.at <= now)) {
        due.splice(due.indexOf(one), 1);
        one.act();
      }
    },
  };
}

test('time waiting for a model slot does not count against a wake; its first request ranks by why it woke', () => {
  const time = clock();
  const budget = new WakeBudget({ timeoutMs: 1000, wakeClass: 'reply', time });
  try {
    expect(budget.priority).toBe('reply');
    // Queued for five seconds before the first slot: none of it is the wake's.
    budget.waiting(true);
    time.to(5000);
    expect(budget.usedMs()).toBe(0);
    budget.waiting(false);
    expect(budget.priority).toBe('continuation');
    time.to(5300);
    expect(budget.usedMs()).toBe(300);
    // Off to a gateway for longer than the wake has: that is not its time either.
    const isBack = budget.setsOut();
    time.to(10_300);
    isBack();
    expect([budget.usedMs(), budget.signal.aborted]).toEqual([300, false]);
  } finally {
    budget.close();
  }
});

test("the town's clock waits so long for a resident, whatever keeps their answer, and not for ever for a slot", () => {
  const time = clock();
  let stands = true;
  const told: boolean[] = [];
  const pace = { goesOnMs: 200, townWaitsMs: 400 };
  const wake = () =>
    new WakeBudget({
      timeoutMs: 10_000,
      wakeClass: 'scheduled',
      time,
      pace,
      clock: { standsStill: () => stands, waits: (waits) => told.push(waits) },
    });
  const one = wake();
  time.to(199);
  expect(one.isLong()).toBe(false);
  time.to(400);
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
  time.to(1199);
  queued.asks();
  expect(told).toEqual([]);
  time.to(1200);
  expect([told, queued.isLong()]).toEqual([[false], false]);
  queued.close();
  // Three times too late, and the fourth time they are waited for longer.
  expect([0, 1, 2, 3, 4].map((late) => paceAfter(pace, late).townWaitsMs)).toEqual([
    400, 400, 400, 1600, 400,
  ]);
});
