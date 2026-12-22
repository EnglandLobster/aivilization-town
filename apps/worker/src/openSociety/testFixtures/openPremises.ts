import { afterEach } from 'vitest';
export const premisesCleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of premisesCleanup.reverse()) f();
  premisesCleanup.length = 0;
});
