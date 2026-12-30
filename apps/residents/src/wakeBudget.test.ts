import { expect, test } from 'vitest';
import { WakeBudget } from './wakeBudget';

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
    now += 700;
    expect(budget.softPassed()).toBe(false);
    expect(budget.softDeadlineAt()).toBe(now + 100);
    now += 100;
    expect(budget.softPassed()).toBe(true);
    // Of that, half a second went to a request that was lost: it is the wake's again.
    budget.giveBack(500);
    expect(budget.usedMs()).toBe(300);
    expect(budget.softPassed()).toBe(false);
    expect(budget.signal.aborted).toBe(false);
    // Off to a gateway for longer than the wake has: lost, it cost nothing; answered, the wake may
    // still act on it and then closes.
    const lost = budget.setsOut();
    now += 5000;
    lost(false);
    expect(budget.usedMs()).toBe(300);
    const late = budget.setsOut();
    now += 5000;
    late(true);
    expect([budget.usedMs(), budget.softPassed(), budget.signal.aborted]).toEqual([
      800,
      true,
      false,
    ]);
  } finally {
    budget.close();
  }
});
