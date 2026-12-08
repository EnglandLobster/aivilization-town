import { expect, test } from 'vitest';
import { OPEN_SOCIETY_TOOLS } from '../catalog';
import { digest } from '../jsonCommitments';
import { initialOpenSocietyState } from '../state';
import { createTownManifest } from '../runProfile';

/**
 * `balance-of-payments-v1` is default-off. With the policy absent the state has no sub-projection
 * and its canonical digest is the pre-feature one; this pin was captured on the branch base before
 * the feature existed.
 */
test('feature off: no field and the state digest is unchanged', () => {
  const manifest = createTownManifest({ count: 3, seed: 'bop-drift' });
  const state = initialOpenSocietyState(manifest);
  expect('balanceOfPayments' in state).toBe(false);
  expect(digest(state)).toBe('f98c730dd301b82b47776d0afff8afc779412e8f160d579861f252ab6a28452b');
});

test('the feature adds no tool: the one new ability is a government-app view', () => {
  expect(OPEN_SOCIETY_TOOLS.some((tool) => tool.name.toLowerCase().includes('balance'))).toBe(
    false,
  );
  expect(OPEN_SOCIETY_TOOLS.some((tool) => tool.name === 'city.query')).toBe(true);
});

test('feature on: the field is present and the rest of the initial state is the same', () => {
  const off = createTownManifest({ count: 3, seed: 'bop-drift' });
  const on = createTownManifest({ count: 3, seed: 'bop-drift', balanceOfPayments: true });
  const offState = initialOpenSocietyState(off);
  const onState = initialOpenSocietyState(on);
  const { balanceOfPayments, ...rest } = onState;
  expect(balanceOfPayments?.policy.version).toBe('balance-of-payments-v1');
  expect(rest).toMatchObject(offState);
  // The projection starts empty and covers no events yet.
  expect(onState.balanceOfPayments?.moneySupplyChange).toBe(0);
  expect(onState.balanceOfPayments?.fold.credits).toBe(0);
  expect(onState.balanceOfPayments?.fold.debits).toBe(0);
});
